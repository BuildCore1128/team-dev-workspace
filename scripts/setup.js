'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { engines } = require('../package.json');

function meetsNodeVersion(version, range = engines.node) {
  // shortcut: >= の最低バージョンのみ, engines.node に別形式が必要になったら拡張します。
  const actual = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version);
  const minimum = /^>=(\d+)\.(\d+)(?:\.(\d+))?$/.exec(range);
  if (!actual || !minimum) return false;
  for (let i = 1; i <= 3; i += 1) {
    const difference = Number(actual[i]) - Number(minimum[i] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return true;
}

function hasCommand(name) {
  const windows = process.platform === 'win32';
  const extensions = windows ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';') : [''];
  return (process.env.PATH ?? '').split(path.delimiter).some((entry) => {
    const directory = windows ? entry.replace(/^"|"$/g, '') : entry;
    return extensions.some((ext) => {
      const candidate = path.join(directory, name + ext);
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return fs.statSync(candidate).isFile();
      } catch {
        return false;
      }
    });
  });
}

function buildReport({ nodeVersion, npmAvailable, gitAvailable, browser, platform, arch }) {
  const supported = meetsNodeVersion(nodeVersion);
  const node = { status: supported ? 'OK' : 'NG', name: 'Node.js', message: `${nodeVersion}（必要なバージョンは ${engines.node} です。）` };
  if (!supported) {
    node.hint = 'Windows は winget install OpenJS.NodeJS.LTS、macOS は brew install node を実行してください。Linux はディストリビューションの手順か nvm を利用してください。';
  }
  return {
    checks: [
      node,
      { status: 'INFO', name: 'npm', message: npmAvailable ? '見つかりました。' : '見つかりませんでした。' },
      { status: 'INFO', name: 'git', message: gitAvailable ? '見つかりました。' : '見つかりませんでした。' },
      { status: browser ? 'OK' : 'INFO', name: 'e2e ブラウザ', message: browser
        ? `${browser} が見つかりました。`
        : 'Chrome / Edge が見つかりませんでした。E2E_BROWSER に実行ファイルのパスを指定できます。' },
      { status: 'INFO', name: 'OS', message: `${platform} / ${arch}` },
    ],
    nextSteps: [
      'npm test で自動テストを実行します。',
      'npm run e2e でブラウザの画面テストを実行します。',
      'npm start で開発サーバーを起動します。',
      'アプリを直接開くには、ファイル一覧で index.html をダブルクリックします。',
    ],
    exitCode: supported ? 0 : 1,
  };
}

function formatReport(report, args) {
  if (args.includes('--json')) return JSON.stringify(report, null, 2);
  const checks = report.checks.map(({ status, name, message, hint }) =>
    `[${status}] ${name} — ${message}${hint ? `\n  ${hint}` : ''}`);
  return [...checks, '', '次にやること', ...report.nextSteps.map((step) => `- ${step}`)].join('\n');
}

async function main() {
  let browser = null;
  try {
    const { findBrowser } = await import('../tests/e2e/cdp.mjs');
    browser = findBrowser();
  } catch {
    // e2e 用ブラウザの有無はアプリの起動に影響しません。
  }
  const report = buildReport({
    nodeVersion: process.versions.node,
    npmAvailable: hasCommand('npm'),
    gitAvailable: hasCommand('git'),
    browser,
    platform: process.platform,
    arch: process.arch,
  });
  console.log(formatReport(report, process.argv.slice(2)));
  process.exitCode = report.exitCode;
}

module.exports = { meetsNodeVersion, buildReport, formatReport };

if (require.main === module) main();
