import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { constants, tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { guardMain, runGuarded } from '../../scripts/guard.mjs';

const epoch = Date.UTC(2027, 0, 2);

function fixture(t, options = {}) {
  const child = Object.assign(new EventEmitter(), {
    pid: 2468, stdout: new PassThrough(), stderr: new PassThrough(), unref: t.mock.fn(), signalCode: null,
  });
  const close = (code, signal = null) => child.emit('close', code, signal);
  let now = epoch;
  let nextId = 0;
  const timers = new Map();
  async function advance(ms) {
    const end = now + ms;
    while (timers.size) {
      const [id, next] = [...timers].sort((a, b) => a[1].time - b[1].time)[0];
      if (next.time > end) break;
      now = next.time;
      timers.delete(id);
      next.callback();
      await Promise.resolve();
    }
    now = end;
  }
  const out = [];
  const err = [];
  const logDir = mkdtempSync(join(tmpdir(), 'recipe-guard-unit-'));
  t.after(() => rmSync(logDir, { recursive: true, force: true }));
  const kill = t.mock.fn(() => {
    if (!options.stuck) close(null, 'SIGTERM');
  });
  const spawn = t.mock.fn(() => {
    if (options.spawnError) throw new Error('spawn failed');
    if (options.asyncError) child.pid = undefined;
    return child;
  });
  const result = runGuarded({
    name: options.name ?? 'probe', command: 'example-node', args: ['-e', 'code with spaces & |'], logDir,
    timeoutMs: options.timeoutMs ?? 60_000, idleMs: options.idleMs ?? 30_000,
    spawn, kill, now: () => now,
    setTimer(callback, ms) {
      const id = ++nextId;
      timers.set(id, { callback, time: now + Math.max(ms, 1) });
      return id;
    },
    clearTimer: id => timers.delete(id),
    stdout: { write: chunk => out.push(chunk) }, stderr: { write: chunk => err.push(chunk) },
  });
  return { child, close, advance, result, kill, spawn, logDir, timers, out, err };
}

test('guard records the result and launches an argument array without a shell', async t => {
  const f = fixture(t, { name: 'e2e:probe' });
  await f.advance(750);
  f.close(0);
  const logFile = join(f.logDir, 'e2e%3Aprobe.log');
  const expected = {
    name: 'e2e:probe', command: ['example-node', '-e', 'code with spaces & |'],
    startedAt: new Date(epoch).toISOString(), endedAt: new Date(epoch + 750).toISOString(),
    durationMs: 750, exitCode: 0, outcome: 'pass', timeoutSec: 60, idleSec: 30,
    signal: null, logFile, lastOutputAgoMs: 750, bytes: 0,
  };
  assert.deepEqual(await f.result, expected);
  assert.deepEqual(JSON.parse(readFileSync(join(f.logDir, 'e2e%3Aprobe.result.json'), 'utf8')), expected);
  assert.match(f.err.join(''), /⇒ PASS exit=0/);
  assert.deepEqual(f.spawn.mock.calls[0].arguments, [
    'example-node', ['-e', 'code with spaces & |'],
    { shell: false, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
  ]);
  assert.equal(f.kill.mock.callCount(), 0);
  assert.equal(f.timers.size, 0);
});

for (const [label, code, signal, exitCode] of [
  ['nonzero exit', 3, null, 3],
  ['known signal', null, 'SIGTERM', 128 + constants.signals.SIGTERM],
  ['unknown signal', null, 'UNKNOWN', 1],
  ['missing exit status', null, null, 1],
]) {
  test(`guard preserves failure status for ${label}`, async t => {
    const f = fixture(t);
    f.close(code, signal);
    const result = await f.result;
    assert.equal(result.exitCode, exitCode);
    assert.equal(result.outcome, 'fail');
    assert.equal(result.signal, signal);
    assert.equal(f.kill.mock.callCount(), 0);
  });
}

test('guard kills once on the overall deadline', async t => {
  const f = fixture(t, { timeoutMs: 2500 });
  await f.advance(2500);
  f.close(0);
  const result = await f.result;
  assert.equal(result.outcome, 'timeout');
  assert.equal(result.exitCode, 124);
  assert.equal(f.kill.mock.callCount(), 1);
  assert.deepEqual(f.kill.mock.calls[0].arguments, [f.child.pid]);
});

test('guard restarts the idle clock on one byte from either stream', async t => {
  const f = fixture(t, { idleMs: 2000 });
  await f.advance(1500);
  f.child.stdout.write('x');
  await f.advance(1500);
  f.child.stderr.write('y');
  await f.advance(1999);
  assert.equal(f.kill.mock.callCount(), 0);
  await f.advance(1);
  f.close(0);
  const result = await f.result;
  assert.equal(result.outcome, 'idle');
  assert.equal(result.exitCode, 125);
  assert.equal(result.lastOutputAgoMs, 2000);
  assert.equal(result.bytes, 2);
  assert.equal(f.kill.mock.callCount(), 1);
  assert.deepEqual(f.kill.mock.calls[0].arguments, [f.child.pid]);
});

test('guard still enforces the overall deadline during continuous output', async t => {
  const f = fixture(t, { timeoutMs: 3000, idleMs: 1000 });
  for (let count = 0; count < 5; count++) {
    await f.advance(500);
    f.child.stdout.write('x');
  }
  assert.equal(f.kill.mock.callCount(), 0);
  await f.advance(500);
  f.close(0);
  const result = await f.result;
  assert.equal(result.outcome, 'timeout');
  assert.equal(result.exitCode, 124);
});

test('guard reports progress every ten seconds with no output', async t => {
  const f = fixture(t);
  await f.advance(9999);
  assert.equal(f.err.length, 0);
  await f.advance(10_001);
  assert.deepEqual(f.err, [
    '[guard] probe 経過 10s / 60s、最後の出力 10s 前\n',
    '[guard] probe 経過 20s / 60s、最後の出力 20s 前\n',
  ]);
  f.close(0);
  await f.result;
});

for (const options of [{ spawnError: true }, { asyncError: true }]) {
  test(`guard records a ${options.spawnError ? 'thrown' : 'reported'} spawn error`, async t => {
    const f = fixture(t, options);
    if (options.asyncError) f.child.emit('error', new Error('spawn failed'));
    const result = await f.result;
    assert.equal(result.exitCode, 1);
    assert.equal(result.outcome, 'fail');
    assert.equal(f.kill.mock.callCount(), 0);
    assert.equal(f.timers.size, 0);
  });
}

test('guard records timeout and releases a child that never closes after an idle stop', async t => {
  const f = fixture(t, { idleMs: 2000, stuck: true });
  await f.advance(2000);
  assert.equal(f.kill.mock.callCount(), 1);
  assert.deepEqual(f.kill.mock.calls[0].arguments, [f.child.pid]);
  await f.advance(9999);
  assert.equal(f.child.unref.mock.callCount(), 0);
  await f.advance(1);
  const result = await f.result;
  assert.equal(result.outcome, 'timeout');
  assert.equal(result.exitCode, 124);
  assert.equal(result.durationMs, 12_000);
  assert.equal(f.child.unref.mock.callCount(), 1);
  assert.ok(f.child.stdout.destroyed && f.child.stderr.destroyed);
  assert.equal(f.kill.mock.callCount(), 1);
  assert.equal(f.timers.size, 0);
});

test('guard forwards and saves every byte, including a split UTF-8 character and a final line without a newline', async t => {
  const f = fixture(t);
  const japanese = Buffer.from('卵焼き\n');
  const large = Buffer.alloc(1024 * 1024, 'x');
  const tail = Buffer.from('最後の行');
  f.child.stdout.write(japanese.subarray(0, 1));
  f.child.stdout.write(japanese.subarray(1));
  for (let i = 0; i < 20; i++) f.child.stdout.write(large);
  f.child.stderr.write(tail);
  f.close(0);
  const result = await f.result;
  const output = Buffer.concat([japanese, ...Array(20).fill(large)]);
  assert.deepEqual(Buffer.concat(f.out), output);
  assert.deepEqual(f.err[0], tail);
  const expected = Buffer.concat([output, tail]);
  assert.equal(result.bytes, expected.length);
  assert.ok(readFileSync(result.logFile).equals(expected), 'the log must contain exactly the full output');
});

test('guard CLI rejects invalid overall limits with usage exit code 2', async () => {
  for (const invalid of ['0', '-10', 'NaN', 'Infinity']) {
    const messages = [];
    const code = await guardMain(['--name', 'probe', '--timeout', invalid, '--idle', '30', '--', 'example-node'], {
      write: message => messages.push(message),
    });
    assert.equal(code, 2);
    assert.match(messages.join(''), /使い方/);
  }
});
