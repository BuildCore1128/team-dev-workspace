'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { deepFreeze } = require('../helpers/load.js');
const { RECIPES } = require('../../src/catalog.js');
const pantryCore = require('../../pantry/pantry-core.js');
const {
  PLAN_STORAGE_KEY, MEALS, emptyPlan, sanitizePlan, loadPlan, savePlan, setSlot, clearSlot,
  parseAmount, recipeNeeds, evaluatePlan, shoppingList, suggestPlan,
} = require('../../plan/plan-core.js');

const PLAN_KEY = 'recipe-app:plan:v1';
const MEAL_ORDER = ['breakfast', 'lunch', 'dinner'];
const EMPTY = { version: 1, slots: {} };
const CATALOG = deepFreeze(structuredClone(RECIPES));

// PLAN.md §9.1 gives these quantities for one serving, in ingredient order.
const CATALOG_NEEDS = {
  'kr-pork-kimchi': [['pork', '豚肉', 100, 'g'], ['kimchi', 'キムチ', 80, 'g']],
  'kr-kimchi-chahan': [['rice', 'ご飯', 200, 'g'], ['kimchi', 'キムチ', 50, 'g'], ['egg', '卵', 1, 'piece']],
  'kr-egg-soup': [['egg', '卵', 1, 'piece'], ['green-onion', 'ねぎ', 10, 'cm']],
  'cn-onion-egg-chahan': [['rice', 'ご飯', 200, 'g'], ['egg', '卵', 1, 'piece'], ['onion', '玉ねぎ', 0.25, 'piece']],
  'cn-tomato-egg': [['tomato', 'トマト', 1, 'piece'], ['egg', '卵', 2, 'piece']],
  'jp-oyakodon': [['chicken', '鶏肉', 80, 'g'], ['egg', '卵', 2, 'piece'], ['onion', '玉ねぎ', 0.25, 'piece'], ['rice', 'ご飯', 200, 'g']],
  'jp-tamagoyaki': [['egg', '卵', 2, 'piece']],
  'jp-tofu-miso-soup': [['tofu', '豆腐', 0.25, '丁'], ['wakame', 'わかめ', null, null]],
  'west-napolitan': [['spaghetti', 'スパゲッティ', 100, 'g'], ['onion', '玉ねぎ', 0.25, 'piece'], ['sausage', 'ソーセージ', 2, '本']],
  'west-cheese-omelet': [['egg', '卵', 2, 'piece'], ['cheese', 'チーズ', 30, 'g']],
};

function stock(...rows) {
  let pantry = pantryCore.emptyPantry();
  for (const [name, quantity, unit] of rows) {
    const result = pantryCore.addItem(pantry, { name, quantity, unit });
    assert.equal(result.ok, true, name);
    pantry = result.pantry;
  }
  return deepFreeze(pantry);
}

function planWith(...slots) {
  return deepFreeze({ version: 1, slots: Object.fromEntries(slots.map(([key, recipeId, servings]) => [key, { recipeId, servings }])) });
}

function assertPlan(actual, expected) {
  assert.ok(actual.slots && typeof actual.slots === 'object' && !Array.isArray(actual.slots));
  assert.deepEqual({ ...actual, slots: { ...actual.slots } }, expected);
}

function summary(ok = 0, short = 0, missing = 0, unknown = 0, unknownRecipes = 0) {
  return { ok, short, missing, unknown, unknownRecipes };
}

function ingredientRows(evaluation) {
  return evaluation.ingredients.map(({ key, name, unit, status, need, have, shortBy }) =>
    [key, name, unit, status, need, have, shortBy]);
}

test('PL-U01 parses every amount in §2 and enforces the numeric boundaries', () => {
  const valid = [
    ['100g', 100, 'g'], ['80g', 80, 'g'], ['200g', 200, 'g'], ['50g', 50, 'g'], ['30g', 30, 'g'],
    ['1個', 1, 'piece'], ['2個', 2, 'piece'], ['1/4個', 0.25, 'piece'], ['10cm', 10, 'cm'],
    ['1/4丁', 0.25, '丁'], ['2本', 2, '本'], ['1.5kg', 1500, 'g'], ['0.5 L', 500, 'ml'],
    ['2개', 2, 'piece'], ['2 pcs', 2, 'piece'], ['　２００ ｇ　', 200, 'g'], ['１／４丁', 0.25, '丁'],
    ['0.335 g', 0.34, 'g'], ['1/3個', 0.33, 'piece'], ['1000000g', 1_000_000, 'g'],
  ];
  for (const [text, quantity, unit] of valid) assert.deepEqual(parseAmount(text), { quantity, unit }, text);
  for (const text of [
    '乾燥ひとつまみ', '少々', '適量', 'a pinch', '小さじ1', '大さじ3', '1큰술', '1 tbsp',
    '2〜3個', '3', '0個', '', '　', '-1g', '0.0ml', '0/1個', '1/0個', '1e3', '1e3g', '1E-3g',
    'NaN', '1000001g', '1000.001kg', 3, NaN, null, undefined, {}, [],
  ]) assert.equal(parseAmount(text), null, String(text));
});

test('PL-U02 matches the hand-checked amounts for all ten catalog recipes', () => {
  assert.deepEqual(CATALOG.map(({ id }) => id).sort(), Object.keys(CATALOG_NEEDS).sort());
  for (const recipe of CATALOG) {
    const rows = CATALOG_NEEDS[recipe.id];
    for (const servings of [1, 2, 10]) {
      const expected = rows.map(([ingredientId, name, amount, unit]) => ({
        ingredientId, name, unit, quantity: amount === null ? null : amount * servings,
      }));
      assert.deepEqual(recipeNeeds(recipe, servings), expected, `${recipe.id} × ${servings}`);
    }
    for (const servings of [0, 11, 2.5, '2', null]) {
      assert.deepEqual(recipeNeeds(recipe, servings), [], `${recipe.id} × ${String(servings)}`);
    }
  }
});

test('PL-U03 counts general main ingredients, preserves repetitions, and filters ingredient kinds', () => {
  const general = deepFreeze({ id: 'general', name: '卵料理', ingredients: [
    { name: '계란', amount: '2개', kind: 'main' },
    { name: 'Baby Spinach', amount: '1/3個', kind: 'main' },
    { name: 'egg', amount: '1個', kind: 'main' },
    { name: 'わかめ', amount: '適量', kind: 'main' },
    { name: '소금', amount: '1g', kind: 'main' },
    { name: 'cheese', amount: '1g', kind: 'seasoning' },
    { name: 'egg', amount: '1個', kind: 'optional' },
    { amount: '100g', kind: 'main' },
  ] });
  assert.deepEqual(recipeNeeds(general, 2), [
    { ingredientId: 'egg', name: '계란', quantity: 4, unit: 'piece' },
    { ingredientId: null, name: 'Baby Spinach', quantity: 0.66, unit: 'piece' },
    { ingredientId: 'egg', name: 'egg', quantity: 2, unit: 'piece' },
    { ingredientId: 'wakame', name: 'わかめ', quantity: null, unit: null },
  ]);

  const catalogShape = deepFreeze({ id: 'kinds', name: '卵料理', ingredients: [
    { id: 'egg', amount: '1個' }, { id: 'egg', amount: '2個' },
    { id: 'onion', amount: '1個', kind: 'optional' }, { id: 'tofu', amount: '1丁', kind: 'assumed' },
    { id: 'chicken-stock', amount: '1g' }, { id: 'removed-ingredient', amount: '1g' }, { amount: '1g' },
  ] });
  assert.deepEqual(recipeNeeds(catalogShape, 1), [
    { ingredientId: 'egg', name: '卵', quantity: 1, unit: 'piece' },
    { ingredientId: 'egg', name: '卵', quantity: 2, unit: 'piece' },
  ]);
});

test('PL-U04 E1 aggregates rice across days and lists only shortage and missing rows', () => {
  const plan = planWith(['2:lunch', 'cn-onion-egg-chahan', 2], ['1:dinner', 'kr-kimchi-chahan', 2]);
  const result = evaluatePlan(plan, stock(['ご飯', 500, 'g'], ['卵', 6, '個'], ['キムチ', 200, 'g']), CATALOG);
  assert.deepEqual(result.slots, [
    { day: 1, meal: 'dinner', recipeId: 'kr-kimchi-chahan', servings: 2, status: 'counted' },
    { day: 2, meal: 'lunch', recipeId: 'cn-onion-egg-chahan', servings: 2, status: 'counted' },
  ]);
  assert.deepEqual(ingredientRows(result), [
    ['i:rice', 'ご飯', 'g', 'short', 800, 500, 300], ['i:kimchi', 'キムチ', 'g', 'ok', 100, 200, null],
    ['i:egg', '卵', 'piece', 'ok', 4, 6, null], ['i:onion', '玉ねぎ', 'piece', 'missing', 0.5, null, null],
  ]);
  assert.deepEqual(result.summary, summary(2, 1, 1));
  assert.equal(result.hasShortage, true);
  assert.deepEqual(shoppingList(deepFreeze(result)), [
    { ingredientId: 'rice', name: 'ご飯', quantity: 300, unit: 'g', reason: 'short' },
    { ingredientId: 'onion', name: '玉ねぎ', quantity: 0.5, unit: 'piece', reason: 'missing' },
  ]);
});

test('PL-U05 E2 detects double consumption across meals and retains the two uses', () => {
  const plan = planWith(['1:lunch', 'west-cheese-omelet', 2], ['1:breakfast', 'jp-tamagoyaki', 2]);
  const result = evaluatePlan(plan, stock(['卵', 6, '個']), CATALOG);
  assert.deepEqual(ingredientRows(result), [
    ['i:egg', '卵', 'piece', 'short', 8, 6, 2], ['i:cheese', 'チーズ', 'g', 'missing', 60, null, null],
  ]);
  assert.deepEqual(result.ingredients[0].uses, [
    { day: 1, meal: 'breakfast', recipeId: 'jp-tamagoyaki', quantity: 4 },
    { day: 1, meal: 'lunch', recipeId: 'west-cheese-omelet', quantity: 4 },
  ]);
  assert.deepEqual(shoppingList(deepFreeze(result)), [
    { ingredientId: 'egg', name: '卵', quantity: 2, unit: 'piece', reason: 'short' },
    { ingredientId: 'cheese', name: 'チーズ', quantity: 60, unit: 'g', reason: 'missing' },
  ]);
});

test('PL-U06 E3 accepts exact quantities and flags an incompatible onion unit', () => {
  const plan = planWith(['1:dinner', 'jp-oyakodon', 1]);
  const pantry = stock(['鶏肉', 100, 'g'], ['卵', 2, '個'], ['玉ねぎ', 200, 'g'], ['ご飯', 200, 'g']);
  const result = evaluatePlan(plan, pantry, CATALOG);
  assert.deepEqual(ingredientRows(result), [
    ['i:chicken', '鶏肉', 'g', 'ok', 80, 100, null], ['i:egg', '卵', 'piece', 'ok', 2, 2, null],
    ['i:onion', '玉ねぎ', 'piece', 'unknown', 0.25, null, null], ['i:rice', 'ご飯', 'g', 'ok', 200, 200, null],
  ]);
  assert.equal(result.hasShortage, false);
});

test('PL-U07 E4 separates an unset stock quantity from a missing unquantified need', () => {
  const plan = planWith(['1:dinner', 'jp-tofu-miso-soup', 2]);
  const result = evaluatePlan(plan, stock(['豆腐']), CATALOG);
  assert.deepEqual(ingredientRows(result), [
    ['i:tofu', '豆腐', '丁', 'unknown', 0.5, null, null], ['i:wakame', 'わかめ', null, 'missing', null, null, null],
  ]);
  assert.deepEqual(result.summary, summary(0, 0, 1, 1));
  assert.equal(result.hasShortage, true);
  assert.deepEqual(shoppingList(deepFreeze(result)), [
    { ingredientId: 'tofu', name: '豆腐', quantity: 0.5, unit: '丁', reason: 'check' },
    { ingredientId: 'wakame', name: 'わかめ', quantity: null, unit: null, reason: 'missing' },
  ]);
});

test('PL-U08 E5 accepts a registered item for an unquantified need', () => {
  const plan = planWith(['1:dinner', 'jp-tofu-miso-soup', 2]);
  const result = evaluatePlan(plan, stock(['豆腐'], ['わかめ']), CATALOG);
  assert.deepEqual(ingredientRows(result), [
    ['i:tofu', '豆腐', '丁', 'unknown', 0.5, null, null], ['i:wakame', 'わかめ', null, 'ok', null, null, null],
  ]);
  assert.deepEqual(result.summary, summary(1, 0, 0, 1));
  assert.equal(result.hasShortage, false);
});

test('PL-U09 E6 compares converted rice stock and exact egg and kimchi stock', () => {
  const plan = planWith(['1:dinner', 'kr-kimchi-chahan', 1]);
  const result = evaluatePlan(plan, stock(['ご飯', 0.5, 'kg'], ['卵', 1, '個'], ['キムチ', 50, 'g']), CATALOG);
  assert.deepEqual(ingredientRows(result), [
    ['i:rice', 'ご飯', 'g', 'ok', 200, 500, null], ['i:kimchi', 'キムチ', 'g', 'ok', 50, 50, null],
    ['i:egg', '卵', 'piece', 'ok', 1, 1, null],
  ]);
  assert.deepEqual(result.summary, summary(3));
  assert.equal(result.hasShortage, false);
  assert.deepEqual(shoppingList(result), []);
});

test('PL-U10 E7 keeps an unknown recipe slot without counting it', () => {
  const plan = planWith(['1:dinner', 'nope-recipe', 2]);
  assert.deepEqual(evaluatePlan(plan, stock(), CATALOG), {
    slots: [{ day: 1, meal: 'dinner', recipeId: 'nope-recipe', servings: 2, status: 'unknown_recipe' }],
    ingredients: [], summary: summary(0, 0, 0, 0, 1), hasShortage: false,
  });
});

test('PL-U11 E8 identifies Korean egg stock and retains a free length unit', () => {
  const plan = planWith(['1:dinner', 'kr-egg-soup', 1], ['2:dinner', 'cn-tomato-egg', 1]);
  const result = evaluatePlan(plan, stock(['계란', 3, '個']), CATALOG);
  assert.deepEqual(ingredientRows(result), [
    ['i:egg', '卵', 'piece', 'ok', 3, 3, null], ['i:green-onion', 'ねぎ', 'cm', 'missing', 10, null, null],
    ['i:tomato', 'トマト', 'piece', 'missing', 1, null, null],
  ]);
  assert.deepEqual(result.summary, summary(1, 0, 2));
});

const ALL_SLOTS = Array.from({ length: 7 }, (_, index) =>
  MEAL_ORDER.map((meal) => [`${index + 1}:${meal}`, 'jp-tamagoyaki', 1])).flat();

test('PL-U12 evaluates zero or all 21 frozen slots in day and meal order', () => {
  const pantry = stock(['卵', 42, '個']);
  assert.deepEqual(evaluatePlan(deepFreeze(emptyPlan()), pantry, CATALOG), {
    slots: [], ingredients: [], summary: summary(), hasShortage: false,
  });
  const result = evaluatePlan(planWith(...ALL_SLOTS.slice().reverse()), pantry, CATALOG);
  assert.deepEqual(result.slots, ALL_SLOTS.map(([key, recipeId, servings]) => {
    const [day, meal] = key.split(':');
    return { day: Number(day), meal, recipeId, servings, status: 'counted' };
  }));
  assert.deepEqual(result.ingredients, [{
    key: 'i:egg', ingredientId: 'egg', name: '卵', unit: 'piece', status: 'ok', need: 42, have: 42, shortBy: null,
    uses: result.slots.map(({ day, meal, recipeId }) => ({ day, meal, recipeId, quantity: 2 })),
  }]);
  assert.equal(result.ingredients[0].uses.reduce((total, use) => total + use.quantity, 0), result.ingredients[0].need);
  assert.deepEqual(result.summary, summary(1));
});

test('PL-U13 groups equivalent mass and volume while keeping other units and unquantified needs', () => {
  const recipes = deepFreeze([
    { id: 'first', name: 'ご飯とほうれん草', ingredients: [
      { name: 'ご飯', amount: '200g', kind: 'main' }, { name: 'Ｂａｂｙ　Ｓｐｉｎａｃｈ', amount: '100ml', kind: 'main' },
    ] },
    { id: 'second', name: 'ほうれん草ご飯', ingredients: [
      { name: '밥', amount: '0.3kg', kind: 'main' }, { name: 'babyspinach', amount: '0.25 L', kind: 'main' },
      { name: 'rice', amount: '2個', kind: 'main' }, { name: '米飯', amount: '適量', kind: 'main' },
    ] },
  ]);
  const plan = planWith(['2:lunch', 'second', 1], ['1:dinner', 'first', 1]);
  const result = evaluatePlan(plan, stock(['米飯', 0.5, 'kg'], ['Baby Spinach', 300, 'ml']), recipes);
  assert.deepEqual(ingredientRows(result), [
    ['i:rice', 'ご飯', 'g', 'ok', 500, 500, null], ['n:babyspinach', 'Ｂａｂｙ　Ｓｐｉｎａｃｈ', 'ml', 'short', 350, 300, 50],
    ['i:rice', 'rice', 'piece', 'unknown', 2, null, null], ['i:rice', '米飯', null, 'ok', null, 500, null],
  ]);
  assert.deepEqual(shoppingList(result), [
    { ingredientId: null, name: 'Ｂａｂｙ　Ｓｐｉｎａｃｈ', quantity: 50, unit: 'ml', reason: 'short' },
    { ingredientId: 'rice', name: 'rice', quantity: 2, unit: 'piece', reason: 'check' },
  ]);
});

test('PL-U14 validates slot changes and returns new plans for valid changes', () => {
  const initial = deepFreeze(emptyPlan());
  const dinner = deepFreeze({ recipeId: 'previous-catalog-recipe', servings: 10 });
  assert.deepEqual(MEALS, MEAL_ORDER);
  assert.deepEqual(initial, EMPTY);
  const added = setSlot(initial, 7, 'dinner', dinner);
  assert.equal(added.ok, true);
  assertPlan(added.plan, planWith(['7:dinner', dinner.recipeId, 10]));

  const existing = planWith(['1:lunch', 'jp-tamagoyaki', 1], ['7:dinner', dinner.recipeId, 10]);
  const updated = setSlot(existing, 7, 'dinner', { recipeId: 'kr-egg-soup', servings: 2 });
  assert.equal(updated.ok, true);
  assertPlan(updated.plan, planWith(['1:lunch', 'jp-tamagoyaki', 1], ['7:dinner', 'kr-egg-soup', 2]));
  assertPlan(clearSlot(existing, 7, 'dinner'), planWith(['1:lunch', 'jp-tamagoyaki', 1]));
  assertPlan(clearSlot(existing, 1, 'breakfast'), existing);

  for (const [day, meal] of [[0, 'lunch'], [8, 'dinner'], [1, 'snack'], ['1', 'lunch'], [1.5, 'lunch']]) {
    assert.deepEqual(setSlot(initial, day, meal, dinner), { ok: false, code: 'invalid_slot' });
  }
  const longestId = '🍅'.repeat(64);
  assert.equal(setSlot(initial, 1, 'breakfast', { recipeId: longestId, servings: 1 }).ok, true);
  for (const recipeId of ['', `${longestId}🍅`, 'a\n', 'a\u0085', 42]) {
    assert.deepEqual(setSlot(initial, 1, 'breakfast', { recipeId, servings: 1 }), { ok: false, code: 'invalid_recipe' });
  }
  for (const servings of [0, 11, 2.5, '2', null]) {
    assert.deepEqual(setSlot(initial, 1, 'breakfast', { recipeId: 'jp-tamagoyaki', servings }), { ok: false, code: 'invalid_servings' });
  }
});

test('PL-U15 sanitizes malformed plans and slots while keeping unknown recipe IDs', () => {
  for (const raw of ['{bad', '[]', 'null', null, [], {}, { version: 1, slots: [] },
    { version: 1, slots: null }, { version: '1', slots: {} }, { version: 2, slots: EMPTY.slots }]) {
    assertPlan(sanitizePlan(raw), EMPTY);
  }
  const valid = planWith(['1:lunch', 'previous-catalog-recipe', 1], ['7:dinner', '🍅'.repeat(64), 10]);
  const raw = deepFreeze({ version: 1, slots: {
    ...valid.slots,
    '2:dinner': { recipeId: 'jp-tamagoyaki', servings: 11 },
    '3:dinner': { recipeId: '🍅'.repeat(65), servings: 1 },
    '4:dinner': { recipeId: 'a\u0000', servings: 1 },
    '5:dinner': null,
    '0:lunch': valid.slots['1:lunch'], '8:dinner': valid.slots['1:lunch'],
    '1:snack': valid.slots['1:lunch'], '1:lunch\n': valid.slots['1:lunch'],
    ['__proto__']: valid.slots['1:lunch'], constructor: valid.slots['1:lunch'],
  } });
  for (const input of [raw, JSON.stringify(raw)]) {
    const sanitized = sanitizePlan(input);
    assertPlan(sanitized, valid);
    assert.equal(Object.hasOwn(sanitized.slots, '__proto__'), false);
    assert.equal(sanitized.slots.recipeId, undefined);
  }
  const full = planWith(...ALL_SLOTS);
  const overCapacity = planWith(['8:breakfast', 'jp-tamagoyaki', 1], ...ALL_SLOTS, ['7:snack', 'jp-tamagoyaki', 1]);
  assertPlan(sanitizePlan(overCapacity), full);
});

test('PL-U16 round-trips sanitized JSON under the plan storage key and handles storage failures', () => {
  const settingsKey = 'recipe-app:v1';
  const pantryKey = 'recipe-app:pantry:v1';
  const data = new Map([[settingsKey, 'settings'], [pantryKey, 'pantry']]);
  const touched = [];
  const storage = {
    getItem(key) { touched.push(key); return data.get(key) ?? null; },
    setItem(key, value) { touched.push(key); data.set(key, value); },
  };
  assert.equal(PLAN_STORAGE_KEY, PLAN_KEY);
  assertPlan(loadPlan(storage), EMPTY);
  const valid = planWith(['1:lunch', 'previous-catalog-recipe', 1]);
  const dirty = planWith(['1:lunch', 'previous-catalog-recipe', 1], ['2:lunch', 'jp-tamagoyaki', 11]);
  assert.equal(savePlan(storage, dirty), true);
  const firstWrite = data.get(PLAN_KEY);
  assert.deepEqual(JSON.parse(firstWrite), valid);
  assertPlan(loadPlan(storage), valid);
  assert.equal(savePlan(storage, loadPlan(storage)), true);
  assert.equal(data.get(PLAN_KEY), firstWrite);
  assert.deepEqual([...data], [[settingsKey, 'settings'], [pantryKey, 'pantry'], [PLAN_KEY, firstWrite]]);
  assert.ok(touched.every((key) => key === PLAN_KEY));
  data.set(PLAN_KEY, '{bad');
  assertPlan(loadPlan(storage), EMPTY);

  const unavailable = {
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('quota'); },
  };
  for (const storage of [null, {}, unavailable]) {
    assertPlan(loadPlan(storage), EMPTY);
    assert.equal(savePlan(storage, valid), false);
  }
});

test('PL-U17 suggests deterministic default slots with empty inventory', () => {
  const options = deepFreeze({ recipes: CATALOG, pantry: stock() });
  const first = suggestPlan(options);
  assert.deepEqual(suggestPlan(options), first);
  assert.deepEqual(Object.keys(first.plan.slots), MEAL_ORDER.map((meal) => `1:${meal}`));
  assert.deepEqual(first.plan.slots['1:breakfast'], { recipeId: 'jp-tamagoyaki', servings: 2 });
  assert.equal(first.evaluation.summary.short, 0);
  assert.deepEqual(first.evaluation, evaluatePlan(first.plan, options.pantry, CATALOG));
});

test('PL-U18 applies allowed, duration and genre filters and handles no candidates', () => {
  const options = deepFreeze({ recipes: CATALOG, pantry: stock(['卵', 100, '個'], ['ご飯', 5000, 'g'], ['玉ねぎ', 50, '個']) });
  const onlyBreakfast = { ...options, days: 1, meals: ['breakfast'], servings: 1 };
  const selected = (filters) => suggestPlan({ ...onlyBreakfast, ...filters }).plan.slots['1:breakfast'].recipeId;
  assert.equal(selected({ genres: ['chinese'], maxMinutes: 10 }), 'cn-tomato-egg');
  assert.equal(selected({ genres: ['western'], maxMinutes: 10 }), 'west-cheese-omelet');
  assert.equal(selected({ allowed: ({ id }) => id === 'kr-pork-kimchi' }), 'kr-pork-kimchi');
  const none = suggestPlan({ ...options, allowed: () => false });
  assertPlan(none.plan, EMPTY);
  assert.deepEqual(none.evaluation, { slots: [], ingredients: [], summary: summary(), hasShortage: false });
});

test('PL-U19 respects a seven-day meal subset and keeps shortages at zero with sufficient stock', () => {
  const units = new Map(Object.values(CATALOG_NEEDS).flat().map(([, name, , unit]) => [name, unit]));
  const pantry = stock(...Array.from(units, ([name, unit]) => unit === null ? [name] : [name, 10_000, unit]));
  const options = deepFreeze({ pantry, recipes: CATALOG, days: 7, meals: ['dinner', 'breakfast'], servings: 1, genres: [] });
  const { plan, evaluation } = suggestPlan(options);
  assert.deepEqual(Object.keys(plan.slots), ALL_SLOTS.map(([key]) => key).filter((key) => !key.endsWith(':lunch')));
  assert.ok(Object.values(plan.slots).every(({ servings }) => servings === 1));
  assert.equal(evaluation.summary.short, 0);
  assert.equal(evaluation.summary.missing, 0);
  assert.equal(evaluation.hasShortage, false);
  assert.deepEqual(evaluation, evaluatePlan(plan, pantry, CATALOG));
});

test('PL-U20 prefers daily variety, fewer prior selections, shorter time, and lexical IDs', () => {
  const recipes = deepFreeze([
    { id: 'a-slow', name: '料理A', minutes: 10, ingredients: [] }, { id: 'z-fast', name: '料理Z', minutes: 5, ingredients: [] },
  ]);
  const { plan } = suggestPlan(deepFreeze({ pantry: stock(), recipes, days: 7 }));
  assert.deepEqual(Object.values(plan.slots).slice(0, 6).map(({ recipeId }) => recipeId),
    ['z-fast', 'a-slow', 'z-fast', 'a-slow', 'z-fast', 'a-slow']);
  const tied = suggestPlan({ pantry: stock(), recipes: [recipes[1], { ...recipes[0], minutes: 5 }] });
  assert.equal(tied.plan.slots['1:breakfast'].recipeId, 'a-slow');
});

test('PL-U21 checks every catalog candidate independently at each of the three greedy choices', () => {
  const inventories = [
    stock(['卵', 4, '個'], ['ご飯', 400, 'g']),
    stock(['계란', 8, '개'], ['キムチ', 100, 'g'], ['ねぎ', 15, 'cm']),
    stock(['豆腐'], ['わかめ'], ['チーズ', 60, 'g']),
    stock(['卵', 12, '個'], ['ご飯', 1200, 'g'], ['玉ねぎ', 2, '個']),
  ];
  const recipes = deepFreeze(CATALOG.slice().reverse());
  for (const pantry of inventories) {
    const { plan } = suggestPlan(deepFreeze({ pantry, recipes, days: 1, servings: 2 }));
    assert.deepEqual(Object.keys(plan.slots), ['1:breakfast', '1:lunch', '1:dinner']);
    const registered = new Set(pantry.items.map(({ ingredientId }) => `i:${ingredientId}`));
    const chosen = [];
    for (const meal of MEAL_ORDER) {
      const { recipeId, servings } = plan.slots[`1:${meal}`];
      assert.equal(servings, 2);
      const scores = recipes.map((candidate) => {
        const needs = [...chosen, candidate.id].flatMap((id) => CATALOG_NEEDS[id].map(([ingredientId, , amount, unit]) => ({
          name: { ingredientId }, quantity: amount === null ? null : amount * 2, unit,
        })));
        const rows = pantryCore.checkNeeds(pantry, needs);
        const timesChosen = chosen.filter((id) => id === candidate.id).length;
        return [rows.filter(({ status }) => status === 'short').length,
          rows.filter(({ status }) => status === 'missing').length,
          Number(timesChosen > 0), timesChosen,
          -rows.filter(({ key, status }) => status === 'ok' && registered.has(key)).length,
          candidate.minutes, candidate.id];
      });
      const selectedScore = scores.find((score) => score.at(-1) === recipeId);
      assert.ok(selectedScore, recipeId);
      for (const score of scores) {
        const difference = score.findIndex((value, index) => value !== selectedScore[index]);
        assert.ok(difference === -1 || selectedScore[difference] < score[difference],
          `${meal}: ${JSON.stringify(selectedScore)} vs ${JSON.stringify(score)}`);
      }
      chosen.push(recipeId);
    }
  }
});

test('PL-U22 checks a scaled total above the stock limit and merges same-slot uses', () => {
  const recipes = deepFreeze([
    { id: 'large', name: '炊いたご飯', ingredients: [
      { name: 'ご飯', amount: '600000g', kind: 'main' },
      { name: '밥', amount: '200000g', kind: 'main' },
      { name: 'ご飯', amount: '少々', kind: 'main' },
    ] },
    { id: 'extra', name: '追加のご飯', ingredients: [{ name: 'rice', amount: '300000g', kind: 'main' }] },
  ]);
  const plan = planWith(['1:dinner', 'large', 2], ['2:lunch', 'extra', 1]);
  const evaluation = evaluatePlan(plan, stock(['ご飯', 1_000_000, 'g']), recipes);
  assert.deepEqual(ingredientRows(evaluation), [
    ['i:rice', 'ご飯', 'g', 'short', 1_900_000, 1_000_000, 900_000],
    ['i:rice', 'ご飯', null, 'ok', null, 1_000_000, null],
  ]);
  assert.deepEqual(evaluation.ingredients.map(({ uses }) => uses), [
    [
      { day: 1, meal: 'dinner', recipeId: 'large', quantity: 1_600_000 },
      { day: 2, meal: 'lunch', recipeId: 'extra', quantity: 300_000 },
    ],
    [{ day: 1, meal: 'dinner', recipeId: 'large', quantity: null }],
  ]);
  assert.deepEqual(evaluation.summary, summary(1, 1));
  assert.equal(evaluation.hasShortage, true);
});

test('PL-U23 E9 keeps all three ingredients in recipe order and on the shopping list', () => {
  const longName = '長'.repeat(41);
  const controlName = 'ok\u0007name';
  const recipe = deepFreeze({ id: 'ai1', ingredients: [
    { name: longName, amount: '100g', kind: 'main' },
    { name: 'ほうれん草', amount: '1束', kind: 'main' },
    { name: controlName, amount: '2個', kind: 'main' },
  ] });
  const result = evaluatePlan(planWith(['1:dinner', 'ai1', 1]), stock(), [recipe]);
  assert.deepEqual(result.ingredients, [
    { key: null, ingredientId: null, name: longName, unit: 'g', status: 'unknown', need: 100, have: null, shortBy: null,
      uses: [{ day: 1, meal: 'dinner', recipeId: 'ai1', quantity: 100 }] },
    { key: 'n:ほうれん草', ingredientId: null, name: 'ほうれん草', unit: '束', status: 'missing', need: 1, have: null, shortBy: null,
      uses: [{ day: 1, meal: 'dinner', recipeId: 'ai1', quantity: 1 }] },
    { key: null, ingredientId: null, name: controlName, unit: 'piece', status: 'unknown', need: 2, have: null, shortBy: null,
      uses: [{ day: 1, meal: 'dinner', recipeId: 'ai1', quantity: 2 }] },
  ]);
  assert.deepEqual(result.summary, summary(0, 0, 1, 2));
  assert.equal(result.hasShortage, true);
  assert.deepEqual(shoppingList(result), [
    { ingredientId: null, name: longName, quantity: 100, unit: 'g', reason: 'check' },
    { ingredientId: null, name: 'ほうれん草', quantity: 1, unit: '束', reason: 'missing' },
    { ingredientId: null, name: controlName, quantity: 2, unit: 'piece', reason: 'check' },
  ]);
});

test('PL-U24 keeps repeated long names in separate rows', () => {
  const name = '長'.repeat(41);
  const recipe = deepFreeze({ id: 'repeat', ingredients: [
    { name, amount: '100g', kind: 'main' },
    { name, amount: '25g', kind: 'main' },
  ] });
  const result = evaluatePlan(planWith(['1:lunch', 'repeat', 2]), stock(), [recipe]);
  assert.deepEqual(ingredientRows(result), [
    [null, name, 'g', 'unknown', 200, null, null],
    [null, name, 'g', 'unknown', 50, null, null],
  ]);
  assert.deepEqual(result.ingredients.map(({ uses }) => uses), [
    [{ day: 1, meal: 'lunch', recipeId: 'repeat', quantity: 200 }],
    [{ day: 1, meal: 'lunch', recipeId: 'repeat', quantity: 50 }],
  ]);
  assert.deepEqual(result.summary, summary(0, 0, 0, 2));
  assert.deepEqual(shoppingList(result), [
    { ingredientId: null, name, quantity: 200, unit: 'g', reason: 'check' },
    { ingredientId: null, name, quantity: 50, unit: 'g', reason: 'check' },
  ]);
});

test('PL-U25 keeps a control-only name and skips empty and space-only names', () => {
  const name = '\t\n';
  const recipe = deepFreeze({ id: 'controls', ingredients: [
    { name, amount: '適量', kind: 'main' },
    { name: '', amount: '5g', kind: 'main' },
    { name: '　', amount: '10g', kind: 'main' },
  ] });
  const result = evaluatePlan(planWith(['2:breakfast', 'controls', 1]), stock(), [recipe]);
  assert.deepEqual(result.ingredients, [
    { key: null, ingredientId: null, name, unit: null, status: 'unknown', need: null, have: null, shortBy: null,
      uses: [{ day: 2, meal: 'breakfast', recipeId: 'controls', quantity: null }] },
  ]);
  assert.deepEqual(result.summary, summary(0, 0, 0, 1));
  assert.equal(result.hasShortage, false);
  assert.deepEqual(shoppingList(result), [{ ingredientId: null, name, quantity: null, unit: null, reason: 'check' }]);
});

test('PL-U26 avoids a same-day repeat when the shortage and missing counts tie', () => {
  const pantry = stock(
    ['卵', '4', '個'], ['ご飯', '199', 'g'], ['キムチ', '628', 'g'], ['豚肉', '297', 'g'],
    ['玉ねぎ', '7', '個'], ['トマト', '5', '個'], ['豆腐', '8', '丁'], ['スパゲッティ', '645', 'g'],
    ['チーズ', '102', 'g'], ['ソーセージ', '4', '本'], ['ねぎ', '35', 'cm'],
  );
  const { plan } = suggestPlan({ pantry, recipes: CATALOG, days: 7, servings: 1 });
  // Egg soup and pork kimchi tie on stock and prior uses at lunch on day 2, but only the soup repeats breakfast.
  for (const day of [1, 2]) {
    const recipeIds = MEAL_ORDER.map((meal) => plan.slots[`${day}:${meal}`].recipeId);
    assert.equal(new Set(recipeIds).size, MEAL_ORDER.length, `day ${day}: ${recipeIds.join(', ')}`);
  }
});

test('PL-U27 fills three meals with distinct recipes when stock covers every candidate', () => {
  const recipes = deepFreeze([
    { id: 'egg', minutes: 5, ingredients: [{ id: 'egg', amount: '1個' }] },
    { id: 'tomato', minutes: 5, ingredients: [{ id: 'tomato', amount: '1個' }] },
    { id: 'egg-tomato', minutes: 5, ingredients: [{ id: 'egg', amount: '1個' }, { id: 'tomato', amount: '1個' }] },
    { id: 'two-eggs', minutes: 10, ingredients: [{ id: 'egg', amount: '2個' }] },
  ]);
  for (const eggs of [6, 9]) {
    for (const tomatoes of [3, 6]) {
      const pantry = stock(['卵', eggs, '個'], ['トマト', tomatoes, '個']);
      for (const omitted of [null, ...recipes]) {
        const candidates = recipes.filter((recipe) => recipe !== omitted);
        const { evaluation } = suggestPlan({ pantry, recipes: candidates, days: 1, servings: 1 });
        const context = `eggs=${eggs}, tomatoes=${tomatoes}, omitted=${omitted?.id ?? 'none'}`;
        assert.equal(evaluation.summary.short, 0, context);
        assert.equal(evaluation.summary.missing, 0, context);
        assert.equal(evaluation.slots.length, MEAL_ORDER.length, context);
        assert.equal(new Set(evaluation.slots.map(({ recipeId }) => recipeId)).size, MEAL_ORDER.length, context);
      }
    }
  }
});
