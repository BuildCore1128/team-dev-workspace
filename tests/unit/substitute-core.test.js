'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { deepFreeze } = require('../helpers/load.js');
const { ITEMS, RECIPES } = require('../../src/catalog.js');
const { ALLERGENS, GOAL_IDS, addAvoid, emptyProfile } = require('../../profile/profile-core.js');
const { MAX_SUGGESTIONS, SUBSTITUTE_RULES, suggestSubstitutes } = require('../../substitute/substitute-core.js');

const catalog = new Map(ITEMS.map((item) => [item.id, item]));
const allergenIds = Object.keys(ALLERGENS);
const recipeWith = (...ids) => ({ ingredients: ids.map((id) => ({ id })) });
const ruleIds = (suggestions) => suggestions.map(({ ruleId }) => ruleId);
const emptyResult = { suggestions: [], withheld: 0 };

test('SUB-U01 the twelve immutable rows use catalog IDs, known goals and bounded text', () => {
  assert.equal(SUBSTITUTE_RULES.length, 12);
  assert.equal(new Set(SUBSTITUTE_RULES.map(({ id }) => id)).size, 12);
  assert.ok(Object.isFrozen(SUBSTITUTE_RULES));
  for (const rule of SUBSTITUTE_RULES) {
    const { id, from, goals, label, itemId, allergens, note } = rule;
    assert.ok(id && typeof id === 'string');
    assert.ok(Object.isFrozen(rule) && Object.isFrozen(goals) && Object.isFrozen(allergens), id);
    assert.ok(catalog.has(from), id);
    assert.ok(itemId === null || catalog.has(itemId), id);
    assert.ok(Array.isArray(goals) && goals.length && goals.every((goal) => GOAL_IDS.includes(goal)), id);
    assert.ok(Array.isArray(allergens) && allergens.every((allergen) => allergenIds.includes(allergen)), id);
    for (const text of [label, note]) {
      assert.equal(typeof text, 'string', id);
      assert.ok(text.trim() && [...text].length <= 80, id);
      assert.doesNotMatch(text, /\p{Cc}/u, id);
      assert.doesNotMatch(text.normalize('NFKC'), /[\p{N}%]|治|効く|効果|予防|改善|デトックス|ダイエット/u, id);
    }
  }
});

test('SUB-U02 declarations cover allergen aliases, replacement IDs and the specified wheat rules', () => {
  const fold = (text) => text.normalize('NFKC').toLowerCase();
  const wheatRules = ['sub-soy-sauce-low-sodium', 'sub-spaghetti-less'];
  for (const { id, label, note, itemId, allergens } of SUBSTITUTE_RULES) {
    const texts = [fold(label), fold(note)];
    for (const [allergen, { aliases, ingredientIds }] of Object.entries(ALLERGENS)) {
      for (const alias of aliases.map(fold)) {
        // 変異検査で指定された「卵」は、一文字でも走査します。
        if (([...alias].length >= 2 || alias === '卵') && texts.some((text) => text.includes(alias))) {
          assert.ok(allergens.includes(allergen), `${id}: ${alias} requires ${allergen}`);
        }
      }
      if (ingredientIds.includes(itemId)) {
        assert.ok(allergens.includes(allergen), `${id}: ${itemId} requires ${allergen}`);
      }
    }
    if (wheatRules.includes(id)) assert.ok(allergens.includes('wheat'), `${id}: wheat is specified`);
  }
});

test('SUB-U03 each rule produces its complete suggestion from its source ingredient alone', () => {
  for (const { id, from, goals, label, itemId, allergens, note } of SUBSTITUTE_RULES) {
    const result = suggestSubstitutes({ recipe: recipeWith(from) });
    assert.deepEqual(result, {
      suggestions: [{ ruleId: id, from: { ingredientId: from, name: catalog.get(from).label }, label, note, goals, itemId, allergens }],
      withheld: 0,
    }, id);
  }
});

test('SUB-U04 each rule is checked separately against each of the eight allergens', () => {
  assert.equal(allergenIds.length, 8);
  for (const { id, from, allergens } of SUBSTITUTE_RULES) {
    for (const allergen of allergenIds) {
      const profile = { ...emptyProfile(), allergens: [allergen] };
      const { suggestions, withheld } = suggestSubstitutes({ recipe: recipeWith(from), profile });
      const blocked = allergens.includes(allergen);
      assert.deepEqual(ruleIds(suggestions), blocked ? [] : [id], `${id}: ${allergen}`);
      assert.equal(withheld, blocked ? 1 : 0, `${id}: ${allergen}`);
    }
  }
});

test('SUB-U05 avoid filters catalog aliases, stored ingredient IDs and exact suggestion labels', () => {
  const recipe = recipeWith('pork', 'sausage', 'ketchup', 'oil');
  const cases = [
    ...['鶏肉', 'とり肉', 'chicken'].map((name) => [addAvoid(emptyProfile(), name).profile, ['sub-ketchup-tomato', 'sub-oil-less'], 2]),
    [addAvoid(emptyProfile(), 'トマト').profile, ['sub-oil-less', 'sub-pork-chicken', 'sub-sausage-chicken'], 1],
    [addAvoid(emptyProfile(), '油を少なめにする').profile, ['sub-ketchup-tomato', 'sub-pork-chicken', 'sub-sausage-chicken'], 1],
    [{ ...emptyProfile(), avoid: [{ name: 'もも肉', ingredientId: 'chicken' }] }, ['sub-ketchup-tomato', 'sub-oil-less'], 2],
  ];
  for (const [profile, expected, count] of cases) {
    assert.ok(profile);
    const { suggestions, withheld } = suggestSubstitutes({ recipe, profile });
    assert.deepEqual(ruleIds(suggestions), expected);
    assert.equal(withheld, count);
  }
});

test('SUB-U06 valid explicit goals take priority over profile goals and then all goals', () => {
  const recipe = recipeWith('ketchup', 'pork', 'miso');
  const profile = { ...emptyProfile(), goals: ['low_fat'] };
  const selected = (options) => suggestSubstitutes({ recipe, ...options }).suggestions
    .map(({ ruleId, goals }) => [ruleId, goals]);
  assert.deepEqual(selected({ profile, goals: ['unknown', 'low_sodium', 'low_sodium'] }), [
    ['sub-miso-low-sodium', ['low_sodium']],
    ['sub-ketchup-tomato', ['low_sodium']],
  ]);
  for (const goals of [undefined, [], [null, 'unknown'], 'low_sodium']) {
    assert.deepEqual(selected({ profile, goals }), [['sub-pork-chicken', ['low_fat']]]);
  }
  assert.deepEqual(selected({}), [
    ['sub-miso-low-sodium', ['low_sodium']],
    ['sub-ketchup-tomato', ['low_sodium', 'low_sugar']],
    ['sub-pork-chicken', ['low_fat', 'low_calorie']],
  ]);
  assert.deepEqual(selected({ goals: ['low_calorie', 'low_fat'] }), [['sub-pork-chicken', ['low_fat', 'low_calorie']]]);
  assert.deepEqual(selected({ profile, goals: ['balanced'] }), []);
});

test('SUB-U07 optional sources, unmatched goals and existing replacements are excluded before withholding', () => {
  const profile = { ...addAvoid(emptyProfile(), 'だし').profile, allergens: ['fish', 'wheat', 'milk'] };
  const recipe = { ingredients: [
    { id: 'soy-sauce', kind: 'optional' }, { name: '醤油', kind: 'optional' },
    { id: 'chicken-stock' }, { name: 'dashi' }, { id: 'spaghetti' },
  ] };
  assert.deepEqual(suggestSubstitutes({ recipe, profile, goals: ['low_sodium'] }), emptyResult);
  assert.deepEqual(suggestSubstitutes({ recipe: recipeWith('chicken-stock'), profile }), { suggestions: [], withheld: 1 });
});

test('SUB-U08 rule order, deduplication and the cap preserve withheld counts after the first six suggestions', () => {
  assert.equal(MAX_SUGGESTIONS, 6);
  const sources = SUBSTITUTE_RULES.map(({ from }) => from).reverse();
  const recipe = recipeWith(...sources, ...sources);
  const topSix = SUBSTITUTE_RULES.slice(0, 6).map(({ id }) => id);
  for (const allergens of [[], ['milk']]) {
    const result = suggestSubstitutes({ recipe, profile: { ...emptyProfile(), allergens } });
    assert.deepEqual(ruleIds(result.suggestions), topSix);
    assert.equal(result.withheld, allergens.length);
  }
  assert.deepEqual(ruleIds(suggestSubstitutes({ recipe: recipeWith('pork', 'pork') }).suggestions), ['sub-pork-chicken']);
});

test('SUB-U09 ingredients use the supplied ID, then the label or multilingual name', () => {
  for (const name of ['醤油', '간장', 'soy sauce']) {
    const recipe = { ingredients: [{ name, kind: 'required' }] };
    assert.deepEqual(ruleIds(suggestSubstitutes({ recipe }).suggestions), ['sub-soy-sauce-low-sodium'], name);
  }
  const recipe = { ingredients: [{ label: '醤油', name: '油' }, { id: 'miso', name: '砂糖' }] };
  assert.deepEqual(ruleIds(suggestSubstitutes({ recipe }).suggestions), ['sub-soy-sauce-low-sodium', 'sub-miso-low-sodium']);
  assert.deepEqual(suggestSubstitutes({ recipe: { ingredients: [{ name: '未登録の材料' }, { id: 'unknown', name: '醤油' }] } }), emptyResult);
});

test('SUB-U10 frozen inputs stay unchanged and each result owns its values', () => {
  const input = deepFreeze({
    recipe: recipeWith('soy-sauce', 'pork'),
    goals: ['low_sodium', 'low_fat'],
    profile: { ...addAvoid(emptyProfile(), 'chicken').profile, allergens: ['fish'] },
  });
  const before = structuredClone(input);
  const result = suggestSubstitutes(input);
  assert.deepEqual(input, before);
  assert.deepEqual(ruleIds(result.suggestions), ['sub-soy-sauce-low-sodium']);
  assert.equal(result.withheld, 1);
  const [suggestion] = result.suggestions;
  suggestion.from.name = '';
  suggestion.goals.length = 0;
  suggestion.allergens.length = 0;
  const [fresh] = suggestSubstitutes(input).suggestions;
  assert.deepEqual(fresh.from, { ingredientId: 'soy-sauce', name: 'しょうゆ' });
  assert.deepEqual(fresh.goals, ['low_sodium']);
  assert.deepEqual(fresh.allergens, ['soy', 'wheat']);
});

test('SUB-U11 malformed inputs are empty and unreadable conditions yield no suggestions', () => {
  for (const value of [null, undefined, 5, 'x', [], {}]) {
    assert.deepEqual(suggestSubstitutes(value), emptyResult);
    assert.deepEqual(suggestSubstitutes({ recipe: value }), emptyResult);
    assert.deepEqual(suggestSubstitutes({ recipe: { ingredients: value } }), emptyResult);
  }
  const recipe = { ingredients: [null, undefined, 5, 'x', [], {}, { name: {} }, { id: 'salt' }] };
  const expected = suggestSubstitutes({ recipe: recipeWith('salt') });
  for (const profile of [null, undefined, 5, 'x', [], { version: 'invalid' }, { version: 1, allergens: 'fish', avoid: [null, {}] }]) {
    assert.deepEqual(suggestSubstitutes({ recipe, profile, goals: {} }), expected);
  }
  const profile = { get version() { throw new Error('unreadable profile'); } };
  assert.deepEqual(suggestSubstitutes({ recipe, profile }), emptyResult);
});

test('SUB-U12 all catalog recipes exclude declared allergens for each substitution goal', () => {
  assert.equal(RECIPES.length, 10);
  const goals = ['low_sodium', 'low_sugar', 'low_fat', 'low_calorie'];
  let shown = 0;
  for (const recipe of RECIPES) {
    for (const allergen of allergenIds) {
      for (const goal of goals) {
        const profile = { ...emptyProfile(), allergens: [allergen] };
        const { suggestions } = suggestSubstitutes({ recipe, profile, goals: [goal] });
        for (const suggestion of suggestions) {
          assert.ok(!suggestion.allergens.includes(allergen), `${recipe.id}: ${goal} / ${allergen} / ${suggestion.ruleId}`);
          shown++;
        }
      }
    }
  }
  assert.ok(shown > 0);
});
