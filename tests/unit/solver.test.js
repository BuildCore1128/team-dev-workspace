'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ITEMS, RECIPES } = require('../../src/catalog.js');
const { analyzeWord, buildLexicon } = require('../../src/segment.js');
const { createPlanner, plan } = require('../../src/planner.js');

test('splitting is bounded by UTF-16 units, while exact aliases can be longer', () => {
  const character = '𠮷';
  const items = [
    { id: 'single', aliases: [character] },
    { id: 'exact', aliases: [character.repeat(52)] },
  ];
  const lexicon = buildLexicon(items);
  assert.deepEqual(analyzeWord(character.repeat(50), lexicon, items), { kind: 'tiled', items: ['single'] });
  assert.deepEqual(analyzeWord(character.repeat(51), lexicon, items), { kind: 'unresolved', items: [] });
  assert.deepEqual(analyzeWord(character.repeat(52), lexicon, items), { kind: 'exact', items: ['exact'] });
});

test('a shared prefix can make different shortest suffix sets agree', () => {
  const items = [{ id: 'x', aliases: ['a', 'bc'] }, { id: 'y', aliases: ['d', 'b', 'cd'] }];
  const lexicon = buildLexicon(items);
  assert.deepEqual(analyzeWord('bcd', lexicon, items), { kind: 'ambiguous', items: [] });
  assert.deepEqual(analyzeWord('abcd', lexicon, items), { kind: 'tiled', items: ['x', 'y'] });
});

test('on a fixed pantry, allowing another purchase cannot lower the optimal gain', () => {
  const have = ['egg', 'rice', 'onion', 'salt', 'oil'];
  for (const only of ['any', 'ingredient', 'seasoning']) {
    let previousGain = 0;
    for (let budget = 1; budget <= 4; budget += 1) {
      const { gain } = plan({ have, budget, only });
      assert.ok(gain >= previousGain, `${only}: gain fell at budget ${budget}`);
      previousGain = gain;
    }
  }
});

test('universe verification counts candidate bits above the first 16 recipes', () => {
  const items = ITEMS.slice(0, 2);
  const recipes = Array.from({ length: 31 }, (_, index) => ({
    ...RECIPES[0],
    id: `recipe-${index}`,
    required: [items[index < 16 ? 0 : 1].id],
  }));
  const histogram = new Array(32).fill(0);
  for (const count of [0, 15, 16, 31]) histogram[count] = 1;
  assert.deepEqual(createPlanner(items, recipes).verifyUniverse(), {
    states: 4, recipes: 31, monotonicityViolations: 0, zeroStates: 1, maxCandidates: 31, histogram,
  });
});
