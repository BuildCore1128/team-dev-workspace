'use strict';
// PM-owned acceptance test (T05: pantry planner, near misses, exhaustive verification). DO NOT EDIT.
// Expected values come from an exponential brute-force oracle (tests/helpers/oracle-t05.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load, deepFreeze } = require('./helpers/load.js');
const oracle = require('./helpers/oracle-t05.js');

const planner = load('planner.js');
const { items, recipes } = fixture('recipe-contract.json');
const { plans, nearMisses } = fixture('planner-cases.json');

test('exports', () => {
  for (const name of ['createPlanner', 'plan', 'nearMisses', 'verifyUniverse']) {
    assert.equal(typeof planner[name], 'function', name);
  }
  const p = planner.createPlanner(items, recipes);
  for (const name of ['plan', 'nearMisses', 'candidates', 'verifyUniverse']) assert.equal(typeof p[name], 'function', name);
});

for (const c of plans) {
  test(`${c.id}: ${c.title}`, () => {
    const args = deepFreeze({ have: [...c.have], budget: c.budget, only: c.only });
    const got = planner.plan(args);
    assert.deepEqual(Object.keys(got).sort(), ['add', 'gain', 'unlocks']);
    assert.deepEqual(got, c.expect);
  });
}

for (const c of nearMisses) {
  test(`${c.id}: ${c.title}`, () => {
    const args = deepFreeze({ have: [...c.have], genres: [...c.genres], maxMissing: c.maxMissing });
    assert.deepEqual(planner.nearMisses(args), c.expect);
  });
}

test('a greedy planner is provably not good enough: P03 needs a pair whose members add nothing alone', () => {
  const c = plans.find((x) => x.id === 'P03');
  const base = planner.createPlanner(items, recipes).candidates(c.have);
  for (const it of items) {
    if (c.have.includes(it.id)) continue;
    const alone = planner.createPlanner(items, recipes).candidates([...c.have, it.id]);
    assert.equal(alone.length, base.length, `${it.id} alone must not unlock anything (otherwise the case does not discriminate)`);
  }
  assert.equal(planner.plan({ have: c.have, budget: 2, only: 'any' }).gain, 5);
});

test('invalid arguments never throw and give the empty plan / empty list', () => {
  const empty = { add: [], unlocks: [], gain: 0 };
  for (const v of [undefined, null, 0, 'x', [], () => 1]) {
    assert.deepEqual(planner.plan(v), empty);
    assert.deepEqual(planner.nearMisses(v), []);
  }
  for (const budget of [0, -1, 5, 1.5, NaN, '2', null, undefined, Infinity]) {
    assert.deepEqual(planner.plan({ have: ['egg'], budget, only: 'any' }), empty, String(budget));
  }
  for (const maxMissing of [0, 4, 1.5, NaN, '2', null, undefined]) {
    assert.deepEqual(planner.nearMisses({ have: ['egg'], genres: [], maxMissing }), [], String(maxMissing));
  }
  assert.deepEqual(planner.plan({ have: 'egg', budget: 2, only: 'any' }), planner.plan({ have: [], budget: 2, only: 'any' }));
  assert.deepEqual(planner.plan({ have: [1, null, {}, []], budget: 2, only: 'bogus' }), planner.plan({ have: [], budget: 2, only: 'any' }), 'unknown `only` means any');
});

test('plan / nearMisses return fresh objects each call', () => {
  const a = planner.plan({ have: ['egg'], budget: 2, only: 'any' });
  a.add.push('x');
  a.unlocks.push('x');
  assert.deepEqual(planner.plan({ have: ['egg'], budget: 2, only: 'any' }), planner.plan({ have: ['egg'], budget: 2, only: 'any' }));
  assert.ok(!planner.plan({ have: ['egg'], budget: 2, only: 'any' }).add.includes('x'));
  const n = planner.nearMisses({ have: ['egg'], genres: [], maxMissing: 3 });
  n[0].missing.push('x');
  assert.ok(!planner.nearMisses({ have: ['egg'], genres: [], maxMissing: 3 })[0].missing.includes('x'));
});

// ---------- differential: random small universes vs the brute-force oracle ----------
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
const rnd = mulberry32(8675309);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));

function randomUniverse() {
  const n = int(3, 8);
  const its = Array.from({ length: n }, (_, i) => ({ id: `i${i}`, type: rnd() < 0.5 ? 'ingredient' : 'seasoning' }));
  const rs = Array.from({ length: int(2, 7) }, (_, i) => ({
    id: `r${i}`,
    genre: pick(['g1', 'g2', 'g3']),
    minutes: pick([5, 10, 10, 15, 20]),
    required: [...new Set(Array.from({ length: int(1, Math.min(4, n)) }, () => pick(its).id))],
  }));
  return { its, rs };
}

test('1500 random universes: plan() equals the brute-force optimum, tie-breaks included', () => {
  for (let n = 0; n < 1500; n += 1) {
    const { its, rs } = randomUniverse();
    const p = planner.createPlanner(its, rs);
    const have = [...its.filter(() => rnd() < 0.35).map((i) => i.id), ...(rnd() < 0.2 ? ['junk', '__proto__'] : [])];
    const budget = int(1, 4);
    const only = pick(['any', 'ingredient', 'seasoning']);
    const want = oracle.brutePlan(have, budget, only, its, rs);
    assert.deepEqual(p.plan({ have, budget, only }), want, JSON.stringify({ its, rs, have, budget, only }));
  }
});

test('1500 random universes: nearMisses() equals the brute-force list (ordering included)', () => {
  for (let n = 0; n < 1500; n += 1) {
    const { its, rs } = randomUniverse();
    const p = planner.createPlanner(its, rs);
    const have = its.filter(() => rnd() < 0.4).map((i) => i.id);
    const genres = ['g1', 'g2', 'g3', 'zz'].filter(() => rnd() < 0.4);
    const maxMissing = int(1, 3);
    assert.deepEqual(p.nearMisses({ have, genres, maxMissing }), oracle.bruteNearMisses(have, genres, maxMissing, its, rs), JSON.stringify({ its, rs, have, genres, maxMissing }));
  }
});

test('candidates() equals the brute-force makeable set', () => {
  for (let n = 0; n < 500; n += 1) {
    const { its, rs } = randomUniverse();
    const p = planner.createPlanner(its, rs);
    const have = its.filter(() => rnd() < 0.5).map((i) => i.id);
    assert.deepEqual(p.candidates(have), oracle.bruteCandidates(have, rs));
  }
});

test('property on the real catalog: plan() never loses to a greedy one-item-at-a-time planner', () => {
  const ids = items.map((i) => i.id);
  for (let n = 0; n < 300; n += 1) {
    const have = ids.filter(() => rnd() < 0.3);
    const budget = int(1, 3);
    const got = planner.plan({ have, budget, only: 'any' });
    // greedy
    let cur = [...have];
    const base = oracle.bruteCandidates(have, recipes).length;
    for (let k = 0; k < budget; k += 1) {
      let bestId = null;
      let bestN = -1;
      for (const id of ids) {
        if (cur.includes(id)) continue;
        const c = oracle.bruteCandidates([...cur, id], recipes).length;
        if (c > bestN) { bestN = c; bestId = id; }
      }
      if (bestId) cur = [...cur, bestId];
    }
    const greedyGain = oracle.bruteCandidates(cur, recipes).length - base;
    assert.ok(got.gain >= greedyGain, `exact ${got.gain} < greedy ${greedyGain} for ${JSON.stringify({ have, budget })}`);
    assert.equal(got.unlocks.length, got.gain);
    assert.ok(got.add.length <= budget);
  }
});

// ---------- exhaustive verification (model checking over every pantry state) ----------
test('verifyUniverse() on a small universe equals a brute-force census', () => {
  for (let n = 0; n < 40; n += 1) {
    const { its, rs } = randomUniverse();
    const r = planner.createPlanner(its, rs).verifyUniverse();
    const hist = new Array(rs.length + 1).fill(0);
    for (let s = 0; s < (1 << its.length); s += 1) {
      const have = its.filter((_, i) => s & (1 << i)).map((i) => i.id);
      hist[oracle.bruteCandidates(have, rs).length] += 1;
    }
    assert.equal(r.states, 1 << its.length);
    assert.equal(r.recipes, rs.length);
    assert.equal(r.monotonicityViolations, 0);
    assert.deepEqual(r.histogram, hist);
    assert.equal(r.zeroStates, hist[0]);
    assert.equal(r.maxCandidates, hist.map((v, i) => (v ? i : -1)).reduce((a, b) => Math.max(a, b), -1));
  }
});

test('verifyUniverse() on the real catalog: all 2^24 pantry states, in a few seconds', () => {
  const t0 = performance.now();
  const r = planner.verifyUniverse();
  const ms = performance.now() - t0;
  assert.equal(r.states, 16777216);
  assert.equal(r.recipes, 10);
  assert.equal(r.monotonicityViolations, 0);
  assert.deepEqual(r.histogram, [12729240, 2725956, 785786, 352247, 130917, 39383, 10745, 2509, 399, 33, 1]);
  assert.equal(r.zeroStates, 12729240);
  assert.equal(r.maxCandidates, 10);
  assert.equal(r.histogram.reduce((a, b) => a + b, 0), r.states);
  assert.ok(ms < 20000, `took ${Math.round(ms)} ms; must be a tight bit-parallel loop, not 16M search() calls`);
});

test('createPlanner guards its inputs', () => {
  assert.throws(() => planner.createPlanner([{ id: 'a', type: 'ingredient' }], [{ id: 'r', required: ['nope'], minutes: 1, genre: 'g' }]), Error);
  const many = Array.from({ length: 31 }, (_, i) => ({ id: `i${i}`, type: 'ingredient' }));
  assert.throws(() => planner.createPlanner(many, []), RangeError);
  const mid = Array.from({ length: 27 }, (_, i) => ({ id: `i${i}`, type: 'ingredient' }));
  assert.throws(() => planner.createPlanner(mid, []).verifyUniverse(), RangeError);
});

// ---------- added by the PM after mutation-testing the developer's code (T05 acceptance, 2026-12-31) ----------
// The mutants "second 16-bit lane dropped" and "32 recipes accepted" survived the first version of this file:
// no test used a universe with 17..31 recipes, and none checked the 31-recipe limit.
test('verifyUniverse() on universes with 16..31 recipes equals a brute-force census (the second lane is used)', () => {
  for (let n = 0; n < 24; n += 1) {
    const its = Array.from({ length: int(3, 7) }, (_, i) => ({ id: `i${i}`, type: 'ingredient' }));
    const count = pick([16, 17, 18, 24, 30, 31]);
    const rs = Array.from({ length: count }, (_, i) => ({
      id: `r${i}`, genre: 'g1', minutes: 5, required: its.filter(() => rnd() < 0.3).map((x) => x.id),
    }));
    const r = planner.createPlanner(its, rs).verifyUniverse();
    const hist = new Array(count + 1).fill(0);
    for (let s = 0; s < (1 << its.length); s += 1) {
      hist[oracle.bruteCandidates(its.filter((_, i) => s & (1 << i)).map((i) => i.id), rs).length] += 1;
    }
    assert.equal(r.recipes, count);
    assert.deepEqual(r.histogram, hist, `${count} recipes`);
    assert.equal(r.zeroStates, hist[0], `${count} recipes`);
    assert.equal(r.maxCandidates, hist.map((v, i) => (v ? i : -1)).reduce((a, b) => Math.max(a, b), -1), `${count} recipes`);
  }
});

test('verifyUniverse() accepts 31 recipes and rejects 32 with a RangeError', () => {
  const its = [{ id: 'a', type: 'ingredient' }, { id: 'b', type: 'ingredient' }];
  const make = (count) => Array.from({ length: count }, (_, i) => ({ id: `r${i}`, genre: 'g1', minutes: 5, required: ['a'] }));
  assert.equal(planner.createPlanner(its, make(31)).verifyUniverse().recipes, 31);
  assert.throws(() => planner.createPlanner(its, make(32)).verifyUniverse(), RangeError);
});
