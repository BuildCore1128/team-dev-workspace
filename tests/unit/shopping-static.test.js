'use strict';

const assert = require('node:assert/strict');
const { globSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');
const { root, read } = require('../helpers/load.js');
const { RECIPES } = require('../../src/catalog.js');
const pantry = require('../../pantry/pantry-core.js');
const plan = require('../../plan/plan-core.js');
const planUI = require('../../plan/plan-ui-core.js');
const shopping = require('../../shopping/shopping-core.js');

const html = read('index.html');
const files = ['shopping-core.js', 'shopping.css', 'shopping.js'];
const coreSource = read('shopping/shopping-core.js');
const uiSource = read('shopping/shopping.js');
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src https://shokulink-api.ehj8464.workers.dev; base-uri 'none'; form-action 'none'";

test('index loads the shopping files in order and keeps the CSP', () => {
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/gi)];
  const planIndex = scripts.findIndex(([, src]) => src === './plan/plan.js');
  assert.ok(planIndex > 0);
  assert.deepEqual(scripts.slice(planIndex, planIndex + 4).map(([, src]) => src), [
    './plan/plan.js', './shopping/shopping-core.js', './shopping/shopping.js', './nutrition/nutrition-core.js',
  ]);
  const loaded = scripts.filter(([, src]) => src.includes('/shopping/'));
  assert.equal(loaded.length, 2);
  for (const [tag] of loaded) {
    assert.match(tag, /\sdefer(?:\s|>)/i);
    assert.doesNotMatch(tag, /\btype\s*=\s*["']?module\b/i);
  }
  const styles = [...html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/gi)].map(([, src]) => src);
  assert.deepEqual(styles.slice(-3), ['./plan/plan.css', './shopping/shopping.css', './detail/detail-health.css']);
  assert.equal(styles.filter((src) => src.includes('/shopping/')).length, 1);
  const policies = [...html.matchAll(/<meta\b[^>]*\bhttp-equiv="Content-Security-Policy"[^>]*\bcontent="([^"]*)"/gi)];
  assert.deepEqual(policies.map(([, policy]) => policy), [CSP]);
  for (const page of globSync('**/*.html', { cwd: root })) {
    if (page !== 'index.html') assert.doesNotMatch(read(page), /\bshopping\//i, page);
  }
});

test('only the three shopping assets ship and the core depends only on the catalog and pantry', () => {
  const entries = readdirSync(join(root, 'shopping'), { withFileTypes: true });
  assert.deepEqual(entries.map(({ name }) => name).sort(), files);
  assert.ok(entries.every((entry) => entry.isFile()));
  assert.deepEqual([...coreSource.matchAll(/\brequire\(['"]([^'"]+)['"]\)/g)].map(([, path]) => path), [
    '../src/catalog.js', '../pantry/pantry-core.js',
  ]);
  const app = Object.freeze({ RECIPES, ITEMS: require('../../src/catalog.js').ITEMS, ...pantry });
  const context = { RecipeApp: app };
  runInNewContext(coreSource, context);
  assert.equal(context.RecipeApp, app);
  assert.deepEqual(Object.keys(context.ShoppingCore), Object.keys(shopping));

  const pages = read('.github/workflows/pages.yml');
  assert.match(pages, /cp -R [^\r\n]*\bshopping\b[^\r\n]* _site\//);
  assert.deepEqual([...pages.matchAll(/^\s+_site\/shopping\/([^\r\n]+)$/gm)].map(([, name]) => name), files);
  const command = JSON.parse(read('package.json')).scripts['e2e:shopping'];
  assert.equal(command, 'node tests/e2e/shopping.e2e.mjs');
  assert.match(read('scripts/verify-all.mjs'), /\['e2e:shopping', 300, 120\]/);
  assert.match(read('.github/workflows/ci.yml'), /^\s+- run: npm run e2e:shopping$/m);
});

test('shopping assets avoid network and HTML insertion, and preserve the hidden rule', () => {
  const forbidden = /\b(?:fetch|XMLHttpRequest|sendBeacon|WebSocket|EventSource|innerHTML|outerHTML|insertAdjacentHTML|eval)\b|\bdocument\s*(?:\.\s*write\b|\[\s*['"]write['"])|\bnew\s+Function\b|https?:\/\/|@import\b/;
  for (const file of files) {
    const source = read(`shopping/${file}`);
    assert.doesNotMatch(source, forbidden, file);
    assert.doesNotMatch(source, /価格|金額|原価|最安|予算|安全|店|¥|￥|円/u, file);
  }
  assert.match(read('shopping/shopping.css'), /#shopping-view\s+\[hidden\]\s*\{\s*display:\s*none\s*;/);
});

function mount({ recipeId = 'jp-tofu-miso-soup', stock = [], writable = true } = {}) {
  const saved = new Map([[plan.PLAN_STORAGE_KEY, JSON.stringify({
    version: 1, slots: { '1:breakfast': { recipeId, servings: 2 } },
  })]]);
  const store = {
    getItem: (key) => saved.get(key),
    setItem(key, value) {
      if (!writable) throw new Error('unavailable');
      saved.set(key, value);
    },
  };

  function node() {
    let text = '';
    const handlers = new Map();
    return {
      dataset: {}, children: [], hidden: true,
      get textContent() { return text + this.children.map((child) => child.textContent).join(''); },
      set textContent(value) { text = value; this.children = []; },
      replaceChildren(...children) { this.textContent = ''; this.children = children; },
      append(...children) { this.children.push(...children); },
      prepend(...children) { this.children.unshift(...children); },
      addEventListener(type, handler) { handlers.set(type, handler); },
      dispatchEvent(event) { return handlers.get(event.type)?.(event); },
      setAttribute() {},
      focus() {},
    };
  }

  const ids = new Map([...html.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => [id, node()]));
  ids.get('plan-shopping-save-status').dataset.failureMessage = html.match(/data-failure-message="([^"]+)"/)?.[1];
  const document = { getElementById: (id) => ids.get(id), createElement: node };
  const window = {
    RecipeApp: { RECIPES, ...pantry, ...plan, getLocalStorage: () => store },
    ShoppingCore: shopping,
    PlanUICore: planUI,
    PantryUI: { getItems: () => stock },
  };
  function Event(type) { this.type = type; }
  const context = { window, document, Event, CustomEvent: Event };
  runInNewContext(read('plan/plan.js'), context);
  runInNewContext(uiSource, context);
  return { window, get: document.getElementById, store };
}

const withoutQuantity = (ingredientId, name, index) => ({
  id: `p${index}`, name, ingredientId, quantity: null, unit: null,
});

test('plan hides save for check-only rows and still opens the shopping list', () => {
  const { window, get } = mount({ stock: [withoutQuantity('tofu', '豆腐', 1), withoutQuantity('wakame', 'わかめ', 2)] });
  window.PlanUI.open();
  assert.equal(get('plan-shopping-list').children.length, 1);
  assert.equal(get('plan-shopping-list').children[0].dataset.reason, 'check');
  assert.equal(get('plan-shopping-save').hidden, true);
  let opened = false;
  get('shopping-view').addEventListener('shopping-open', () => { opened = true; });
  get('plan-shopping-open').dispatchEvent({ type: 'click' });
  assert.equal(opened, true);
});

test('plan passes check rows and renders the result in order, then clears it on render', () => {
  const { window, get, store } = mount({ stock: [withoutQuantity('tofu', '豆腐', 1)] });
  window.PlanUI.open();
  assert.equal(get('plan-shopping-save').hidden, false);
  get('plan-shopping-save').dispatchEvent({ type: 'click' });
  const status = get('plan-shopping-save-status');
  assert.deepEqual(status.children.map((child) => child.textContent), [
    '1品を買い物リストに入れました。',
    '「豆腐」は、在庫の量を確認する材料なので、入れていません（買う量が分からないため）。',
  ]);
  assert.deepEqual(shopping.loadShoppingList(store).items.map(({ name }) => name), ['わかめ']);
  get('plan-shopping-save').dispatchEvent({ type: 'click' });
  assert.deepEqual(status.children.map((child) => child.textContent), [
    '入れたものはありません。',
    '「豆腐」は、在庫の量を確認する材料なので、入れていません（買う量が分からないため）。',
    '「わかめ」は、すでに入っています。',
  ]);
  window.PlanUI.open();
  assert.equal(status.textContent, '');
  delete window.ShoppingUI;
  get('plan-shopping-save').dispatchEvent({ type: 'click' });
  assert.equal(status.textContent, '買い物リストに入れられませんでした。');
});

test('save failure warns in both views and keeps the in-memory list usable', () => {
  const { window, get } = mount({ writable: false });
  const text = 'この端末では保存できません。ページを閉じると消えます。';
  const result = window.ShoppingUI.addFromPlan([{ name: '卵', quantity: 4, unit: 'piece', reason: 'missing' }]);
  assert.equal(result.saved, false);
  assert.equal(result.message.at(-1), text);
  assert.equal(get('shopping-storage-warning').hidden, false);
  assert.equal(get('shopping-storage-warning').textContent, text);
  assert.equal(get('shopping-count').textContent, '1品');
  get('shopping-name').value = 'しいたけ';
  get('shopping-quantity').value = get('shopping-unit').value = '';
  get('shopping-form').dispatchEvent({ type: 'submit', preventDefault() {} });
  assert.equal(get('shopping-count').textContent, '2品');
  assert.equal(get('shopping-storage-warning').hidden, false);
});
