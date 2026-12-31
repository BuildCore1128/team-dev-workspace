'use strict';
// PM-owned acceptance test (T05: how search() treats an ambiguous word). DO NOT EDIT.
// The real catalog has no ambiguous word (checked over every 2- and 3-key concatenation), so the
// rule "ambiguous => unrecognized, never guessed" (SPEC 8.1) cannot be observed with real data.
// This test loads a fresh copy of src/search.js whose './catalog.js' is a small synthetic catalog.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const { root } = require('./helpers/load.js');

const searchPath = require.resolve(path.join(root, 'src', 'search.js'));

const SYNTHETIC = {
  GENRES: [{ id: 'g', label: 'g' }],
  ITEMS: [
    { id: 'X', type: 'ingredient', label: 'X', aliases: ['あい'] },
    { id: 'Y', type: 'ingredient', label: 'Y', aliases: ['いう'] },
    { id: 'Z', type: 'ingredient', label: 'Z', aliases: ['あ'] },
    { id: 'W', type: 'ingredient', label: 'W', aliases: ['う'] },
    { id: 'S', type: 'seasoning', label: 'S', aliases: ['しお'] },
  ],
  RECIPES: [
    { id: 'r-xs', name: 'XS', genre: 'g', minutes: 5, required: ['X', 'S'], ingredients: [], steps: [] },
    { id: 'r-zw', name: 'ZW', genre: 'g', minutes: 5, required: ['Z', 'W'], ingredients: [], steps: [] },
  ],
};

function loadSearchWithSyntheticCatalog() {
  const originalLoad = Module._load;
  delete require.cache[searchPath];
  Module._load = function patched(request, parent, isMain) {
    if (request === './catalog.js' && parent && parent.filename === searchPath) return SYNTHETIC;
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    return require(searchPath);
  } finally {
    Module._load = originalLoad;
    delete require.cache[searchPath]; // never leak the synthetic copy into other tests
  }
}

test('an ambiguous word is reported as unrecognized, verbatim, and contributes no item', () => {
  const { search } = loadSearchWithSyntheticCatalog();
  // あいう = [あい][う] (X + W)  or  [あ][いう] (Z + Y): two minimal tilings, different item sets.
  const r = search({ input: 'あいう', seasonings: [], genres: [] });
  assert.deepEqual(r.recognized, []);
  assert.deepEqual(r.unrecognized, ['あいう']);
  assert.equal(r.status, 'no-match');
  assert.deepEqual(r.matches, []);
});

test('ambiguity of one word does not affect its neighbours, and a unique tiling still resolves', () => {
  const { search } = loadSearchWithSyntheticCatalog();
  const r = search({ input: 'あいう、あいあい、しお', seasonings: [], genres: [] });
  assert.deepEqual(r.unrecognized, ['あいう']);
  // あいあい = [あい][あい] -> one distinct item X; しお is an exact seasoning alias -> S
  assert.deepEqual(r.recognized, ['X', 'S']);
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.matches, ['r-xs']);
});

test('the same ambiguous word typed twice is listed once (dedup on the normalised key)', () => {
  const { search } = loadSearchWithSyntheticCatalog();
  const r = search({ input: 'あいう アイウ', seasonings: [], genres: [] });
  assert.deepEqual(r.unrecognized, ['あいう']);
});
