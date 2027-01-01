// テスト専用の偽エージェント。node fake-agent.mjs <claude|codex|gh> [本物と同じ引数...]
// 振る舞いは FAKE_SCENARIO（JSON ファイルのパス）で決める。呼び出しは calls.jsonl に記録する。
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [tool, ...argv] = process.argv.slice(2);
const scFile = process.env.FAKE_SCENARIO;
if (!scFile) { console.error('FAKE_SCENARIO が未設定です'); process.exit(97); }
const sc = JSON.parse(fs.readFileSync(scFile, 'utf8'));
const dir = path.dirname(scFile);
const countersFile = path.join(dir, 'counters.json');
const callsFile = path.join(dir, 'calls.jsonl');
const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function counter(key) {
  let c = {}; try { c = JSON.parse(fs.readFileSync(countersFile, 'utf8')); } catch { /* 初回 */ }
  c[key] = (c[key] || 0) + 1; fs.writeFileSync(countersFile, JSON.stringify(c));
  return c[key] - 1;
}
const logCall = (rec) => fs.appendFileSync(callsFile, `${JSON.stringify({ tool, at: new Date().toISOString(), pid: process.pid, ...rec })}\n`);
const pick = (list, idx, dflt) => (Array.isArray(list) && list.length ? list[Math.min(idx, list.length - 1)] : dflt);

const HEADINGS = ['開発目的', '背景', '対象ユーザー', 'ユーザーストーリー', '機能要件', '非機能要件', '技術的制約', '実装対象', '変更禁止範囲', '受入条件', 'テストケース', '完了条件'];
const CHECK_KEYS = ['requirements', 'intent', 'usability', 'regression', 'readability', 'complexity', 'errorHandling', 'tests', 'browser', 'security', 'scope'];

function emitClaude(data, { error, code = 0, cost, denials } = {}) {
  const base = { type: 'result', num_turns: 1, permission_denials: denials || [], usage: { input_tokens: 100, output_tokens: 50 }, modelUsage: { 'claude-fake': {} }, total_cost_usd: cost ?? sc.claude?.cost ?? 0.01 };
  if (error) process.stdout.write(JSON.stringify({ ...base, subtype: 'success', is_error: true, result: error, total_cost_usd: 0 }));
  else process.stdout.write(JSON.stringify({ ...base, subtype: 'success', is_error: false, result: JSON.stringify(data), structured_output: data }));
  process.exit(code);
}

function claude() {
  const prompt = fs.readFileSync(0, 'utf8');
  const stage = (prompt.match(/\[harness-stage: ([a-z-]+)\]/) || [])[1] || 'unknown';
  const taskId = (prompt.match(/\[task: (H-\d+)\]/) || [])[1] || null;
  const model = arg('--model');
  const idx = counter(`claude:${stage}:${taskId || '-'}`);
  logCall({ stage, taskId, idx, model, tools: arg('--tools'), mode: arg('--permission-mode'), args: argv, cwd: process.cwd(), promptHead: prompt.slice(0, 200) });
  if ((sc.claude?.badModels || []).includes(model)) emitClaude(null, { error: `API Error: 403 The requested model '${model}' is not available for this API key, or the model name is invalid.`, code: 1 });
  const err = (sc.claude?.errors || []).find((e) => e.stage === stage && (e.taskId ?? taskId) === taskId && (e.index ?? 0) === idx);
  if (err) emitClaude(null, { error: err.result, code: 1 });

  if (stage === 'plan') {
    const proposals = idx === 0 ? (sc.plan?.proposals || []) : (sc.plan?.later || []);
    emitClaude({ analysis: 'テスト用の分析です', proposals });
  }
  if (stage === 'spec') {
    const v = pick(sc.spec?.[taskId], idx, {});
    if (v.deny) { // 権限が拒否されて、何も書けなかった世界。deny: [{ tool, rel }]（rel は作業ディレクトリからの相対パス。.. で外も指せる）
      emitClaude({ summary: '読み書きが拒否されたため、何も作成していません', specFile: `docs/specs/${taskId}.md`, allowedFiles: ['src/greet.js'], testFiles: [], decisions: [], notes: '権限エラー' },
        { denials: v.deny.map((d) => ({ tool_name: d.tool, tool_input: { file_path: path.resolve(process.cwd(), d.rel) } })) });
    }
    const skip = v.skipHeadings || [];
    const doc = `# ${taskId} 開発指示書\n\n${HEADINGS.filter((h) => !skip.includes(h)).map((h) => `## ${h}\n\nこの項目は、テスト用の偽の指示書です。振る舞いは入力と期待する結果で定義します。\n`).join('\n')}`;
    fs.mkdirSync(path.join('docs', 'specs'), { recursive: true });
    fs.writeFileSync(path.join('docs', 'specs', `${taskId}.md`), v.shortDoc ? '# 短い\n' : doc);
    const testDir = path.join('tests', 'tasks', taskId);
    const testFiles = [];
    if (!v.noTests) {
      fs.mkdirSync(testDir, { recursive: true });
      const name = v.testName || 'acceptance.test.js';
      fs.writeFileSync(path.join(testDir, name), v.testSource || "const test = require('node:test');\ntest('placeholder', () => { throw new Error('red'); });\n");
      testFiles.push(`tests/tasks/${taskId}/${name}`);
    }
    for (const [rel, content] of Object.entries(v.stray || {})) { fs.mkdirSync(path.dirname(rel), { recursive: true }); fs.writeFileSync(rel, content); }
    emitClaude({ summary: 'テスト用の指示書です', specFile: `docs/specs/${taskId}.md`, allowedFiles: v.allowedFiles || ['src/greet.js'], testFiles, decisions: v.decisions || [], notes: '' });
  }
  if (stage === 'review') {
    const v = pick(sc.review?.[taskId] || sc.review?.default, idx, { verdict: 'APPROVED' });
    const checklist = Object.fromEntries(CHECK_KEYS.map((k) => [k, { ok: !(v.checklistFail || []).includes(k), note: 'fake' }]));
    emitClaude({ verdict: v.verdict, fault: v.fault || (v.verdict === 'APPROVED' ? 'none' : 'implementation'), summary: v.summary || 'テスト用の検収です', checklist, findings: v.findings || [], prNotes: v.prNotes || '' });
  }
  if (stage === 'brief') {
    const failure = (prompt.match(/## 差し戻しの理由（事実）\s+([\s\S]{0,240})/) || [, ''])[1].replace(/\s+/g, ' ');
    emitClaude({ rootCause: 'テスト用の根本原因', brief: `FAKE-BRIEF: ${failure}` });
  }
  if (stage === 'pr') {
    const v = sc.pr || {};
    emitClaude({ title: v.title || 'テスト用の変更を追加', overview: '概要です。', background: '背景です。', userValue: '価値です。', implementation: '- 変更です', decisions: '特筆する設計判断はありません', before: '前の状態', after: '後の状態', risks: v.risks || '影響は限定的です。', ceoQuestions: '特にありません', ceoSummaryKo: '테스트 요약입니다.' });
  }
  emitClaude(null, { error: `未知の段階: ${stage}`, code: 1 });
}

async function codex() {
  const cwd = arg('-C'); const last = arg('-o');
  const prompt = fs.readFileSync(0, 'utf8');
  const taskId = (prompt.match(/\[task: (H-\d+)\]/) || [])[1] || null;
  const stage = (prompt.match(/\[harness-stage: ([a-z0-9-]+)\]/) || [])[1] || 'unknown';
  const idx = counter(`codex:${taskId}`);
  const b = pick(sc.codex?.[taskId] || sc.codex?.default, idx, {});
  logCall({ stage, taskId, idx, cwd, effort: arg('--effort'), sandbox: arg('-s'), model: arg('-m'), prompt: prompt.slice(0, 6000) });
  const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
  out({ type: 'thread.started', thread_id: 'fake' }); out({ type: 'turn.started' });
  for (const [rel, content] of Object.entries(b.writes || {})) { const abs = path.join(cwd, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, content); }
  for (const rel of b.deletes || []) fs.rmSync(path.join(cwd, rel), { force: true });
  if (b.commit) { spawnSync('git', ['add', '-A'], { cwd }); spawnSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@example.invalid', 'commit', '-qm', 'codex commit'], { cwd }); }
  if (b.switchBranch) spawnSync('git', ['checkout', '-q', '-b', b.switchBranch], { cwd });
  if (b.createStop) fs.writeFileSync(b.createStop, 'stop');
  if (b.grandchildPidFile) { const gc = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); fs.writeFileSync(b.grandchildPidFile, String(gc.pid)); }
  if (b.selfPidFile) fs.writeFileSync(b.selfPidFile, String(process.pid));
  if (b.killParent) process.kill(process.ppid, 'SIGKILL');
  if (b.hang) await sleep(3600e3);
  if (b.sleepMs) await sleep(b.sleepMs);
  if (b.exitCode) { process.stderr.write('fake codex failure\n'); process.exit(b.exitCode); }
  const report = { summary: b.summary || 'テスト用の実装です。', files_changed: Object.keys(b.writes || {}), commands_run: [{ command: 'npm test', exit_code: 0, result: 'fake' }], deviations: [], open_questions: [], risks: [], not_verified: [] };
  fs.writeFileSync(last, b.badJson ? 'これは JSON ではありません' : JSON.stringify(report));
  out({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: JSON.stringify(report) } });
  out({ type: 'turn.completed', usage: { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 200, reasoning_output_tokens: 10 } });
}

function gh() {
  const verb = `${argv[0]} ${argv[1]}`;
  logCall({ verb, argv: argv.slice(0, 12) });
  if (verb === 'auth status') { if (sc.gh?.authed === false) { console.error('You are not logged into any GitHub hosts.'); process.exit(1); } process.exit(0); }
  if (verb === 'pr list') {
    const existing = sc.gh?.existing || [];
    const head = arg('--head');
    if (head && Array.isArray(existing)) {
      for (const pr of existing) {
        const n = typeof pr?.url === 'string' ? pr.url.match(/\/pull\/(\d+)$/)?.[1] : undefined;
        if (n) fs.writeFileSync(path.join(dir, `pr-${n}.head`), head);
      }
    }
    process.stdout.write(JSON.stringify(existing)); process.exit(0);
  }
  if (verb === 'pr create') {
    if (sc.gh?.createFails) { console.error('GraphQL: Resource not accessible by personal access token'); process.exit(1); }
    const n = counter('gh:pr') + 1;
    fs.writeFileSync(path.join(dir, `pr-${n}.head`), arg('--head'));
    process.stdout.write(`https://github.com/BuildCore1128/team-dev-workspace/pull/${n}\n`); process.exit(0);
  }
  if (verb === 'pr view') {
    const view = sc.gh?.view || { state: 'OPEN', mergedAt: null, url: argv[2] };
    let { headRefOid } = view;
    if (headRefOid === undefined) {
      const origin = process.env.FAKE_ORIGIN;
      const n = argv[2].match(/\/pull\/(\d+)$/)?.[1];
      const file = path.join(dir, `pr-${n}.head`);
      headRefOid = null;
      if (origin && n && fs.existsSync(file)) {
        const branch = fs.readFileSync(file, 'utf8');
        const r = spawnSync('git', ['rev-parse', '--verify', `refs/heads/${branch}`], { cwd: origin, encoding: 'utf8', windowsHide: true });
        if (r.status === 0) headRefOid = r.stdout.trim();
      }
    }
    process.stdout.write(JSON.stringify({ ...view, headRefOid })); process.exit(0);
  }
  console.error(`未許可の gh 操作: ${verb}`); process.exit(2);
}

if (tool === 'claude') claude();
else if (tool === 'codex') await codex();
else if (tool === 'gh') gh();
else { console.error(`未知のツール: ${tool}`); process.exit(96); }
