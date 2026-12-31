// 実機の小さなサイクル。本物の claude -p と codex exec で、隔離した小さなリポジトリのタスク 1〜2 件を、企画 → PR 手前まで通す。
//   node pm-tools/harness/selftest/live-smoke.mjs [--tasks 1|2] [--keep]
// - 本物のプロダクトのリポジトリ・本物の GitHub には一切触れない（一時ディレクトリ + ローカルの bare リポジトリ + 偽の gh）。
// - 費用: Claude は --max-budget-usd の上限つき、Codex は effort を low にする。台帳に実測値が残る。
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../lib/config.mjs';
import { Store } from '../lib/store.mjs';
import { tick } from '../lib/tick.mjs';
import { buildReport } from '../lib/report.mjs';
import { addManualTask } from '../lib/stages.mjs';
import { makeCtx } from '../lib/tick.mjs';
import { git, makeWorld, proposal, happyScenario, FAKE_AGENT, GREET_WRONG } from './fixture.mjs';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const nTasks = Number(args[args.indexOf('--tasks') + 1]) === 2 ? 2 : 1;
const keep = args.includes('--keep');
// --fault: 1 件目の「最初の実装」だけを、わざと間違えた偽の Codex にする（pm-tools/harness/selftest/codex-fault-wrapper.mjs）。
// 指示書・テスト・修正指示・直す実装・検収は、すべて本物。「失敗 → 差し戻し → 修正 → 合格」を実機で確かめる。
const fault = args.includes('--fault');
const WRAPPER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'codex-fault-wrapper.mjs');

// 隔離リポジトリ: 偽エージェントの設定は使わず、claude / codex は本物。gh だけは偽（GitHub に触れない）。
const world = makeWorld({ scenario: happyScenario({ gh: { authed: false } }) });
if (fault) {
  const dir = path.join(world.root, 'fault');
  fs.mkdirSync(dir, { recursive: true });
  const scFile = path.join(dir, 'scenario.json');
  fs.writeFileSync(scFile, JSON.stringify({ codex: { 'H-0001': [{ writes: { 'src/greet.js': GREET_WRONG } }] } }));
  Object.assign(process.env, { WRAP_COUNTER: path.join(dir, 'counter.txt'), WRAP_FAULT_SCENARIO: scFile, WRAP_FAULT_CALLS: '1' });
}
const real = loadConfig({
  ...world.overrides,
  claudeCmd: null, codexCmd: fault ? { cmd: process.execPath, args: [WRAPPER] } : null,
  ghCmd: { cmd: process.execPath, args: [FAKE_AGENT, 'gh'] },
  // 実機では、小さく・速く・安く
  effort: { plan: 'low', spec: 'medium', review: 'medium', brief: 'low', codexBySize: { S: 'low', M: 'low', L: 'low' } },
  limits: { claudeUsdPerDay: 4, claudeUsdPerCall: 1, claudeUsdPerSpecCall: 1.5, codexCallsPerDay: 6, maxTasksStartedPerDay: 2, maxRevisions: 2 },
  timeoutsMin: { plan: 5, spec: 10, implement: 15, review: 6, brief: 5, pr: 5, unitTests: 3, e2e: 3, stall: 8 },
  gates: { unit: ['--test'], e2e: null, e2eExtraGlob: 'tests/e2e/tasks/{{id}}.e2e.mjs' },
});
const store = new Store(real);
console.log(`隔離リポジトリ: ${world.repo}\n状態: ${world.stateDir}\n`);

try {
  // 企画は AI（本物）に任せたいが、隔離リポジトリが小さすぎて有益な提案が出にくい。そこで 1 件目は手で入れ、AI の企画は別途 plan で確認する。
  const state = store.load();
  const ctx = makeCtx(real, store, state);
  addManualTask(ctx, proposal({
    title: '丁寧なあいさつの切り替えを追加', slug: 'polite-greeting', touches: ['src/greet.js'],
    userStory: '利用者として、改まった場面では丁寧なあいさつを返してほしい',
    problem: 'greet(name) は常に "Hello, <name>" を返し、場面に合わせられない',
    valueHypothesis: 'greet(name, { polite: true }) で "Good day, <name>" を返せるようにする。省略時は従来どおり',
  }));
  if (nTasks === 2) {
    addManualTask(ctx, proposal({
      title: '叫び声の前後の空白を取り除く', slug: 'shout-trim', priority: 40, touches: ['src/shout.js'],
      userStory: '利用者として、前後に空白のある文字列でも、きれいに大文字化してほしい',
      problem: 'shout("  hi ") が "  HI !" のように空白を残す',
      valueHypothesis: 'shout(text) は text の前後の空白を取り除いてから大文字にして、末尾に ! を付ける。例: shout("  hi ") は "HI!"',
    }));
  }
  const t0 = Date.now();
  const summary = await tick(real, store, { maxSteps: 40 });
  console.log(`tick: ${summary.status}、${Math.round((Date.now() - t0) / 1000)} 秒、${summary.actions.length} ステップ`);
  for (const a of summary.actions) console.log(`  ${a.kind}${a.task ? ` ${a.task}` : ''} → ${a.stage || ''} ${a.outcome ? `[${a.outcome}] ` : ''}${a.error ? a.error.slice(0, 160) : ''} (${Math.round((a.ms || 0) / 1000)}s)`);
  const st = store.load();
  console.log('\n--- タスクの最終状態');
  for (const t of Object.values(st.tasks)) {
    console.log(`${t.id} ${t.title}: ${t.stage}${t.blocked ? ` (${t.blocked.kind}: ${t.blocked.reason.slice(0, 240)})` : ''} / 修正 ${t.revisions.length} 回 / ゲート ${t.gate?.passed ? '合格' : t.gate ? '不合格' : '—'} / 検収 ${t.review?.final?.verdict || '—'}`);
    for (const r of t.revisions) console.log(`   差し戻し ${r.n} [${r.source}]: ${(r.rootCause || r.failure).replace(/\s+/g, ' ').slice(0, 220)}`);
    if (t.worktree && fs.existsSync(t.worktree)) {
      const d = git(t.worktree, 'diff', '--stat', t.baseSha).trim();
      console.log(`   変更: ${d.split('\n').join(' | ')}`);
    }
  }
  const u = store.usageToday();
  console.log(`\n--- 実測の利用量: Claude ${u.claudeCalls} 回 ${u.claudeUsd} USD、Codex ${u.codexCalls} 回 ${u.codexEffectiveTokens} トークン、失敗 ${u.failedCalls} 回`);
  const rows = store.ledgerRows();
  for (const r of rows) console.log(`   ${r.tool} ${r.label || r.stage} ${r.ok ? 'ok' : `NG(${r.error})`} ${r.costUsd ? `$${r.costUsd}` : ''} ${r.effectiveTokens ? `${r.effectiveTokens}tok` : ''} ${Math.round((r.durationMs || 0) / 1000)}s`);
  if (fault) {
    // 期待: 1 件目は 1 回差し戻され（ゲートの失敗）、本物の Claude が修正指示を書き、本物の Codex が直し、合格して検収まで進む
    const t = st.tasks['H-0001'];
    const checks = [
      ['差し戻しが 1 回以上ある', (t?.revisions.length ?? 0) >= 1],
      ['最初の差し戻しの原因はゲート', t?.revisions[0]?.source === 'gate'],
      ['本物の Claude が修正指示と根本原因を書いた', Boolean(t?.revisions[0]?.brief) && Boolean(t?.revisions[0]?.rootCause)],
      ['修正は完了している', t?.revisions[0]?.done === true],
      ['最終的にゲート合格', t?.gate?.passed === true],
      ['最終的に検収 APPROVED', t?.review?.final?.verdict === 'APPROVED'],
      ['PR 手前まで進んだ（PR_PENDING か PR_OPEN）', ['PR_PENDING', 'PR_OPEN'].includes(t?.stage)],
    ];
    console.log('\n--- 失敗からの回復（--fault）');
    for (const [name, ok] of checks) console.log(`${ok ? 'OK  ' : 'NG  '} ${name}`);
    if (t?.revisions[0]) console.log(`   本物の Claude の修正指示（先頭 300 字）: ${String(t.revisions[0].brief).replace(/\s+/g, ' ').slice(0, 300)}`);
    process.exitCode = checks.every(([, ok]) => ok) ? 0 : 1;
  }
  fs.writeFileSync(path.join(world.root, 'report.md'), buildReport(real, store, st));
  console.log(`\n報告書（韓国語）: ${path.join(world.root, 'report.md')}`);
  console.log(`PR 文: ${store.prsDir}`);
} finally {
  if (!keep) world.cleanup(); else console.log(`\n--keep: ${world.root} を残しました`);
}
