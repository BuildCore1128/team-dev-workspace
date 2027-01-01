import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WRANGLER = 'wrangler@4.176.0';
export const WORKER_CONFIG = 'worker/wrangler.jsonc';
const root = fileURLToPath(new URL('..', import.meta.url));
const envFile = 'worker/.env';

export function spawnWrangler(args, { env = process.env, ...options } = {}) {
  let executable = 'npx';
  let prefix = ['--yes', WRANGLER];
  if (env.WRANGLER_JS) {
    executable = process.execPath;
    prefix = [resolve(env.WRANGLER_JS)];
  } else if (process.platform === 'win32') {
    const candidates = [dirname(process.execPath), ...(env.PATH ?? '').split(delimiter)]
      .map(dir => join(dir, 'node_modules/npm/bin/npx-cli.js'));
    if (env.npm_execpath) candidates.unshift(join(dirname(env.npm_execpath), 'npx-cli.js'));
    const npx = candidates.find(candidate => existsSync(candidate));
    if (!npx) throw new Error('npx が見つかりません。WRANGLER_JS に wrangler.js のパスを指定してください。');
    executable = process.execPath;
    prefix.unshift(npx);
  }
  const childEnv = { ...env, WRANGLER_SEND_METRICS: 'false' };
  return spawn(executable, [...prefix, ...args], { cwd: root, env: childEnv, windowsHide: true, ...options });
}

function runWrangler(args, capture = false) {
  return new Promise((resolve, reject) => {
    const child = spawnWrangler(args, { stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit' });
    let output = '';
    if (capture) {
      for (const stream of [child.stdout, child.stderr]) {
        stream.setEncoding('utf8');
        stream.on('data', chunk => { output += chunk; });
      }
    }
    child.once('error', reject);
    child.once('close', code => resolve({ code: code ?? 1, output }));
  });
}

async function main(args) {
  if (args.some(arg => arg === '--env' || arg.startsWith('--env='))) {
    console.error('--env は指定できません。');
    return 1;
  }
  const [command] = args;
  if (args.length !== 1 || !['check', 'dev', 'deploy'].includes(command)) {
    console.error('使い方: node scripts/worker-tool.mjs check|dev|deploy');
    return 1;
  }

  const config = ['--config', WORKER_CONFIG];
  if (command === 'check') {
    return (await runWrangler(['deploy', '--dry-run', ...config, '--outdir', '.tmp/worker-dry-run'])).code;
  }
  if (command === 'dev') {
    if (!existsSync(resolve(root, envFile))) {
      console.error('worker/.env.example を worker/.env にコピーし、GEMINI_API_KEY に鍵を入れてください。');
      return 1;
    }
    return (await runWrangler(['dev', ...config, '--port', '8787', '--ip', '127.0.0.1', '--env-file', envFile])).code;
  }
  const { code, output } = await runWrangler(['whoami'], true);
  if (code !== 0 || !/\byou are logged in\b/i.test(output)) {
    console.error(`先に npx ${WRANGLER} login を実行してください。`);
    return 1;
  }
  return (await runWrangler(['deploy', ...config])).code;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch {
    console.error('Wrangler を起動できませんでした。Node.js または WRANGLER_JS の設定を確認してください。');
    process.exitCode = 1;
  }
}
