// タスクの状態機械。遷移は表で定義し、表にない遷移は例外にする。
import { HarnessError, nowIso } from './util.mjs';

export const TRANSITIONS = {
  BACKLOG: ['SPECCING', 'BLOCKED', 'CLOSED'],
  SPECCING: ['SPEC_READY', 'BACKLOG', 'BLOCKED'],
  SPEC_READY: ['IMPLEMENTING', 'BLOCKED'],
  IMPLEMENTING: ['IMPLEMENTED', 'SPEC_READY', 'BLOCKED'],
  IMPLEMENTED: ['GATING', 'BLOCKED'],
  GATING: ['REVIEWING', 'REVISION_REQUIRED', 'IMPLEMENTED', 'BLOCKED'], // IMPLEMENTED = クラッシュ復旧
  REVIEWING: ['APPROVED', 'REVISION_REQUIRED', 'BLOCKED'],
  REVISION_REQUIRED: ['REVISING', 'BLOCKED'],
  REVISING: ['IMPLEMENTED', 'REVISION_REQUIRED', 'BLOCKED'], // REVISION_REQUIRED = クラッシュ復旧
  APPROVED: ['PR_PENDING', 'PR_OPEN', 'BLOCKED'],
  PR_PENDING: ['PR_OPEN', 'BLOCKED'],
  PR_OPEN: ['MERGED', 'CLOSED'],
  MERGED: [],
  CLOSED: [],
  BLOCKED: ['CLOSED'],
};

// 実行中に落ちたときに戻す先（再実行しても結果が変わらないよう、各段階は「やり直せる」ように作る）
export const RECOVERY = {
  SPECCING: 'BACKLOG',
  IMPLEMENTING: 'SPEC_READY',
  GATING: 'IMPLEMENTED',
  REVISING: 'REVISION_REQUIRED',
};

export const IN_FLIGHT = new Set(Object.keys(RECOVERY));
export const TERMINAL = new Set(['MERGED', 'CLOSED']);
export const BLOCK_KINDS = ['model-unavailable', 'access', 'environment', 'gate-failed', 'budget', 'spec-invalid', 'timeout', 'agent-output', 'secret', 'git', 'unknown'];

export function newTask(fields) {
  const at = nowIso();
  return {
    id: fields.id,
    title: fields.title,
    slug: fields.slug || 'task',
    kind: fields.kind || 'feature',
    size: fields.size || 'S',
    priority: fields.priority ?? 50,
    source: fields.source || 'manual',
    stage: 'BACKLOG',
    createdAt: at,
    updatedAt: at,
    proposal: fields.proposal || {},
    allowedFiles: fields.allowedFiles || [],
    ui: Boolean(fields.ui),
    dependsOn: fields.dependsOn || [],
    branch: null,
    worktree: null,
    baseSha: null,
    specSha: null,
    headSha: null,
    reviewedTree: null,
    reviewedBase: null,
    pmManifest: null,
    spec: null,
    revisions: [],
    attempts: {},
    recoveries: 0,
    gate: null,
    review: null,
    pr: null,
    blocked: null,
    log: [{ at, from: null, to: 'BACKLOG', reason: fields.source || 'manual' }],
  };
}

export function transition(task, to, reason = '', extra = {}) {
  const allowed = TRANSITIONS[task.stage];
  if (!allowed || !allowed.includes(to)) {
    throw new HarnessError('bad-transition', `${task.id}: ${task.stage} → ${to} は許可されていません`);
  }
  const at = nowIso();
  task.log.push({ at, from: task.stage, to, reason, ...extra });
  task.stage = to;
  task.updatedAt = at;
  if (to !== 'BLOCKED') task.blocked = null;
  return task;
}

/** BLOCKED にする。種別（kind）と、解除したときに戻す段階（resumeStage）を必ず記録する。 */
export function block(task, kind, reason, resumeStage) {
  if (!BLOCK_KINDS.includes(kind)) throw new HarnessError('bad-transition', `未知の BLOCKED 種別: ${kind}`);
  if (TERMINAL.has(task.stage)) throw new HarnessError('bad-transition', `${task.id}: 終了済みのタスクは BLOCKED にできません`);
  const from = task.stage;
  if (from !== 'BLOCKED' && !TRANSITIONS[from].includes('BLOCKED')) throw new HarnessError('bad-transition', `${task.id}: ${from} から BLOCKED にはできません`);
  const at = nowIso();
  task.blocked = { kind, reason: String(reason).slice(0, 600), at, resumeStage: resumeStage || RECOVERY[from] || from };
  task.log.push({ at, from, to: 'BLOCKED', reason: `${kind}: ${String(reason).slice(0, 200)}` });
  task.stage = 'BLOCKED';
  task.updatedAt = at;
  return task;
}

/** 人（または PM）の判断で BLOCKED を解除する。戻す段階は、記録された resumeStage か、指定した段階。 */
export function unblock(task, toStage, note = '') {
  if (task.stage !== 'BLOCKED') throw new HarnessError('bad-transition', `${task.id} は BLOCKED ではありません`);
  const target = toStage || task.blocked?.resumeStage;
  if (!target || !(target in TRANSITIONS) || target === 'BLOCKED' || TERMINAL.has(target)) throw new HarnessError('bad-transition', `戻す段階が不正です: ${target}`);
  const at = nowIso();
  task.log.push({ at, from: 'BLOCKED', to: target, reason: `unblock: ${note}` });
  task.stage = target;
  task.updatedAt = at;
  task.blocked = null;
  task.attempts = {};
  task.recoveries = 0;
  return task;
}

/** 実行中のまま残っている段階を、再実行できる段階に戻す（クラッシュ復旧）。 */
export function recover(task, reason) {
  const to = RECOVERY[task.stage];
  if (!to) return null;
  transition(task, to, `recover: ${reason}`);
  return to;
}

/** 取り下げ（人の判断）。BACKLOG と BLOCKED からだけ閉じられる。 */
export function abandon(task, reason) {
  if (!TRANSITIONS[task.stage].includes('CLOSED')) throw new HarnessError('bad-transition', `${task.id}: ${task.stage} は取り下げできません`);
  return transition(task, 'CLOSED', `abandon: ${reason}`);
}

export function bump(task, key) {
  task.attempts[key] = (task.attempts[key] || 0) + 1;
  return task.attempts[key];
}
