'use strict';

const http = require('node:http');
const fs = require('node:fs');
const { realpath, stat, readFile } = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { parseArgs } = require('node:util');

const DEFAULT_ROOT = path.resolve(__dirname, '..');
const BLOCKED_ROOTS = new Set(['node_modules', 'pm-tools', 'scripts']);
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

function isBlocked(parts) {
  return parts.some((part) => part.startsWith('.')) || BLOCKED_ROOTS.has(parts[0]?.toLowerCase());
}

function validateRequestPath(url) {
  let decoded;
  try {
    // URL クラスで先に正規化すると、拒否すべき .. が消えます。
    decoded = decodeURIComponent(url.split('?', 1)[0]);
  } catch {
    return { status: 400 };
  }
  if (!decoded.startsWith('/') || decoded.includes('\0')) return { status: 400 };

  const parts = decoded.split(/[\\/]/).filter(Boolean);
  // Windows では代替データストリームや末尾の空白・ドットによる別名を拒否します。
  if (isBlocked(parts) || (process.platform === 'win32' && parts.some((part) => /:|[. ]$/.test(part)))) {
    return { status: 403 };
  }
  return { parts };
}

async function resolveInside(root, requested) {
  const target = await realpath(requested);
  const relative = path.relative(root, target);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
  return isBlocked(relative.split(path.sep)) ? null : target;
}

function sendError(res, status) {
  const body = `${http.STATUS_CODES[status]}\n`;
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function createServer({ root = DEFAULT_ROOT } = {}) {
  const realRoot = fs.realpathSync.native(root);
  if (!fs.statSync(realRoot).isDirectory()) throw new Error('--root にはディレクトリを指定してください。');

  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return sendError(res, 405);
    }

    const { status, parts } = validateRequestPath(req.url);
    if (status) return sendError(res, status);

    try {
      let file = await resolveInside(realRoot, path.join(realRoot, ...parts));
      if (!file) return sendError(res, 403);
      let info = await stat(file);
      if (info.isDirectory()) {
        file = await resolveInside(realRoot, path.join(file, 'index.html'));
        if (!file) return sendError(res, 403);
        info = await stat(file);
      }
      if (!info.isFile()) return sendError(res, 404);

      const body = req.method === 'HEAD' ? undefined : await readFile(file);
      res.writeHead(200, {
        'Content-Type': CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
        'Content-Length': body?.length ?? info.size,
      });
      res.end(body);
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes(error.code)) return sendError(res, 404);
      if (['EACCES', 'EPERM', 'ELOOP'].includes(error.code)) return sendError(res, 403);
      sendError(res, 500);
    }
  });
  server.on('connect', (_req, socket) => {
    socket.on('error', () => socket.destroy());
    socket.end([
      'HTTP/1.1 405 Method Not Allowed',
      'Allow: GET, HEAD',
      'Content-Type: text/plain; charset=utf-8',
      'Content-Length: 0',
      'Cache-Control: no-store',
      'X-Content-Type-Options: nosniff',
      'Connection: close',
      '',
      '',
    ].join('\r\n'), () => socket.destroy());
  });
  return server;
}

function openBrowser(url) {
  const [command, args] = process.platform === 'win32' ? ['cmd.exe', ['/d', '/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(command, args, { stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref();
}

function main() {
  const { values } = parseArgs({ options: {
    port: { type: 'string' },
    host: { type: 'string' },
    open: { type: 'boolean' },
    root: { type: 'string' },
  } });
  const portText = values.port ?? process.env.PORT ?? '8080';
  const port = Number(portText);
  if (!/^\d+$/.test(portText) || port > 65535) {
    throw new Error('--port または PORT には 0 から 65535 までの整数を指定してください。');
  }
  const host = values.host ?? '127.0.0.1';
  if (!host) throw new Error('--host にホスト名または IP アドレスを指定してください。');
  if (!['127.0.0.1', 'localhost', '::1'].includes(host.toLowerCase())) {
    console.warn('警告：同じネットワークの他の端末から見えます。');
  }

  const server = createServer({ root: values.root });
  server.on('error', (error) => {
    console.error(error.code === 'EADDRINUSE'
      ? `ポート ${port} は使用中です。--port で変更してください。`
      : `サーバーを起動できませんでした。${error.message}`);
    process.exitCode = 1;
  });
  function stop() {
    server.close();
    server.closeAllConnections();
  }
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  server.listen(port, host, () => {
    const bound = server.address();
    const address = bound.address === '0.0.0.0' ? '127.0.0.1' : bound.address === '::' ? '::1' : bound.address;
    const url = `http://${address.includes(':') ? `[${address}]` : address}:${bound.port}/`;
    console.log(`開発サーバーを起動しました。${url}`);
    if (values.open) openBrowser(url);
  });
}

module.exports = { createServer, validateRequestPath };

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`サーバーを起動できませんでした。${error.message}`);
    process.exitCode = 1;
  }
}
