// PM tool (outside the repo): differential fuzz of the developer's src/ against the PM reference implementation.
// Usage: node diff-fuzz.mjs <repoRoot> [cases]
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = process.argv[2];
const N = Number(process.argv[3] || 30000);
if (!repo) throw new Error('usage: node diff-fuzz.mjs <repoRoot> [cases]');

const dev = {
  catalog: require(path.join(repo, 'src', 'catalog.js')),
  search: require(path.join(repo, 'src', 'search.js')),
  storage: require(path.join(repo, 'src', 'storage.js')),
};
const ref = {
  catalog: require(path.join(here, 'reference', 'src', 'catalog.js')),
  search: require(path.join(here, 'reference', 'src', 'search.js')),
  storage: require(path.join(here, 'reference', 'src', 'storage.js')),
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(777);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const chance = (p) => rnd() < p;

const aliases = ref.catalog.ITEMS.flatMap((i) => i.aliases);
const ids = ref.catalog.ITEMS.map((i) => i.id);
const seasoningIds = ref.catalog.ITEMS.filter((i) => i.type === 'seasoning').map((i) => i.id);
const genreIds = ref.catalog.GENRES.map((g) => g.id);
const JUNK = ['', ' ', '\u3000', '😀', '🍳卵', '\u0000', '\u200b卵', '卵\u200b', 'ｱｲｳ', 'ＡＢＣ', 'ﾀﾏｺﾞ', 'ｶﾞ', 'ｶﾞｷﾞ', 'ー', '〜', '~', '＝', 'ǅ', 'İ', 'ß', 'ẞ', 'ﬁ', '㈱', '①', '卵卵', 'たまごたまご',
  '__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty', 'valueOf', '<script>', "'; DROP TABLE", 'a'.repeat(5000), '卵'.repeat(3000), 'にんじん', '肉', '豚', '鶏'];
const SEPS = ['、', ',', '，', ';', '；', '/', '／', '・', '。', ' ', '\u3000', '\n', '\r\n', '\t', '\u00a0', '、、', ' 、 ', '､', '､ '];
const NASTY_ARGS = [undefined, null, 0, 1, true, false, '', 'str', [], {}, () => 1, Symbol('s'), NaN, 10n];

function randomWord() {
  const r = rnd();
  if (r < 0.55) return pick(aliases);
  if (r < 0.7) return pick(JUNK);
  if (r < 0.8) return pick(aliases).toUpperCase();
  if (r < 0.9) return pick(aliases).normalize('NFKD');
  return String.fromCodePoint(0x20 + Math.floor(rnd() * 0xd000));
}

function randomArgs() {
  if (chance(0.03)) return pick(NASTY_ARGS);
  const n = Math.floor(rnd() * 12);
  let input = '';
  for (let i = 0; i < n; i += 1) input += randomWord() + pick(SEPS);
  if (chance(0.03)) input = pick(NASTY_ARGS);
  const mk = (pool) => {
    if (chance(0.03)) return pick(NASTY_ARGS);
    const out = [];
    const k = Math.floor(rnd() * (pool.length + 4));
    for (let i = 0; i < k; i += 1) out.push(chance(0.85) ? pick(pool) : pick([...JUNK, 1, null, undefined, {}, [], ...ids, '__proto__']));
    return out;
  };
  const o = {};
  if (chance(0.97)) o.input = input;
  if (chance(0.95)) o.seasonings = mk(seasoningIds);
  if (chance(0.95)) o.genres = mk(genreIds);
  return o;
}

let bad = 0;
const fail = (kind, args, a, b) => {
  bad += 1;
  if (bad <= 5) console.log(`MISMATCH [${kind}]\n  args=${JSON.stringify(args)?.slice(0, 300)}\n  dev=${JSON.stringify(a)?.slice(0, 300)}\n  ref=${JSON.stringify(b)?.slice(0, 300)}`);
};

// ---- search ----
for (let i = 0; i < N; i += 1) {
  const args = randomArgs();
  let a;
  let b;
  let ea = null;
  let eb = null;
  try { a = dev.search.search(args); } catch (e) { ea = e; }
  try { b = ref.search.search(args); } catch (e) { eb = e; }
  if (ea) { fail('search threw', args, String(ea), b); continue; }
  if (eb) continue; // reference may throw on pathological args; the spec says never throw, developer is stricter => fine
  try { assert.deepEqual(a, b); } catch { fail('search', args, a, b); }
  // purity: second call identical
  try { assert.deepEqual(dev.search.search(args), a); } catch { fail('search not deterministic', args, a, a); }
}

// ---- normalizeKey / splitInput / resolveItem ----
for (let i = 0; i < N; i += 1) {
  const x = chance(0.1) ? pick(NASTY_ARGS) : randomWord() + (chance(0.3) ? pick(SEPS) + randomWord() : '');
  for (const fn of ['normalizeKey', 'splitInput', 'resolveItem']) {
    let a; let b; let ea = null;
    try { a = dev.search[fn](x); } catch (e) { ea = e; }
    try { b = ref.search[fn](x); } catch { b = '<ref threw>'; }
    if (ea) fail(`${fn} threw`, x, String(ea), b);
    else if (b !== '<ref threw>') { try { assert.deepEqual(a, b); } catch { fail(fn, x, a, b); } }
  }
}

// ---- storage ----
function randomRaw() {
  const r = rnd();
  if (r < 0.1) return pick(NASTY_ARGS);
  const arr = (pool) => (chance(0.1) ? pick(NASTY_ARGS) : Array.from({ length: Math.floor(rnd() * 8) }, () => (chance(0.8) ? pick(pool) : pick([...JUNK, 1, null, {}, [], '__proto__', 'constructor']))));
  const o = {};
  if (chance(0.9)) o.version = chance(0.8) ? 1 : pick(['1', 2, 0, null, 1.0000001, -1, NaN]);
  if (chance(0.9)) o.configured = chance(0.5) ? true : pick([false, 'true', 1, null, 0, [], {}]);
  if (chance(0.9)) o.genres = arr(genreIds);
  if (chance(0.9)) o.seasonings = arr(seasoningIds);
  if (chance(0.2)) o.extra = { deep: [1, 2, 3] };
  return o;
}
for (let i = 0; i < N; i += 1) {
  const raw = randomRaw();
  let a; let b; let ea = null;
  try { a = dev.storage.sanitizeSettings(raw); } catch (e) { ea = e; }
  b = ref.storage.sanitizeSettings(raw);
  if (ea) fail('sanitize threw', raw, String(ea), b);
  else { try { assert.deepEqual(a, b); } catch { fail('sanitize', raw, a, b); } }

  let serialized;
  try { serialized = JSON.stringify(raw); } catch { serialized = 'null'; }
  const text = chance(0.15) ? pick(['', '{', 'null', '[]', '"x"', '1', 'true', '{"version":1}', '\u0000', '{"__proto__":{"x":1},"version":1,"configured":true}']) : serialized;
  const mk = (t) => ({ getItem: () => t, setItem() {} });
  let la; let lb; let el = null;
  try { la = dev.storage.loadSettings(mk(text)); } catch (e) { el = e; }
  lb = ref.storage.loadSettings(mk(text));
  if (el) fail('load threw', text, String(el), lb);
  else { try { assert.deepEqual(la, lb); } catch { fail('load', text, la, lb); } }

  const written = [];
  const okA = dev.storage.saveSettings({ getItem: () => null, setItem: (k, v) => written.push([k, v]) }, raw);
  const written2 = [];
  const okB = ref.storage.saveSettings({ getItem: () => null, setItem: (k, v) => written2.push([k, v]) }, raw);
  try { assert.deepEqual([okA, written], [okB, written2]); } catch { fail('save', raw, [okA, written], [okB, written2]); }
}
// storage objects that misbehave
const evil = [null, undefined, {}, { getItem: 5 }, { getItem() { throw new Error('x'); }, setItem() { throw new Error('y'); } }, { getItem: () => ({}), setItem() {} }, { getItem: () => 123, setItem() {} }];
for (const s of evil) {
  for (const [name, call] of [['load', (m) => m.loadSettings(s)], ['save', (m) => m.saveSettings(s, { version: 1, configured: true, genres: [], seasonings: [] })]]) {
    let a; let b; let ea = null;
    try { a = call(dev.storage); } catch (e) { ea = e; }
    b = call(ref.storage);
    if (ea) fail(`${name} threw on evil storage`, String(s), String(ea), b);
    else { try { assert.deepEqual(a, b); } catch { fail(`${name} evil`, String(s), a, b); } }
  }
}
for (const root of [null, undefined, {}, { localStorage: null }, { localStorage: {} }, { localStorage: { getItem() {}, setItem() {} } }]) {
  const a = dev.storage.getLocalStorage(root);
  const b = ref.storage.getLocalStorage(root);
  // dev is allowed to be stricter (returns null for objects without getItem/setItem)
  if (a !== b && !(a === null && b && typeof b === 'object')) fail('getLocalStorage', String(root), a, b);
}

// ---- catalog vs reference (everything except steps wording) ----
const strip = (c) => JSON.parse(JSON.stringify({
  GENRES: c.GENRES,
  ITEMS: c.ITEMS.map((i) => ({ id: i.id, type: i.type, label: i.label })),
  RECIPES: c.RECIPES.map((r) => ({ id: r.id, name: r.name, genre: r.genre, minutes: r.minutes, required: r.required, ing: r.ingredients.map((x) => JSON.stringify(Object.entries(x).sort())).sort() })),
}));
try { assert.deepEqual(strip(dev.catalog), strip(ref.catalog)); } catch (e) { fail('catalog', '', 'differs', String(e.message).slice(0, 200)); }

console.log(`differential fuzz: ${N} search + ${N}x3 normalize/split/resolve + ${N} storage rounds -> ${bad === 0 ? 'NO differences' : bad + ' differences'}`);
process.exit(bad ? 1 : 0);
