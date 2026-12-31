'use strict';
// PM-owned acceptance test (randomized, seeded). DO NOT EDIT.
// An independent oracle (built only from tests/fixtures) is compared with search() on 600 random inputs,
// plus metamorphic properties that must hold for any correct implementation.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load } = require('./helpers/load.js');

const { search } = load('search.js');
const contract = fixture('recipe-contract.json');
const { resolve, unresolved } = fixture('alias-cases.json');
const oracleT05 = require('./helpers/oracle-t05.js');
// Words are analysed by the brute-force segmentation oracle over the PM-minimum lexicon (all-or-nothing tiling).
const pmLexicon = new Map(resolve.map(([text, id]) => [oracleT05.normalizeKey(text), id]));

// ---------- oracle (fixtures only) ----------
const kata2hira = (s) => s.replace(/[\u30A1-\u30F6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const key = (s) => kata2hira(s.normalize('NFKC').toLowerCase().trim());
const split = (t) => t.normalize('NFKC').split(/[、,;\/・。\s]+/).map((s) => s.trim()).filter(Boolean);
const aliasIndex = new Map(resolve.map(([text, id]) => [key(text), id]));
const seasoningIds = contract.items.filter((i) => i.type === 'seasoning').map((i) => i.id);
const genreIds = contract.genres.map((g) => g.id);

function oracle({ input, seasonings, genres }) {
  const tokens = split(input);
  if (!tokens.length) return { status: 'empty-input', matches: [], preferred: [], recognized: [], unrecognized: [] };
  const rec = [];
  const unr = [];
  const seen = new Set();
  for (const t of tokens) {
    const analysis = oracleT05.bruteAnalyze(t, pmLexicon, contract.items);
    if (analysis.kind === 'exact' || analysis.kind === 'tiled') {
      for (const id of analysis.items) if (!rec.includes(id)) rec.push(id);
    } else if (!seen.has(key(t))) {
      seen.add(key(t));
      unr.push(t);
    }
  }
  const have = new Set([...rec, ...seasonings.filter((s) => seasoningIds.includes(s))]);
  const m = contract.recipes
    .filter((r) => r.required.every((x) => have.has(x)))
    .map((r) => ({ r, p: genres.includes(r.genre) }))
    .sort((a, b) => (b.p - a.p) || (a.r.minutes - b.r.minutes) || (a.r.id < b.r.id ? -1 : a.r.id > b.r.id ? 1 : 0));
  return {
    status: m.length ? 'ok' : 'no-match',
    matches: m.map((x) => x.r.id),
    preferred: m.filter((x) => x.p).map((x) => x.r.id),
    recognized: rec,
    unrecognized: unr,
  };
}

// ---------- seeded random ----------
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
const rnd = mulberry32(20261230);
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const subset = (arr, p) => arr.filter(() => rnd() < p);
const SEPS = ['、', ',', '，', ';', '；', '/', '／', '・', '。', ' ', '\u3000', '\n', '、 ', ' ,'];
const words = [...resolve.map((r) => r[0]), ...unresolved, 'zq7', 'k9x2', 'ZZtop', 'Ｑ９'];

function randomCase() {
  const n = Math.floor(rnd() * 9);
  let input = rnd() < 0.2 ? pick(SEPS) : '';
  for (let i = 0; i < n; i += 1) input += pick(words) + pick(SEPS);
  if (rnd() < 0.5) input = input.replace(/[、,，;；/／・。\s]+$/, '');
  const ids = contract.items.map((i) => i.id);
  const seasonings = [...subset(seasoningIds, rnd()), ...subset(ids, 0.1), 'junk-id'].sort(() => rnd() - 0.5);
  const genres = [...subset(genreIds, rnd() < 0.5 ? 0.3 : 0.8), ...(rnd() < 0.2 ? ['junk-genre'] : [])];
  return { input, seasonings, genres };
}

const CASES = Array.from({ length: 600 }, randomCase);

test('600 random cases agree with the independent oracle', () => {
  for (const [i, c] of CASES.entries()) {
    const want = oracle(c);
    const got = search({ input: c.input, seasonings: [...c.seasonings], genres: [...c.genres] });
    assert.deepEqual(got, want, `case #${i}: ${JSON.stringify(c)}`);
  }
});

test('matches are always genuinely makeable and in canonical order', () => {
  for (const c of CASES) {
    const got = search({ ...c });
    const have = new Set([...got.recognized, ...c.seasonings.filter((s) => seasoningIds.includes(s))]);
    const byId = new Map(contract.recipes.map((r) => [r.id, r]));
    for (const id of got.matches) assert.ok(byId.get(id).required.every((x) => have.has(x)), `${id} is not makeable`);
    assert.equal(new Set(got.matches).size, got.matches.length);
    assert.deepEqual(got.preferred, got.matches.slice(0, got.preferred.length), 'preferred must be a prefix of matches');
    for (const id of got.matches.slice(got.preferred.length)) {
      assert.ok(!c.genres.includes(byId.get(id).genre), 'non-preferred part contains a preferred genre');
    }
  }
});

test('metamorphic: token order does not change matches / preferred / recognized set', () => {
  for (const c of CASES.slice(0, 200)) {
    const tokens = split(c.input);
    if (tokens.length < 2) continue;
    const shuffled = [...tokens].sort(() => rnd() - 0.5).join('、');
    const a = search({ ...c });
    const b = search({ ...c, input: shuffled });
    assert.deepEqual(b.matches, a.matches);
    assert.deepEqual(b.preferred, a.preferred);
    assert.deepEqual([...b.recognized].sort(), [...a.recognized].sort());
    assert.equal(b.status, a.status);
  }
});

test('metamorphic: more seasonings never remove a candidate', () => {
  for (const c of CASES.slice(0, 200)) {
    const base = search({ ...c });
    const extra = search({ ...c, seasonings: [...c.seasonings, ...seasoningIds] });
    for (const id of base.matches) assert.ok(extra.matches.includes(id), `${id} disappeared after adding seasonings`);
  }
});

test('metamorphic: genre preference only reorders, never filters', () => {
  for (const c of CASES.slice(0, 200)) {
    const none = search({ ...c, genres: [] });
    const some = search({ ...c });
    assert.deepEqual([...some.matches].sort(), [...none.matches].sort());
    assert.deepEqual(none.preferred, []);
  }
});

test('metamorphic: duplicating words / seasonings changes nothing', () => {
  for (const c of CASES.slice(0, 150)) {
    const a = search({ ...c });
    const b = search({ ...c, input: `${c.input}、${c.input}`, seasonings: [...c.seasonings, ...c.seasonings] });
    assert.deepEqual(b.matches, a.matches);
    assert.deepEqual(b.preferred, a.preferred);
    assert.deepEqual(b.recognized, a.recognized);
    assert.deepEqual(b.unrecognized, a.unrecognized);
  }
});

test('every recipe can be found by typing exactly its required ingredients (and ticking its seasonings)', () => {
  const type = new Map(contract.items.map((i) => [i.id, i]));
  for (const r of contract.recipes) {
    const input = r.required.filter((id) => type.get(id).type === 'ingredient').map((id) => type.get(id).label).join('、');
    const seasonings = r.required.filter((id) => type.get(id).type === 'seasoning');
    const got = search({ input, seasonings, genres: [] });
    assert.ok(got.matches.includes(r.id), `${r.id} not found with its own required items`);
    const missingOne = r.required.filter((id) => type.get(id).type === 'ingredient').slice(1).map((id) => type.get(id).label).join('、');
    if (missingOne) assert.ok(!search({ input: missingOne, seasonings, genres: [] }).matches.includes(r.id));
  }
});
