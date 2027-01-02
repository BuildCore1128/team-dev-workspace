'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { deepFreeze } = require('../helpers/load.js');
const core = require('../../plan/plan-ui-core.js');

test('meal names and all four ingredient states are shown as text', () => {
  assert.deepEqual(['breakfast', 'lunch', 'dinner', 'other', '__proto__'].map(core.mealLabel), ['朝', '昼', '夜', '', '']);
  const cases = deepFreeze([
    [{ status: 'ok' }, '足ります'],
    [{ status: 'short', shortBy: 300, unit: 'g' }, '300 g足りません'],
    [{ status: 'missing' }, '在庫に登録がありません'],
    [{ status: 'unknown', key: null, have: null }, '在庫の量を確認してください'],
  ]);
  for (const [row, expected] of cases) assert.equal(core.statusLabel(row), expected);
  assert.doesNotMatch(core.statusLabel(cases[3][0]), /足ります/);
});

test('shared ingredients list every slot and the summary includes unknown recipes separately', () => {
  const uses = deepFreeze([{ day: 1, meal: 'breakfast' }, { day: 2, meal: 'lunch' }, { day: 7, meal: 'dinner' }]);
  const expected = ['', '', '1日目朝・2日目昼で使います', '1日目朝・2日目昼・7日目夜で使います'];
  for (const [i, text] of expected.entries()) assert.equal(core.usesText(uses.slice(0, i)), text);
  const summary = deepFreeze({ ok: 2, short: 1, missing: 3, unknown: 4, unknownRecipes: 0 });
  const counts = '足りる2品／足りない1品／在庫に登録がない3品／確認が必要4品';
  assert.equal(core.summaryText(summary), counts);
  assert.equal(core.summaryText({ ...summary, unknownRecipes: 5 }), counts + '／見つからない料理5件（集計に入れていません）');
});

test('shopping messages and copy text distinguish purchases from checks', () => {
  const list = deepFreeze([
    { name: 'ご飯', quantity: 300, unit: 'g', reason: 'short' },
    { name: '玉ねぎ', quantity: 0.5, unit: 'piece', reason: 'missing' },
    { name: 'わかめ', quantity: null, unit: null, reason: 'missing' },
    { name: '豆腐', quantity: 0.5, unit: '丁', reason: 'check' },
  ]);
  assert.deepEqual(list.map(core.shoppingLine), [
    'ご飯　300 g　足りない分です', '玉ねぎ　0.5個　在庫に登録がありません',
    'わかめ　量は、レシピで確認してください　在庫に登録がありません',
    '豆腐　在庫の量を確認してください（買う量ではありません）',
  ]);
  assert.equal(core.shoppingText(list), 'ご飯　300 g\n玉ねぎ　0.5個\nわかめ\n確認：豆腐');
  assert.equal(core.shoppingText([]), '');
});

test('visible slots include empty positions in day and meal order without changing the plan', () => {
  const slots = deepFreeze({
    '1:lunch': { recipeId: 'a', servings: 1 }, '2:breakfast': { recipeId: 'b', servings: 2 },
    '7:dinner': { recipeId: 'c', servings: 10 }, '7:lunch': { recipeId: 'broken', servings: 0 },
  });
  const plan = deepFreeze({ version: 1, slots });
  const expected = [];
  for (let day = 1; day <= 7; day += 1) {
    for (const meal of ['breakfast', 'lunch', 'dinner']) {
      const key = `${day}:${meal}`;
      expected.push({ day, meal, slot: key === '7:lunch' ? null : slots[key] ?? null });
    }
  }
  assert.deepEqual(core.visibleSlots(plan, 7), expected);
  assert.deepEqual(core.visibleSlots(plan, 1), expected.slice(0, 3));
  assert.equal(core.hiddenSlotCount(plan, 1), 2);
  assert.equal(core.hiddenSlotCount(plan, 7), 0);
});

test('pantry items retain their existing shape and unexpected inputs do not throw', () => {
  const items = deepFreeze([{ id: 'p1', name: '豆腐', ingredientId: 'tofu', quantity: null, unit: null }]);
  assert.deepEqual(core.pantryFromItems(items), { version: 1, items });
  for (const value of [null, 5, 'x']) {
    for (const fn of Object.values(core)) assert.doesNotThrow(() => fn(value, 7));
    assert.deepEqual(core.pantryFromItems(value), { version: 1, items: [] });
  }
});

const { RECIPES } = require('../../src/catalog.js');
const nutrition = require('../../nutrition/nutrition-core.js');
const { ESTIMATE_NOTE, SOURCES, NUTRIENTS, estimateRecipe } = nutrition;
const slot = (recipeId, servings = 1) => ({ recipeId, servings });
const planFor = (slots) => ({ version: 1, slots });
const views = (slots, days = 7) => core.nutritionDayViews(planFor(slots), RECIPES, days, nutrition);
const mixedSlots = deepFreeze({
  '2:dinner': slot('gone'),
  '1:dinner': slot('jp-tofu-miso-soup'),
  '1:lunch': slot('west-napolitan', 2),
  '1:breakfast': slot('jp-tamagoyaki'),
});
const partialMessage = '計算に入れていない料理・材料があります。この数字は、計算に入れた分だけの合計です。';
const pieceMessage = '個数の材料は、1個の重さの目安（米国の標準の大きさ）で計算しています。';
const noNutrition = { days: [], footer: null };
const eggSources = [SOURCES.mext, SOURCES.usda];
const rowsFor = (texts) => texts.map((text) => ({ label: text.split('　')[0], text }));

test('nutrition shows the day total and the uncounted dishes and ingredients in meal order', () => {
  const result = core.nutritionDayViews(deepFreeze(planFor(mixedSlots)), RECIPES, 7, nutrition);
  assert.deepEqual(result.days.map(({ day }) => day), [1, 2]);
  assert.deepEqual(result.days[0], {
    day: 1, state: 'numbers', partial: partialMessage, piece: pieceMessage,
    rows: rowsFor(['エネルギー　854 kcal', 'たんぱく質　38.6 g', '脂質　13.9 g', '炭水化物　151.2 g']),
    uncounted: [
      '昼のナポリタン：一部の材料（ソーセージ）は、計算に入れていません',
      '夜の豆腐とわかめのみそ汁：量が分かる材料がないため、計算に入れていません',
    ],
  });
  assert.deepEqual(result.footer, { note: ESTIMATE_NOTE, sources: eggSources });
});

test('a day of unknown recipes lists its uncounted meals without numbers or a partial-total message', () => {
  assert.deepEqual(views(mixedSlots).days[1], {
    day: 2, state: 'none', rows: [], partial: '', piece: '',
    uncounted: ['夜：見つからない料理（計算に入れていません）'],
  });
  assert.deepEqual(views({ '2:dinner': slot('gone') }).footer, { note: ESTIMATE_NOTE, sources: [] });
});

test('one-day nutrition only uses day one, including for its sources', () => {
  assert.deepEqual(views(mixedSlots, 1), { days: [views(mixedSlots).days[0]],
    footer: { note: ESTIMATE_NOTE, sources: eggSources } });
  const pork = { '1:breakfast': slot('kr-pork-kimchi') };
  const laterEgg = { '2:lunch': slot('jp-tamagoyaki') };
  assert.deepEqual(views({ ...pork, ...laterEgg }, 1), views(pork));
  assert.deepEqual(views({ ...pork, ...laterEgg }, 7).footer.sources, eggSources);
  assert.deepEqual(views(laterEgg, 1), noNutrition);
});

test('tamagoyaki has piece estimates and both sources', () => {
  assert.deepEqual(views({ '1:breakfast': slot('jp-tamagoyaki') }), {
    days: [{ day: 1, state: 'numbers', partial: '', uncounted: [], piece: pieceMessage,
      rows: rowsFor(['エネルギー　142 kcal', 'たんぱく質　12.2 g', '脂質　10.2 g', '炭水化物　0.4 g']) }],
    footer: { note: ESTIMATE_NOTE, sources: eggSources },
  });
});

test('pork kimchi has weight estimates and only the MEXT source', () => {
  assert.deepEqual(views({ '1:breakfast': slot('kr-pork-kimchi') }), {
    days: [{ day: 1, state: 'numbers', partial: '', uncounted: [], piece: '',
      rows: rowsFor(['エネルギー　259 kcal', 'たんぱく質　18.9 g', '脂質　19.3 g', '炭水化物　4.4 g']) }],
    footer: { note: ESTIMATE_NOTE, sources: [SOURCES.mext] },
  });
});

test('day totals are rounded once across meals', () => {
  const pork = slot('kr-pork-kimchi');
  // Each meal is 258.6 kcal before rounding, so 517.2 rounds to 517.
  assert.equal(views({ '1:breakfast': pork, '1:lunch': pork }).days[0].rows[0].text, 'エネルギー　517 kcal');
});

test('empty or malformed plans and unavailable estimates show no nutrition region', () => {
  const plan = planFor(mixedSlots);
  assert.deepEqual(views({}), noNutrition);
  for (const value of [null, 5, '{', { version: 1, slots: { '1:breakfast': slot('jp-tamagoyaki', 0) } }]) {
    assert.deepEqual(core.nutritionDayViews(value, RECIPES, 7, nutrition), noNutrition);
  }
  for (const unavailable of [null, {}, { estimatePlan() { throw new Error('estimate unavailable'); } }]) {
    assert.deepEqual(core.nutritionDayViews(plan, RECIPES, 7, unavailable), noNutrition);
  }
});

test('all ten recipes at one through ten servings match their single-slot estimates', () => {
  for (const recipe of RECIPES) {
    for (let servings = 1; servings <= 10; servings += 1) {
      const estimate = estimateRecipe(recipe, servings);
      const { rows, uncounted, partial, state } = views({ '1:breakfast': slot(recipe.id, servings) }).days[0];
      const label = `${recipe.id} at ${servings}`;
      assert.equal(state, estimate.total === null ? 'none' : 'numbers', label);
      assert.deepEqual(rows, estimate.total === null ? [] : NUTRIENTS.map(({ id, label, unit }) => ({
        label, text: `${label}　${estimate.total[id]} ${unit}`,
      })), label);
      assert.equal(uncounted.length, estimate.complete ? 0 : 1, label);
      assert.equal(partial, !estimate.complete && estimate.total !== null ? partialMessage : '', label);
    }
  }
});

test('all 1000 three-meal combinations disclose every uncounted meal', () => {
  const estimates = RECIPES.map((recipe) => ({ id: recipe.id, ...estimateRecipe(recipe, 1) }));
  for (const breakfast of estimates) {
    for (const lunch of estimates) {
      for (const dinner of estimates) {
        const meals = [breakfast, lunch, dinner];
        const label = meals.map(({ id }) => id).join(', ');
        const [day] = views({ '1:breakfast': slot(breakfast.id), '1:lunch': slot(lunch.id),
          '1:dinner': slot(dinner.id) }).days;
        const uncounted = meals.filter(({ complete }) => !complete).length;
        const hasTotal = meals.some(({ total }) => total !== null);
        assert.equal(day.state, hasTotal ? 'numbers' : 'none', label);
        assert.equal(day.uncounted.length, uncounted, label);
        assert.equal(day.partial, hasTotal && uncounted ? partialMessage : '', label);
      }
    }
  }
});
