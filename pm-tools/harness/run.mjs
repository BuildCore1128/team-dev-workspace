// 自律開発ハーネスの CLI。  node pm-tools/harness/run.mjs <command> [options]
//   tick                 1 回実行（スケジューラが呼ぶ）。--dry-run で次の行動だけ表示
//   status [--json]      状態の一覧
//   add --file <json>    企画を手で追加（提案と同じ検証を通す）
//   plan                 次の tick で企画を行うように要求
//   unblock <id> [--to STAGE] [--note ...]   BLOCKED を人の判断で解除
//   abandon <id> --note ...                  取り下げ
//   stop | resume        緊急停止ファイルの作成 / 削除（STOP があると tick は何もしない）
//   report [--write]     CEO への日次報告（韓国語）を生成
//   schedule <print|install|uninstall>        タスクスケジューラ（install は CEO の許可後にだけ実行）
//   doctor [--check-login]                   実行環境の点検。指定時だけ Claude / Codex のログイン状態も確認
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, loadEnvFiles } from './lib/config.mjs';
import { abandon, unblock } from './lib/machine.mjs';
import { addManualTask } from './lib/stages.mjs';
import { Store } from './lib/store.mjs';
import { makeCtx, tick } from './lib/tick.mjs';
import { doctor } from './lib/doctor.mjs';
import { buildReport, formatStatus } from './lib/report.mjs';
import { schedule } from './lib/schedule.mjs';
import { HarnessError, atomicWriteFile, localDay } from './lib/util.mjs';

const [cmd = 'help', ...rest] = process.argv.slice(2);
const opt = (name, def = null) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? (rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[i + 1] : true) : def; };
const positional = rest.filter((a, i) => !a.startsWith('--') && !(i > 0 && rest[i - 1].startsWith('--') && !['--json', '--write', '--dry-run'].includes(rest[i - 1])));

async function main() {
  const envFiles = loadEnvFiles({ inspect: cmd === 'doctor' });
  const cfg = loadConfig();
  const store = new Store(cfg);
  switch (cmd) {
    case 'tick': {
      const summary = await tick(cfg, store, { dryRun: Boolean(opt('dry-run')) });
      console.log(JSON.stringify(summary, null, 2));
      return summary.status === 'error' ? 1 : 0;
    }
    case 'status': {
      const state = store.load();
      if (opt('json')) console.log(JSON.stringify({ state, usage: store.usageToday(), limits: cfg.limits }, null, 2));
      else console.log(formatStatus(cfg, store, state));
      return 0;
    }
    case 'add': {
      const file = opt('file');
      if (!file || file === true) throw new HarnessError('unknown', '--file <json> が必要です');
      const state = store.load();
      const p = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
      const task = addManualTask(makeCtx(cfg, store, state), p);
      console.log(`追加しました: ${task.id} ${task.title}`);
      return 0;
    }
    case 'plan': {
      const state = store.load(); state.planRequested = true; store.save(state);
      console.log('次の tick で企画を行います');
      return 0;
    }
    case 'unblock': {
      const state = store.load(); const t = state.tasks[positional[0]];
      if (!t) throw new HarnessError('unknown', `タスクがありません: ${positional[0]}`);
      unblock(t, typeof opt('to') === 'string' ? opt('to') : undefined, String(opt('note', '手動で解除')));
      store.save(state); console.log(`${t.id}: BLOCKED → ${t.stage}`);
      return 0;
    }
    case 'abandon': {
      const state = store.load(); const t = state.tasks[positional[0]];
      if (!t) throw new HarnessError('unknown', `タスクがありません: ${positional[0]}`);
      abandon(t, String(opt('note', '取り下げ')));
      store.save(state); console.log(`${t.id}: CLOSED`);
      return 0;
    }
    case 'stop': store.requestStop(String(opt('note', 'manual'))); console.log(`緊急停止ファイルを作成しました: ${store.stopFile}`); return 0;
    case 'resume': store.clearStop(); console.log('緊急停止を解除しました'); return 0;
    case 'report': {
      const state = store.load();
      const text = buildReport(cfg, store, state);
      if (opt('write')) { const f = path.join(store.reportsDir, `${localDay()}.md`); atomicWriteFile(f, text); console.log(`書き込みました: ${f}`); } else console.log(text);
      return 0;
    }
    case 'schedule': return schedule(cfg, positional[0] || 'print');
    case 'doctor': return doctor(cfg, store, { envFiles, checkLogin: rest.includes('--check-login') });
    default:
      console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(0, 11).join('\n'));
      return cmd === 'help' ? 0 : 2;
  }
}

main().then((code) => { process.exitCode = code; }, (e) => {
  if (cmd === 'doctor' && !(e instanceof HarnessError)) {
    console.error('harness: 実行環境の点検を完了できませんでした');
    process.exitCode = 1;
    return;
  }
  console.error(`harness: ${e instanceof HarnessError ? `[${e.kind}] ` : ''}${e.message}`);
  process.exitCode = 1;
});
