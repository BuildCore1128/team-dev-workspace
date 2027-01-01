// 子プロセスの起動・タイムアウト・プロセスツリーの停止。自分が起動した PID だけを対象にする。
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';

const IS_WIN = process.platform === 'win32';

export function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/** OS が記録しているプロセスの作成時刻（ISO）。取得できなければ null。PID の再利用を見分けるために使う。 */
export function getProcessStartTime(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    if (IS_WIN) {
      const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `$p = Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'; if ($p) { $p.CreationDate.ToUniversalTime().ToString('o') }`],
      { encoding: 'utf8', timeout: 20000, windowsHide: true });
      const text = (r.stdout || '').trim();
      return /^\d{4}-\d\d-\d\dT/.test(text) ? text : null;
    }
    const r = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 5000 });
    const d = new Date((r.stdout || '').trim());
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  } catch { return null; }
}

/** 自プロセスの起動時刻（ISO）。OS に問い合わせず、稼働時間から求める（PowerShell の起動を避ける。誤差は数十ミリ秒）。 */
export function selfStartTime() {
  return new Date(Date.now() - process.uptime() * 1000).toISOString();
}

/** 記録した作成時刻と、いまの作成時刻が（2 秒以内で）一致するか。判定できないときは null。 */
export function sameProcess(recordedStart, currentStart, toleranceMs = 2000) {
  if (!recordedStart || !currentStart) return null;
  const a = Date.parse(recordedStart); const b = Date.parse(currentStart);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.abs(a - b) < toleranceMs;
}

/** プロセスとその子孫をすべて止める。自分自身と親は止めない。 */
export function killTree(pid) {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid || pid === process.ppid) return { ok: false, reason: 'refused' };
  if (IS_WIN) {
    const r = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { encoding: 'utf8', timeout: 30000, windowsHide: true });
    return { ok: r.status === 0 || !isPidAlive(pid), out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
  }
  try { return { ok: process.kill(-pid, 'SIGKILL') }; } catch { /* プロセスグループがなければ個別に止める */ }
  try { return { ok: process.kill(pid, 'SIGKILL') }; } catch { return { ok: !isPidAlive(pid) }; }
}

const exeCache = new Map();
export function exeCandidates(name) {
  const r = spawnSync(IS_WIN ? 'where.exe' : 'which', [name], { encoding: 'utf8', timeout: 10000, windowsHide: true });
  return (r.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

/** PATH から spawn できる実行ファイルを探し、フルパスを返す。 */
export function resolveExe(name) {
  if (exeCache.has(name)) return exeCache.get(name);
  const found = exeCandidates(name).find((file) => (!IS_WIN || /\.exe$/i.test(file)) && fs.existsSync(file)) || null;
  exeCache.set(name, found);
  return found;
}

export function spawnOptions(platform, cwd, env, stdio) {
  return { cwd, env, detached: platform !== 'win32', windowsHide: true, stdio };
}

/**
 * 子プロセスを実行する。標準出力・標準エラーはファイルへ。タイムアウトと停止要求（shouldStop）でツリーごと止める。
 * 失敗しても例外にせず、結果オブジェクトで返す（呼び出し側が分類する）。
 */
export function runChild({ cmd, args = [], cwd, input, timeoutMs = 600000, env, stdoutFile, stderrFile, shouldStop, onSpawn, pollMs = 500, killGraceMs = 15000 }) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const outFd = fs.openSync(stdoutFile, 'w');
    const errFd = fs.openSync(stderrFile, 'w');
    const finish = (extra) => {
      for (const fd of [outFd, errFd]) { try { fs.closeSync(fd); } catch { /* 既に閉じている */ } }
      resolve({ stdoutFile, stderrFile, durationMs: Date.now() - t0, ...extra });
    };
    let child;
    try {
      child = spawn(cmd, args, spawnOptions(process.platform, cwd, env ?? process.env, ['pipe', outFd, errFd]));
    } catch (e) {
      finish({ code: null, signal: null, timedOut: false, stopped: false, spawnError: e.message });
      return;
    }
    let settled = false; let timedOut = false; let stopped = false; let spawnError = null;
    const done = (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer); clearInterval(poller); clearTimeout(graceTimer);
      finish({ code, signal, timedOut, stopped, spawnError, pid: child.pid });
    };
    let graceTimer = null;
    const terminate = () => {
      killTree(child.pid);
      // 孫プロセスが標準出力を掴み続けて close が来ない場合に備える
      graceTimer = setTimeout(() => done(null, 'SIGKILL'), killGraceMs);
    };
    const timer = setTimeout(() => { timedOut = true; terminate(); }, timeoutMs);
    const poller = setInterval(() => {
      if (!stopped && !timedOut && shouldStop && shouldStop()) { stopped = true; terminate(); }
    }, pollMs);
    child.on('error', (e) => { spawnError = e.message; done(null, null); });
    child.on('close', (code, signal) => done(code, signal));
    child.stdin.on('error', () => { /* 子が先に終了した場合の EPIPE は無視 */ });
    if (input != null) child.stdin.end(input); else child.stdin.end();
    if (onSpawn) {
      try { onSpawn(child.pid); } catch { /* 記録の失敗で子を止めない */ }
    }
  });
}
