// PM tool: detect edits to PM-owned files. The manifest lives OUTSIDE the repo.
//   node guard.mjs snapshot <repo>   -> writes guard-manifest.json
//   node guard.mjs check <repo>      -> exit 1 if a PM-owned file changed / appeared / vanished
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const manifestPath = path.join(here, 'guard-manifest.json');
const [cmd, repo] = process.argv.slice(2);
if (!['snapshot', 'check'].includes(cmd) || !repo) throw new Error('usage: node guard.mjs <snapshot|check> <repoRoot>');

const OWNED_DIRS = ['tests', 'docs'];
const OWNED_FILES = ['AGENTS.md', 'package.json', '.gitignore', 'README.md'];
// Codex may add files only under tests/unit/ (its own tests). Everything else under tests/ and docs/ is PM-owned.
// docs/HOW_IT_WORKS.md appeared untracked on 2026-12-30 22:12 and was not written by the PM or by a task run from here.
const FREE = [/^tests\/unit\//, /^tests\/\.tmp\//, /^docs\/HOW_IT_WORKS\.md$/];

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const rel = (f) => path.relative(repo, f).split(path.sep).join('/');

function current() {
  const files = [];
  for (const d of OWNED_DIRS) { const p = path.join(repo, d); if (fs.existsSync(p)) files.push(...walk(p)); }
  for (const f of OWNED_FILES) { const p = path.join(repo, f); if (fs.existsSync(p)) files.push(p); }
  const map = {};
  for (const f of files) { const r = rel(f); if (!FREE.some((re) => re.test(r))) map[r] = sha(f); }
  return map;
}

if (cmd === 'snapshot') {
  const m = current();
  fs.writeFileSync(manifestPath, JSON.stringify(m, null, 2) + '\n');
  console.log(`snapshot: ${Object.keys(m).length} PM-owned files`);
} else {
  const want = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const got = current();
  const problems = [];
  for (const [f, h] of Object.entries(want)) {
    if (!(f in got)) problems.push(`DELETED  ${f}`);
    else if (got[f] !== h) problems.push(`MODIFIED ${f}`);
  }
  for (const f of Object.keys(got)) if (!(f in want)) problems.push(`ADDED    ${f}`);
  if (problems.length) { console.log('PM-owned files changed:\n  ' + problems.join('\n  ')); process.exit(1); }
  console.log(`guard: ok (${Object.keys(want).length} PM-owned files unchanged)`);
}
