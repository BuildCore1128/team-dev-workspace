import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const enabled = { skip: process.env.GUARD_PROCESS_TESTS !== '1' };
const cli = fileURLToPath(new URL('../../scripts/guard.mjs', import.meta.url));
const fixtureLifetime = 'setTimeout(() => process.exit(99), 12_000);';

async function run(t, source, { timeout = 8, idle = 6, hasPidFile = false } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'recipe-guard-process-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const pids = join(directory, 'pids');
  const child = spawn(process.execPath, [
    cli, '--name', 'probe', '--timeout', String(timeout), '--idle', String(idle), '--log-dir', directory,
    '--', process.execPath, '-e', source, pids,
  ], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const stdout = [], stderr = [];
  child.stdout.on('data', chunk => stdout.push(chunk));
  child.stderr.on('data', chunk => stderr.push(chunk));
  const exitCode = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  return {
    exitCode, stdout: Buffer.concat(stdout).toString('utf8'), stderr: Buffer.concat(stderr).toString('utf8'),
    result: JSON.parse(readFileSync(join(directory, 'probe.result.json'), 'utf8')),
    log: readFileSync(join(directory, 'probe.log'), 'utf8'),
    pids: hasPidFile ? readFileSync(pids, 'utf8').trim().split('\n').map(Number) : [],
  };
}

async function assertStopped(pid) {
  assert.ok(Number.isInteger(pid) && pid > 0);
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      assert.equal(error.code, 'ESRCH');
      return;
    }
    await delay(50);
  }
  assert.fail(`試験のプロセス (PID ${pid}) が終了していません。`);
}

for (const exitCode of [0, 7]) {
  test(`guard CLI returns the real Node exit code ${exitCode}`, enabled, async t => {
    const runResult = await run(t, `process.exit(${exitCode});`);
    assert.equal(runResult.exitCode, exitCode);
    assert.equal(runResult.result.exitCode, exitCode);
    assert.equal(runResult.result.outcome, exitCode === 0 ? 'pass' : 'fail');
  });
}

test('guard CLI stops a real silent child after two seconds of idleness', enabled, async t => {
  const runResult = await run(t, `
    require('node:fs').writeFileSync(process.argv[1], String(process.pid));
    setInterval(() => {}, 1000);
    ${fixtureLifetime}
  `, { idle: 2, hasPidFile: true });
  assert.equal(runResult.exitCode, 125);
  assert.equal(runResult.result.outcome, 'idle');
  assert.equal(runResult.result.bytes, 0);
  assert.equal(runResult.log, '');
  assert.equal(runResult.pids.length, 1);
  await assertStopped(runResult.pids[0]);
});

test('guard CLI stops a real child that outputs continuously at two seconds', enabled, async t => {
  const runResult = await run(t, `
    require('node:fs').writeFileSync(process.argv[1], String(process.pid));
    setInterval(() => console.log('x'), 200);
    ${fixtureLifetime}
  `, { timeout: 2, hasPidFile: true });
  assert.equal(runResult.exitCode, 124);
  assert.equal(runResult.result.outcome, 'timeout');
  assert.match(runResult.stdout, /x\n/);
  assert.equal(runResult.log, runResult.stdout);
  await assertStopped(runResult.pids[0]);
});

test('guard CLI stops a real child and its grandchild', enabled, async t => {
  const grandchildSource = `
    require('node:fs').appendFileSync(process.argv[1], String(process.pid) + '\\n');
    setInterval(() => {}, 1000);
    ${fixtureLifetime}
  `;
  const runResult = await run(t, `
    const pids = process.argv[1];
    require('node:fs').writeFileSync(pids, String(process.pid) + '\\n');
    const child = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(grandchildSource)}, pids]);
    process.on('SIGTERM', () => child.once('close', () => process.exit(0)));
    ${fixtureLifetime}
  `, { idle: 2, hasPidFile: true });
  assert.equal(runResult.exitCode, 125);
  assert.equal(runResult.result.outcome, 'idle');
  assert.equal(runResult.pids.length, 2);
  await Promise.all(runResult.pids.map(assertStopped));
});

test('guard CLI saves the full real stdout and stderr and displays both', enabled, async t => {
  const runResult = await run(t, `
    process.stdout.write('試験\\n' + 'x'.repeat(256 * 1024), () => process.stderr.write('最後の行'));
  `);
  assert.equal(runResult.exitCode, 0);
  const output = '試験\n' + 'x'.repeat(256 * 1024);
  assert.equal(runResult.stdout, output);
  assert.match(runResult.stderr, /^最後の行\[guard\]/);
  assert.equal(runResult.log, output + '最後の行');
  assert.equal(runResult.result.bytes, Buffer.byteLength(runResult.log));
});
