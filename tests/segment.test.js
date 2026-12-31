'use strict';
// PM-owned acceptance test (T05: word segmentation). DO NOT EDIT.
// The expected values come from an exponential brute-force oracle (tests/helpers/oracle-t05.js).
// The implementation must be a different, efficient algorithm that agrees with it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load } = require('./helpers/load.js');
const oracle = require('./helpers/oracle-t05.js');

const seg = load('segment.js');
const catalog = load('catalog.js');
const { words, synthetic } = fixture('segment-cases.json');
const aliasFx = fixture('alias-cases.json');
const { items } = fixture('recipe-contract.json');

// The PM-minimum lexicon, independent of whatever extra aliases the developer added to catalog.js.
const pmLexicon = new Map(aliasFx.resolve.map(([text, id]) => [oracle.normalizeKey(text), id]));

test('constants', () => {
  assert.equal(seg.MAX_KEY_LENGTH, 100);
  assert.deepEqual([...seg.CONNECTIVES], ['と', 'や']);
});

test('normalizeKey agrees with the oracle and is total', () => {
  const samples = [...aliasFx.resolve.map((r) => r[0]), ...aliasFx.unresolved, 'ＳＰＡＧＨＥＴＴＩ', 'ﾀﾏｺﾞ', ' 卵 ', '', 'ー', '〜'];
  for (const s of samples) assert.equal(seg.normalizeKey(s), oracle.normalizeKey(s), JSON.stringify(s));
  for (const v of [undefined, null, 5, {}, [], true]) assert.equal(seg.normalizeKey(v), '');
});

test('buildLexicon: Map of normalised key -> item id, covers every PM alias, loud on collisions', () => {
  const lex = seg.buildLexicon(catalog.ITEMS);
  assert.ok(lex instanceof Map);
  for (const [text, id] of aliasFx.resolve) assert.equal(lex.get(oracle.normalizeKey(text)), id, text);
  for (const text of aliasFx.unresolved) assert.equal(lex.has(oracle.normalizeKey(text)), false, text);
  assert.equal(lex.has('__proto__'), false);
  assert.throws(() => seg.buildLexicon([{ id: 'a', aliases: ['x'] }, { id: 'b', aliases: ['X'] }]), Error);
  assert.doesNotThrow(() => seg.buildLexicon([{ id: 'a', aliases: ['たまご', 'タマゴ'] }]));
});

for (const c of words) {
  test(`${c.id}: ${c.title}`, () => {
    const before = JSON.stringify([...pmLexicon]);
    const got = seg.analyzeWord(c.word, pmLexicon, items);
    assert.deepEqual(Object.keys(got).sort(), ['items', 'kind']);
    assert.deepEqual(got, c.expect);
    assert.equal(JSON.stringify([...pmLexicon]), before, 'analyzeWord must not mutate the lexicon');
  });
}

for (const c of synthetic) {
  test(`${c.id}: ${c.title}`, () => {
    const got = seg.analyzeWord(c.word, new Map(c.lexicon), items);
    assert.deepEqual(got, c.expect);
  });
}

test('analyzeWord returns fresh arrays on every call', () => {
  const a = seg.analyzeWord('卵ご飯', pmLexicon, items);
  a.items.push('x');
  assert.deepEqual(seg.analyzeWord('卵ご飯', pmLexicon, items), { kind: 'tiled', items: ['egg', 'rice'] });
});

test('analyzeWord never throws on non-strings', () => {
  for (const v of [undefined, null, 0, 1, {}, [], true, Symbol('s')]) {
    assert.deepEqual(seg.analyzeWord(v, pmLexicon, items), { kind: 'unresolved', items: [] });
  }
});

// ---------- differential test against the brute-force oracle on random tiny lexicons ----------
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
const rnd = mulberry32(5150);
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const ALPHA = ['a', 'b', 'c', 'と'];
const IDS = ['egg', 'rice', 'onion', 'zz1', 'zz2', 'aaa'];

test('4000 random (lexicon, word) pairs agree with the brute-force oracle', () => {
  for (let n = 0; n < 4000; n += 1) {
    const lex = new Map();
    const keys = 2 + Math.floor(rnd() * 6);
    for (let i = 0; i < keys; i += 1) {
      const len = 1 + Math.floor(rnd() * 3);
      lex.set(Array.from({ length: len }, () => pick(ALPHA)).join(''), pick(IDS));
    }
    const word = Array.from({ length: 1 + Math.floor(rnd() * 10) }, () => pick(ALPHA)).join('');
    const want = oracle.bruteAnalyze(word, lex, items);
    const got = seg.analyzeWord(word, new Map(lex), items);
    assert.deepEqual(got, want, `lexicon=${JSON.stringify([...lex])} word=${word}`);
  }
});

// ---------- scale: brute force is hopeless here, so the expected values are derived by hand ----------
test('scale: 100 characters over a lexicon with huge numbers of tilings finishes instantly', () => {
  const lex = new Map([['a', 'X'], ['aa', 'X'], ['aaa', 'X']]);
  const t0 = performance.now();
  assert.deepEqual(seg.analyzeWord('a'.repeat(100), lex, items), { kind: 'tiled', items: ['X'] });
  assert.ok(performance.now() - t0 < 1000, 'must be polynomial (the number of tilings is astronomically large)');
});

test('scale: fewest-tokens rule picks 50 x "aa" for 100 characters, and 49 x "aa" + "a" for 99', () => {
  const lex = new Map([['a', 'X'], ['aa', 'Y']]);
  const t0 = performance.now();
  assert.deepEqual(seg.analyzeWord('a'.repeat(100), lex, items), { kind: 'tiled', items: ['Y'] });
  assert.deepEqual(seg.analyzeWord('a'.repeat(99), lex, items), { kind: 'tiled', items: ['X', 'Y'] });
  assert.ok(performance.now() - t0 < 1000);
});

test('scale: 2^20 equally-short tilings with pairwise different item sets => ambiguous, without blowing up', () => {
  const lex = new Map();
  let word = '';
  for (let i = 0; i < 20; i += 1) {
    const u = String.fromCodePoint(0x4e00 + 3 * i);
    const v = String.fromCodePoint(0x4e00 + 3 * i + 1);
    const w = String.fromCodePoint(0x4e00 + 3 * i + 2);
    lex.set(u + v, `P${i}`); // [uv][w]  ->  P_i + C_i
    lex.set(v + w, `Q${i}`); // [u][vw]  ->  A_i + Q_i
    lex.set(u, `A${i}`);
    lex.set(w, `C${i}`);
    word += u + v + w;
  }
  assert.equal(word.length, 60);
  const t0 = performance.now();
  assert.deepEqual(seg.analyzeWord(word, lex, items), { kind: 'ambiguous', items: [] });
  assert.ok(performance.now() - t0 < 1500, 'enumerating all tilings or all item sets is not acceptable');
});

test('the 100-code-unit limit is measured on the normalised key', () => {
  assert.equal(seg.analyzeWord('ﾀﾏｺﾞ'.repeat(30), pmLexicon, items).kind, 'tiled'); // 5 chars/4 units -> normalises to 90
  assert.equal(seg.analyzeWord('卵'.repeat(100), pmLexicon, items).kind, 'tiled');
  assert.equal(seg.analyzeWord('卵'.repeat(101), pmLexicon, items).kind, 'unresolved');
});
