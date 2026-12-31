// PM tool (outside the repo): one-shot acceptance check. Never trusts the developer's report.
// Usage: node accept.mjs <repoRoot> [T01|T02|T05]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = process.argv[2];
const task = process.argv[3] || 'T05';
if (!repo) throw new Error('usage: node accept.mjs <repoRoot> [T01|T02]');

const rows = [];
function step(name, cmd, args, { cwd = repo, timeout = 300000, parse } = {}) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout, windowsHide: true });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  const pass = r.status === 0;
  rows.push({ name, pass, detail: parse ? parse(out) : '', out });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${parse ? '  — ' + parse(out) : ''}`);
  return { pass, out };
}
const counts = (o) => ['tests', 'pass', 'fail'].map((k) => `${k} ${(o.match(new RegExp(`^ℹ ${k} (\\d+)`, 'm')) || [])[1] ?? '?'}`).join(' / ');
const failing = (o) => [...new Set([...o.matchAll(/^\s*✖ (.+?) \(/gm)].map((m) => m[1]))].slice(0, 8);

step('guard: PM-owned files unchanged', process.execPath, [path.join(here, 'guard.mjs'), 'check', repo], { parse: (o) => o.trim().split('\n').slice(-6).join(' | ') });

const files = fs.readdirSync(path.join(repo, 'src')).sort();
const wantFiles = task === 'T01' ? ['catalog.js', 'search.js', 'storage.js'] : task === 'T02' ? ['app.js', 'catalog.js', 'search.js', 'storage.js'] : ['app.js', 'catalog.js', 'planner.js', 'search.js', 'segment.js', 'storage.js'];
const filesOk = JSON.stringify(files) === JSON.stringify(wantFiles);
rows.push({ name: 'src/ contains exactly the expected files', pass: filesOk, detail: files.join(', ') });
console.log(`${filesOk ? 'PASS' : 'FAIL'}  src/ contains exactly the expected files — ${files.join(', ')}`);

const frozen = ['catalog.js', 'search.js', 'storage.js'];
const git = spawnSync('git', ['diff', '--stat', '--', ...frozen.map((f) => `src/${f}`)], { cwd: repo, encoding: 'utf8' });
console.log(`INFO  T01 files vs. working tree (untracked, so diff is empty by design): ${git.stdout.trim() || '(n/a)'}`);

const unit = step('npm test', process.execPath, ['--test'], { parse: (o) => `${counts(o)}${failing(o).length ? '  failing: ' + failing(o).join(' | ') : ''}` });
if (!unit.pass) {
  // fall back to the same thing the developer might have used, to see whether failure is environmental
  step('npm test (isolation none)', process.execPath, ['--test', '--test-isolation=none'], { parse: counts });
}

if (task === 'T02' || task === 'T05') {
  const e2e = step('npm run e2e (http-subpath + file://)', process.execPath, ['tests/e2e/ui.e2e.mjs'], {
    timeout: 420000,
    parse: (o) => {
      const sum = (o.match(/^e2e: .*$/m) || ['e2e: no summary line'])[0];
      const fails = [...o.matchAll(/^\s+FAIL (.+)$/gm)].map((m) => m[1]);
      return `${sum}${fails.length ? '\n        ' + fails.join('\n        ') : ''}`;
    },
  });
  if (!e2e.pass) {
    const detail = e2e.out.split('\n').filter((l) => /^\s{6}\S|FAIL/.test(l)).slice(0, 60).join('\n');
    console.log('\n--- first failure details ---\n' + detail);
  }
}

const bad = rows.filter((r) => !r.pass);
console.log(`\n${task}: ${bad.length ? 'NOT ACCEPTED' : 'ACCEPTED'} (${rows.length - bad.length}/${rows.length} checks passed)`);
process.exit(bad.length ? 1 : 0);
