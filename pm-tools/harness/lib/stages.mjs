// 各段階の実行。1 つの関数 = 1 つの段階。状態は呼び出し前後で必ず保存し、途中で落ちても再実行できるように作る。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as G from './git.mjs';
import { agentEnv, runClaude, runCodex, writeSchemaFile } from './agents.mjs';
import { baseFileSet, bullets, loadPrompt, occupiedFiles, planContext } from './context.mjs';
import { gateFailureText, proposalScopeProblems, revertViolations, runGates, runTestFiles, tail } from './gates.mjs';
import { block, bump, newTask, transition } from './machine.mjs';
import * as S from './schemas.mjs';
import { HarnessError, fillTemplate, isInside, longPath, matchesAny, nowIso, sha256, toPosix } from './util.mjs';

const SIZE_ORDER = { S: 1, M: 2, L: 3 };
const slugOk = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/;
const normTitle = (s) => String(s).normalize('NFKC').toLowerCase().replace(/\s+/g, '');
const overlaps = (a, b) => matchesAny(a, [b]) || matchesAny(b, [a]);

// ------------------------------------------------------------------ 企画

/** 企画の機械的な検証。通らない提案は採用しない。理由の一覧を返す。 */
export function validateProposal(cfg, p, { baseFiles, tasks, occupied }) {
  const why = [];
  const need = (cond, msg) => { if (!cond) why.push(msg); };
  const text = (v, min = 4) => typeof v === 'string' && v.trim().length >= min;
  need(text(p.title) && p.title.length <= 80, 'title が空、または 80 文字を超えています');
  need(typeof p.slug === 'string' && slugOk.test(p.slug), 'slug は英小文字・数字・ハイフンの 3〜32 文字');
  need(S.KINDS.includes(p.kind), `kind が不正です: ${p.kind}`);
  need(SIZE_ORDER[p.size] && SIZE_ORDER[p.size] <= SIZE_ORDER[cfg.limits.maxProposalSize], `size ${p.size} は上限 ${cfg.limits.maxProposalSize} を超えています`);
  need(Number.isInteger(p.priority) && p.priority >= 1 && p.priority <= 100, 'priority は 1〜100 の整数');
  for (const k of ['persona', 'userStory', 'problem', 'valueHypothesis', 'whyNow', 'titleKo', 'whyKo', 'effectKo']) need(text(p[k]), `${k} が空です`);
  need(Array.isArray(p.touches) && p.touches.length > 0, 'touches が空です');
  if (Array.isArray(p.touches) && p.touches.length && !p.touches.some((t) => !toPosix(t).startsWith('tests/'))) {
    // 指示書の段階は「allowedFiles に実装ファイルがあること」を要求する（赤→緑になるテストが書けないため）。同じ基準を企画の段階でも適用し、通らない企画で AI を呼ばない
    why.push('touches に実装ファイル（src/・index.html・styles.css など）がありません。テストだけの変更は企画にできません（今の振る舞いを固定するだけのテストは、実装前に失敗せず、赤→緑の受け入れテストにならないため）');
  }
  if (Array.isArray(p.touches)) {
    why.push(...proposalScopeProblems(cfg, p.touches));
    for (const t of p.touches) {
      const f = toPosix(t);
      if (f.startsWith('src/') && !baseFiles.has(f)) why.push(`${t}（新しい src ファイルは追加できません）`);
      if (occupied.some((o) => overlaps(f, o))) why.push(`${t}（実装中・PR 中のタスクと同じファイルを触ります）`);
      if ((cfg.reservedGlobs || []).some((o) => overlaps(f, o))) why.push(`${t}（別の担当が作業中のため、このファイルは触れません）`);
    }
  }
  const nt = normTitle(p.title || '');
  for (const t of tasks) {
    if (normTitle(t.title) === nt || t.slug === p.slug) why.push(`${t.id}「${t.title}」と重複しています`);
  }
  return why;
}

export async function planStage(ctx) {
  const { cfg, store, state } = ctx;
  const maxProposals = cfg.limits.maxProposalsPerPlan;
  const values = planContext(cfg, state, maxProposals);
  const prompt = fillTemplate(loadPrompt('plan'), values);
  const res = await runClaude(ctx, {
    stage: 'plan', label: `plan-${state.seq + 1}-${Date.now()}`, cwd: store.runDir(null), prompt, tools: '', schema: S.PLAN_SCHEMA,
    effort: cfg.effort.plan, timeoutMin: cfg.timeoutsMin.plan,
  });
  state.lastPlanAt = nowIso();
  state.planRequested = false;
  const baseFiles = baseFileSet(cfg);
  const accepted = []; const rejected = [];
  const proposals = [...(res.data?.proposals || [])].sort((a, b) => (b.priority || 0) - (a.priority || 0));
  for (const p of proposals) {
    if (accepted.length >= maxProposals) break;
    const why = validateProposal(cfg, p, { baseFiles, tasks: Object.values(state.tasks), occupied: occupiedFiles(state) });
    if (why.length) { rejected.push({ title: p.title, why }); continue; }
    const task = newTask({
      id: store.nextTaskId(state), title: p.title.trim(), slug: p.slug, kind: p.kind, size: p.size, priority: p.priority,
      source: 'plan', proposal: p, ui: p.ui,
    });
    state.tasks[task.id] = task;
    accepted.push(task.id);
  }
  store.event('plan', { analysis: res.data?.analysis, accepted, rejected });
  store.save(state);
  return { accepted, rejected };
}

/** 手で入れた企画（CLI）。planStage と同じ検証を通す。 */
export function addManualTask(ctx, p) {
  const { cfg, store, state } = ctx;
  const why = validateProposal(cfg, p, { baseFiles: baseFileSet(cfg), tasks: Object.values(state.tasks), occupied: occupiedFiles(state) });
  if (why.length) throw new HarnessError('spec-invalid', `企画が検証を通りません:\n- ${why.join('\n- ')}`);
  const task = newTask({ id: store.nextTaskId(state), title: p.title.trim(), slug: p.slug, kind: p.kind, size: p.size, priority: p.priority, source: 'manual', proposal: p, ui: p.ui });
  state.tasks[task.id] = task;
  store.save(state);
  return task;
}

// ------------------------------------------------------------------ 指示書

export const specPatterns = (task) => [
  `docs/specs/${task.id}.md`, `tests/tasks/${task.id}/**`, `tests/fixtures/tasks/${task.id}/**`, `tests/e2e/tasks/${task.id}.e2e.mjs`,
];

function nodeCheck(file) {
  const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8', timeout: 30000, windowsHide: true });
  return r.status === 0 ? null : (r.stderr || '').split('\n').slice(0, 3).join(' ').trim();
}

/** 指示書の出力を検査する。問題の一覧を返す（空なら合格）。 */
export function validateSpecOutput(cfg, task, dir, data) {
  const problems = [];
  const specRel = `docs/specs/${task.id}.md`;
  const specAbs = path.join(dir, specRel);
  if (!fs.existsSync(specAbs)) problems.push(`${specRel} がありません`);
  else {
    const text = fs.readFileSync(specAbs, 'utf8');
    for (const h of S.SPEC_HEADINGS) if (!new RegExp(`^#{2,3}\\s*.*${h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'm').test(text)) problems.push(`見出し「${h}」がありません`);
    if (text.length < 600) problems.push('指示書が短すぎます（600 文字未満）');
  }
  const tests = data?.testFiles || [];
  if (!tests.length) problems.push('testFiles が空です（受け入れテストが必要です）');
  const prefix = `tests/tasks/${task.id}/`;
  for (const t of tests) {
    const f = toPosix(t);
    if (!f.startsWith(prefix) || !/\.test\.(js|cjs|mjs)$/.test(f)) { problems.push(`${t}: tests/tasks/${task.id}/ の下の *.test.js にしてください`); continue; }
    const abs = path.join(dir, f);
    if (!fs.existsSync(abs)) { problems.push(`${t}: ファイルがありません`); continue; }
    const err = nodeCheck(abs);
    if (err) problems.push(`${t}: 構文エラー ${err}`);
  }
  const e2e = `tests/e2e/tasks/${task.id}.e2e.mjs`;
  if (fs.existsSync(path.join(dir, e2e))) { const err = nodeCheck(path.join(dir, e2e)); if (err) problems.push(`${e2e}: 構文エラー ${err}`); }
  const allowed = (data?.allowedFiles || []).map(toPosix);
  if (!allowed.length) problems.push('allowedFiles が空です');
  const scope = [...cfg.allowedRoots, ...cfg.optionalAllowedGlobs].filter((g) => g !== 'tests/unit/**');
  for (const a of allowed) {
    if (a.includes('..') || path.isAbsolute(a) || /^[A-Za-z]:/.test(a)) problems.push(`allowedFiles: ${a} は不正なパスです`);
    else if (!matchesAny(a, [...scope, 'tests/unit/**']) && !scope.some((g) => matchesAny(a, [g]))) problems.push(`allowedFiles: ${a} は AI に許した範囲の外です`);
    else if (a.startsWith('tests/') && !a.startsWith('tests/unit/')) problems.push(`allowedFiles: ${a} は PM 所有です`);
  }
  if (allowed.length && !allowed.some((a) => !a.startsWith('tests/'))) problems.push('allowedFiles に実装ファイル（src/ など）がありません');
  return problems;
}

export async function specStage(ctx, task) {
  const { cfg, store, state } = ctx;
  const attempt = (task.attempts.spec || 0) + 1;
  transition(task, 'SPECCING', `attempt ${attempt}`);
  store.save(state);
  const wt = G.ensureWorktree(cfg, task, G.baseRef(cfg));
  task.branch = wt.branch; task.worktree = wt.dir; task.baseSha = task.baseSha || wt.baseSha;
  G.resetTo(wt.dir, task.baseSha);
  store.save(state);

  const p = task.proposal;
  const prompt = fillTemplate(loadPrompt('spec'), {
    taskId: task.id, title: task.title, kind: task.kind, size: task.size, ui: task.ui ? 'はい' : 'いいえ',
    persona: p.persona, userStory: p.userStory, problem: p.problem, valueHypothesis: p.valueHypothesis, whyNow: p.whyNow,
    touches: (p.touches || []).join(', '), risks: p.risks || '（なし）',
    specHeadings: S.SPEC_HEADINGS.map((h) => `- ${h}`).join('\n'), allowedRoots: cfg.allowedRoots.join(', '),
  }) + (task.specFeedback ? `\n\n## 前回の出力の問題（今回は必ず直すこと）\n${task.specFeedback}\n` : '');

  const res = await runClaude(ctx, {
    stage: 'spec', taskId: task.id, label: `spec-${attempt}`, cwd: wt.dir, prompt, tools: 'Read,Write,Edit,Glob,Grep',
    mode: 'acceptEdits', schema: S.SPEC_SCHEMA, effort: cfg.effort.spec, maxUsd: cfg.limits.claudeUsdPerSpecCall, timeoutMin: cfg.timeoutsMin.spec,
  });

  // 書いてよい場所の外は、元に戻す
  const changed = G.changedFiles(wt.dir, task.baseSha);
  const allowedPaths = specPatterns(task);
  const stray = changed.filter((c) => !matchesAny(c.file, allowedPaths) || fs.lstatSync(path.join(wt.dir, c.file), { throwIfNoEntry: false })?.isSymbolicLink());
  const reverted = stray.length ? revertViolations(wt.dir, task.baseSha, stray.map((s) => ({ file: s.file }))) : [];

  const problems = validateSpecOutput(cfg, task, wt.dir, res.data);

  // 作業ディレクトリの「中」のファイルを読み書きできなかったなら、それは AI の出来ではなく環境の問題（実測: 8.3 短縮名のパスで起きた）。
  // 指示書の失敗として数えて再試行しても同じ結果になるだけなので、環境の問題として止め、理由に事実を残す。
  const envDenied = (res.denials || []).filter((d) => d?.tool_input?.file_path && isInside(wt.dir, d.tool_input.file_path));
  if (problems.length && envDenied.length) {
    const root = longPath(wt.dir); // 短縮名と長い名前を混ぜて比べると、相対パスが壊れる
    const shown = envDenied.slice(0, 4).map((d) => `${d.tool_name} ${toPosix(path.relative(root, longPath(d.tool_input.file_path)))}`).join(', ');
    store.event('spec-denied', { task: task.id, denied: envDenied.length, sample: shown, problems });
    block(task, 'environment', `Claude が作業ディレクトリの中のファイルを使えませんでした（権限拒否 ${envDenied.length} 件: ${shown}）。AI の出来ではないので、指示書の失敗回数には数えません`, 'BACKLOG');
    store.save(state);
    return { ok: false, problems, environment: true };
  }
  let red = null;
  if (!problems.length) {
    red = await runTestFiles(cfg, wt.dir, res.data.testFiles.map(toPosix), path.join(store.runDir(task.id), `red-${attempt}`), ctx.shouldStop);
    if (red.code === 0 && (red.total ?? 0) > 0) problems.push('受け入れテストが、実装前の状態で全件成功しています。新しい振る舞いを縛っていません（赤→緑になるテストが必要です）');
    else if (red.timedOut) problems.push('受け入れテストの実行がタイムアウトしました');
    else if ((red.total ?? 0) === 0 && red.code === 0) problems.push('受け入れテストが 1 件も実行されませんでした');
  }
  task.spec = { file: `docs/specs/${task.id}.md`, summary: res.data?.summary, testFiles: res.data?.testFiles || [], decisions: res.data?.decisions || [], notes: res.data?.notes || '', reverted, red: red ? { code: red.code, total: red.total, fail: red.fail } : null };
  if (problems.length) {
    task.specFeedback = problems.join('\n');
    const n = bump(task, 'spec');
    store.event('spec-invalid', { task: task.id, problems, reverted });
    if (n >= cfg.limits.maxAttemptsPerStage) block(task, 'spec-invalid', problems.join(' / '), 'BACKLOG');
    else transition(task, 'BACKLOG', `指示書の問題: ${problems.join(' / ').slice(0, 200)}`);
    store.save(state);
    return { ok: false, problems };
  }
  task.allowedFiles = (res.data.allowedFiles || []).map(toPosix);
  const commit = G.commitAll(wt.dir, `docs, test: ${task.title} の開発指示書と受け入れテスト`, `タスク: ${task.id}\n担当: PM/CTO（Claude）。実装は開発者（Codex）に依頼します。`);
  task.specSha = commit.sha;
  task.specFeedback = null;
  transition(task, 'SPEC_READY', '指示書と受け入れテストを commit');
  store.save(state);
  return { ok: true };
}

// ------------------------------------------------------------------ 実装・修正

function codexSchemaFile(ctx) {
  return writeSchemaFile(ctx.store.runDir(null), 'codex-report.schema.json', S.CODEX_REPORT_SCHEMA);
}

function summarizeCodex(res) {
  const r = res.report || {};
  return {
    at: nowIso(), summary: String(r.summary || '').slice(0, 1200), filesChanged: r.files_changed || [], commandsRun: (r.commands_run || []).slice(0, 12),
    deviations: r.deviations || [], openQuestions: r.open_questions || [], risks: r.risks || [], notVerified: r.not_verified || [],
    effectiveTokens: res.effectiveTokens, durationMs: res.durationMs,
  };
}

async function runImplementation(ctx, task, { label, extra }) {
  const { cfg } = ctx;
  const prompt = fillTemplate(loadPrompt('implement'), {
    stage: label, taskId: task.id, title: task.title, allowedFiles: bullets(task.allowedFiles), extra: extra || '',
  });
  const res = await runCodex(ctx, {
    stage: label, taskId: task.id, label, cwd: task.worktree, prompt, effort: cfg.effort.codexBySize[task.size] || 'high',
    schemaFile: codexSchemaFile(ctx), timeoutMin: cfg.timeoutsMin.implement,
  });
  task.codex = summarizeCodex(res);
}

export async function implementStage(ctx, task) {
  const { cfg, store, state } = ctx;
  transition(task, 'IMPLEMENTING', '開発者に実装を依頼');
  const wt = G.ensureWorktree(cfg, task, G.baseRef(cfg));
  task.worktree = wt.dir;
  G.resetTo(wt.dir, task.specSha);
  store.save(state);
  await runImplementation(ctx, task, { label: 'implement', extra: '' });
  transition(task, 'IMPLEMENTED', '開発者が実装を完了（検証前）');
  store.save(state);
}

export async function reviseStage(ctx, task) {
  const { cfg, store, state } = ctx;
  const rev = task.revisions[task.revisions.length - 1];
  if (!rev) throw new HarnessError('bad-transition', `${task.id}: 修正の記録がありません`);
  if (!rev.brief) {
    const prompt = fillTemplate(loadPrompt('brief'), {
      taskId: task.id, title: task.title, allowedFiles: task.allowedFiles.join(', '), attempt: rev.n, maxRevisions: cfg.limits.maxRevisions,
      failure: rev.failure, history: bullets(task.revisions.slice(0, -1).map((r) => `第 ${r.n} 回（${r.source}）: ${r.rootCause || r.failure.slice(0, 200)}`), '（初めての差し戻しです）'),
    });
    const res = await runClaude(ctx, {
      stage: 'brief', taskId: task.id, label: `brief-${rev.n}`, cwd: store.runDir(task.id), prompt, tools: '', schema: S.BRIEF_SCHEMA,
      effort: cfg.effort.brief, timeoutMin: cfg.timeoutsMin.brief,
    });
    rev.brief = res.data.brief; rev.rootCause = res.data.rootCause;
    store.save(state);
  }
  transition(task, 'REVISING', `第 ${rev.n} 回の修正`);
  const wt = G.ensureWorktree(cfg, task, G.baseRef(cfg));
  task.worktree = wt.dir;
  store.save(state);
  const extra = `## 今回の修正指示（PM から。第 ${rev.n} 回）\n\n前回までの変更は作業ツリーに残っています。差分を確認し、次の指示に従って直してください。\n\n${rev.brief}`;
  await runImplementation(ctx, task, { label: `revise-${rev.n}`, extra });
  rev.done = true;
  if (rev.diffHash && diffHash(task) === rev.diffHash) {
    // 差分が 1 文字も変わっていない: 検証しても同じ結果になる。再試行を使い切る前に止めて、人（PM）が見る
    block(task, 'agent-output', `第 ${rev.n} 回の修正指示に対して、開発者が何も変更しませんでした（差分が同一）。指示書・テストが実装不能な可能性があります`, 'REVISION_REQUIRED');
    store.save(state);
    return;
  }
  transition(task, 'IMPLEMENTED', `第 ${rev.n} 回の修正を完了（検証前）`);
  store.save(state);
}

// ------------------------------------------------------------------ 検証・検収

function compactGate(gate) {
  return {
    passed: gate.passed, at: gate.at, checks: gate.checks, changed: gate.changed.map((c) => c.file), diffBytes: gate.diffBytes, reverted: gate.reverted,
    unit: gate.unit ? { ok: gate.unit.ok, total: gate.unit.total, pass: gate.unit.pass, fail: gate.unit.fail } : null,
    e2e: gate.e2e ? { ok: gate.e2e.ok, scenarios: gate.e2e.scenarios ?? null, skipped: Boolean(gate.e2e.skipped), required: Boolean(gate.e2e.required), reason: gate.e2e.reason ?? null } : null,
  };
}

const diffHash = (task) => sha256(G.unifiedDiff(task.worktree, task.specSha, 64 * 1024 * 1024).text);

/**
 * 差し戻しに入る。repaired = true は、ゲートが範囲外の変更や commit を自分で元に戻した場合。
 * そのときの現在の差分は「失敗した差分」ではない（再検証すれば合格しうる）ので、「何も変えなかった」検出の基準にしない。
 */
export function enterRevision(ctx, task, source, text, { repaired = false } = {}) {
  const { cfg } = ctx;
  if (task.revisions.length >= cfg.limits.maxRevisions) {
    block(task, 'gate-failed', `再試行の上限（${cfg.limits.maxRevisions} 回）に達しました。最後の失敗（${source}）: ${text.replace(/\s+/g, ' ').slice(0, 300)}`, 'IMPLEMENTED');
    return 'blocked';
  }
  task.revisions.push({ n: task.revisions.length + 1, at: nowIso(), source, failure: text.slice(0, 6000), brief: null, rootCause: null, done: false, diffHash: repaired ? null : diffHash(task) });
  transition(task, 'REVISION_REQUIRED', `${source} で差し戻し（第 ${task.revisions.length} 回）`);
  return 'revision';
}

export async function gateStage(ctx, task) {
  const { cfg, store, state } = ctx;
  transition(task, 'GATING', '決定的なゲートを実行');
  store.save(state);
  const gate = await runGates(cfg, task, { dir: task.worktree, runDir: store.runDir(task.id), shouldStop: ctx.shouldStop });
  task.gate = compactGate(gate);
  task.gateFailure = null;
  if (gate.unavailable) {
    const reason = gate.e2e?.reason ?? 'ブラウザを起動できないため、検収できません';
    block(task, 'environment', `${reason}（開発者の責任ではないので、修正回数に数えません）`, 'IMPLEMENTED');
  } else if (gate.passed) {
    transition(task, 'REVIEWING', 'ゲート合格');
  } else {
    const text = gateFailureText(gate);
    task.gateFailure = text;
    const repaired = gate.reverted.length > 0 || gate.checks.some((c) => c.name === 'git-state' && !c.ok);
    enterRevision(ctx, task, 'gate', text, { repaired });
  }
  store.save(state);
  return gate;
}

/** レビュー結果を、コードで一貫させる。ゲート未合格なら APPROVED にできない。矛盾した APPROVED は差し戻しに直す。 */
export function enforceVerdict(task, review) {
  const out = { ...review, notes: [] };
  const items = Object.entries(review.checklist || {});
  const failedItems = items.filter(([, v]) => !v.ok).map(([k]) => k);
  const heavy = (review.findings || []).filter((f) => f.severity === 'blocker' || f.severity === 'major');
  if (out.verdict === 'APPROVED') {
    if (!task.gate?.passed) { out.verdict = 'REVISION_REQUIRED'; out.notes.push('ゲートが合格していないため、APPROVED にできません'); }
    else if (failedItems.length || heavy.length) {
      out.verdict = 'REVISION_REQUIRED';
      out.notes.push(`APPROVED と書かれていましたが、未達の観点（${failedItems.join(', ') || 'なし'}）または重大な指摘（${heavy.length} 件）があるため、差し戻しに直しました`);
    }
  }
  if (out.verdict === 'REVISION_REQUIRED' && !(review.findings || []).length) out.notes.push('差し戻しですが、指摘が書かれていません');
  return out;
}

export async function reviewStage(ctx, task) {
  const { cfg, store, state } = ctx;
  const specText = fs.existsSync(path.join(task.worktree, task.spec.file)) ? fs.readFileSync(path.join(task.worktree, task.spec.file), 'utf8') : '';
  const diff = G.unifiedDiff(task.worktree, task.specSha, cfg.limits.maxDiffKb * 1024);
  const gateText = task.gate.checks.map((c) => `- ${c.ok ? '合格' : '不合格'} ${c.name}${c.detail ? `: ${c.detail}` : ''}`).join('\n');
  const inputHash = sha256(JSON.stringify([diff.text, gateText, specText.length, task.codex?.summary]));
  let review;
  if (task.review?.inputHash === inputHash && task.review.result) {
    review = task.review.result;
    store.event('review-cache-hit', { task: task.id });
  } else {
    const prompt = fillTemplate(loadPrompt('review'), {
      taskId: task.id, title: task.title, userStory: task.proposal.userStory, spec: specText.slice(0, 7000), gate: gateText,
      diff: diff.text, diffStat: `${task.gate.changed.length} ファイル、${Math.round(diff.bytes / 1024)}KB${diff.truncated ? '（切り詰め）' : ''}`,
      codexReport: JSON.stringify({ summary: task.codex?.summary, deviations: task.codex?.deviations, risks: task.codex?.risks, notVerified: task.codex?.notVerified, openQuestions: task.codex?.openQuestions }, null, 2),
      checklist: bullets(Object.entries(S.CHECKLIST_LABELS).map(([k, v]) => `${k}: ${v}`)),
    });
    const res = await runClaude(ctx, {
      stage: 'review', taskId: task.id, label: `review-${task.revisions.length}`, cwd: store.runDir(task.id), prompt, tools: '',
      schema: S.REVIEW_SCHEMA, effort: cfg.effort.review, timeoutMin: cfg.timeoutsMin.review,
    });
    review = res.data;
    task.review = { inputHash, at: nowIso(), result: review };
  }
  const final = enforceVerdict(task, review);
  task.review.final = { verdict: final.verdict, fault: final.fault, summary: final.summary, notes: final.notes, findings: final.findings, prNotes: final.prNotes, checklist: final.checklist };
  if (final.verdict !== 'APPROVED') {
    task.reviewedTree = null;
    task.reviewedBase = null;
  }
  if (final.verdict === 'APPROVED') {
    task.reviewedTree = G.workTreeSha(task.worktree);
    task.reviewedBase = task.baseSha;
    transition(task, 'APPROVED', 'PM 検収: APPROVED');
  } else if (final.verdict === 'BLOCKED' || final.fault === 'spec-or-tests' || final.fault === 'environment') {
    const kind = final.fault === 'environment' ? 'environment' : 'spec-invalid';
    block(task, kind, `検収: ${final.verdict}/${final.fault}。${final.summary}`, 'REVIEWING');
  } else {
    const text = [`【PM 検収の結果】${final.summary}`, ...final.notes, ...(final.findings || []).filter((f) => f.severity !== 'nit').map((f) => `- [${f.severity}] ${f.file}: ${f.issue} → ${f.fix}`)].join('\n');
    enterRevision(ctx, task, 'review', text);
  }
  store.save(state);
  return final;
}

export { tail };
