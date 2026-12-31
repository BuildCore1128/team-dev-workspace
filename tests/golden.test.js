'use strict';
// PM-owned acceptance test (search oracle). DO NOT EDIT.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load, deepFreeze } = require('./helpers/load.js');

const { search } = load('search.js');
const { cases } = fixture('golden-cases.json');
const KEYS = ['matches', 'preferred', 'recognized', 'status', 'unrecognized'];

for (const c of cases) {
  test(`${c.id}: ${c.title}`, () => {
    const args = deepFreeze({ input: c.input, seasonings: [...c.seasonings], genres: [...c.genres] });
    const snapshot = JSON.stringify(args);
    const got = search(args);
    assert.deepEqual(Object.keys(got).sort(), KEYS);
    assert.deepEqual(got, c.expect);
    assert.equal(JSON.stringify(args), snapshot, 'search() must not mutate its arguments');
  });
}

test('search() returns fresh arrays on every call (no shared internal state)', () => {
  const c = cases.find((x) => x.id === 'G03a');
  const args = { input: c.input, seasonings: c.seasonings, genres: c.genres };
  const first = search(args);
  first.matches.push('x');
  first.preferred.push('x');
  first.recognized.push('x');
  first.unrecognized.push('x');
  assert.deepEqual(search(args), c.expect);
});

test('search() never throws on missing / odd arguments', () => {
  const empty = { status: 'empty-input', matches: [], preferred: [], recognized: [], unrecognized: [] };
  assert.deepEqual(search(), empty);
  assert.deepEqual(search({}), empty);
  assert.deepEqual(search({ input: 123 }), empty);
  assert.deepEqual(search({ input: null, seasonings: 'salt', genres: 'korean' }), empty);
});

test('non-array seasonings / genres are treated as []', () => {
  const base = cases.find((x) => x.id === 'G01');
  const odd = search({ input: base.input, seasonings: 'salt', genres: 'chinese' });
  assert.equal(odd.status, 'no-match');
  assert.deepEqual(odd.preferred, []);
  const ok = search({ input: base.input, seasonings: ['salt', 'oil'], genres: 'chinese' });
  assert.deepEqual(ok.matches, ['cn-onion-egg-chahan']);
  assert.deepEqual(ok.preferred, []);
});
