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
    [{ status: 'missing' }, '登録がありません'],
    [{ status: 'unknown', key: null, have: null }, '在庫の量を確認してください'],
  ]);
  for (const [row, expected] of cases) assert.equal(core.statusLabel(row), expected);
  assert.doesNotMatch(core.statusLabel(cases[3][0]), /足ります/);
});

test('shared ingredients list every slot and the summary includes unknown recipes separately', () => {
  const uses = deepFreeze([{ day: 1, meal: 'breakfast' }, { day: 2, meal: 'lunch' }, { day: 7, meal: 'dinner' }]);
  const expected = ['', '', '1 日目朝・2 日目昼で使います', '1 日目朝・2 日目昼・7 日目夜で使います'];
  for (const [i, text] of expected.entries()) assert.equal(core.usesText(uses.slice(0, i)), text);
  const summary = deepFreeze({ ok: 2, short: 1, missing: 3, unknown: 4, unknownRecipes: 0 });
  const counts = '足りる 2 品／足りない 1 品／登録がない 3 品／確認が必要 4 品';
  assert.equal(core.summaryText(summary), counts);
  assert.equal(core.summaryText({ ...summary, unknownRecipes: 5 }), counts + '／見つからない料理 5 件（数えていません）');
});

test('shopping messages and copy text distinguish purchases from checks', () => {
  const list = deepFreeze([
    { name: 'ご飯', quantity: 300, unit: 'g', reason: 'short' },
    { name: '玉ねぎ', quantity: 0.5, unit: 'piece', reason: 'missing' },
    { name: 'わかめ', quantity: null, unit: null, reason: 'missing' },
    { name: '豆腐', quantity: 0.5, unit: '丁', reason: 'check' },
  ]);
  assert.deepEqual(list.map(core.shoppingLine), [
    'ご飯　300 g　足りない分です', '玉ねぎ　0.5個　登録がありません',
    'わかめ　量は、レシピで確認してください　登録がありません',
    '豆腐　在庫の量を確認してください（買う量ではありません）',
  ]);
  assert.equal(core.shoppingText(list), 'ご飯 300 g\n玉ねぎ 0.5個\nわかめ\n確認: 豆腐');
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
