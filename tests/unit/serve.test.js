'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { spawnSync } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('../../scripts/serve.js');

const host = '127.0.0.1';
let server;
let port;

async function listen(instance) {
  const ready = once(instance, 'listening');
  instance.listen(0, host);
  await ready;
  return instance.address().port;
}

function close(instance) {
  return new Promise((resolve) => instance.close(resolve));
}

function request(url, method = 'GET', targetPort = port) {
  return new Promise((resolve, reject) => {
    // path を直接渡し、クライアント側の URL 正規化を避けます。
    const req = http.request({ host, port: targetPort, path: url, method, agent: false, timeout: 5000 }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('connect', (res, socket) => {
      socket.destroy();
      resolve({ status: res.statusCode, headers: res.headers });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error(`HTTP timeout for ${method} ${url}`)));
    req.end();
  });
}

before(async () => {
  server = createServer();
  port = await listen(server);
});
after(() => server && close(server));

test('GET / returns index.html with the expected response headers', async () => {
  const { status, headers, body } = await request('/');
  assert.equal(status, 200);
  assert.equal(headers['content-type'], 'text/html; charset=utf-8');
  assert.equal(Number(headers['content-length']), body.length);
  assert.equal(headers['cache-control'], 'no-store');
  assert.equal(headers['x-content-type-options'], 'nosniff');
  assert.match(body.toString(), /<!doctype html>/i);
});

test('GET / returns 200 with a Windows 8.3 root path', async (t) => {
  if (process.platform !== 'win32') return t.skip('Windows 8.3 paths require Windows');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'recipe-serve-short-root-'));
  let shortRootServer;
  t.after(async () => {
    if (shortRootServer) await close(shortRootServer);
    fs.rmSync(root, { recursive: true, force: true });
  });

  const longRoot = fs.realpathSync.native(root);
  const result = spawnSync('cmd.exe', ['/d', '/u', '/s', '/c', `"for %I in ("${longRoot}") do @echo %~sI"`], {
    encoding: 'utf16le', windowsVerbatimArguments: true, windowsHide: true,
  });
  if (result.status !== 0) return t.skip(`Cannot get a Windows 8.3 path with cmd.exe (${result.error?.code ?? result.status})`);
  const shortRoot = result.stdout.trim();
  if (!shortRoot || path.relative(longRoot, shortRoot) === '') return t.skip('No Windows 8.3 alias is available for the test directory');
  assert.equal(path.relative(longRoot, fs.realpathSync.native(shortRoot)), '');

  fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html>');
  shortRootServer = createServer({ root: shortRoot });
  const shortRootPort = await listen(shortRootServer);
  assert.equal((await request('/', 'GET', shortRootPort)).status, 200);
});

test('GET /src/app.js serves JavaScript and ignores the query', async () => {
  const { status, headers } = await request('/src/app.js?ignored=%');
  assert.equal(status, 200);
  assert.match(headers['content-type'], /javascript; charset=utf-8/);
});

test('GET /package.json is allowed', async () => {
  const { status, headers } = await request('/package.json');
  assert.equal(status, 200);
  assert.equal(headers['content-type'], 'application/json; charset=utf-8');
});

for (const url of [
  '/../package.json', '/%2e%2e/package.json', '/..%5cpackage.json',
  '/.git/config', '/.env', '/pm-tools/harness/run.mjs', '/scripts/serve.js', '/node_modules/x',
]) {
  test(`GET ${url} is forbidden`, async () => {
    assert.equal((await request(url)).status, 403);
  });
}

test('missing paths and directories without index.html return 404', async () => {
  assert.equal((await request('/does-not-exist.html')).status, 404);
  assert.equal((await request('/src/')).status, 404);
});

test('POST returns 405 and lists the allowed methods', async () => {
  const { status, headers } = await request('/', 'POST');
  assert.equal(status, 405);
  assert.equal(headers.allow, 'GET, HEAD');
});

test('CONNECT also returns 405', async () => {
  const { status, headers } = await request('localhost:80', 'CONNECT');
  assert.equal(status, 405);
  assert.equal(headers.allow, 'GET, HEAD');
});

test('HEAD / returns the GET length without a body', async () => {
  const get = await request('/');
  const head = await request('/', 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.body.length, 0);
  assert.equal(Number(head.headers['content-length']), get.body.length);
});

test('invalid encoding and encoded NUL return 400', async () => {
  assert.equal((await request('/%')).status, 400);
  assert.equal((await request('/%00')).status, 400);
});

test('directory links cannot serve files outside the root or inside an excluded directory', async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'recipe-serve-'));
  const root = path.join(base, 'site');
  const outside = path.join(base, 'outside');
  const excluded = path.join(root, 'scripts');
  let linkedServer;
  t.after(async () => {
    if (linkedServer) await close(linkedServer);
    fs.rmSync(base, { recursive: true, force: true });
  });
  fs.mkdirSync(root);
  for (const dir of [outside, excluded]) {
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html>');
  }
  try {
    const type = process.platform === 'win32' ? 'junction' : 'dir';
    fs.symlinkSync(outside, path.join(root, 'outside-link'), type);
    fs.symlinkSync(excluded, path.join(root, 'excluded-link'), type);
  } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP'].includes(error.code)) throw error;
    t.skip(`Directory links are unavailable (${error.code})`);
    return;
  }

  linkedServer = createServer({ root });
  const linkedPort = await listen(linkedServer);
  assert.equal((await request('/outside-link/', 'GET', linkedPort)).status, 403);
  assert.equal((await request('/outside-link/index.html', 'GET', linkedPort)).status, 403);
  assert.equal((await request('/excluded-link/', 'GET', linkedPort)).status, 403);
});
