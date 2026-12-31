// PM tool: mutation check of the acceptance suite. Applies one deliberate bug at a time to the reference
// implementation (in a scratch copy) and records which layer (unit/static vs e2e) catches it.
// Usage: node mutation.mjs <scratchDir> [unit|all]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const scratch = process.argv[2];
const mode = process.argv[3] || 'all';
const only = process.argv[4] ? new RegExp(process.argv[4]) : null; // optional: run only mutants whose name matches
if (!scratch) throw new Error('usage: node mutation.mjs <scratchDir> [unit|all] [nameRegex]');

// [name, file, find, replace, kind]  kind: 'logic' (unit should kill) | 'ui' (e2e should kill if unit does not)
const M = [
  // ---- segment.js ----
  ['seg: exact match not tried first', 'src/segment.js', "if (lexicon.has(key)) return { kind: 'exact', items: [lexicon.get(key)] };", '', 'logic'],
  ['seg: limit 100 -> 101', 'src/segment.js', 'var MAX_KEY_LENGTH = 100;', 'var MAX_KEY_LENGTH = 101;', 'logic'],
  ['seg: connective may start a word', 'src/segment.js', 'if (f !== 1) continue;', '', 'logic'],
  ['seg: connective costs 1 token', 'src/segment.js', 'c = here;\n            } else {', 'c = here + 1;\n            } else {', 'logic'],
  ['seg: ends without an item (trailing connective ok)', 'src/segment.js', 'var end = at(L, 1, must !== undefined ? 1 : 0);', 'var end = at(L, 0, must !== undefined ? 1 : 0);', 'logic'],
  ['seg: ambiguity never reported', 'src/segment.js', 'if (ambiguous) return { kind: \'ambiguous\', items: [] };', '', 'logic'],
  ['seg: only "avoid item" ambiguity probe (misses "use extra item")', 'src/segment.js', '} else if (shortest(L, edges, id, undefined, false).min === base.min) {\n        ambiguous = true;\n      }', '}', 'logic'],
  ['seg: only "use extra item" probe (misses "avoid item")', 'src/segment.js', 'if (shortest(L, edges, undefined, id, false).min === base.min) ambiguous = true;', '', 'logic'],
  ['seg: items not in catalog order', 'src/segment.js', '.sort(comparator(items))', '.sort()', 'logic'],
  ['seg: fewest-tokens rule removed (item tokens cost 0)', 'src/segment.js', 'c = here + 1;', 'c = here;', 'logic'],
  ['seg: key/word NFKC-only (no kana folding)', 'src/segment.js', ".replace(/[\\u30A1-\\u30F6]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0x60); });", ';', 'logic'],
  ['seg: buildLexicon silently overwrites collisions', 'src/segment.js', "throw new Error('alias collision: \"' + alias + '\" belongs to both ' + lexicon.get(key) + ' and ' + item.id);", '', 'logic'],
  ['seg: exponential enumeration of tilings', 'src/segment.js', 'var base = shortest(L, edges, undefined, undefined, true);', 'var __n = 0; (function walk(i) { if (i === L) { __n += 1; return; } edges[i].forEach(function (e) { if (__n < 5e7) walk(e.j); }); }(0)); var base = shortest(L, edges, undefined, undefined, true);', 'logic'],
  ['seg: lexicon is a plain object (prototype keys)', 'src/search.js', "var key = normalizeKey(text);\n    if (!key) return null;\n    return lexicon.has(key) ? lexicon.get(key) : null;", "var key = normalizeKey(text);\n    if (!key) return null;\n    var o = {}; lexicon.forEach(function (v, k) { o[k] = v; });\n    return o[key] || null;", 'logic'],
  ['search: tiled words reported as unrecognized', 'src/search.js', "if (r.kind === 'exact' || r.kind === 'tiled') {", "if (r.kind === 'exact') {", 'logic'],
  ['search: ambiguous words treated as recognized', 'src/search.js', "if (r.kind === 'exact' || r.kind === 'tiled') {", "if (r.kind === 'exact' || r.kind === 'tiled' || r.kind === 'ambiguous') {", 'logic'],
  // ---- planner.js ----
  ['plan: greedy instead of exact', 'src/planner.js', 'for (var size = 1; size <= budget; size += 1) {', 'for (var size = Math.min(1, budget); size <= Math.min(1, budget); size += 1) {', 'logic'],
  ['plan: prefers larger sets on ties', 'src/planner.js', 'if (gain > 0 && (best === null || gain > best.gain)) best = { gain: gain, mask: mask };', 'if (gain > 0 && (best === null || gain >= best.gain)) best = { gain: gain, mask: mask };', 'logic'],
  ['plan: budget 5 accepted', 'src/planner.js', 'budget < 1 || budget > 4', 'budget < 1 || budget > 5', 'logic'],
  ['plan: only filter ignored', 'src/planner.js', "(mode === 'any' || item.type === mode)", 'true', 'logic'],
  ['plan: unlocks not sorted', 'src/planner.js', '.sort(byDisplay).map(function (r) { return r.id; });\n      return { add: idsOf(best.mask)', '.map(function (r) { return r.id; });\n      return { add: idsOf(best.mask)', 'logic'],
  ['plan: counts recipes already makeable', 'src/planner.js', 'var gain = popcount(makeableMask(have | mask) & ~base);', 'var gain = popcount(makeableMask(have | mask));', 'logic'],
  ['plan: mutates have via sort', 'src/planner.js', 'var have = toMask(a.have);\n      var pool = [];', 'if (Array.isArray(a.have)) a.have.sort(); var have = toMask(a.have);\n      var pool = [];', 'logic'],
  ['near: includes recipes with 0 missing', 'src/planner.js', 'if (n >= 1 && n <= maxMissing)', 'if (n >= 0 && n <= maxMissing)', 'logic'],
  ['near: maxMissing 4 allowed', 'src/planner.js', 'maxMissing < 1 || maxMissing > 3', 'maxMissing < 1 || maxMissing > 4', 'logic'],
  ['near: genre does not matter', 'src/planner.js', '|| (Number(preferred(y.r)) - Number(preferred(x.r)))', '', 'logic'],
  ['near: genre outranks missing count', 'src/planner.js', 'return (x.missing.length - y.missing.length)\n          || (Number(preferred(y.r)) - Number(preferred(x.r)))', 'return (Number(preferred(y.r)) - Number(preferred(x.r)))\n          || (x.missing.length - y.missing.length)', 'logic'],
  ['verify: monotonicity probe skipped', 'src/planner.js', 'for (var b = 0; b < n; b += 1) if ((c & ~table[t | (1 << b)]) !== 0) violations += 1;', '', 'logic'],
  ['verify: histogram off by one state', 'src/planner.js', 'histogram[popcount(c)] += 1;', 'if (t !== 0) histogram[popcount(c)] += 1;', 'logic'],
  ['verify: runs the full search() per state', 'src/planner.js', 'for (var s = 0; s < N; s += 1) table[s] = makeableMask(s);', 'var __S = require("./search.js"); for (var s = 0; s < N; s += 1) { __S.search({ input: "卵", seasonings: [], genres: [] }); table[s] = makeableMask(s); }', 'logic'],
  ['verify: 25-item universe not refused', 'src/planner.js', 'if (n > 26) throw', 'if (n > 99) throw', 'logic'],
  ['createPlanner: unknown required id tolerated', 'src/planner.js', "if (!bit.has(id)) throw new Error('recipe ' + r.id + ' requires unknown item ' + id);", 'if (!bit.has(id)) return m;', 'logic'],
  // ---- ui for T05 ----
  ['ui: near-miss list shown on empty input', 'src/app.js', "if (result.status === 'empty-input') {\n      var empty = make('div', 'message');", "if (result.status === 'empty-input') {\n      renderAssist({ recognized: [] });\n      var empty = make('div', 'message');", 'ui'],
  ['ui: near-miss uses all genres instead of settings', 'src/app.js', 'genres: settings.genres, maxMissing: 2', 'genres: [], maxMissing: 2', 'ui'],
  ['ui: near-miss limit 5 -> 9', 'src/app.js', '.slice(0, 5);', '.slice(0, 9);', 'ui'],
  ['ui: shopping plan budget 3 -> 2', 'src/app.js', "budget: 3, only: 'any'", "budget: 2, only: 'any'", 'ui'],
  ['ui: shopping plan ignores the seasonings of the settings', 'src/app.js', 'var have = result.recognized.concat(settings.seasonings.filter(function (id) { return result.recognized.indexOf(id) < 0; }));', 'var have = result.recognized.slice();', 'ui'],
  ['ui: near-miss rendered as recipe-card', 'src/app.js', "li.setAttribute('data-testid', 'near-miss-item');", "li.setAttribute('data-testid', 'recipe-card');", 'ui'],
  ['ui: assist panels dropped for no-match', 'src/app.js', "els.results.appendChild(renderNoMatch());\n      renderAssist(result);", 'els.results.appendChild(renderNoMatch());', 'ui'],
  ['html: planner.js script missing', 'index.html', '  <script src="./src/planner.js" defer></script>\n', '', 'ui'],
];

function copyScratch(dest) {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(scratch, dest, { recursive: true, filter: (s) => !s.includes(`${path.sep}.tmp`) });
}
function run(cmd, args, cwd, timeout) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout, windowsHide: true });
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}`, timedOut: r.error?.code === 'ETIMEDOUT' };
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-mut-'));
const dir = path.join(work, 'm');
const rows = [];
const t0 = Date.now();

// baseline
copyScratch(dir);
const base = run(process.execPath, ['--test'], dir, 120000);
console.log(`baseline unit: exit ${base.code}`);
if (base.code !== 0) { console.log(base.out.slice(-2000)); process.exit(2); }

for (const [name, file, find, repl, kind] of M) {
  if (only && !only.test(name)) continue;
  copyScratch(dir);
  const p = path.join(dir, file);
  const src = fs.readFileSync(p, 'utf8');
  const n = src.split(find).length - 1;
  if (n !== 1) { rows.push({ name, result: `BAD-MUTANT (pattern occurs ${n}x)` }); console.log(`?? ${name}: pattern occurs ${n}x`); continue; }
  fs.writeFileSync(p, src.replace(find, () => repl));
  const unit = run(process.execPath, ['--test'], dir, 120000);
  let result;
  if (unit.code !== 0) {
    const failing = [...unit.out.matchAll(/^\s*✖ (.+?) \(/gm)].map((m) => m[1]).slice(0, 2);
    result = `KILLED by unit/static  [${failing.join(' | ')}]`;
  } else if (mode === 'unit') {
    result = 'SURVIVED unit (e2e not run)';
  } else {
    const t1 = Date.now();
    const e2e = run(process.execPath, ['tests/e2e/ui.e2e.mjs'], dir, 240000);
    const failed = [...e2e.out.matchAll(/^\s+FAIL (.+)$/gm)].map((m) => m[1]);
    if (e2e.timedOut) result = 'e2e TIMEOUT';
    else if (e2e.code !== 0) result = `KILLED by e2e (${failed.length} scenario(s) failed, ${Math.round((Date.now() - t1) / 1000)}s)  [${[...new Set(failed.map((f) => f.replace(/^(http-subpath|file) \/ /, '')))].slice(0, 2).join(' | ')}]`;
    else result = `*** SURVIVED unit + e2e *** (${Math.round((Date.now() - t1) / 1000)}s)`;
  }
  rows.push({ name, kind, result });
  console.log(`${result.startsWith('***') || result.startsWith('SURV') || result.startsWith('e2e T') ? '!!' : 'ok'} [${kind}] ${name}\n     -> ${result}`);
}

const survived = rows.filter((r) => /SURVIVED|BAD-MUTANT|TIMEOUT/.test(r.result));
console.log(`\nmutants: ${rows.length}, killed: ${rows.length - survived.length}, survived/bad: ${survived.length}  (${Math.round((Date.now() - t0) / 1000)}s)`);
for (const s of survived) console.log(` - ${s.name}: ${s.result}`);
fs.rmSync(work, { recursive: true, force: true });
process.exit(survived.length ? 1 : 0);
