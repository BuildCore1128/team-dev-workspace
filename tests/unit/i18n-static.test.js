'use strict';

const assert = require('node:assert/strict');
const { readdirSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');
const { root, read } = require('../helpers/load.js');
const messages = require('../../i18n/m-static.js');
const app = require('../../i18n/m-app.js');
const { search } = require('../../src/search.js');
const { normalizeUnit, resolveName } = require('../../pantry/pantry-core.js');

const pages = ['index.html', 'chat.html'];
const expectedCsp = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src https://shokulink-api.ehj8464.workers.dev; base-uri 'none'; form-action 'none'\">";
const scripts = ['i18n-core.js', 'm-static.js', 'm-app.js', 'm-ai.js', 'm-pantry.js', 'm-plan.js',
  'm-health.js', 'm-data.js', 'i18n.js'].map((name) => './i18n/' + name);

test('both pages keep the exact Japanese text and attributes of their static messages', () => {
  const used = new Set();
  for (const page of pages) {
    const html = read(page);
    const text = [...html.matchAll(/<([a-z][a-z0-9]*)\b[^>]*\bdata-i18n="([^"]+)"[^>]*>([^<]*)<\/\1>/g)];
    assert.equal(text.length, [...html.matchAll(/\bdata-i18n="/g)].length, page);
    for (const [, , key, ja] of text) {
      assert.equal(messages.ja[key], ja, page + ':' + key);
      used.add(key);
    }
    for (const [tag, attrs] of html.matchAll(/<[^<>]+\bdata-i18n-attr="([^"]+)"[^<>]*>/g)) {
      for (const entry of attrs.split(';')) {
        const [attr, key] = entry.split('=');
        assert.equal(tag.match(new RegExp('\\s' + attr + '="([^"]*)"'))?.[1], messages.ja[key], page + ':' + key);
        assert.ok(Object.hasOwn(messages.ja, key), page + ':' + key);
        used.add(key);
      }
    }
  }
  assert.deepEqual([...used].sort(), Object.keys(messages.ja).sort());
});

test('both pages retain the CSP bytes, load i18n in order, and show the exact language choices', () => {
  for (const page of pages) {
    const html = read(page);
    const csp = html.match(/<meta http-equiv="Content-Security-Policy"[^>]*>/)?.[0];
    assert.equal(csp, expectedCsp);
    const sources = [...html.matchAll(/<script src="([^"]+)" defer><\/script>/g)].map(([, src]) => src);
    assert.deepEqual(sources.slice(0, 1 + scripts.length), ['./src/catalog.js', ...scripts]);
    assert.match(html, /<link rel="stylesheet" href="\.\/i18n\/i18n\.css">/);
    const select = html.match(/<header class="site-header">[\s\S]*?<label for="ui-lang">言語 \/ Language<\/label>\s*<select id="ui-lang" data-testid="ui-lang">([\s\S]*?)<\/select>\s*<\/div>\s*<\/header>/);
    assert.ok(select, page);
    assert.deepEqual([...select[1].matchAll(/<option value="([^"]+)">([^<]+)<\/option>/g)].map(([, ...pair]) => pair),
      [['ja', '日本語'], ['en', 'English'], ['ko', '한국어'], ['zh', '中文']]);
  }
});

test('localization assets use local scripts, styles and text-only DOM updates', () => {
  const forbidden = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|eval|XMLHttpRequest|sendBeacon|WebSocket|EventSource|WebTransport)\b|\b(?:fetch|import)\s*\(|\bnew\s+Function\b|\bdocument\s*\.\s*(?:write|writeln)\b|@import|url\s*\(|https?:\/\//i;
  for (const name of readdirSync(join(root, 'i18n'))) assert.doesNotMatch(read('i18n/' + name), forbidden, name);
});

test('ingredient examples and the item unit work with the existing resolvers in all languages', () => {
  for (const lang of ['ja', 'en', 'ko', 'zh']) {
    const example = messages[lang]['search.ingredient-example'].replace(/^(?:例：|e\.g\. |예: |例如：)/u, '');
    const expected = { ja: ['egg', 'rice', 'onion'], en: ['spaghetti'], ko: ['spaghetti'], zh: ['tofu', 'rice', 'oil'] }[lang];
    assert.deepEqual(search({ input: example }).unrecognized, [], lang);
    assert.deepEqual(search({ input: example }).recognized, expected, lang);
    assert.deepEqual(example.split('、').map((word) => resolveName(word).ingredientId), expected, lang);
    assert.deepEqual(normalizeUnit(messages[lang]['shared.unit-piece']), { unit: 'piece', factor: 1 }, lang);
  }
});

test('every tr call in app.js has its exact Japanese fallback in the dictionary', () => {
  const source = read('src/app.js');
  const calls = [...source.matchAll(/\btr\('([^']+)',\s*(?:null|\{[^{}]*\}),\s*'([^']*)'\)/g)];
  assert.equal(calls.length, [...source.matchAll(/\btr\s*\(/g)].length);
  assert.ok(calls.length > 0);
  const used = new Set();
  for (const [, key, fallback] of calls) {
    assert.equal(fallback, app.ja[key], key);
    used.add(key);
  }
  assert.deepEqual([...used].sort(), Object.keys(app.ja).sort());
});

function pageNode(text = '', attrs = {}) {
  return {
    textContent: text, value: '', hidden: false, dataset: {}, children: [], events: {},
    addEventListener(type, receive) { this.events[type] = receive; },
    getAttribute(name) { return attrs[name] ?? null; },
    setAttribute(name, value) { attrs[name] = value; },
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    focus() { this.focusCount = (this.focusCount ?? 0) + 1; },
    querySelectorAll() { return this.children.flatMap((child) => child.children ?? []); },
  };
}

test('the controller applies saved and selected languages to document text, attributes and lang', () => {
  const select = pageNode();
  const title = pageNode(messages.ja['site.title'], { 'data-i18n': 'site.title' });
  const meta = pageNode('', { 'data-i18n-attr': 'content=site.description;title=site.title', content: messages.ja['site.description'] });
  const injected = pageNode('元の表示', { 'data-i18n': 'temporary' });
  const input = pageNode('', { 'data-i18n-attr': 'placeholder=search.ingredient-example' });
  input.value = '<user>';
  const events = [];
  const document = {
    documentElement: { lang: 'ja' }, getElementById: () => select,
    querySelectorAll: () => [title, meta, input, injected],
  };
  const sandbox = {
    document, dispatchEvent: (event) => events.push(event.detail.lang),
    localStorage: { getItem: () => '{"version":1,"lang":"en"}', setItem() { throw new Error(); } },
    CustomEvent: class { constructor(type, { detail }) { assert.equal(type, 'i18n-change'); this.detail = detail; } },
  };
  sandbox.window = sandbox;
  for (const name of ['i18n-core.js', 'm-static.js']) runInNewContext(read('i18n/' + name), sandbox);
  sandbox.I18n.register({ en: { temporary: '<b>Text</b>' } });
  runInNewContext(read('i18n/i18n.js'), sandbox);
  assert.equal(select.value, 'en');
  assert.equal(document.documentElement.lang, 'en');
  assert.equal(title.textContent, messages.en['site.title']);
  assert.equal(meta.getAttribute('content'), messages.en['site.description']);
  assert.equal(meta.getAttribute('title'), messages.en['site.title']);
  assert.equal(injected.textContent, '<b>Text</b>');
  select.value = 'zh';
  select.events.change();
  assert.equal(select.value, 'zh');
  assert.equal(document.documentElement.lang, 'zh-Hans');
  assert.equal(title.textContent, messages.zh['site.title']);
  assert.equal(input.getAttribute('placeholder'), messages.zh['search.ingredient-example']);
  assert.equal(input.value, '<user>');
  assert.equal(injected.textContent, '元の表示');
  assert.deepEqual(events, ['en', 'zh']);
});

function launchApp(i18n) {
  const nodes = new Map();
  const window = pageNode();
  const searches = [];
  const get = (id) => {
    if (!nodes.has(id)) nodes.set(id, pageNode());
    return nodes.get(id);
  };
  const settings = { configured: true, genres: [], seasonings: [] };
  const submits = [];
  Object.assign(window, {
    I18n: i18n, clearTimeout() {}, setTimeout: () => 1,
    RecommendAI: { isShowingAi: () => false, clear() {}, async submit(body) { submits.push(body); return { handled: false }; } },
    RecipeApp: {
      ...require('../../src/catalog.js'), ...require('../../src/planner.js'),
      getLocalStorage: () => null, loadSettings: () => settings, nearMisses: () => [],
      search: (options) => { searches.push(options.input); return search(options); },
    },
  });
  const document = { getElementById: get, createElement: () => pageNode() };
  runInNewContext(read('src/app.js'), { window, document });
  const submit = async (input) => {
    get('ingredient-input').value = input;
    await get('search-form').events.submit({ preventDefault() {} });
  };
  return { get, submit, searches, submits, changeLanguage: window.events['i18n-change'] };
}

test('running the app without I18n or with a throwing translator preserves Japanese display', async () => {
  for (const i18n of [undefined, { t() { throw new Error(); } }]) {
    const { get, submit } = launchApp(i18n);
    assert.equal(get('genre-summary').textContent, '好きなジャンル：指定なし');
    assert.equal(get('seasoning-summary').textContent, '調味料：未登録');
    await submit('');
    assert.equal(get('results').children[0].textContent, '食材を入力してください。例：卵、ご飯、玉ねぎ');
    await submit('卵、油、塩、砂糖');
    assert.equal(get('results').children[0].textContent, '作れる料理：1品');
  }
});

test('language change refreshes the previous local search and open detail without submitting or moving focus', async () => {
  const sandbox = {};
  runInNewContext(read('i18n/i18n-core.js'), sandbox);
  const i18n = sandbox.I18n;
  i18n.register(app);
  const { get, submit, searches, submits, changeLanguage } = launchApp(i18n);
  await submit('卵、油、塩、砂糖');
  const results = get('results');
  results.children[1].children[0].events.click();
  const focusCount = get('detail-title').focusCount;
  get('ingredient-input').value = '編集中の文字';
  i18n.setLang('en');
  try {
    changeLanguage();
    assert.equal(get('ingredient-input').value, '編集中の文字');
    assert.deepEqual(searches, ['卵、油、塩、砂糖', '卵、油、塩、砂糖']);
    assert.equal(submits.length, 1);
    assert.equal(results.children[0].textContent, '1 recipe you can make');
    assert.equal(get('detail-minutes').textContent, 'Estimated cooking time: about 10 minutes');
    assert.equal(get('detail-title').focusCount, focusCount);
    get('detail-back').events.click();
    assert.equal(results.children[1].children[0].focusCount, 1);
  } finally {
    i18n.setLang('ja');
  }
});
