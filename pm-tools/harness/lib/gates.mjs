// 決定的な検収ゲート。AI の報告は一切使わず、実際の差分とテスト結果だけで判定する。
import fs from 'node:fs';
import path from 'node:path';
import * as G from './git.mjs';
import { runChild } from './proc.mjs';
import { ensureDir, findLeaks, fillTemplate, globToRegExp, matchesAny, toPosix } from './util.mjs';

/** AI や子プロセスに渡さない環境変数（秘密情報）を取り除いた環境。ゲートで実行するコードに鍵を見せない。 */
export function cleanEnv(base = process.env) {
  const env = {};
  for (const [k, v] of Object.entries(base)) {
    if (/(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH)/i.test(k)) continue;
    // 入れ子の `node --test` は、親のテストランナーの文脈（NODE_TEST_CONTEXT）を引き継ぐと、
    // テストを 1 件も実行しないまま終了コード 0 を返す（実測）。ゲートが「0 件で成功」と誤判定しないよう必ず取り除く。
    if (k === 'NODE_TEST_CONTEXT') continue;
    env[k] = v;
  }
  env.CI = '1';
  return env;
}

export function implementationScope(cfg, task) {
  const own = (task.allowedFiles || []).filter((g) => typeof g === 'string');
  return [...own, 'tests/unit/**'];
}

/** 提案の `touches`（触るファイル）が、AI に許した範囲に収まっているかを検査する。収まらないものを返す。 */
export function proposalScopeProblems(cfg, touches) {
  const allowed = [...cfg.allowedRoots, ...cfg.optionalAllowedGlobs];
  const problems = [];
  for (const t of touches || []) {
    const f = toPosix(t);
    if (!f || f.includes('..') || path.isAbsolute(f) || /^[A-Za-z]:/.test(f)) { problems.push(`${t}（パスが不正）`); continue; }
    if (!matchesAny(f, allowed)) problems.push(`${t}（AI が編集してよい範囲の外）`);
  }
  return problems;
}

/** 変更ファイルの一覧を、許可範囲・PM 所有・種類（シンボリックリンク）で検査する。 */
export function checkScope(cfg, task, dir, changed) {
  const scope = implementationScope(cfg, task);
  const violations = [];
  for (const { file, status } of changed) {
    const abs = path.join(dir, file);
    let st = null; try { st = fs.lstatSync(abs); } catch { /* 削除済み */ }
    if (st && st.isSymbolicLink()) { violations.push({ file, status, reason: 'シンボリックリンクは禁止' }); continue; }
    if (G.isPmOwned(cfg, file)) { violations.push({ file, status, reason: 'PM 所有のファイル（編集・削除・追加が禁止）' }); continue; }
    if (!matchesAny(file, scope)) { violations.push({ file, status, reason: `許可範囲の外（許可: ${scope.join(', ')}）` }); continue; }
    if (/(^|\/)\.git(\/|$)/.test(file)) violations.push({ file, status, reason: '.git の中は禁止' });
  }
  return violations;
}

export function isUiChange(cfg, task, changed) {
  return Boolean(task.ui) || changed.some(({ file }) => matchesAny(file, cfg.gates.uiGlobs));
}

/** 範囲外の変更を、基準の状態に戻す。作業ツリーの外には触れない。 */
export function revertViolations(dir, sinceSha, violations) {
  const reverted = [];
  const root = path.resolve(dir);
  for (const v of violations) {
    const abs = path.resolve(dir, v.file);
    if (!abs.startsWith(root + path.sep)) continue; // 作業ツリーの外は絶対に触らない
    const tracked = G.git(dir, ['cat-file', '-e', `${sinceSha}:${v.file}`], { allowFail: true }).code === 0;
    if (tracked) {
      G.git(dir, ['checkout', sinceSha, '--', v.file], { allowFail: true });
    } else {
      try { fs.rmSync(abs, { force: true }); } catch { /* 無ければ良い */ }
    }
    reverted.push(v.file);
  }
  return reverted;
}

/** 追加された行に、禁止パターン・秘密情報・個人情報が無いか。 */
export function scanAddedLines(cfg, added) {
  const problems = [];
  const rules = cfg.contentRules.map((r) => ({ ...r, re: new RegExp(r.re) }));
  for (const [file, lines] of added.files) {
    const text = lines.join('\n');
    for (const hit of findLeaks(text)) problems.push({ kind: 'leak', file, name: hit.name, detail: hit.sample });
    for (const rule of rules) {
      if (!matchesAny(file, rule.files)) continue;
      const idx = lines.findIndex((l) => rule.re.test(l));
      if (idx >= 0) problems.push({ kind: 'rule', file, name: rule.name, detail: lines[idx].trim().slice(0, 120) });
    }
  }
  for (const file of added.binary) problems.push({ kind: 'binary', file, name: 'バイナリファイルの追加', detail: '' });
  return problems;
}

export function parseNodeTest(out) {
  const g = (k) => { const m = out.match(new RegExp(`^ℹ ${k} (\\d+)`, 'm')); return m ? Number(m[1]) : null; };
  const failing = [...new Set([...out.matchAll(/^\s*✖ (.+?) \(/gm)].map((m) => m[1]))].slice(0, 12);
  return { total: g('tests'), pass: g('pass'), fail: g('fail'), failing };
}

export function parseE2e(out) {
  const m = out.match(/^e2e: (\d+) scenarios, (\d+) passed, (\d+) failed/m);
  const failing = [...new Set([...out.matchAll(/^\s+FAIL (.+)$/gm)].map((x) => x[1]))].slice(0, 12);
  const passedNames = [...out.matchAll(/^[ \t]+ok[ \t]+(\S[^\r\n]*)/gm)].map((x) => x[1].trim());
  return { scenarios: m ? Number(m[1]) : null, passed: m ? Number(m[2]) : null, failed: m ? Number(m[3]) : null, failing, passedNames };
}

export function tail(text, maxChars = 2500) {
  const t = String(text || '').replace(/\u001b\[[0-9;]*m/g, '');
  return t.length <= maxChars ? t : `…${t.slice(-maxChars)}`;
}

async function runNode(cfg, dir, args, { timeoutMin, outBase, shouldStop }) {
  ensureDir(path.dirname(outBase));
  const r = await runChild({
    cmd: process.execPath, args, cwd: dir, env: cleanEnv(), timeoutMs: timeoutMin * 60000,
    stdoutFile: `${outBase}.out.txt`, stderrFile: `${outBase}.err.txt`, shouldStop, pollMs: 1000,
  });
  const out = `${fs.readFileSync(r.stdoutFile, 'utf8')}\n${fs.readFileSync(r.stderrFile, 'utf8')}`;
  return { ...r, out };
}

/** 指定したテストファイルだけを実行する（赤確認用）。 */
export async function runTestFiles(cfg, dir, files, outBase, shouldStop) {
  const r = await runNode(cfg, dir, ['--test', '--test-reporter=spec', ...files], { timeoutMin: cfg.timeoutsMin.unitTests, outBase, shouldStop });
  return { code: r.code, timedOut: r.timedOut, out: r.out, ...parseNodeTest(r.out) };
}

/** ユニットテスト。`node --test`。 */
export async function runUnit(cfg, dir, runDir, shouldStop) {
  const r = await runNode(cfg, dir, [...cfg.gates.unit, '--test-reporter=spec'], { timeoutMin: cfg.timeoutsMin.unitTests, outBase: path.join(runDir, 'gate-unit'), shouldStop });
  const parsed = parseNodeTest(r.out);
  const ok = r.code === 0 && parsed.fail === 0 && (parsed.total ?? 0) > 0;
  return { name: 'unit', ok, timedOut: r.timedOut, code: r.code, ...parsed, excerpt: ok ? '' : tail(r.out) };
}

/** ブラウザでの e2e。基本の e2e に加え、タスク固有の e2e があれば実行する。 */
export async function runE2e(cfg, task, dir, runDir, shouldStop, { ui = false } = {}) {
  const result = { name: 'e2e', required: ui };
  if (!cfg.gates.e2e) {
    if (ui) return { ...result, ok: false, unavailable: true, skipped: true, reason: 'UI を変更するタスクですが、e2e を実行しない設定です（検収できません）' };
    return { ...result, ok: true, skipped: true, reason: null };
  }
  const baseFile = cfg.gates.e2e[0];
  if (!baseFile || !fs.existsSync(path.join(dir, baseFile))) {
    return { ...result, ok: false, unavailable: true, reason: `e2e のファイルがありません: ${baseFile ?? '（未指定）'}` };
  }
  const entries = [{ label: 'base', args: cfg.gates.e2e }];
  const extraRel = fillTemplate(cfg.gates.e2eExtraGlob, { id: task.id });
  if (fs.existsSync(path.join(dir, extraRel))) entries.push({ label: 'task', args: [extraRel] });
  const results = [];
  for (const e of entries) {
    const r = await runNode(cfg, dir, e.args, { timeoutMin: cfg.timeoutsMin.e2e, outBase: path.join(runDir, `gate-e2e-${e.label}`), shouldStop });
    const parsed = parseE2e(r.out);
    const unavailable = /No Chrome\/Edge found|browser exited early|timed out waiting for the browser/i.test(r.out)
      || (r.code !== 0 && parsed.scenarios === null);
    results.push({ label: e.label, code: r.code, timedOut: r.timedOut, unavailable, ...parsed, excerpt: r.code === 0 ? '' : tail(r.out) });
  }
  const [base] = results;
  const unavailable = results.some((x) => x.unavailable);
  const failing = results.flatMap((x) => x.failing);
  const minScenarios = cfg.gates.e2eMinScenarios;
  const missingNames = cfg.gates.e2eRequiredScenarios.filter((name) => !base.passedNames.includes(name)).slice(0, 5);
  let reason = null;
  if (unavailable) reason = 'ブラウザを起動できないか、e2e が途中で終了したため、検収できません';
  else if (base.scenarios !== null && base.scenarios < minScenarios) reason = `基本の e2e のシナリオ数が下限を下回っています（${base.scenarios} < ${minScenarios}）`;
  else if (results.some((x) => x.scenarios === 0)) reason = 'e2e のシナリオが 0 件です';
  else if (missingNames.length) reason = `基本の e2e で成功した必須シナリオが不足しています: ${missingNames.join(' | ')}`;
  else if (results.some((x) => x.scenarios === null)) reason = 'e2e の最終集計がありません';
  else if (results.some((x) => x.code !== 0 || x.failed !== 0)) reason = failing.length ? `e2e で失敗したシナリオがあります: ${failing.join(' | ')}` : 'e2e が正常に完了しませんでした';
  return { ...result, ok: reason === null, unavailable, reason, results, scenarios: results.reduce((n, x) => n + (x.scenarios || 0), 0), failing };
}

/** ゲート全体。順序: 範囲 → 内容 → ユニット → e2e。範囲違反は戻してから失敗にする。 */
export async function runGates(cfg, task, { dir, runDir, shouldStop = () => false, skipSlow = false }) {
  const checks = [];
  const result = { passed: false, at: new Date().toISOString(), checks, changed: [], diffBytes: 0, violations: [], reverted: [], leaks: [], unit: null, e2e: null, unavailable: false };

  const branchNow = G.currentBranch(dir);
  const headNow = G.head(dir);
  if (branchNow !== task.branch) {
    G.git(dir, ['checkout', '-f', task.branch], { allowFail: true });
    checks.push({ name: 'git-state', ok: false, detail: `開発者がブランチを切り替えました（${branchNow}）。禁止のため戻しました` });
  } else if (headNow !== task.specSha) {
    G.git(dir, ['reset', '--mixed', task.specSha]);
    checks.push({ name: 'git-state', ok: false, detail: `開発者が commit しました（${headNow.slice(0, 8)}）。commit は禁止のため、変更だけ残して戻しました` });
  } else checks.push({ name: 'git-state', ok: true });

  const changed = G.changedFiles(dir, task.specSha);
  result.changed = changed;
  if (!changed.length) {
    checks.push({ name: 'has-changes', ok: false, detail: '変更がありません' });
    return finish(result);
  }
  checks.push({ name: 'has-changes', ok: true, detail: `${changed.length} ファイル` });

  const violations = checkScope(cfg, task, dir, changed);
  if (violations.length) {
    result.violations = violations;
    result.reverted = revertViolations(dir, task.specSha, violations);
    checks.push({ name: 'scope', ok: false, detail: `範囲外の変更 ${violations.length} 件を元に戻しました: ${violations.map((v) => `${v.file}（${v.reason}）`).join(' / ').slice(0, 600)}` });
  } else checks.push({ name: 'scope', ok: true });

  const after = G.changedFiles(dir, task.specSha);
  result.changed = after;
  if (after.length > cfg.limits.maxChangedFiles) checks.push({ name: 'size', ok: false, detail: `変更ファイル数が多すぎます（${after.length} > ${cfg.limits.maxChangedFiles}）` });
  const diff = G.unifiedDiff(dir, task.specSha, 50 * 1024 * 1024);
  result.diffBytes = diff.bytes;
  if (diff.bytes > cfg.limits.maxDiffKb * 1024) checks.push({ name: 'size', ok: false, detail: `差分が大きすぎます（${Math.round(diff.bytes / 1024)}KB > ${cfg.limits.maxDiffKb}KB）。小さく分けてください` });
  else if (after.length <= cfg.limits.maxChangedFiles) checks.push({ name: 'size', ok: true, detail: `${after.length} ファイル、${Math.round(diff.bytes / 1024)}KB` });

  const added = G.addedLines(dir, task.specSha);
  const problems = scanAddedLines(cfg, added);
  result.leaks = problems;
  if (problems.length) checks.push({ name: 'content', ok: false, detail: problems.map((p) => `${p.file}: ${p.name}${p.detail ? `（${p.detail}）` : ''}`).join(' / ').slice(0, 800) });
  else checks.push({ name: 'content', ok: true });

  const fast = checks.every((c) => c.ok);
  if (!fast || skipSlow) { if (!fast) checks.push({ name: 'tests-skipped', ok: true, detail: '範囲・内容の違反があるため、テストは実行していません' }); return finish(result); }

  result.unit = await runUnit(cfg, dir, runDir, shouldStop);
  checks.push({ name: 'unit', ok: result.unit.ok, detail: result.unit.ok ? `${result.unit.pass}/${result.unit.total} 件成功` : `失敗 ${result.unit.fail ?? '?'} 件: ${(result.unit.failing || []).join(' | ')}${result.unit.timedOut ? '（タイムアウト）' : ''}` });
  if (!result.unit.ok) return finish(result);

  const ui = isUiChange(cfg, task, after);
  result.e2e = await runE2e(cfg, task, dir, runDir, shouldStop, { ui });
  result.unavailable = Boolean(result.e2e.unavailable);
  checks.push({ name: 'e2e', ok: result.e2e.ok, detail: result.e2e.reason ?? (result.e2e.skipped && !ui ? '実行しない設定' : `${result.e2e.scenarios} シナリオ成功`) });
  return finish(result);
}

function finish(result) {
  result.passed = result.checks.every((c) => c.ok);
  return result;
}

export function gateFailureText(gate) {
  const lines = [];
  for (const c of gate.checks) if (!c.ok) lines.push(`- ${c.name}: ${c.detail}`);
  if (gate.unit && !gate.unit.ok && gate.unit.excerpt) lines.push('', '【ユニットテストの出力（末尾）】', '```', gate.unit.excerpt, '```');
  if (gate.e2e && !gate.e2e.ok && gate.e2e.results) {
    for (const r of gate.e2e.results) if (r.excerpt) lines.push('', `【e2e（${r.label}）の出力（末尾）】`, '```', r.excerpt, '```');
  }
  return lines.join('\n');
}

export { globToRegExp };
