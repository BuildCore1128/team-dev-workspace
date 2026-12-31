'use strict';
// PM-owned acceptance test (catalog contract). DO NOT EDIT.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load } = require('./helpers/load.js');

const contract = fixture('recipe-contract.json');
const catalog = load('catalog.js');
const { normalizeKey } = load('search.js');

const labelOf = Object.fromEntries(contract.items.map((i) => [i.id, i.label]));
const canon = (e) => JSON.stringify(Object.keys(e).sort().map((k) => [k, e[k]]));

test('catalog exports GENRES / ITEMS / RECIPES as arrays', () => {
  assert.ok(Array.isArray(catalog.GENRES));
  assert.ok(Array.isArray(catalog.ITEMS));
  assert.ok(Array.isArray(catalog.RECIPES));
});

test('GENRES match the contract (ids, labels, order)', () => {
  assert.deepEqual(catalog.GENRES.map((g) => ({ id: g.id, label: g.label })), contract.genres);
});

test('ITEMS match the contract (id, type, label, order)', () => {
  assert.deepEqual(
    catalog.ITEMS.map((i) => ({ id: i.id, type: i.type, label: i.label })),
    contract.items,
  );
  assert.equal(catalog.ITEMS.filter((i) => i.type === 'ingredient').length, 13);
  assert.equal(catalog.ITEMS.filter((i) => i.type === 'seasoning').length, 11);
});

test('every item has aliases: non-empty strings, includes its label, no exact duplicates', () => {
  for (const item of catalog.ITEMS) {
    assert.ok(Array.isArray(item.aliases) && item.aliases.length >= 1, `${item.id}: aliases`);
    assert.ok(item.aliases.includes(item.label), `${item.id}: aliases must include label ${item.label}`);
    for (const a of item.aliases) {
      assert.equal(typeof a, 'string', `${item.id}: alias type`);
      assert.ok(a.trim().length > 0, `${item.id}: empty alias`);
      assert.ok(normalizeKey(a).length > 0, `${item.id}: alias normalizes to empty: ${a}`);
    }
    // Spellings that only differ by kana type (たまご / タマゴ) are allowed: they normalize to the same key.
    assert.equal(new Set(item.aliases).size, item.aliases.length, `${item.id}: exact duplicate alias strings`);
  }
});

test('alias keys never collide across items', () => {
  const seen = new Map();
  for (const item of catalog.ITEMS) {
    for (const a of item.aliases) {
      const k = normalizeKey(a);
      if (seen.has(k) && seen.get(k) !== item.id) {
        assert.fail(`alias "${a}" of ${item.id} collides with ${seen.get(k)}`);
      }
      seen.set(k, item.id);
    }
  }
});

test('RECIPES: 10 recipes, unique ids and names', () => {
  assert.equal(catalog.RECIPES.length, contract.recipes.length);
  assert.equal(new Set(catalog.RECIPES.map((r) => r.id)).size, catalog.RECIPES.length);
  assert.equal(new Set(catalog.RECIPES.map((r) => r.name)).size, catalog.RECIPES.length);
});

for (const want of contract.recipes) {
  test(`recipe ${want.id} matches the contract`, () => {
    const got = catalog.RECIPES.find((r) => r.id === want.id);
    assert.ok(got, `recipe ${want.id} missing`);
    assert.equal(got.name, want.name);
    assert.equal(got.genre, want.genre);
    assert.equal(got.minutes, want.minutes);
    assert.deepEqual(got.required, want.required);
    assert.deepEqual(got.ingredients.map(canon).sort(), want.ingredients.map(canon).sort());
  });
}

// ----- steps lint (steps are authored by the developer) -----

function stripAll(text, words) {
  let out = text;
  for (const w of [...words].sort((a, b) => b.length - a.length)) out = out.split(w).join('');
  return out;
}

for (const want of contract.recipes) {
  test(`recipe ${want.id}: steps follow SPEC §2.4`, () => {
    const got = catalog.RECIPES.find((r) => r.id === want.id);
    assert.ok(got, `recipe ${want.id} missing`);
    const steps = got.steps;
    assert.ok(Array.isArray(steps), 'steps must be an array');
    assert.ok(steps.length >= 3 && steps.length <= 7, `steps must have 3-7 items (got ${steps.length})`);

    const inRecipe = new Set(want.required);
    const ownLabels = [
      ...want.required.map((id) => labelOf[id]),
      ...want.ingredients.filter((x) => !x.id).map((x) => x.label),
    ];
    const otherLabels = contract.items.filter((i) => !inRecipe.has(i.id)).map((i) => i.label);

    for (const s of steps) {
      assert.equal(typeof s, 'string');
      const len = [...s].length;
      assert.ok(len >= 8 && len <= 100, `step length 8-100 (got ${len}): ${s}`);
      assert.ok(s.endsWith('。'), `step must end with 。: ${s}`);
      assert.ok(/(ます|ましょう|ください|です|ません)。$/.test(s), `polite ending (です/ます): ${s}`);
      assert.ok(!/[<>]/.test(s), `no angle brackets: ${s}`);
      const rest = stripAll(s, ownLabels);
      for (const other of otherLabels) {
        assert.ok(!rest.includes(other), `step mentions "${other}" which is not in ${want.id}: ${s}`);
      }
    }

    const joined = normalizeKey(steps.join(''));
    for (const id of want.required) {
      const item = catalog.ITEMS.find((i) => i.id === id);
      const mentioned = item.aliases.some((a) => joined.includes(normalizeKey(a)));
      assert.ok(mentioned, `required "${labelOf[id]}" is never mentioned in the steps of ${want.id}`);
    }
    assert.ok(steps.some((s) => /[強中弱]火/.test(s)), 'at least one step must state the heat (強火/中火/弱火)');
    if (want.required.includes('pork') || want.required.includes('chicken')) {
      assert.ok(steps.some((s) => /火(が|を)通/.test(s)), 'meat recipes must include 火が通る/火を通す');
    }
  });
}
