'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { deepFreeze } = require('../helpers/load.js');
const { ITEMS, RECIPES } = require('../../src/catalog.js');
const { createPlanner, nearMisses } = require('../../src/planner.js');
const { ALLERGENS, emptyProfile } = require('../../profile/profile-core.js');
const {
  summaryText, reasonLabels, screenRecipe, screenNames, safeShoppingPlan, exceedsTime, blockedNote,
} = require('../../profile/profile-ui-core.js');

test('profile summary includes exactly the configured fields in order', () => {
  const fields = [
    ['allergens', ['egg', 'milk'], 'アレルギー・食べられない食材：卵、乳'],
    ['avoid', [{ name: 'えび', ingredientId: null }], '避けたい食材：1 品'],
    ['goals', ['low_sodium', 'balanced'], '目標：塩分控えめ、バランス'],
    ['servings', 2, '人数：2 人'],
    ['maxMinutes', 20, '時間：20 分まで'],
  ];
  for (let mask = 0; mask < 2 ** fields.length; mask += 1) {
    const selected = fields.filter((_, i) => mask & (1 << i));
    const profile = deepFreeze({ ...emptyProfile(), genres: ['japanese'],
      ...Object.fromEntries(selected.map(([key, value]) => [key, value])) });
    const expected = selected.map(([, , label]) => label).join('／') || '未設定';
    assert.equal(summaryText(profile), `食事の条件：${expected}`);
  }
  assert.equal(summaryText({ ...emptyProfile(), allergens: ['egg', 'pork', 'chicken', 'fish'] }),
    '食事の条件：アレルギー・食べられない食材：卵、豚肉、鶏肉、魚介・だし');
});

test('profile reasons keep the first occurrence and use the avoid key as a fallback', () => {
  const conflicts = deepFreeze([
    { type: 'allergen', key: 'soy', ingredient: 'しょうゆ' },
    { type: 'avoid', key: 'i:soy-sauce', ingredient: 'しょうゆ' },
    { type: 'allergen', key: 'soy', ingredient: '豆腐' },
    { type: 'avoid', key: 'i:soy-sauce', ingredient: 'しょうゆ' },
    { type: 'avoid', key: 'n:えび' },
  ]);
  assert.deepEqual(reasonLabels(conflicts), ['大豆（アレルギー）', 'しょうゆ（避けたい食材）', 'n:えび（避けたい食材）']);
  assert.deepEqual(reasonLabels(Object.freeze([])), []);
});

test('screenRecipe matches the hand-checked allergen matrix including optional ingredients', () => {
  const matrix = {
    'kr-pork-kimchi': ['pork', 'soy', 'sesame'],
    'kr-kimchi-chahan': ['egg', 'soy', 'sesame'],
    'kr-egg-soup': ['egg', 'chicken', 'sesame'],
    'cn-onion-egg-chahan': ['egg'],
    'cn-tomato-egg': ['egg'],
    'jp-oyakodon': ['chicken', 'egg', 'soy'],
    'jp-tamagoyaki': ['egg'],
    'jp-tofu-miso-soup': ['soy', 'fish'],
    'west-napolitan': ['wheat', 'milk'],
    'west-cheese-omelet': ['egg', 'milk'],
  };
  const labels = { egg: '卵', milk: '乳', wheat: '小麦', soy: '大豆', sesame: 'ごま', pork: '豚肉', chicken: '鶏肉', fish: '魚介・だし' };
  assert.deepEqual(RECIPES.map(({ id }) => id).sort(), Object.keys(matrix).sort());
  for (const recipe of deepFreeze(structuredClone(RECIPES))) {
    for (const [key, label] of Object.entries(labels)) {
      const blocked = matrix[recipe.id].includes(key);
      const reason = ['pork', 'chicken', 'fish'].includes(key) ? '食べられない食材' : 'アレルギー';
      const profile = deepFreeze({ ...emptyProfile(), allergens: [key] });
      assert.deepEqual(screenRecipe(profile, recipe), {
        blocked, reasons: blocked ? [`${label}（${reason}）`] : [],
      }, `${recipe.id} / ${key}`);
    }
  }
});

test('screenRecipe checks avoid names on label-only ingredients and IDs on catalog ingredients', () => {
  const profile = deepFreeze({ ...emptyProfile(), avoid: [
    { name: '白ごま', ingredientId: null }, { name: 'soy sauce', ingredientId: 'soy-sauce' },
  ] });
  const recipe = deepFreeze({ ingredients: [{ label: '白ごま', kind: 'optional' }, { id: 'soy-sauce' }] });
  assert.deepEqual(screenRecipe(profile, recipe), {
    blocked: true, reasons: ['白ごま（避けたい食材）', 'しょうゆ（避けたい食材）'],
  });
});

test('screenNames checks multilingual aliases and matches free-form avoid names', () => {
  const profile = deepFreeze({ ...emptyProfile(), allergens: ['egg'], avoid: [{ name: '花生', ingredientId: null }] });
  for (const name of ['계란', 'egg', 'たまご', '鸡蛋']) {
    assert.deepEqual(screenNames(profile, Object.freeze([name])), { blocked: true, reasons: ['卵（アレルギー）'] });
  }
  assert.deepEqual(screenNames(profile, Object.freeze(['花生', '卵', '계란'])), {
    blocked: true, reasons: ['花生（避けたい食材）', '卵（アレルギー）'],
  });
  assert.deepEqual(screenNames(profile, Object.freeze(['eggplant', 'トマト'])), { blocked: false, reasons: [] });
});

test('blocked note shows up to five names and counts the rest', () => {
  const items = deepFreeze(Array.from({ length: 7 }, (_, i) => ({ name: `料理${i + 1}`, reasons: ['卵', 'ごま'] })));
  const visible = '条件に合わないため表示しなかった料理：料理1（卵・ごま）、料理2（卵・ごま）、料理3（卵・ごま）、料理4（卵・ごま）、料理5（卵・ごま）';
  assert.equal(blockedNote(Object.freeze([])), '');
  assert.equal(blockedNote(Object.freeze(items.slice(0, 5))), visible);
  assert.equal(blockedNote(items), `${visible}、ほか 2 品`);
});

test('exceedsTime applies only above the limit when the time is numeric', () => {
  const profile = deepFreeze({ ...emptyProfile(), maxMinutes: 15 });
  for (const minutes of [14, 15, '16', null, undefined, NaN]) assert.equal(exceedsTime(profile, minutes), false);
  assert.equal(exceedsTime(profile, 16), true);
  assert.equal(exceedsTime(deepFreeze(emptyProfile()), 16), false);
});

test('shopping plans respect all 14 allergens for every one- and two-ingredient inventory', () => {
  const items = deepFreeze(structuredClone(ITEMS));
  const recipes = deepFreeze(structuredClone(RECIPES));
  const ingredients = items.filter(({ type }) => type === 'ingredient').map(({ id }) => id);
  const inventories = ingredients.flatMap((id, i) => [[id], ...ingredients.slice(i + 1).map((other) => [id, other])]);
  assert.equal(ingredients.length, 13);
  assert.equal(inventories.length, 91);
  assert.equal(Object.keys(ALLERGENS).length, 14);
  const labels = new Map(items.map(({ id, label }) => [id, label]));
  const names = new Map(recipes.map(({ id, name }) => [id, name]));

  for (const [allergen, { label, ingredientIds }] of Object.entries(ALLERGENS)) {
    const profile = deepFreeze({ ...emptyProfile(), allergens: [allergen] });
    const allowed = recipes.filter((recipe) => !screenRecipe(profile, recipe).blocked);
    const planner = createPlanner(items, allowed);
    const allowedIds = new Set(allowed.map(({ id }) => id));
    const forbidden = [label, ...ingredientIds.map((id) => labels.get(id))];
    for (const have of inventories) {
      const context = `${allergen} / ${have.join(', ')}`;
      const actual = safeShoppingPlan({ profile, have: Object.freeze(have), items, recipes, createPlanner });
      if (actual) {
        const purchases = actual.add.map((id) => labels.get(id)).join('、');
        const dishes = actual.unlocks.map((id) => names.get(id)).join('、');
        const text = `買い足すなら：${purchases}。作れるようになる料理：${dishes}`;
        for (const name of forbidden) assert.ok(!text.includes(name), `${context}: ${text} includes ${name}`);
      }
      const { add, unlocks } = planner.plan({ have, budget: 3, only: 'any' });
      assert.deepEqual(actual, unlocks.length ? { add, unlocks } : null, context);

      const options = { have, genres: ['japanese'], maxMissing: 2 };
      assert.deepEqual(planner.nearMisses(options),
        nearMisses(options).filter(({ recipeId }) => allowedIds.has(recipeId)), context);
    }
  }
});

test('shopping plans hide the whole suggestion when every recipe or any purchase is blocked', () => {
  const profile = { ...emptyProfile(), allergens: ['egg'] };
  const options = { profile, have: [], items: ITEMS };
  const eggRecipe = RECIPES.find(({ id }) => id === 'jp-tamagoyaki');
  const tofuRecipe = RECIPES.find(({ id }) => id === 'jp-tofu-miso-soup');
  assert.equal(safeShoppingPlan({
    ...options,
    recipes: [eggRecipe],
    createPlanner: () => assert.fail('no planner is needed when all recipes are blocked'),
  }), null);
  assert.equal(safeShoppingPlan({
    ...options,
    recipes: [tofuRecipe],
    createPlanner: () => ({
      plan: () => ({ add: ['tofu', 'egg'], unlocks: [tofuRecipe.id] }),
    }),
  }), null);
});
