// タスクスケジューラへの登録。`print` は何も変更しない。`install` は無人実行を始める操作なので、CEO の許可後にだけ実行する。
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { HARNESS_DIR } from './config.mjs';
import { HarnessError } from './util.mjs';

export function scheduleCommands(cfg) {
  const name = cfg.schedule.taskName;
  const node = process.execPath;
  const script = path.join(HARNESS_DIR, 'run.mjs');
  const minutes = cfg.schedule.everyMinutes;
  const ps = [
    `$action = New-ScheduledTaskAction -Execute '${node}' -Argument '"${script}" tick' -WorkingDirectory '${path.dirname(HARNESS_DIR)}'`,
    `$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Minutes ${minutes})`,
    // MultipleInstances=IgnoreNew: 前の tick が動いている間は起動しない（ロックと二重に防ぐ）。ExecutionTimeLimit で暴走を打ち切る
    `$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 3) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries`,
    `Register-ScheduledTask -TaskName '${name}' -Action $action -Trigger $trigger -Settings $settings -Description 'Recipe app autonomous development harness (one tick per run)' -Force | Out-Null`,
  ].join('\n');
  return { name, install: ps, uninstall: `Unregister-ScheduledTask -TaskName '${name}' -Confirm:$false`, query: `Get-ScheduledTask -TaskName '${name}' | Get-ScheduledTaskInfo | Format-List *` };
}

export function schedule(cfg, action) {
  const c = scheduleCommands(cfg);
  if (action === 'print') {
    console.log(`# タスク名: ${c.name}（${cfg.schedule.everyMinutes} 分ごとに tick を 1 回実行）\n# 登録するには、CEO の許可を得てから: node harness/run.mjs schedule install\n\n${c.install}`);
    return 0;
  }
  if (process.platform !== 'win32') throw new HarnessError('unknown', 'schedule は Windows のタスクスケジューラ用です');
  const script = action === 'install' ? c.install : action === 'uninstall' ? c.uninstall : null;
  if (!script) throw new HarnessError('unknown', 'schedule <print|install|uninstall>');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 60000, windowsHide: true });
  console.log(`${r.stdout || ''}${r.stderr || ''}`.trim() || `${action}: exit ${r.status}`);
  return r.status === 0 ? 0 : 1;
}
