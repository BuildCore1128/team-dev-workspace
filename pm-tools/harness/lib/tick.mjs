// オーケストレーターの本体。1 回の tick = ロックを取り、復旧し、仕事がある限り（上限まで）段階を進めて終了する。
// 「何をするか」の判断（pickAction）は AI を使わない決定的な関数。仕事が無ければ AI を呼ばずに終わる。
import * as G from './git.mjs';
import { acquireLock } from './lock.mjs';
import { RECOVERY, abandon, block, recover } from './machine.mjs';
import { getProcessStartTime, isPidAlive, killTree, sameProcess } from './proc.mjs';
import { occupiedFiles } from './context.mjs';
import { syncRemote } from './sync.mjs';
import { pollPr, prStage } from './pr.mjs';
import { gateStage, implementStage, planStage, reviewStage, reviseStage, specStage } from './stages.mjs';
import { HarnessError, nowIso, overlapsGlob } from './util.mjs';

const hoursSince = (iso) => (iso ? (Date.now() - Date.parse(iso)) / 3600000 : Infinity);
const minutesSince = (iso) => (iso ? (Date.now() - Date.parse(iso)) / 60000 : Infinity);

const AI_NEEDS = { plan: ['claude'], spec: ['claude'], implement: ['codex'], gate: [], review: ['claude'], revise: ['claude', 'codex'], pr: [], 'pr-poll': [] };

export function makeCtx(cfg, store, state, extra = {}) {
  const ctx = {
    cfg, store, state, shouldStop: () => store.stopRequested(),
    // 子プロセスの記録。起動した直後の時刻を記録する（OS への問い合わせは、復旧のときだけ行う）。
    // 復旧では「PID の OS 上の作成時刻が、この記録時刻の近くか」で、PID の再利用（別のプロセス）を見分ける。
    noteChild(pid, label) {
      state.activeChild = { pid, label, startedAt: nowIso() };
      store.save(state);
    },
    clearChild() { state.activeChild = null; store.save(state); },
    ...extra,
  };
  return ctx;
}

/** 予算で止まる理由（なければ null）。 */
function budgetReason(store, kind) {
  for (const tool of AI_NEEDS[kind] || []) {
    const r = store.budgetBlock(tool);
    if (r) return r;
  }
  return null;
}

/** 次にやることを 1 つ決める。副作用なし。throttled に、動かせなかった理由を入れて返す。 */
export function pickAction(ctx) {
  const { cfg, store, state } = ctx;
  const tasks = Object.values(state.tasks);
  const now = Date.now();
  const throttled = [];
  const ready = (t) => !t.retryAfter || Date.parse(t.retryAfter) <= now;
  const order = (a, b) => (b.priority - a.priority) || (a.id < b.id ? -1 : 1);
  const pick = (stage) => tasks.filter((t) => t.stage === stage && ready(t)).sort(order);

  const take = (kind, t) => {
    const why = budgetReason(store, kind);
    if (why) { throttled.push(`${t ? `${t.id} ` : ''}${kind}: ${why}`); return null; }
    return { kind, taskId: t?.id || null };
  };

  for (const [stage, kind] of [['REVIEWING', 'review'], ['IMPLEMENTED', 'gate'], ['APPROVED', 'pr'], ['REVISION_REQUIRED', 'revise'], ['SPEC_READY', 'implement']]) {
    for (const t of pick(stage)) { const a = take(kind, t); if (a) return { ...a, throttled }; }
  }
  for (const t of pick('PR_PENDING')) if (minutesSince(t.pr?.checkedAt) >= cfg.limits.prRecheckMin * Math.min(8, Math.max(1, t.pr?.attempts || 1))) { const a = take('pr', t); if (a) return { ...a, kind: 'pr', throttled }; }
  for (const t of pick('PR_OPEN')) if (minutesSince(t.pr?.checkedAt) >= cfg.limits.prRecheckMin) return { kind: 'pr-poll', taskId: t.id, throttled };

  // 新しいタスクの着手
  const backlog = pick('BACKLOG');
  const occupied = (id) => occupiedFiles(state, id);
  const startedToday = store.tasksStartedToday(state);
  if (backlog.length) {
    if (startedToday >= cfg.limits.maxTasksStartedPerDay) throttled.push(`新規着手: 今日の上限に達しました（${startedToday}/${cfg.limits.maxTasksStartedPerDay}）`);
    else if (store.openPrCount(state) >= cfg.limits.maxOpenPrs) throttled.push(`新規着手: 未 Merge の PR が上限です（${store.openPrCount(state)}/${cfg.limits.maxOpenPrs}）。Merge されるまで待ちます`);
    else {
      for (const t of backlog) {
        const files = t.proposal?.touches || [];
        const busy = files.find((f) => occupied(t.id).some((o) => overlapsGlob(f, o)));
        if (busy) { throttled.push(`${t.id} spec: ${busy} を他のタスクが使用中`); continue; }
        const a = take('spec', t); if (a) return { ...a, throttled };
      }
    }
  }
  // 企画: バックログが少ないときだけ。直近に企画した場合は待つ
  const planDue = state.planRequested || hoursSince(state.lastPlanAt) >= cfg.limits.planCooldownHours;
  if (backlog.length < cfg.limits.minBacklog && planDue) { const a = take('plan', null); if (a) return { ...a, throttled }; }
  return { kind: 'idle', taskId: null, throttled };
}

/** クラッシュ復旧: 動作中のまま残った子プロセスを止め、実行中の段階を再実行できる段階に戻す。 */
export function recoverCrashed(ctx) {
  const { cfg, store, state } = ctx;
  const notes = [];
  const ac = state.activeChild;
  if (ac) {
    const alive = isPidAlive(ac.pid);
    const now = alive ? getProcessStartTime(ac.pid) : null;
    // 記録時刻（起動の直後）と OS 上の作成時刻の差が 5 秒以内なら同一。判定できないとき（null）は、停止しない（無関係なプロセスを止めない）
    const same = alive ? sameProcess(ac.startedAt || ac.at, now, 5000) : false;
    if (alive && same === true) { const r = killTree(ac.pid); notes.push(`残っていた子プロセス ${ac.pid}（${ac.label}）を停止: ${r.ok ? 'ok' : 'failed'}`); }
    else notes.push(`記録されていた子プロセス ${ac.pid}（${ac.label}）は既にいません`);
    state.activeChild = null;
  }
  for (const t of Object.values(state.tasks)) {
    if (!RECOVERY[t.stage]) continue;
    t.recoveries = (t.recoveries || 0) + 1;
    if (t.recoveries > cfg.limits.maxRecoveries) {
      block(t, 'unknown', `クラッシュ復旧の上限（${cfg.limits.maxRecoveries} 回）を超えました（段階: ${t.stage}）`);
      notes.push(`${t.id}: 復旧上限 → BLOCKED`);
    } else {
      const from = t.stage;
      recover(t, '前回の実行が途中で終了していました');
      notes.push(`${t.id}: ${from} → ${t.stage}`);
    }
  }
  if (notes.length) { store.event('recovered', { notes }); store.save(state); }
  return notes;
}

/** 失敗の扱い。ここで「再試行する／止める／待つ」を決める。例外は外に出さない。 */
export function handleError(ctx, kind, task, err) {
  const { cfg, store, state } = ctx;
  const ek = err instanceof HarnessError ? err.kind : 'unknown';
  const msg = String(err?.message || err).slice(0, 500);
  store.event('error', { action: kind, task: task?.id, kind: ek, message: msg });
  if (!task) {
    if (kind === 'plan') { state.lastPlanAt = nowIso(); state.planRequested = false; store.save(state); } // 失敗した企画を連続して再試行しない
    return ek === 'budget' ? 'throttled' : ek === 'state-corrupt' ? 'fatal' : 'error';
  }
  if (store.stopRequested()) { if (RECOVERY[task.stage]) recover(task, '緊急停止'); store.save(state); return 'stopped'; }
  if (ek === 'budget') { if (RECOVERY[task.stage]) recover(task, '予算上限'); store.save(state); return 'throttled'; }
  const safeBlock = (kindName, text) => { try { block(task, kindName, text); } catch (e2) { store.event('block-failed', { task: task.id, stage: task.stage, message: String(e2.message).slice(0, 200) }); } };
  if (ek === 'model-unavailable' || ek === 'access' || ek === 'secret') { safeBlock(ek, msg); store.save(state); return 'blocked'; }
  const key = `err:${kind}`;
  task.attempts[key] = (task.attempts[key] || 0) + 1;
  if (task.attempts[key] >= cfg.limits.maxAttemptsPerStage) {
    safeBlock(['timeout', 'agent-output', 'git'].includes(ek) ? ek : 'unknown', `${kind} が ${task.attempts[key]} 回失敗: ${msg}`);
    store.save(state);
    return 'blocked';
  }
  if (RECOVERY[task.stage]) recover(task, `${kind} の失敗: ${msg.slice(0, 120)}`);
  task.retryAfter = new Date(Date.now() + cfg.retryDelayMs).toISOString();
  store.save(state);
  return 'retry';
}

const RUNNERS = {
  plan: (ctx) => planStage(ctx),
  spec: (ctx, t) => specStage(ctx, t),
  implement: (ctx, t) => implementStage(ctx, t),
  gate: (ctx, t) => gateStage(ctx, t),
  review: (ctx, t) => reviewStage(ctx, t),
  revise: (ctx, t) => reviseStage(ctx, t),
  pr: (ctx, t) => prStage(ctx, t),
  'pr-poll': (ctx, t) => pollPr(ctx, t),
};

/** 古い BLOCKED のうち、人の判断が要らない種類（一時的な失敗）は、時間が経ったら 1 回だけ自動で再開する。 */
export function autoUnblock(ctx) {
  const { cfg, store, state } = ctx;
  const out = [];
  for (const t of Object.values(state.tasks)) {
    const b = t.blocked;
    if (t.stage !== 'BLOCKED' || !b || !cfg.autoUnblockKinds.includes(b.kind) || t.autoUnblocked) continue;
    if (hoursSince(b.at) < cfg.autoUnblockHours) continue;
    t.autoUnblocked = true;
    const to = b.resumeStage;
    t.log.push({ at: nowIso(), from: 'BLOCKED', to, reason: `auto-unblock（${b.kind}、${cfg.autoUnblockHours} 時間経過）` });
    t.stage = to; t.blocked = null; t.attempts = {}; t.updatedAt = nowIso();
    out.push(t.id);
  }
  if (out.length) { store.event('auto-unblock', { tasks: out }); store.save(state); }
  return out;
}

/** 1 回の実行。結果の要約を返す。ロックが取れなければ何もせず戻る。 */
export async function tick(cfg, store, opts = {}) {
  const tickId = `${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${process.pid}`;
  const summary = { tickId, status: 'ok', actions: [], notes: [], throttled: [] };
  if (store.stopRequested()) { summary.status = 'stopped'; store.event('tick-skipped', { tickId, why: 'STOP' }); return summary; }
  let lock;
  try { lock = acquireLock(store.lockFile, { tickId }); } catch (e) {
    if (e instanceof HarnessError && e.kind === 'locked') { summary.status = 'locked'; summary.notes.push(e.message); store.event('tick-skipped', { tickId, why: 'locked', holder: e.holder?.pid }); return summary; }
    throw e;
  }
  try {
    const state = store.load();
    const ctx = makeCtx(cfg, store, state, opts.ctx || {});
    state.lastTickAt = nowIso(); state.lastTickId = tickId;
    summary.notes.push(...recoverCrashed(ctx));
    if (!opts.noFetch) { const f = syncRemote(ctx); if (f) summary.notes.push(f); }
    autoUnblock(ctx);
    const deadline = Date.now() + cfg.limits.tickDeadlineMin * 60000;
    const maxSteps = opts.maxSteps ?? cfg.limits.maxStepsPerTick;
    store.event('tick-start', { tickId });
    for (let step = 0; step < maxSteps; step += 1) {
      if (store.stopRequested()) { summary.status = 'stopped'; break; }
      if (Date.now() > deadline) { summary.status = 'deadline'; break; }
      const act = pickAction(ctx);
      summary.throttled = act.throttled;
      if (act.kind === 'idle') break;
      if (opts.dryRun) { summary.actions.push({ ...act, dry: true }); break; }
      const task = act.taskId ? state.tasks[act.taskId] : null;
      const rec = { kind: act.kind, task: act.taskId, at: nowIso() };
      const t0 = Date.now();
      try {
        const res = await RUNNERS[act.kind](ctx, task);
        rec.result = typeof res === 'object' && res ? Object.keys(res).filter((k) => ['ok', 'done', 'pending', 'reason', 'url', 'accepted'].includes(k)).reduce((o, k) => ({ ...o, [k]: res[k] }), {}) : 'ok';
        if (task) rec.stage = task.stage;
        if (task && ['spec', 'implement', 'gate', 'review', 'revise', 'pr'].includes(act.kind)) {
          // 成功した段階は、その段階の失敗カウントを戻す
          delete task.attempts[`err:${act.kind}`]; delete task.retryAfter;
        }
      } catch (e) {
        const outcome = handleError(ctx, act.kind, task, e);
        rec.error = String(e?.message || e).slice(0, 300); rec.outcome = outcome; if (task) rec.stage = task.stage;
        rec.ms = Date.now() - t0;
        summary.actions.push(rec);
        if (outcome === 'stopped') { summary.status = 'stopped'; break; }
        if (outcome === 'throttled') { summary.status = 'throttled'; break; }
        if (outcome === 'fatal') { summary.status = 'error'; break; }
        if (outcome === 'error' && !task) { summary.status = 'error'; break; }
        continue;
      }
      rec.ms = Date.now() - t0;
      summary.actions.push(rec);
      store.event('action', rec);
      store.save(state);
    }
    state.activeChild = null;
    store.save(state);
    store.event('tick-end', { tickId, status: summary.status, actions: summary.actions.length });
    return summary;
  } finally {
    lock.release();
  }
}

export { abandon };
