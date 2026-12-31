// PM tool (outside the repo): mutation check of the DEVELOPER's T05 code with the PM-owned acceptance suite.
// mutation-t05.mjs mutates the PM *reference* implementation (its patterns do not match the developer's code),
// so this one targets the code Codex actually wrote. One deliberate bug at a time, in a scratch copy of the working tree.
// A mutant that the whole suite (unit + static + e2e) cannot kill is reported: either equivalent (explain it) or a hole in the tests.
// Usage: node mutation-t05-dev.mjs <repoRoot> [unit|all] [nameRegex]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const repo = process.argv[2];
const mode = process.argv[3] || 'all';
const only = process.argv[4] ? new RegExp(process.argv[4]) : null;
if (!repo) throw new Error('usage: node mutation-t05-dev.mjs <repoRoot> [unit|all] [nameRegex]');

// [name, file, find, replace, kind]  kind: 'logic' | 'ui' | 'equiv' (expected to survive; says why)
const M = [
  // ---- src/segment.js
  ['seg: normalizeKey keeps upper case', 'src/segment.js', '.toLowerCase().trim()', '.trim()', 'logic'],
  ['seg: katakana offset off by one', 'src/segment.js', 'kana.charCodeAt(0) - 0x60', 'kana.charCodeAt(0) - 0x61', 'logic'],
  ['seg: MAX_KEY_LENGTH 100 -> 101', 'src/segment.js', 'const MAX_KEY_LENGTH = 100;', 'const MAX_KEY_LENGTH = 101;', 'logic'],
  ['seg: limit check > becomes >=', 'src/segment.js', 'key.length > MAX_KEY_LENGTH', 'key.length >= MAX_KEY_LENGTH', 'logic'],
  ['seg: only "と" is a connective', 'src/segment.js', "Object.freeze(['と', 'や'])", "Object.freeze(['と'])", 'logic'],
  ['seg: exact match not tried first', 'src/segment.js', "if (lexicon.has(key)) return { kind: 'exact', items: [lexicon.get(key)] };", '', 'logic'],
  ['seg: tie merge uses union of required (misses ambiguity)', 'src/segment.js', 'required: new Set([...left.required].filter((id) => right.required.has(id))),', 'required: new Set([...left.required, ...right.required]),', 'logic'],
  ['seg: tie merge drops right.possible (misses ambiguity)', 'src/segment.js', 'possible: new Set([...left.possible, ...right.possible]),', 'possible: new Set([...left.possible]),', 'logic'],
  ['seg: prune skips ties (misses ambiguity)', 'src/segment.js', 'suffix.count + 1 > itemFirst.count', 'suffix.count + 1 >= itemFirst.count', 'logic'],
  ['seg: items cost nothing (token count wrong)', 'src/segment.js', 'count: suffix.count + 1,', 'count: suffix.count,', 'logic'],
  ['seg: connective may be followed by anything', 'src/segment.js', 'CONNECTIVES.includes(key[start]) ? needsItem : undefined', 'CONNECTIVES.includes(key[start]) ? afterItem[start + 1] : undefined', 'logic'],
  ['seg: word may start with a connective', 'src/segment.js', 'needsItem = itemFirst;', 'needsItem = afterItem[start];', 'logic'],
  ['seg: ambiguity never reported', 'src/segment.js', "if (needsItem.possible.size !== needsItem.required.size) return { kind: 'ambiguous', items: [] };", '', 'logic'],
  ['seg: items not in catalog order', 'src/segment.js', '(order.get(a) ?? items.length) - (order.get(b) ?? items.length)', '0', 'logic'],
  // ---- src/planner.js
  ['plan: budget 0 accepted (equivalent: with budget 0 nothing is eligible, so the result equals the early return)', 'src/planner.js', 'budget < 1', 'budget < 0', 'equiv'],
  ['plan: budget 5 accepted', 'src/planner.js', 'budget > 4', 'budget > 5', 'logic'],
  ['plan: missing count must be < budget', 'src/planner.js', 'countBits(missing) <= budget', 'countBits(missing) < budget', 'logic'],
  ['plan: tie goes to the later plan', 'src/planner.js', 'if (gain > bestGain) {', 'if (gain >= bestGain) {', 'logic'],
  ['plan: size 1 plans skipped', 'src/planner.js', 'let size = 1;', 'let size = 2;', 'logic'],
  ['plan: only (ingredient/seasoning) ignored', 'src/planner.js', "const allowed = only === 'ingredient' || only === 'seasoning' ? masksByType.get(only) ?? 0 : fullMask;", 'const allowed = fullMask;', 'logic'],
  ['near: maxMissing 4 accepted', 'src/planner.js', 'maxMissing > 3', 'maxMissing > 4', 'logic'],
  ['near: maxMissing 0 accepted (equivalent: count > 0 && count <= 0 is never true, so the result equals the early return)', 'src/planner.js', 'maxMissing < 1', 'maxMissing < 0', 'equiv'],
  ['near: preferred genres ignored in order', 'src/planner.js', '|| Number(preferred.has(b.recipe.genre)) - Number(preferred.has(a.recipe.genre))', '', 'logic'],
  ['near: already-makeable recipes listed', 'src/planner.js', 'if (count > 0 && count <= maxMissing)', 'if (count >= 0 && count <= maxMissing)', 'logic'],
  ['verify: upper lane (recipes 17..31) dropped', 'src/planner.js', 'const hasUpperLane = rules.length > 16;', 'const hasUpperLane = rules.length > 30;', 'logic'],
  ['verify: 32 recipes accepted', 'src/planner.js', 'rules.length > 31', 'rules.length > 32', 'logic'],
  ['planner: 31 items accepted', 'src/planner.js', 'items.length > 30', 'items.length > 31', 'logic'],
  ['verify: maxCandidates takes the last count (equivalent: the last state is the full pantry, which has the most candidates because the rule is monotone)', 'src/planner.js', 'maxCandidates = Math.max(maxCandidates, count);', 'maxCandidates = count;', 'equiv'],
  ['verify: monotonicity probe skipped (equivalent: the rule is monotone by definition)', 'src/planner.js', 'monotonicityViolations += 1;', 'monotonicityViolations += 0;', 'equiv'],
  ['plan: early exit when all unlocked removed (equivalent: performance only)', 'src/planner.js', 'if (bestGain === eligible.length) break;', '', 'equiv'],
  // ---- src/search.js
  ['search: tiled words reported as unrecognized', 'src/search.js', "if (kind === 'exact' || kind === 'tiled') {", "if (kind === 'exact') {", 'logic'],
  ['search: ambiguous words treated as recognized', 'src/search.js', "if (kind === 'exact' || kind === 'tiled') {", "if (kind !== 'unresolved') {", 'logic'],
  // ---- src/app.js
  ['ui: near-miss list shows 6', 'src/app.js', '.slice(0, 5)', '.slice(0, 6)', 'ui'],
  ['ui: near-miss maxMissing 2 -> 3', 'src/app.js', 'maxMissing: 2', 'maxMissing: 3', 'ui'],
  ['ui: shopping budget 3 -> 4', 'src/app.js', "budget: 3, only: 'any'", "budget: 4, only: 'any'", 'ui'],
  ['ui: shopping plan shown with zero gain', 'src/app.js', 'if (gain > 0) {', 'if (gain >= 0) {', 'ui'],
  ['ui: assist panels dropped for no-match', 'src/app.js', "if (status === 'ok' || status === 'no-match') renderSuggestions(recognized);", "if (status === 'ok') renderSuggestions(recognized);", 'ui'],
  ['ui: genre preference not passed to nearMisses', 'src/app.js', 'nearMisses({ have, genres: settings.genres, maxMissing: 2 })', 'nearMisses({ have, genres: [], maxMissing: 2 })', 'ui'],
  ['ui: home seasonings not counted as owned', 'src/app.js', '[...new Set([...recognized, ...settings.seasonings])]', '[...new Set([...recognized])]', 'ui'],
  ['ui: near-miss labels joined with a different separator', 'src/app.js', "const labels = missing.map((id) => itemLabels.get(id)).join('、');", "const labels = missing.map((id) => itemLabels.get(id)).join('・');", 'ui'],
  ['ui: near-miss text loses 「あと」', 'src/app.js', '：あと${labels}', '：${labels}', 'ui'],
  ['ui: near-miss item has no data-recipe-id', 'src/app.js', 'item.dataset.recipeId = recipeId;', '', 'ui'],
  // ---- index.html
  ['html: segment.js script missing', 'index.html', '  <script src="./src/segment.js" defer></script>\n', '', 'ui'],
  ['html: planner.js script missing', 'index.html', '  <script src="./src/planner.js" defer></script>\n', '', 'ui'],
];

function copyTree(dest) {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(repo, dest, { recursive: true, filter: (s) => !/[\\/](\.git|\.tmp|node_modules)([\\/]|$)/.test(s) });
}
function run(cmd, args, cwd, timeout) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout, windowsHide: true });
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}`, timedOut: r.error?.code === 'ETIMEDOUT' };
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-mutdev-'));
const dir = path.join(work, 'm');
const rows = [];
const t0 = Date.now();

copyTree(dir);
const tb = Date.now();
const base = run(process.execPath, ['--test'], dir, 180000);
console.log(`baseline unit: exit ${base.code} (${Math.round((Date.now() - tb) / 1000)}s)`);
if (base.code !== 0) { console.log(base.out.slice(-2000)); process.exit(2); }

for (const [name, file, find, repl, kind] of M) {
  if (only && !only.test(name)) continue;
  copyTree(dir);
  const p = path.join(dir, file);
  const src = fs.readFileSync(p, 'utf8');
  const n = src.split(find).length - 1;
  if (n !== 1) { rows.push({ name, kind, result: `BAD-MUTANT (pattern occurs ${n}x)` }); console.log(`?? ${name}: pattern occurs ${n}x`); continue; }
  fs.writeFileSync(p, src.replace(find, () => repl));
  const unit = run(process.execPath, ['--test'], dir, 180000);
  let result;
  if (unit.code !== 0) {
    const failing = [...unit.out.matchAll(/^\s*✖ (.+?) \(/gm)].map((m) => m[1]).filter((x) => !/^failing tests/.test(x)).slice(0, 2);
    result = `KILLED by unit/static  [${[...new Set(failing)].join(' | ')}]`;
  } else if (mode === 'unit') {
    result = 'SURVIVED unit (e2e not run)';
  } else {
    const t1 = Date.now();
    const e2e = run(process.execPath, ['tests/e2e/ui.e2e.mjs'], dir, 300000);
    const failed = [...e2e.out.matchAll(/^\s+FAIL (.+)$/gm)].map((m) => m[1]);
    if (e2e.timedOut) result = 'e2e TIMEOUT';
    else if (e2e.code !== 0) result = `KILLED by e2e (${failed.length} scenario(s) failed, ${Math.round((Date.now() - t1) / 1000)}s)  [${[...new Set(failed.map((f) => f.replace(/^(http-subpath|file)\s*/, '')))].slice(0, 2).join(' | ')}]`;
    else result = `*** SURVIVED unit + e2e *** (${Math.round((Date.now() - t1) / 1000)}s)`;
  }
  rows.push({ name, kind, result });
  const bad = /SURVIVED|TIMEOUT/.test(result) && kind !== 'equiv';
  console.log(`${bad ? '!!' : kind === 'equiv' && /SURVIVED/.test(result) ? 'eq' : 'ok'} [${kind}] ${name}\n     -> ${result}`);
}

fs.rmSync(work, { recursive: true, force: true });
const survived = rows.filter((r) => /SURVIVED|BAD-MUTANT|TIMEOUT/.test(r.result));
const unexpected = survived.filter((r) => r.kind !== 'equiv' || /BAD-MUTANT/.test(r.result));
console.log(`\nmutants: ${rows.length}, killed: ${rows.length - survived.length}, survived/bad: ${survived.length} (expected-equivalent: ${survived.length - unexpected.length}, UNEXPECTED: ${unexpected.length})  (${Math.round((Date.now() - t0) / 1000)}s)`);
for (const s of survived) console.log(` - ${s.kind === 'equiv' && !/BAD/.test(s.result) ? '[equivalent, expected]' : '[UNEXPECTED]'} ${s.name}: ${s.result}`);
process.exit(unexpected.length ? 1 : 0);
