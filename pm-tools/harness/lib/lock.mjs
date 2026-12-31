// 重複起動の防止。排他的な作成（wx）+ 生存確認（PID と OS の作成時刻）。
import fs from 'node:fs';
import { HarnessError, nowIso } from './util.mjs';
import { getProcessStartTime, isPidAlive, sameProcess, selfStartTime } from './proc.mjs';

const FRESH_UNREADABLE_MS = 5000;

function readLock(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/** ロックの持ち主がまだ生きているか。判定できないときは「生きている」とみなす（安全側）。 */
export function holderAlive(holder, { alive = isPidAlive, startTime = getProcessStartTime } = {}) {
  if (!holder || !Number.isInteger(holder.pid)) return false;
  if (!alive(holder.pid)) return false;
  const same = sameProcess(holder.startedAt, startTime(holder.pid));
  return same === null ? true : same;
}

/**
 * ロックを取る。取れなければ HarnessError('locked')。
 * 古いロック（持ち主が死んでいる、または PID が別のプロセスに再利用された）は、rename で原子的に退避してから取り直す。
 */
export function acquireLock(file, { tickId, alive = isPidAlive, startTime = getProcessStartTime } = {}) {
  const me = { pid: process.pid, startedAt: startTime === getProcessStartTime ? selfStartTime() : startTime(process.pid), tickId, createdAt: nowIso() };
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const fd = fs.openSync(file, 'wx');
      try { fs.writeSync(fd, JSON.stringify(me)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      return {
        holder: me,
        release() {
          const cur = readLock(file);
          if (cur && cur.tickId === tickId) { try { fs.unlinkSync(file); } catch { /* 既に無い */ } }
        },
      };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    const cur = readLock(file);
    if (cur === null) {
      // 別の起動が、作成した直後で、まだ中身を書いていない可能性がある
      let ageMs = Infinity;
      try { ageMs = Date.now() - fs.statSync(file).mtimeMs; } catch { /* 消えた */ }
      if (ageMs < FRESH_UNREADABLE_MS) throw new HarnessError('locked', 'ロックが作成されたばかりです。別の実行が開始中とみなします');
    } else if (holderAlive(cur, { alive, startTime })) {
      throw new HarnessError('locked', `別の実行が動作中です（pid ${cur.pid}、開始 ${cur.createdAt}）`, { holder: cur });
    }
    const stale = `${file}.stale-${tickId}`;
    try { fs.renameSync(file, stale); } catch { continue; /* 他の起動が先に退避した */ }
    try { fs.unlinkSync(stale); } catch { /* 残っても害はない */ }
  }
  throw new HarnessError('locked', 'ロックを取得できませんでした（競合）');
}
