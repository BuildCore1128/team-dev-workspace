// PM tool: generate the T05 fixtures (segmentation + planner) from the brute-force oracles in the repo's tests/helpers.
// The expected values are produced by the exponential oracle, never by the reference implementation.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const repo = process.argv[2];
if (!repo) throw new Error('usage: node gen-t05.mjs <repoRoot>');
const require = createRequire(import.meta.url);
const oracle = require(path.join(repo, 'tests/helpers/oracle-t05.js'));
const contract = JSON.parse(fs.readFileSync(path.join(repo, 'tests/fixtures/recipe-contract.json'), 'utf8'));
const aliasFx = JSON.parse(fs.readFileSync(path.join(repo, 'tests/fixtures/alias-cases.json'), 'utf8'));
const { items, recipes } = contract;
const ids = items.map((i) => i.id);
const seasoningIds = items.filter((i) => i.type === 'seasoning').map((i) => i.id);

// PM-minimum lexicon (developer extras must not change these goldens)
const lexicon = new Map(aliasFx.resolve.map(([t, id]) => [oracle.normalizeKey(t), id]));
const analyze = (w) => oracle.bruteAnalyze(w, lexicon, items);

// ---------------- word-level cases ----------------
const WORDS = [
  ['W01', 'exact match is tried first', '卵'],
  ['W02', 'exact: トマトケチャップ is ONE item (ketchup), not tomato+ketchup', 'トマトケチャップ'],
  ['W03', 'exact: ウインナーソーセージ (long alias beats ウインナー+ソーセージ)', 'ウインナーソーセージ'],
  ['W04', 'two items, no separator', '卵ご飯'],
  ['W05', 'three items, no separator, kanji', '卵ご飯玉ねぎ'],
  ['W06', 'all hiragana, no separator', 'たまごごはんたまねぎ'],
  ['W07', 'half-width katakana + kanji', 'ﾀﾏｺﾞ玉ねぎ'],
  ['W08', 'connective と', '卵とご飯と玉ねぎ'],
  ['W09', 'connective や', '卵や豆腐'],
  ['W10', 'katakana ト is the connective と after normalisation', '卵ト玉ねぎ'],
  ['W11', 'と inside a word must not be eaten: 玉ねぎ + とまと', '玉ねぎとまと'],
  ['W12', 'とうふ is one item, not と + うふ', 'ごはん卵とうふ'],
  ['W13', 'ねぎ + とうふ', 'ねぎとうふ'],
  ['W14', 'three items incl. connective-looking prefix', 'わかめとうふみそ'],
  ['W15', 'order inside a tiled word follows the catalog (egg before rice)', 'ご飯卵'],
  ['W16', 'duplicates collapse', '卵たまご卵'],
  ['W17', 'same item through different aliases', 'ミニトマトとトマト'],
  ['W18', 'longest alias wins: トマトケチャップ + 卵 is {egg, ketchup}', 'トマトケチャップ卵'],
  ['W19', 'ケチャップ + トマト (reverse) is two items', 'ケチャップトマト'],
  ['W20', 'ウインナーソーセージ + チーズ', 'ウインナーソーセージチーズ'],
  ['W21', 'all-or-nothing: ねぎま contains ねぎ but is NOT ねぎ', 'ねぎま'],
  ['W22', 'all-or-nothing: 卵 + unknown ⇒ whole word unresolved', '卵にんじん'],
  ['W23', 'trailing connective is not allowed', '卵と'],
  ['W24', 'leading connective is not allowed', 'と卵'],
  ['W25', 'adjacent connectives are not allowed', '卵とと豆腐'],
  ['W26', 'connective between non-items', 'とや'],
  ['W27', 'a lone connective', 'と'],
  ['W28', 'unknown word', 'にんじん'],
  ['W29', 'category words never resolve (肉, 豚, 鶏)', '肉'],
  ['W30', 'Object.prototype names', '__proto__'],
  ['W31', 'upper-case full-width Latin alias', 'ＳＰＡＧＨＥＴＴＩ'],
  ['W32', 'latin alias + kana item', 'spaghettiソーセージ'],
  ['W33', 'empty string', ''],
  ['W34', 'whitespace only', '  '],
  ['W35', 'seasonings can be tiled too', '塩油しょうゆ'],
  ['W36', 'long kana alias', '鶏がらスープの素ごま油'],
  ['W37', '13 ingredients glued together', 'たまごごはんたまねぎ豚肉鶏肉キムチねぎトマト豆腐わかめスパゲッティソーセージチーズ'],
  ['W38', 'the 100 limit: exactly 100 code units of 卵 is still tiled', '卵'.repeat(100)],
  ['W39', 'over the limit: 101 code units is refused (not tiled)', '卵'.repeat(101)],
  ['W40', 'html-ish text is just unresolved', '<img'],
];
const wordCases = WORDS.map(([id, title, word]) => ({ id, title, word, expect: analyze(word) }));

// ---------------- synthetic lexicon cases (injected Map) ----------------
const SYN = [
  ['L01', 'two minimal tilings with different item sets ⇒ ambiguous', [['あい', 'X'], ['いう', 'Y'], ['あ', 'Z'], ['う', 'W']], 'あいう'],
  ['L02', 'fewer tokens wins even if another tiling exists', [['あい', 'X'], ['あ', 'Y'], ['い', 'Z']], 'あい'],
  ['L03', 'fewer tokens wins in a longer word', [['あいう', 'X'], ['あい', 'Y'], ['う', 'Z']], 'あいうあい'],
  ['L04', 'same item set via different tilings is fine (tiled, not ambiguous)', [['あい', 'X'], ['あ', 'X'], ['い', 'X'], ['う', 'Y']], 'あいう'],
  ['L05', 'ambiguity needs the SAME minimal token count', [['ab', 'X'], ['a', 'Y'], ['b', 'Z'], ['c', 'W']], 'abc'],
  ['L06', 'connective と is only between items', [['あ', 'X'], ['い', 'Y']], 'あといあ'],
  ['L07', 'a lexicon key may contain と', [['あと', 'X'], ['い', 'Y']], 'あとい'],
  ['L08', 'と as separator vs part of a key: 2-token tilings with different sets', [['あと', 'X'], ['あ', 'Y'], ['い', 'Z']], 'あとい'],
  ['L09', 'unknown item ids sort after catalog ids, then by id', [['あ', 'zeta'], ['い', 'alpha'], ['う', 'egg']], 'あいう'],
  ['L10', 'empty lexicon', [], 'あ'],
];
const synCases = SYN.map(([id, title, pairs, word]) => ({
  id, title, lexicon: pairs, word, expect: oracle.bruteAnalyze(word, new Map(pairs), items),
}));

// ---------------- search-level cases ----------------
const searchOracle = (args) => {
  const split = (t) => t.normalize('NFKC').split(/[、,;\/・。\s]+/).map((s) => s.trim()).filter(Boolean);
  const words = split(args.input);
  if (!words.length) return { status: 'empty-input', matches: [], preferred: [], recognized: [], unrecognized: [] };
  const cmp = oracle.orderOf(items);
  void cmp;
  const rec = []; const unr = []; const seen = new Set();
  for (const w of words) {
    const a = analyze(w);
    if (a.kind === 'exact' || a.kind === 'tiled') { for (const id of a.items) if (!rec.includes(id)) rec.push(id); }
    else { const k = oracle.normalizeKey(w); if (!seen.has(k)) { seen.add(k); unr.push(w); } }
  }
  const have = new Set([...rec, ...(args.seasonings || []).filter((s) => seasoningIds.includes(s))]);
  const genres = args.genres || [];
  const m = recipes.filter((r) => r.required.every((x) => have.has(x))).map((r) => ({ r, p: genres.includes(r.genre) }))
    .sort((a, b) => (b.p - a.p) || (a.r.minutes - b.r.minutes) || (a.r.id < b.r.id ? -1 : a.r.id > b.r.id ? 1 : 0));
  return { status: m.length ? 'ok' : 'no-match', matches: m.map((x) => x.r.id), preferred: m.filter((x) => x.p).map((x) => x.r.id), recognized: rec, unrecognized: unr };
};
const S = [
  ['S01', 'README example typed with no separators', { input: '卵ご飯玉ねぎ', seasonings: ['salt', 'oil'] }],
  ['S02', 'all hiragana, no separators', { input: 'たまごごはんたまねぎ', seasonings: ['salt', 'oil'] }],
  ['S03', 'と connectives and typed seasonings', { input: '卵とご飯と玉ねぎと塩と油', seasonings: [] }],
  ['S04', 'reordered words: recognized follows the catalog order inside a word', { input: 'ご飯卵玉ねぎ', seasonings: ['salt', 'oil'] }],
  ['S05', 'ねぎま is reported, not partially understood', { input: 'ねぎま、卵', seasonings: seasoningIds }],
  ['S06', 'all-or-nothing: 卵にんじん drops the whole word', { input: '卵にんじん', seasonings: seasoningIds }],
  ['S07', 'トマトケチャップ卵', { input: 'トマトケチャップ卵', seasonings: seasoningIds }],
  ['S08', 'mix of separated and glued words', { input: '卵ご飯、玉ねぎ、にんじん', seasonings: ['salt', 'oil'] }],
  ['S09', 'trailing connective makes that word unresolved only', { input: '卵と、ご飯と玉ねぎ', seasonings: ['salt', 'oil'] }],
  ['S10', '101 code units is refused and reported', { input: '卵'.repeat(101), seasonings: seasoningIds }],
  ['S11', 'duplicate glued words collapse', { input: '卵たまご卵、ご飯、玉ねぎ', seasonings: ['salt', 'oil'] }],
  ['S12', 'genre preference still applies to tiled input', { input: '卵ご飯玉ねぎ鶏肉', seasonings: seasoningIds, genres: ['japanese'] }],
  ['S13', 'unresolved dedup uses the normalised key (にんじん == ニンジン)', { input: 'にんじん、ニンジン、卵', seasonings: seasoningIds }],
  ['S14', 'everything glued: 13 ingredients', { input: 'たまごごはんたまねぎ豚肉鶏肉キムチねぎトマト豆腐わかめスパゲッティソーセージチーズ', seasonings: seasoningIds }],
].map(([id, title, args]) => ({ id, title, genres: [], seasonings: [], ...args, expect: searchOracle({ genres: [], ...args }) }));

// ---------------- planner cases ----------------
const GREEDY_TRAP = ids.filter((id) => !['salt', 'oil', 'pork', 'wakame', 'soy-sauce', 'miso', 'mirin', 'sesame-oil'].includes(id));
const P = [
  ['P01', 'empty pantry, budget 3, anything', { have: [], budget: 3, only: 'any' }],
  ['P02', 'empty pantry, budget 1 (nothing is unlocked by one item)', { have: [], budget: 1, only: 'any' }],
  ['P03', 'greedy trap: every single item adds 0, salt+oil adds 5', { have: GREEDY_TRAP, budget: 2, only: 'any' }],
  ['P04', 'same pantry, budget 1 ⇒ nothing', { have: GREEDY_TRAP, budget: 1, only: 'any' }],
  ['P05', 'same pantry, seasonings only', { have: GREEDY_TRAP, budget: 2, only: 'seasoning' }],
  ['P06', 'same pantry, ingredients only (salt/oil are not allowed)', { have: GREEDY_TRAP, budget: 2, only: 'ingredient' }],
  ['P07', 'all ingredients owned, no seasonings, budget 2, seasonings only', { have: items.filter((i) => i.type === 'ingredient').map((i) => i.id), budget: 2, only: 'seasoning' }],
  ['P08', 'all ingredients owned, no seasonings, budget 4, seasonings only', { have: items.filter((i) => i.type === 'ingredient').map((i) => i.id), budget: 4, only: 'seasoning' }],
  ['P09', 'nothing left to gain', { have: ids, budget: 3, only: 'any' }],
  ['P10', 'unknown ids in have are ignored', { have: ['egg', 'rice', 'onion', 'no-such-item', '__proto__', 'constructor'], budget: 2, only: 'any' }],
  ['P11', 'invalid budgets give the empty plan', { have: ['egg'], budget: 0, only: 'any' }],
  ['P12', 'tie-break: smaller set first, then lexicographically smallest', { have: ['egg', 'sugar'], budget: 2, only: 'any' }],
  ['P13', 'budget 4 is allowed', { have: ['egg', 'rice'], budget: 4, only: 'any' }],
  ['P14', 'budget 5 is refused', { have: ['egg', 'rice'], budget: 5, only: 'any' }],
  ['P15', 'duplicates in have change nothing', { have: ['egg', 'egg', 'rice', 'rice', 'salt'], budget: 2, only: 'any' }],
].map(([id, title, args]) => ({ id, title, ...args, expect: oracle.brutePlan(args.have, args.budget, args.only, items, recipes) }));

const NM = [
  ['N01', 'one missing item', { have: ['egg', 'rice', 'salt', 'oil'], genres: [], maxMissing: 1 }],
  ['N02', 'up to two missing, genre order inside the same missing-count', { have: ['egg', 'rice', 'salt', 'oil'], genres: ['western'], maxMissing: 2 }],
  ['N03', 'empty pantry, maxMissing 3', { have: [], genres: [], maxMissing: 3 }],
  ['N04', 'everything owned ⇒ no near misses', { have: ids, genres: [], maxMissing: 3 }],
  ['N05', 'maxMissing out of range ⇒ []', { have: ['egg'], genres: [], maxMissing: 4 }],
  ['N06', 'maxMissing 0 ⇒ []', { have: ['egg'], genres: [], maxMissing: 0 }],
  ['N07', 'missing items are in catalog order', { have: ['egg'], genres: [], maxMissing: 3 }],
  ['N08', 'unknown ids ignored', { have: ['egg', 'x', '__proto__'], genres: ['nope'], maxMissing: 2 }],
].map(([id, title, args]) => ({ id, title, ...args, expect: oracle.bruteNearMisses(args.have, args.genres, args.maxMissing, items, recipes) }));

const out = path.join(repo, 'tests', 'fixtures');
const J = (o) => JSON.stringify(o, null, 2) + '\n';
fs.writeFileSync(path.join(out, 'segment-cases.json'), J({
  _note: 'PM-owned. DO NOT EDIT. Expected values come from the brute-force oracle in tests/helpers/oracle-t05.js using the PM-minimum lexicon (alias-cases.json).',
  words: wordCases, synthetic: synCases, search: S,
}));
fs.writeFileSync(path.join(out, 'planner-cases.json'), J({
  _note: 'PM-owned. DO NOT EDIT. Expected values come from the brute-force oracle in tests/helpers/oracle-t05.js.',
  plans: P, nearMisses: NM,
}));

for (const c of wordCases) console.log(c.id, c.word.length > 24 ? `${c.word.slice(0, 20)}…(${c.word.length})` : JSON.stringify(c.word), '->', c.expect.kind, JSON.stringify(c.expect.items));
for (const c of synCases) console.log(c.id, JSON.stringify(c.word), '->', c.expect.kind, JSON.stringify(c.expect.items));
for (const c of S) console.log(c.id, c.expect.status, JSON.stringify(c.expect.matches), 'rec=' + JSON.stringify(c.expect.recognized), 'unr=' + JSON.stringify(c.expect.unrecognized.map((x) => (x.length > 12 ? `${x.slice(0, 6)}…(${x.length})` : x))));
for (const c of P) console.log(c.id, JSON.stringify({ add: c.expect.add, gain: c.expect.gain, unlocks: c.expect.unlocks }));
for (const c of NM) console.log(c.id, c.expect.length, JSON.stringify(c.expect.slice(0, 3)));
