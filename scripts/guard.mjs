import { spawn as spawnChild } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { constants } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const progressMs = 10_000;
const shutdownMs = 10_000;
const maxTimerMs = 2 ** 31 - 1;
const seconds = ms => Math.floor(ms / 1000);
const clock = () => performance.timeOrigin + performance.now();

function npmInvocation(command, args) {
  if (command !== 'npm') return [command, ...args];
  const { npm_execpath, PATH } = process.env;
  const candidates = [npm_execpath];
  if (process.platform === 'win32') {
    candidates.push(...[dirname(process.execPath), ...(PATH ?? '').split(delimiter)]
      .map(dir => join(dir, 'node_modules/npm/bin/npm-cli.js')));
  }
  const cli = candidates.find(path => path && existsSync(path));
  return cli ? [process.execPath, cli, ...args] : [command, ...args];
}

function signalGroup(pid, signal) {
  try {
    return process.kill(-pid, signal);
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
    return false;
  }
}

function stopTree(pid, closed, child) {
  if (process.platform === 'win32') {
    if (child.exitCode !== null || child.signalCode !== null) return;
    return new Promise((resolve, reject) => {
      const taskkill = spawnChild('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
        shell: false, windowsHide: true, stdio: 'ignore',
      });
      taskkill.once('error', reject);
      taskkill.once('close', code => {
        if (code === 0) resolve();
        else reject(new Error('taskkill failed'));
      });
      taskkill.unref();
    });
  }
  if (!signalGroup(pid, 'SIGTERM')) return;
  return new Promise((resolve, reject) => {
    // A closed leader does not imply that its process group is gone.
    const escalation = setTimeout(() => {
      try {
        signalGroup(pid, 'SIGKILL');
        resolve();
      } catch (error) {
        reject(error);
      }
    }, 5000);
    closed.then(() => {
      if (!signalGroup(pid, 0)) {
        clearTimeout(escalation);
        resolve();
      }
    }).catch(error => {
      clearTimeout(escalation);
      reject(error);
    });
  });
}

function validInvocation(name, command, timeoutMs, idleMs) {
  const reservedName = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;
  return typeof name === 'string' && name.trim() && !/[<>"/\\|?*\x00-\x1f]/.test(name) &&
    !reservedName.test(name) && typeof command === 'string' && command.trim() &&
    [timeoutMs, idleMs].every(ms => Number.isFinite(ms) && ms > 0);
}

export async function runGuarded({
  name, command, args = [], timeoutMs, idleMs, logDir = '.tmp/guard',
  spawn = spawnChild, now = clock, setTimer = setTimeout, clearTimer = clearTimeout, kill,
  stdout = process.stdout, stderr = process.stderr,
}) {
  if (!validInvocation(name, command, timeoutMs, idleMs)) throw new TypeError('試験名、コマンド、時間の指定を確認してください。');

  const filename = name.replaceAll('%', '%25').replaceAll(':', '%3A');
  const logFile = join(logDir, `${filename}.log`);
  const resultFile = join(logDir, `${filename}.result.json`);
  mkdirSync(logDir, { recursive: true });
  rmSync(resultFile, { force: true });
  const log = openSync(logFile, 'w', 0o600);

  const start = now();
  const deadline = start + timeoutMs;
  let lastOutput = start;
  let nextProgress = start + progressMs;
  let bytes = 0;
  let child, monitor, shutdown, stopOutcome;
  let childSignal = null;
  let finished = false;
  const removeDrains = new Set();
  const { promise: completed, resolve: complete } = Promise.withResolvers();
  const { promise: closed, resolve: markClosed } = Promise.withResolvers();
  const terminate = kill ?? (pid => stopTree(pid, closed, child));

  function finish(outcome, exitCode, signal = null) {
    if (finished) return;
    finished = true;
    clearTimer(monitor);
    clearTimer(shutdown);
    for (const remove of removeDrains) remove();
    complete({ exitCode, outcome, signal });
  }

  function stop(outcome) {
    if (finished || stopOutcome) return;
    stopOutcome = outcome;
    clearTimer(monitor);
    shutdown = setTimer(() => {
      finish('timeout', 124, childSignal ?? child.signalCode);
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
    }, shutdownMs);
    void (async () => {
      try {
        if (child.pid) await terminate(child.pid);
      } catch {
        stderr.write(`[guard] ${name} の子プロセスの停止に失敗しました。\n`);
      }
      await closed;
      const exitCode = outcome === 'timeout' ? 124 : outcome === 'idle' ? 125 : 1;
      finish(outcome, exitCode, childSignal);
    })();
  }

  function watch() {
    if (finished || stopOutcome) return;
    const time = now();
    if (time >= nextProgress) {
      stderr.write(`[guard] ${name} 経過 ${seconds(time - start)}s / ${timeoutMs / 1000}s、最後の出力 ${seconds(time - lastOutput)}s 前\n`);
      nextProgress = start + (Math.floor((time - start) / progressMs) + 1) * progressMs;
    }
    if (time >= deadline) stop('timeout');
    else if (time >= lastOutput + idleMs) stop('idle');
    else monitor = setTimer(watch, Math.min(deadline - time, lastOutput + idleMs - time, nextProgress - time, maxTimerMs));
  }

  function forward(stream, terminal) {
    stream?.on('data', chunk => {
      if (finished || !chunk.length) return;
      const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      lastOutput = now();
      bytes += data.length;
      try {
        writeFileSync(log, data);
      } catch {
        stderr.write(`[guard] ${name} のログを保存できませんでした。\n`);
        stop('fail');
      }
      if (terminal.write(data) === false) {
        stream.pause();
        const remove = () => terminal.off('drain', resume);
        const resume = () => {
          removeDrains.delete(remove);
          stream.resume();
        };
        removeDrains.add(remove);
        terminal.once('drain', resume);
      }
    });
  }

  try {
    const [executable, ...parameters] = npmInvocation(command, args);
    child = spawn(executable, parameters, {
      shell: false, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    stderr.write(`[guard] ${name} を起動できませんでした (${error.code ?? 'spawn'})。\n`);
    finish('fail', 1);
  }
  if (child) {
    forward(child.stdout, stdout);
    forward(child.stderr, stderr);
    child.on('error', error => {
      stderr.write(`[guard] ${name} の子プロセスでエラーが発生しました (${error.code ?? 'spawn'})。\n`);
      if (child.pid) stop('fail');
      else finish('fail', 1);
    });
    child.once('close', (code, signal = null) => {
      childSignal = signal;
      markClosed();
      if (stopOutcome) return;
      const signalNumber = Object.hasOwn(constants.signals, signal) && constants.signals[signal];
      const exitCode = signal ? (signalNumber ? 128 + signalNumber : 1) :
        (Number.isInteger(code) && code >= 0 && code <= 255 ? code : 1);
      finish(exitCode === 0 ? 'pass' : 'fail', exitCode, signal);
    });
    watch();
  }

  const status = await completed;
  closeSync(log);
  const end = now();
  const result = {
    name, command: [command, ...args], startedAt: new Date(start).toISOString(), endedAt: new Date(end).toISOString(),
    durationMs: end - start, ...status, timeoutSec: timeoutMs / 1000, idleSec: idleMs / 1000,
    logFile, lastOutputAgoMs: end - lastOutput, bytes,
  };
  writeFileSync(resultFile, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
  stderr.write(`[guard] ${name} ⇒ ${result.outcome.toUpperCase()} exit=${result.exitCode} ${seconds(result.durationMs)}s log=${logFile}\n`);
  return result;
}

export async function guardMain(argv, stderr = process.stderr) {
  const separator = argv.indexOf('--');
  const options = new Map();
  for (let index = 0; index + 1 < separator; index += 2) {
    const option = argv[index];
    if (!['--name', '--timeout', '--idle', '--log-dir'].includes(option) || options.has(option)) break;
    options.set(option, argv[index + 1]);
  }
  const [command, ...args] = argv.slice(separator + 1);
  const name = options.get('--name');
  const timeoutMs = Number(options.get('--timeout')) * 1000;
  const idleMs = Number(options.get('--idle')) * 1000;
  const logDir = options.get('--log-dir');
  if (options.size * 2 !== separator || logDir === '' || !validInvocation(name, command, timeoutMs, idleMs)) {
    stderr.write('使い方: node scripts/guard.mjs --name <名前> --timeout <秒> --idle <秒> [--log-dir <dir>] -- <コマンド> [引数...]\n');
    return 2;
  }
  try {
    return (await runGuarded({ name, command, args, timeoutMs, idleMs, logDir, stderr })).exitCode;
  } catch (error) {
    stderr.write(`[guard] ${name} の結果を記録できませんでした (${error.code ?? 'guard'})。\n`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await guardMain(process.argv.slice(2));
}
