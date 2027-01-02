import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Node's default test discovery also loads this launcher.
if (!process.execArgv.includes('--test') && !process.env.NODE_TEST_CONTEXT) {
  const testPath = fileURLToPath(new URL('../tests/unit/guard-process.test.mjs', import.meta.url));
  const child = spawn(process.execPath, ['--test', '--test-reporter=tap', testPath], {
    env: { ...process.env, GUARD_PROCESS_TESTS: '1' },
    stdio: ['inherit', 'pipe', 'inherit'],
  });
  let output = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    output += chunk;
    process.stdout.write(chunk);
  });
  child.on('error', error => {
    console.error(`ガードの試験を起動できませんでした (${error.code ?? 'spawn'})。`);
    process.exitCode = 1;
  });
  child.on('close', code => {
    if (code !== 0) {
      process.exitCode = code ?? 1;
    } else if (!/^# pass 6$/m.test(output) || !/^# skipped 0$/m.test(output)) {
      console.error('ガードの試験結果が成功6件・スキップ0件であることを確認できませんでした。');
      process.exitCode = 1;
    }
  });
}
