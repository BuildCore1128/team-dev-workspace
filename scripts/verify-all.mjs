import { readFileSync } from 'node:fs';
import { runGuarded } from './guard.mjs';

const scripts = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts;
const tests = [
  ['test', 300, 120],
  ['test:guard-process', 120, 60],
  ['e2e', 600, 180],
  ['e2e:chat', 300, 120],
  ['e2e:recommend', 300, 120],
  ['e2e:pantry', 300, 120],
  ['e2e:photo', 300, 120],
  ['e2e:profile', 300, 120],
  ...(Object.hasOwn(scripts, 'e2e:plan') ? [['e2e:plan', 300, 120]] : []),
  ...(Object.hasOwn(scripts, 'e2e:detail') ? [['e2e:detail', 300, 120]] : []),
  ...(Object.hasOwn(scripts, 'e2e:shopping') ? [['e2e:shopping', 300, 120]] : []),
  ...(Object.hasOwn(scripts, 'e2e:i18n') ? [['e2e:i18n', 300, 120]] : []),
  ['worker:check', 180, 90],
  ['worker:e2e', 600, 120],
  ['harness:test', 300, 120],
];

async function main(args) {
  if (args.length === 1 && args[0] === '--list') {
    for (const [name, timeout, idle] of tests) console.log(`${name}\t全体 ${timeout}s\t無出力 ${idle}s`);
    return 0;
  }
  const only = args[0] === '--only' && args.length === 2 ? args[1].split(',') : [];
  if (args.length && (!only.length || only.some(name => !tests.some(([test]) => test === name)))) {
    console.error('使い方: node scripts/verify-all.mjs [--list | --only <試験名,試験名> ]');
    return 2;
  }

  const rows = [];
  for (const [name, timeout, idle] of tests) {
    if (only.length && !only.includes(name)) continue;
    try {
      const result = await runGuarded({ name, command: 'npm', args: ['run', name], timeoutMs: timeout * 1000, idleMs: idle * 1000 });
      rows.push({
        名前: name, 結果: result.outcome.toUpperCase(), 終了コード: result.exitCode,
        秒: (result.durationMs / 1000).toFixed(1), ログ: result.logFile,
      });
    } catch (error) {
      console.error(`[guard] ${name} の結果を記録できませんでした (${error.code ?? 'guard'})。`);
      rows.push({ 名前: name, 結果: 'FAIL', 終了コード: 1, 秒: '—', ログ: '—' });
    }
  }
  console.table(rows);
  return rows.every(row => row.結果 === 'PASS') ? 0 : 1;
}

process.exitCode = await main(process.argv.slice(2));
