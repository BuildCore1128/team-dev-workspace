'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { deepFreeze } = require('../helpers/load.js');
const { ITEMS, RECIPES } = require('../../src/catalog.js');
const { recipeNeeds } = require('../../plan/plan-core.js');
const {
  NUTRIENTS, NUTRITION_DATA, PIECE_WEIGHTS, SOURCES, ESTIMATE_NOTE,
  estimateIngredient, estimateRecipe, estimatePlan,
} = require('../../nutrition/nutrition-core.js');

const CATALOG = deepFreeze(structuredClone(RECIPES));
const RECIPE_BY_ID = new Map(CATALOG.map((recipe) => [recipe.id, recipe]));
const MEXT = '出典：文部科学省「日本食品標準成分表2020年版（八訂）」（https://www.mext.go.jp/a_menu/syokuhinseibun/mext_01110.html）を加工して作成';
const USDA = '1 個の重さの目安：U.S. Department of Agriculture, Agricultural Research Service. FoodData Central, 2019. fdc.nal.usda.gov.';
const NOTE = '栄養の値は、食品成分表の値と材料の量からの推定です。調味料・油は含みません。実際の値とは異なります。医療上の助言ではありません。';
const PORK_NOTE = '部位で大きく変わります（もも 171、ばら 366 kcal／100 g）。かたロースの値を使っています。';

function nutrients(kcal, protein, fat, carbs) {
  return { kcal, protein, fat, carbs };
}

function counted(weight, piece, unknown) {
  return { weight, piece, unknown };
}

function unknownLine(ingredientId, name, reason, note = '') {
  return { ingredientId, name, reason, status: 'unknown', grams: null, nutrients: null, note };
}

function planWith(...slots) {
  return deepFreeze({
    version: 1,
    slots: Object.fromEntries(slots.map(([key, recipeId, servings]) => [key, { recipeId, servings }])),
  });
}

test('NU-U01 matches and freezes every §2 and §3 data entry', () => {
  assert.deepEqual(NUTRIENTS, [
    { id: 'kcal', label: 'エネルギー', unit: 'kcal' },
    { id: 'protein', label: 'たんぱく質', unit: 'g' },
    { id: 'fat', label: '脂質', unit: 'g' },
    { id: 'carbs', label: '炭水化物', unit: 'g' },
  ]);
  assert.deepEqual(SOURCES, { mext: MEXT, usda: USDA });
  assert.equal(ESTIMATE_NOTE, NOTE);
  for (const record of [NUTRIENTS, ...NUTRIENTS, SOURCES, NUTRITION_DATA, PIECE_WEIGHTS]) {
    assert.ok(Object.isFrozen(record));
  }

  const entries = [
    ['egg', '12004', '鶏卵 全卵 生', 14, [142, 12.2, 10.2, 0.4], ''],
    ['rice', '01088', 'こめ ［水稲めし］ 精白米 うるち米', 0, [156, 2.5, 0.3, 37.1], '炊いたご飯の値です。'],
    ['onion', '06153', '（たまねぎ類） たまねぎ りん茎 生', 6, [33, 1.0, 0.1, 8.4], ''],
    ['pork', '11119', '＜畜肉類＞ ぶた ［大型種肉］ かたロース 脂身つき 生', 0, [237, 17.1, 19.2, 0.1], PORK_NOTE],
    ['chicken', '11221', '＜鳥肉類＞ にわとり ［若どり・主品目］ もも 皮つき 生', 0, [190, 16.6, 14.2, 0], '皮つきのもも肉の値です（むね肉・皮つきは 133 kcal／100 g）。'],
    ['kimchi', '06236', 'はくさい 漬物 キムチ', 0, [27, 2.3, 0.1, 5.4], ''],
    ['green-onion', '06226', '（ねぎ類） 根深ねぎ 葉 軟白 生', 40, [35, 1.4, 0.1, 8.3], ''],
    ['tomato', '06182', '（トマト類） 赤色トマト 果実 生', 3, [20, 0.7, 0.1, 4.7], ''],
    ['tofu', '04033', 'だいず ［豆腐・油揚げ類］ 絹ごし豆腐', 0, [56, 5.3, 3.5, 2.0], ''],
    ['wakame', '09040', 'わかめ 乾燥わかめ 素干し', 0, [164, 13.6, 1.6, 41.3], '乾燥の値です。'],
    ['spaghetti', '01063', 'こむぎ ［マカロニ・スパゲッティ類］ マカロニ・スパゲッティ 乾', 0, [347, 12.9, 1.8, 73.1], '乾燥の値です（ゆでる前の重さ）。'],
    ['sausage', '11186', '＜畜肉類＞ ぶた ［ソーセージ類］ ウインナーソーセージ', 0, [319, 11.5, 30.6, 3.3], ''],
    ['cheese', '13040', '＜牛乳及び乳製品＞ （チーズ類） プロセスチーズ', 0, [313, 22.7, 26.0, 1.3], ''],
  ];
  assert.deepEqual(Object.keys(NUTRITION_DATA).sort(), entries.map(([id]) => id).sort());
  for (const [id, foodNo, foodName, refusePct, values, note] of entries) {
    const row = NUTRITION_DATA[id];
    assert.deepEqual(row, { foodNo, foodName, refusePct, per100g: nutrients(...values), note }, id);
    assert.ok(Object.isFrozen(row), id);
    assert.ok(Object.isFrozen(row.per100g), id);
  }
  assert.deepEqual(Object.keys(NUTRITION_DATA).sort(), ITEMS.filter(({ type }) => type === 'ingredient').map(({ id }) => id).sort());
  for (const { id, type } of ITEMS) {
    if (type === 'seasoning') assert.equal(Object.hasOwn(NUTRITION_DATA, id), false, id);
  }

  assert.deepEqual(PIECE_WEIGHTS, {
    egg: { grams: 50, source: 'USDA FoodData Central SR Legacy 171287「Egg, whole, raw, fresh」large = 50 g' },
    onion: { grams: 110, source: 'USDA FoodData Central SR Legacy 170000「Onions, raw」medium (2-1/2" dia) = 110 g' },
    tomato: { grams: 123, source: 'USDA FoodData Central SR Legacy 170457「Tomatoes, red, ripe, raw」medium whole = 123 g' },
  });
  for (const row of Object.values(PIECE_WEIGHTS)) assert.ok(Object.isFrozen(row));
});

test('NU-U02 covers all seven ingredient branches in priority order and both weight units', () => {
  const cases = [
    ['salt', '塩', null, 'ml', unknownLine('salt', '塩', 'no_data')],
    ['wakame', 'わかめ', null, 'ml', unknownLine('wakame', 'わかめ', 'no_quantity', '乾燥の値です。')],
    ['egg', '卵', 0, 'ml', unknownLine('egg', '卵', 'invalid_quantity')],
    ['rice', 'ご飯', 100, 'g', {
      ingredientId: 'rice', name: 'ご飯', status: 'weight', reason: null, grams: 100,
      nutrients: nutrients(156, 2.5, 0.3, 37.1), note: '炊いたご飯の値です。',
    }],
    ['rice', 'ご飯', 0.25, 'kg', {
      ingredientId: 'rice', name: 'ご飯', status: 'weight', reason: null, grams: 250,
      nutrients: nutrients(390, 6.3, 0.8, 92.8), note: '炊いたご飯の値です。',
    }],
    ['tomato', 'トマト', 1, 'piece', {
      ingredientId: 'tomato', name: 'トマト', status: 'piece', reason: null, grams: 123,
      nutrients: nutrients(25, 0.9, 0.1, 5.8), note: '',
    }],
    ['pork', '豚肉', 1, 'piece', unknownLine('pork', '豚肉', 'no_piece_weight', PORK_NOTE)],
    ['green-onion', 'ねぎ', 10, 'cm', unknownLine('green-onion', 'ねぎ', 'unsupported_unit')],
  ];
  for (const [ingredientId, name, quantity, unit, expected] of cases) {
    const input = Object.freeze({ ingredientId, name, quantity, unit });
    assert.deepEqual(estimateIngredient(input), expected, `${ingredientId} ${unit}`);
    assert.deepEqual(estimateIngredient(input), expected, `${ingredientId} ${unit} (repeat)`);
  }
});

test('NU-U03 rejects invalid quantities and inherited food IDs', () => {
  for (const quantity of [0, -1, NaN, Infinity, '100', 1_000_001, undefined]) {
    assert.deepEqual(estimateIngredient({ ingredientId: 'egg', name: '卵', quantity, unit: 'g' }),
      unknownLine('egg', '卵', 'invalid_quantity'), String(quantity));
  }
  const largest = estimateIngredient({ ingredientId: 'rice', name: 'ご飯', quantity: 1_000_000, unit: 'g' });
  assert.equal(largest.grams, 1_000_000);
  assert.deepEqual(largest.nutrients, nutrients(1_560_000, 25_000, 3_000, 371_000));
  for (const ingredientId of ['__proto__', 'constructor', 'toString']) {
    assert.deepEqual(estimateIngredient({ ingredientId, name: '卵', quantity: 100, unit: 'g' }),
      unknownLine(ingredientId, '卵', 'no_data'), ingredientId);
  }
  for (const input of [null, undefined, {}, [], 25]) {
    const result = estimateIngredient(input);
    assert.equal(result.status, 'unknown');
    assert.equal(result.reason, 'no_data');
    assert.equal(result.grams, null);
    assert.equal(result.nutrients, null);
  }
});

test('NU-U04 matches all six hand-calculated recipes and their source lists', () => {
  const porkPerServing = nutrients(259, 18.9, 19.3, 4.4);
  const egg = nutrients(142, 12.2, 10.2, 0.4);
  const napolitan = nutrients(356, 13.2, 1.8, 75.4);
  const eggSoup = nutrients(71, 6.1, 5.1, 0.2);
  const cases = [
    ['N1', 'kr-pork-kimchi', 1, porkPerServing, porkPerServing, counted(2, 0, 0), true, false, [MEXT]],
    ['N2', 'kr-pork-kimchi', 2, nutrients(517, 37.9, 38.6, 8.8), porkPerServing, counted(2, 0, 0), true, false, [MEXT]],
    ['N3', 'jp-tamagoyaki', 1, egg, egg, counted(0, 1, 0), true, true, [MEXT, USDA]],
    ['N4', 'jp-tofu-miso-soup', 1, null, null, counted(0, 0, 2), false, false, []],
    ['N5', 'west-napolitan', 1, napolitan, napolitan, counted(1, 1, 1), false, true, [MEXT, USDA]],
    ['N6', 'kr-egg-soup', 1, eggSoup, eggSoup, counted(0, 1, 1), false, true, [MEXT, USDA]],
  ];
  for (const [id, recipeId, servings, total, perServing, counts, complete, hasPieceEstimate, sources] of cases) {
    const { lines, ...summary } = estimateRecipe(RECIPE_BY_ID.get(recipeId), servings);
    assert.deepEqual(summary, { servings, total, perServing, counted: counts, complete, hasPieceEstimate, sources, note: NOTE }, id);
    assert.equal(lines.length, counts.weight + counts.piece + counts.unknown, id);
  }
  assert.deepEqual(estimateRecipe(RECIPE_BY_ID.get('kr-pork-kimchi'), 1).lines.map(({ nutrients: values }) => values), [
    nutrients(237, 17.1, 19.2, 0.1), nutrients(22, 1.8, 0.1, 4.3),
  ]);
  assert.deepEqual(estimateRecipe(RECIPE_BY_ID.get('jp-tofu-miso-soup'), 1).lines, [
    unknownLine('tofu', '豆腐', 'unsupported_unit'), unknownLine('wakame', 'わかめ', 'no_quantity', '乾燥の値です。'),
  ]);
  assert.deepEqual(estimateRecipe(RECIPE_BY_ID.get('west-napolitan'), 1).lines.map(({ status, reason, grams }) => [status, reason, grams]), [
    ['weight', null, 100], ['piece', null, 27.5], ['unknown', 'unsupported_unit', null],
  ]);
  assert.deepEqual(estimateRecipe(RECIPE_BY_ID.get('kr-egg-soup'), 1).lines.map(({ status, reason, grams }) => [status, reason, grams]), [
    ['piece', null, 50], ['unknown', 'unsupported_unit', null],
  ]);
});

test('NU-U05 preserves line order, scales monotonically, and is deterministic for all 100 catalog inputs', () => {
  assert.equal(CATALOG.length, 10);
  for (const recipe of CATALOG) {
    let previous = null;
    for (let servings = 1; servings <= 10; servings += 1) {
      const label = `${recipe.id} × ${servings}`;
      const result = estimateRecipe(recipe, servings);
      assert.deepEqual(estimateRecipe(recipe, servings), result, label);
      assert.deepEqual(result.lines.map(({ ingredientId, name }) => [ingredientId, name]),
        recipeNeeds(recipe, servings).map(({ ingredientId, name }) => [ingredientId, name]), label);
      for (const line of result.lines) {
        if (line.status === 'unknown') {
          assert.equal(line.grams, null, label);
          assert.equal(line.nutrients, null, label);
        } else {
          assert.ok(Number.isFinite(line.grams) && line.grams > 0, label);
        }
      }
      for (const values of [result.total, result.perServing, ...result.lines.map((line) => line.nutrients)]) {
        if (values === null) continue;
        for (const value of Object.values(values)) assert.ok(Number.isFinite(value) && value >= 0, label);
      }
      if (result.total === null) {
        assert.equal(result.perServing, null, label);
        assert.equal(previous, null, label);
        continue;
      }
      for (const [id, step] of [['kcal', 1], ['protein', 0.1], ['fat', 0.1], ['carbs', 0.1]]) {
        const error = Math.abs(result.total[id] - result.perServing[id] * servings);
        assert.ok(error <= step * (servings + 1) / 2 + 1e-10, `${label}, ${id}`);
        assert.ok(previous === null || result.total[id] >= previous[id], `${label}, ${id}`);
      }
      previous = result.total;
    }
  }
});

test('NU-U06 returns an empty estimate for invalid servings or a missing recipe', () => {
  const recipe = RECIPE_BY_ID.get('jp-tamagoyaki');
  const empty = {
    lines: [], total: null, perServing: null, counted: counted(0, 0, 0),
    complete: false, hasPieceEstimate: false, sources: [], note: NOTE,
  };
  for (const servings of [0, -1, 11, 1.5, NaN, Infinity, '2', null, undefined]) {
    const { servings: _servings, ...result } = estimateRecipe(recipe, servings);
    assert.deepEqual(result, empty, String(servings));
  }
  for (const malformed of [null, undefined, [], { ingredients: '卵' }, { ingredients: [] }]) {
    assert.deepEqual(estimateRecipe(malformed, 1), { servings: 1, ...empty });
  }
});

test('NU-U07 rounds once at ingredient, recipe, and per-serving half-step boundaries', () => {
  for (const [quantity, protein] of [[4.99, 0], [5, 0.1], [5.01, 0.1], [15, 0.2], [25, 0.3]]) {
    assert.equal(estimateIngredient({ ingredientId: 'onion', name: '玉ねぎ', quantity, unit: 'g' }).nutrients.protein,
      protein, `${quantity} g`);
  }
  for (const [amount, total] of [
    ['2.5g', nutrients(2, 0.1, 0, 0.4)],
    ['7.5g', nutrients(5, 0.2, 0, 1.3)],
    ['12.5g', nutrients(8, 0.3, 0, 2.1)],
  ]) {
    const recipe = deepFreeze({ ingredients: [{ id: 'onion', amount }, { id: 'onion', amount }] });
    assert.deepEqual(estimateRecipe(recipe, 1).total, total, amount);
    assert.deepEqual(estimateRecipe(recipe, 2).perServing, total, amount);
  }
  const splitOnion = { ingredients: ['9.95g', '4.14g', '0.01g', '0.9g']
    .map((amount) => ({ id: 'onion', amount })) };
  assert.deepEqual(estimateRecipe(splitOnion, 1).total, nutrients(5, 0.2, 0, 1.3));
});

test('NU-U08 orders two days and four slots and rounds their raw totals independently', () => {
  const plan = planWith(['6:dinner', 'missing-recipe', 1], ['2:lunch', 'cn-tomato-egg', 1],
    ['6:lunch', 'cn-onion-egg-chahan', 4], ['2:breakfast', 'kr-pork-kimchi', 1]);
  const result = estimatePlan(plan, CATALOG);
  assert.deepEqual(estimatePlan(plan, CATALOG), result);
  assert.deepEqual(result.days.map(({ day, total, complete, hasPieceEstimate }) => ({ day, total, complete, hasPieceEstimate })), [
    { day: 2, total: nutrients(425, 32, 29.6, 10.6), complete: true, hasPieceEstimate: true },
    { day: 6, total: nutrients(1568, 45.5, 22.9, 306.8), complete: false, hasPieceEstimate: true },
  ]);
  assert.deepEqual(result.days.map(({ slots }) => slots.map(({ meal, recipeId, status, estimate }) => (
    [meal, recipeId, status, estimate?.total ?? null]
  ))), [
    [
      ['breakfast', 'kr-pork-kimchi', 'counted', nutrients(259, 18.9, 19.3, 4.4)],
      ['lunch', 'cn-tomato-egg', 'counted', nutrients(167, 13.1, 10.3, 6.2)],
    ],
    [
      ['lunch', 'cn-onion-egg-chahan', 'counted', nutrients(1568, 45.5, 22.9, 306.8)],
      ['dinner', 'missing-recipe', 'unknown_recipe', null],
    ],
  ]);
  assert.deepEqual(result.days[1].slots[1], { meal: 'dinner', recipeId: 'missing-recipe', status: 'unknown_recipe', estimate: null });
  assert.deepEqual(result.days.map(({ counted }) => counted), [2, 1]);
  assert.deepEqual(result.total, nutrients(1994, 77.5, 52.5, 317.4));
  assert.equal(result.complete, false);
  assert.equal(result.hasPieceEstimate, true);
  assert.deepEqual(result.sources, [MEXT, USDA]);
  assert.equal(result.note, NOTE);
});

test('NU-U09 excludes unquantified ingredients and unknown recipes from totals', () => {
  const plan = planWith(['7:dinner', 'jp-tofu-miso-soup', 1], ['4:dinner', 'kr-egg-soup', 1]);
  const result = estimatePlan(plan, CATALOG);
  const onlyEgg = nutrients(71, 6.1, 5.1, 0.2);
  assert.deepEqual(result.total, onlyEgg);
  assert.equal(result.complete, false);
  assert.equal(result.hasPieceEstimate, true);
  assert.deepEqual(result.days.map(({ total, complete, hasPieceEstimate }) => [total, complete, hasPieceEstimate]), [
    [onlyEgg, false, true], [null, false, false],
  ]);
  assert.equal(result.days[1].slots[0].status, 'counted');
  assert.equal(result.days[1].slots[0].estimate.total, null);

  const allUnknown = estimatePlan(planWith(['4:dinner', 'missing-recipe', 1]), CATALOG);
  assert.equal(allUnknown.days[0].counted, 0);
  assert.equal(allUnknown.days[0].total, null);
  assert.equal(allUnknown.days[0].complete, false);
  assert.equal(allUnknown.total, null);
  assert.equal(allUnknown.complete, false);
  assert.equal(allUnknown.hasPieceEstimate, false);
  assert.deepEqual(allUnknown.sources, []);
});

test('NU-U10 sanitizes stored plans and returns null totals for empty or malformed plans', () => {
  const valid = planWith(['2:dinner', 'kr-pork-kimchi', 1]);
  const dirty = JSON.stringify({ version: 1, slots: {
    ...valid.slots,
    '0:dinner': { recipeId: 'jp-tamagoyaki', servings: 2 },
    '4:lunch': { recipeId: 'jp-tamagoyaki', servings: 11 },
  } });
  const clean = estimatePlan(valid, CATALOG);
  assert.deepEqual(estimatePlan(dirty, CATALOG), clean);
  assert.deepEqual(estimatePlan(valid), clean);
  assert.deepEqual(clean.total, nutrients(259, 18.9, 19.3, 4.4));
  assert.equal(clean.complete, true);
  assert.equal(clean.hasPieceEstimate, false);
  assert.deepEqual(clean.sources, [MEXT]);

  for (const recipes of [[], null, {}]) {
    const { days, total, complete } = estimatePlan(valid, recipes);
    assert.equal(days[0].slots[0].status, 'unknown_recipe');
    assert.equal(total, null);
    assert.equal(complete, false);
  }

  const empty = { days: [], total: null, complete: false, hasPieceEstimate: false, sources: [], note: NOTE };
  for (const input of [planWith(), null, undefined, '{broken', 1, [], { version: 2, slots: valid.slots }]) {
    assert.deepEqual(estimatePlan(input, CATALOG), empty);
  }
});

test('NU-U11 rounds the exact 554.65 g carbohydrate sum up at day and plan level', () => {
  const sameDay = estimatePlan(planWith(['1:breakfast', 'kr-pork-kimchi', 4], ['1:lunch', 'cn-onion-egg-chahan', 7]), CATALOG);
  const twoDays = estimatePlan(planWith(['1:breakfast', 'kr-pork-kimchi', 4], ['2:lunch', 'cn-onion-egg-chahan', 7]), CATALOG);
  const total = nutrients(3779, 155.4, 117.2, 554.7);
  assert.deepEqual(sameDay.days[0].total, total);
  assert.deepEqual(sameDay.total, total);
  assert.deepEqual(twoDays.total, total);
});
