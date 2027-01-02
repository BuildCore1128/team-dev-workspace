'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');
const { read } = require('../helpers/load.js');
const { emptyProfile } = require('../../profile/profile-core.js');
const ProfileUICore = require('../../profile/profile-ui-core.js');
const FILTER_NOTE = 'アレルギー・避けたい食材の条件で絞り込んでいます。加工品の原材料や、言い換えの名前までは確認できません。必ず、食品の原材料の表示を確認してください。';

// 実ブラウザなしで、実際の表示処理が作るノードと送信の本文を検査する。
class Node {
  children = [];
  dataset = {};
  events = {};
  textContent = '';
  value = '';

  append(...nodes) { this.children.push(...nodes); }
  prepend(...nodes) { this.children.unshift(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  addEventListener(type, callback) { this.events[type] = callback; }
  send(type) { return this.events[type]({ preventDefault() {} }); }
  setAttribute(name, value) { this[name] = value; }
  focus() {}

  find(testId) {
    return this.children.filter((child) => child instanceof Node).flatMap((child) =>
      child.dataset.testid === testId ? [child] : child.find(testId));
  }

  querySelector(selector) { return this.find(selector.match(/^\[data-testid="(.+)"\]$/)[1])[0]; }
}

function harness(initial) {
  const byId = new Map();
  const getElementById = (id) => {
    if (!byId.has(id)) byId.set(id, new Node());
    return byId.get(id);
  };
  const document = { getElementById, createElement: () => new Node(), querySelector: () => new Node() };
  let profile = initial;
  const window = { ProfileUI: { getProfile: () => profile }, ProfileUICore, setTimeout, clearTimeout };
  return {
    window,
    getElementById,
    setProfile(next) { profile = next; },
    load(path, globals = {}) { runInNewContext(read(path), { window, document, AbortController, ...globals }, { filename: path }); },
  };
}

const texts = (node, testId) => node.find(testId).map((child) => child.textContent);
const ids = (node, testId) => node.find(testId).map((child) => child.dataset.recipeId);

test('profile script is inert without the view or the profile and storage APIs', () => {
  const source = read('profile/profile.js');
  const getLocalStorage = () => assert.fail('storage must not be accessed');
  for (const [window, view] of [
    [{}, {}],
    [{ RecipeApp: { getLocalStorage } }, {}],
    [{ RecipeApp: { getLocalStorage, loadProfile() {} } }, null],
  ]) {
    const document = { getElementById: () => view };
    runInNewContext(source, { window, document });
    assert.equal(window.ProfileUI, undefined);
  }
});

test('catalog names each excluded match and counts only visible results', async () => {
  const empty = emptyProfile();
  const h = harness({ ...empty, allergens: ['egg'], maxMinutes: 10 });
  h.window.RecipeApp = Object.assign({}, require('../../src/catalog.js'), require('../../src/search.js'),
    require('../../src/planner.js'), require('../../src/storage.js'));
  const storage = new Map();
  h.window.localStorage = { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) };
  h.window.RecipeApp.saveSettings(h.window.localStorage, {
    version: 1, configured: true, genres: [], seasonings: ['salt', 'oil', 'miso', 'dashi', 'sugar', 'ketchup'],
  });
  h.load('src/app.js');
  const input = h.getElementById('ingredient-input');
  const form = h.getElementById('search-form');
  const results = h.getElementById('results');
  assert.equal(h.getElementById('profile-summary').textContent, '食事の条件：アレルギー・食べられない食材：卵／時間：10 分まで');

  input.value = '卵、ご飯、玉ねぎ、豆腐、わかめ';
  await form.send('submit');
  assert.deepEqual(ids(results, 'recipe-card'), ['jp-tofu-miso-soup']);
  assert.deepEqual(texts(results, 'result-count'), ['作れる料理：1品']);
  assert.deepEqual(texts(results, 'profile-filter-note'), [FILTER_NOTE]);
  assert.deepEqual(texts(results, 'profile-blocked-note'), [
    '条件に合わないため表示しなかった料理：卵焼き（卵（アレルギー））、玉ねぎと卵のチャーハン（卵（アレルギー））',
  ]);
  assert.deepEqual(ids(results, 'near-miss-item'), ['west-napolitan']);
  assert.match(texts(results, 'shopping-plan')[0], /作れるようになる料理：ナポリタン$/u);
  assert.deepEqual(texts(results, 'profile-time-badge'), []);

  input.value = '卵';
  await form.send('submit');
  assert.deepEqual(ids(results, 'recipe-card'), []);
  assert.deepEqual(texts(results, 'result-count'), []);
  assert.equal(results.find('profile-no-match')[0].children[0].textContent, '条件に合う料理が見つかりませんでした。');
  assert.deepEqual(texts(results, 'profile-blocked-note'), ['条件に合わないため表示しなかった料理：卵焼き（卵（アレルギー））']);
  assert.deepEqual(texts(results, 'shopping-plan'), ['買い足すなら：豆腐、わかめ。作れるようになる料理：豆腐とわかめのみそ汁']);

  h.setProfile({ ...empty, maxMinutes: 9 });
  h.getElementById('profile-view').send('profile-change');
  assert.deepEqual(ids(results, 'recipe-card'), ['jp-tamagoyaki']);
  assert.deepEqual(texts(results, 'profile-filter-note'), []);
  assert.deepEqual(texts(results, 'profile-time-badge'), ['時間の条件（9 分）を超えます']);
});

test('catalog shopping and near-miss suggestions respect egg and pork restrictions', async () => {
  const empty = emptyProfile();
  const h = harness(empty);
  const planner = require('../../src/planner.js');
  let plannerCreations = 0;
  h.window.RecipeApp = {
    ...require('../../src/catalog.js'), ...require('../../src/search.js'), ...planner,
    getLocalStorage: () => null,
    loadSettings: () => ({ configured: true, genres: ['japanese'], seasonings: ['salt', 'oil', 'soy-sauce', 'sugar'] }),
    createPlanner(...args) {
      plannerCreations += 1;
      return planner.createPlanner(...args);
    },
  };
  h.load('src/app.js');
  const input = h.getElementById('ingredient-input');
  const form = h.getElementById('search-form');
  const results = h.getElementById('results');

  input.value = '玉ねぎ、ご飯';
  await form.send('submit');
  const legacy = ['買い足すなら：卵、トマト。作れるようになる料理：トマトと卵の炒め物、卵焼き、玉ねぎと卵のチャーハン'];
  assert.deepEqual(texts(results, 'shopping-plan'), legacy);
  assert.equal(plannerCreations, 0);

  h.setProfile({ ...empty, allergens: ['egg'] });
  h.getElementById('profile-view').send('profile-change');
  assert.deepEqual(texts(results, 'shopping-plan'), ['買い足すなら：豚肉、キムチ。作れるようになる料理：豚キムチ炒め']);
  assert.deepEqual(texts(results, 'near-miss-item'), ['豚キムチ炒め：あと豚肉、キムチ']);

  h.setProfile({ ...empty, avoid: [{ name: '豚肉', ingredientId: 'pork' }] });
  input.value = 'キムチ、ご飯';
  await form.send('submit');
  assert.doesNotMatch(texts(results, 'shopping-plan')[0], /豚肉/u);
  assert.ok(!ids(results, 'near-miss-item').includes('kr-pork-kimchi'));
});

function aiRecipe(name, ingredient, kind, minutes) {
  return {
    name, summary: '', minutes, difficulty: 'easy', servings: 1,
    ingredients: [{ name: ingredient, amount: '少々', kind, have: true }], missing: [],
    steps: ['材料を盛り付けます。'], healthNotes: [],
  };
}

test('AI cache retains excluded recipes and reapplies the current conditions without sending them', async () => {
  const empty = emptyProfile();
  const initial = { ...empty, allergens: ['egg'], avoid: [{ name: 'えび', ingredientId: null }],
    goals: ['high_protein'], servings: 2, maxMinutes: 10 };
  const h = harness(initial);
  h.window.RecommendConfig = { enabled: true, apiBase: '', timeoutMs: 500 };
  h.window.RecommendCore = require('../../recommend/recommend-core.js');
  const body = {
    status: 'ok', language: 'ja', understood: { ingredients: [], avoid: [], servings: 0, maxMinutes: 0, goals: [] },
    recipes: [aiRecipe('A', '계란', 'optional', 11), aiRecipe('B', '豆腐', 'main', 10), aiRecipe('C', 'えび', 'main', 8)],
    notices: [], usage: { dailyLimit: 10, dailyRemaining: 9 },
    meta: { provider: 'gemini', model: 'test', inputTokens: 1, outputTokens: 1 },
  };
  const requests = [];
  h.load('recommend/recommend.js', { fetch: async (_, options) => {
    requests.push(JSON.parse(options.body));
    return { ok: true, json: async () => structuredClone(body) };
  } });
  const region = h.getElementById('ai-region');
  const { submit } = h.window.RecommendAI;
  const input = { input: '豆腐', seasonings: ['salt'], genres: ['japanese'] };
  assert.equal((await submit(input)).handled, true);
  assert.deepEqual(requests, [{ request: '豆腐', seasonings: ['salt'], genres: ['japanese'] }]);
  assert.deepEqual(texts(region, 'ai-recipe-name'), ['B']);
  assert.deepEqual(texts(region, 'profile-filter-note'), [FILTER_NOTE]);
  assert.deepEqual(texts(region, 'profile-time-badge'), []);
  assert.deepEqual(region.children.map((node) => node.dataset.testid).slice(2, 5),
    ['profile-blocked-ai', 'ai-recipe-card', 'profile-blocked-ai']);
  assert.deepEqual(texts(region, 'profile-blocked-ai'), [
    '「A」は、あなたの条件（卵（アレルギー））に合わない材料を使うため、表示しませんでした。',
    '「C」は、あなたの条件（えび（避けたい食材））に合わない材料を使うため、表示しませんでした。',
  ]);

  h.setProfile({ ...initial, avoid: [...initial.avoid, { name: '豆腐', ingredientId: 'tofu' }] });
  await submit(input);
  assert.deepEqual(texts(region, 'profile-no-ai'), ['条件に合うおすすめがありませんでした。別の言い方でお試しください。']);
  assert.deepEqual(texts(region, 'ai-recipe-name'), []);
  assert.equal(texts(region, 'profile-blocked-ai').length, 3);

  h.setProfile({ ...empty, maxMinutes: 10 });
  await submit(input);
  assert.deepEqual(texts(region, 'ai-recipe-name'), ['A', 'B', 'C']);
  assert.deepEqual(texts(region, 'profile-time-badge'), ['時間の条件（10 分）を超えます']);
  assert.deepEqual(texts(region, 'profile-filter-note'), []);
  assert.deepEqual(texts(region, 'profile-blocked-ai'), []);
  assert.equal(texts(region, 'ai-cache-note').length, 1);
  assert.equal(requests.length, 1);
});
