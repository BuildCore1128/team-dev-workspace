'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');
const { read } = require('../helpers/load.js');
const { RECIPES } = require('../../src/catalog.js');
const PlanUICore = require('../../plan/plan-ui-core.js');
const PlanCore = require('../../plan/plan-core.js');
const PantryCore = require('../../pantry/pantry-core.js');
const ProfileUICore = require('../../profile/profile-ui-core.js');
const { emptyProfile } = require('../../profile/profile-core.js');

// Run the production event handlers when the browser suite cannot be run.
class Node {
  children = [];
  dataset = {};
  events = {};
  hidden = false;
  value = '';
  text = '';

  constructor(tag) { this.tag = tag; }

  set textContent(text) { this.text = text; }
  get textContent() { return this.text + this.children.map((child) => child.textContent).join(''); }

  append(...nodes) {
    for (const node of nodes) {
      node.remove();
      node.parentElement = this;
      this.children.push(node);
    }
  }

  after(node) {
    node.remove();
    const parent = this.parentElement;
    parent.children.splice(parent.children.indexOf(this) + 1, 0, node);
    node.parentElement = parent;
  }

  remove() {
    const parent = this.parentElement;
    if (!parent) return;
    parent.children.splice(parent.children.indexOf(this), 1);
    this.parentElement = undefined;
  }

  replaceChildren(...nodes) {
    for (const child of [...this.children]) child.remove();
    this.append(...nodes);
  }

  find(id) {
    return this.children.flatMap((node) => [
      ...(node.dataset.testid === id ? [node] : []), ...node.find(id),
    ]);
  }

  querySelector(selector) {
    const [, day, meal] = selector.match(/^\[data-day="(\d)"\]\[data-meal="(\w+)"\]/);
    return this.find('plan-slot').find((node) =>
      Number(node.dataset.day) === Number(day) && node.dataset.meal === meal)?.find('plan-pick')[0];
  }

  addEventListener(type, callback) { this.events[type] = callback; }
  dispatchEvent(event) { return this.events[event.type]?.(event); }
  setAttribute(name, value) { this[name] = value; }
  removeAttribute(name) { delete this[name]; }
  focus() {}
  select() {}
}

const viewSource = read('plan/plan.js');
const stock = (...items) => items.map(([ingredientId, name, quantity, unit], index) =>
  ({ id: `p${index + 1}`, ingredientId, name, quantity, unit }));
const slot = (recipeId, servings = 2) => ({ recipeId, servings });

function mount({ slots = {}, items = [], profile = () => null, clipboard, save = true } = {}) {
  let saved = JSON.stringify({ version: 1, slots });
  const storage = { getItem: () => saved, setItem(_key, text) {
    if (!save) throw new Error('storage unavailable');
    saved = text;
  } };
  const root = new Node('section');
  const ids = new Map();
  const find = (id) => {
    if (!ids.has(id)) {
      const node = new Node();
      node.id = id;
      ids.set(id, node);
      root.append(node);
    }
    return ids.get(id);
  };
  find('plan-view').addEventListener('plan-open', () => { find('plan-view').hidden = false; });
  const document = { getElementById: find, createElement: (tag) => new Node(tag) };
  const window = {
    RecipeApp: { ...PlanCore, RECIPES, formatQuantity: PantryCore.formatQuantity, getLocalStorage: () => storage },
    PlanUICore, ProfileUICore, ProfileUI: { getProfile: profile }, PantryUI: { getItems: () => items },
  };
  runInNewContext(viewSource, { window, document, Event, navigator: { clipboard } }, { filename: 'plan/plan.js' });
  find('open-plan').dispatchEvent({ type: 'click' });
  return { find, saved: () => JSON.parse(saved).slots,
    window,
    click: (id) => find(id).dispatchEvent({ type: 'click' }),
    change: (id) => find(id).dispatchEvent({ type: 'change' }),
    rows: (id) => root.find(id),
  };
}

test('plan screen uses stock and all saved slots for evaluation and shopping copy', async () => {
  let copied;
  const page = mount({
    slots: { '1:dinner': slot('kr-kimchi-chahan'), '2:lunch': slot('cn-onion-egg-chahan') },
    items: stock(['rice', 'ご飯', 500, 'g'], ['egg', '卵', 6, 'piece'], ['kimchi', 'キムチ', 200, 'g']),
    clipboard: { writeText: (text) => { copied = text; } },
  });
  assert.equal(page.rows('plan-summary')[0].textContent, '足りる2品／足りない1品／在庫に登録がない1品／確認が必要0品');
  const rice = page.rows('plan-ingredient').find((row) => row.textContent.startsWith('ご飯'));
  assert.equal(rice.dataset.status, 'short');
  assert.equal(rice.textContent, 'ご飯必要　800 g／在庫　500 g300 g足りません1日目夜・2日目昼で使います');
  assert.equal(rice.find('plan-uses')[0].textContent, '1日目夜・2日目昼で使います');
  assert.deepEqual(page.rows('plan-shopping-item').map((row) => [row.dataset.reason, row.textContent]), [
    ['short', 'ご飯　300 g　足りない分です'], ['missing', '玉ねぎ　0.5個　在庫に登録がありません'],
  ]);
  await page.click('plan-shopping-copy');
  assert.equal(copied, 'ご飯　300 g\n玉ねぎ　0.5個');
  assert.equal(page.find('plan-copy-status').textContent, 'コピーしました。');
});

test('unknown stock is a check-only memo and a rejected clipboard leaves selectable text', async () => {
  const page = mount({
    slots: { '1:dinner': slot('jp-tofu-miso-soup') },
    items: stock(['tofu', '豆腐', null, null], ['wakame', 'わかめ', null, null]),
    clipboard: { writeText: () => Promise.reject(new Error('clipboard unavailable')) },
  });
  const [tofu] = page.rows('plan-ingredient');
  assert.equal(tofu.dataset.status, 'unknown');
  assert.match(tofu.textContent, /在庫の量は未設定.*在庫の量を確認してください/u);
  assert.doesNotMatch(tofu.textContent, /足ります/u);
  const [row] = page.rows('plan-shopping-item');
  assert.equal(row.dataset.reason, 'check');
  assert.equal(row.textContent, '豆腐　在庫の量を確認してください（買う量ではありません）');
  assert.equal(page.find('plan-shopping-empty').hidden, true);
  await page.click('plan-shopping-copy');
  assert.equal(page.find('plan-shopping-text').value, '確認：豆腐');
  assert.equal(page.find('plan-shopping-text').hidden, false);
});

test('the picker and suggestion obey the profile and preserve an existing conflict until edits', () => {
  const start = { '1:breakfast': slot('jp-tamagoyaki'), '2:lunch': slot('west-cheese-omelet') };
  const page = mount({
    slots: start,
    items: stock(['egg', '卵', 6, 'piece'], ['rice', 'ご飯', 500, 'g'], ['kimchi', 'キムチ', 200, 'g']),
    profile: () => ({ ...emptyProfile(), allergens: ['egg'], servings: 2 }),
  });
  assert.deepEqual(page.saved(), start);
  assert.equal(page.rows('plan-slot-conflict')[0].textContent, 'この料理は、今の条件に合いません（卵（アレルギー））');
  page.rows('plan-pick')[0].dispatchEvent({ type: 'click' });
  assert.equal(page.rows('plan-pick-blocked').length, 7);
  assert.equal(page.rows('plan-pick-recipe').length, 3);
  assert.ok(page.rows('plan-pick-blocked').every((row) => row.tag !== 'button' && !row.find('plan-pick-recipe').length));
  assert.ok(page.rows('plan-pick-recipe').every((row) => !/卵|玉子|親子|キムチチャーハン|オムレツ/u.test(row.textContent)));
  page.click('plan-suggest');
  assert.equal(page.find('plan-suggest-confirm').hidden, false);
  page.click('plan-suggest-cancel');
  assert.deepEqual(page.saved(), start);
  page.click('plan-suggest');
  page.click('plan-suggest-apply');
  const saved = page.saved();
  assert.deepEqual(saved['2:lunch'], start['2:lunch']);
  const allowed = new Set(['kr-pork-kimchi', 'jp-tofu-miso-soup', 'west-napolitan']);
  for (const key of ['1:breakfast', '1:lunch', '1:dinner']) assert.ok(allowed.has(saved[key].recipeId), key);
});

test('one-day display leaves hidden slots intact in memory and in storage', () => {
  const start = { '7:dinner': slot('jp-tamagoyaki') };
  const page = mount({ slots: start });
  page.change('plan-days-7');
  assert.equal(page.rows('plan-slot').length, 21);
  page.change('plan-days-1');
  assert.equal(page.rows('plan-slot').length, 3);
  assert.equal(page.find('plan-hidden-note').hidden, false);
  assert.deepEqual(page.saved(), start);
  page.change('plan-days-7');
  assert.equal(page.rows('plan-clear').length, 1);
  assert.equal(page.find('plan-hidden-note').hidden, true);
});

test('unavailable profile and storage do not prevent planning for the current page', () => {
  const page = mount({ profile: () => { throw new Error('profile unavailable'); }, save: false });
  assert.equal(page.find('plan-servings').value, '2');
  page.rows('plan-pick')[0].dispatchEvent({ type: 'click' });
  assert.equal(page.rows('plan-pick-recipe').length, 10);
  page.rows('plan-pick-recipe')[0].dispatchEvent({ type: 'click' });
  assert.equal(page.rows('plan-clear').length, 1);
  assert.equal(page.find('plan-storage-warning').textContent, 'この端末では保存できません。ページを閉じると消えます。');
  assert.deepEqual(page.saved(), {});
});

test('nutrition uses the live RecipeApp and replaces day and footer content on plan changes', () => {
  const page = mount({ slots: { '1:breakfast': slot('jp-tamagoyaki', 1),
    '1:dinner': slot('gone'), '2:lunch': slot('west-napolitan', 2) }, items: stock(['egg', '卵', 60, 'piece']) });
  assert.equal(page.rows('plan-slot').length, 3);
  assert.equal(page.rows('plan-nutrition-day').length, 0);
  page.window.RecipeApp = { ...page.window.RecipeApp, ...require('../../nutrition/nutrition-core.js') };
  page.change('plan-days-7');
  const [firstDay, secondDay] = page.rows('plan-nutrition-day');
  assert.deepEqual([firstDay.dataset.day, secondDay.dataset.day].map(Number), [1, 2]);
  assert.equal(firstDay.tag, 'div');
  assert.equal(firstDay.parentElement.children.at(-1), firstDay);
  assert.equal(firstDay.parentElement.find('plan-slot').length, 3);
  assert.equal(firstDay.find('plan-nutrient')[0].textContent, 'エネルギー　142 kcal');
  assert.equal(firstDay.find('plan-nutrition-partial').length, 1);
  const [uncounted] = firstDay.find('plan-nutrition-uncounted');
  assert.equal(uncounted?.tag, 'ul');
  assert.deepEqual(uncounted.children.map((row) => row.textContent),
    ['夜：見つからない料理（計算に入れていません）']);
  assert.equal(page.find('plan-evaluation').children.at(-1), page.rows('plan-nutrition-footer')[0]);

  page.change('plan-days-1');
  assert.equal(page.rows('plan-nutrition-day').length, 1);
  assert.equal(page.rows('plan-nutrient').length, 4);
  assert.equal(page.rows('plan-nutrition-footer').length, 1);
  assert.equal(page.rows('plan-nutrition-source').length, 2);
  page.rows('plan-clear')[0].dispatchEvent({ type: 'click' });
  assert.equal(page.rows('plan-nutrition-none').length, 1);
  assert.equal(page.rows('plan-nutrient').length, 0);
  assert.equal(page.rows('plan-nutrition-partial').length, 0);
  assert.equal(page.rows('plan-nutrition-source').length, 0);
  assert.equal(page.rows('plan-nutrition-note').length, 1);

  page.find('plan-servings').value = '3';
  page.click('plan-suggest');
  page.click('plan-suggest-apply');
  assert.equal(page.rows('plan-nutrient').length, 4);
  assert.notEqual(page.rows('plan-nutrient')[0].textContent, 'エネルギー　142 kcal');
  assert.equal(page.rows('plan-nutrition-none').length, 0);
  assert.equal(page.rows('plan-nutrition-footer').length, 1);
  assert.equal(page.saved()['2:lunch'].recipeId, 'west-napolitan');

  page.window.RecipeApp.estimatePlan = () => { throw new Error('estimate unavailable'); };
  page.change('plan-days-7');
  assert.equal(page.rows('plan-nutrition-day').length, 0);
  assert.equal(page.rows('plan-nutrition-footer').length, 0);
  assert.equal(page.rows('plan-slot').length, 21);
  assert.equal(page.rows('plan-summary').length, 1);
});
