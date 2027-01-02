'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readdirSync } = require('node:fs');
const { join } = require('node:path');
const { root, read } = require('../helpers/load.js');

const html = read('index.html');
const css = read('pantry/pantry.css');
const core = read('pantry/pantry-core.js');
const ui = read('pantry/pantry.js');
const scripts = { 'pantry-core.js': core, 'pantry.js': ui };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src https://shokulink-api.ehj8464.workers.dev; base-uri 'none'; form-action 'none'";

function attribute(tag, name) {
  const match = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return match?.[1] ?? match?.[2] ?? match?.[3];
}

test('PT-S01 ships exactly three pantry files', () => {
  const files = readdirSync(join(root, 'pantry'), { withFileTypes: true });
  assert.deepEqual(files.map(({ name }) => name).sort(), ['pantry-core.js', 'pantry.css', 'pantry.js']);
  assert.ok(files.every((entry) => entry.isFile()));
});

test('PT-S02 pantry scripts contain no network APIs, external URLs, or unsafe HTML APIs', () => {
  const forbidden = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|eval|XMLHttpRequest|sendBeacon|WebSocket|sessionStorage|indexedDB)\b|\bnew\s+Function\b|\bfetch\s*\(|\bdocument\s*(?:\.\s*(?:write|cookie)\b|\[\s*['"](?:write|cookie)['"]\s*\])/;
  for (const [file, script] of Object.entries(scripts)) {
    assert.doesNotMatch(script, forbidden, file);
    assert.doesNotMatch(script, /https?:\/\//i, file);
  }
});

test('PT-S03 all pantry browser storage flows through getLocalStorage and the pantry key', () => {
  for (const [file, script] of Object.entries(scripts)) {
    assert.doesNotMatch(script, /\blocalStorage\b/, file);
  }
  assert.doesNotMatch(ui, /\b(?:getItem|setItem)\b/);
  assert.doesNotMatch(core, /\bgetLocalStorage\s*\(/);
  const acquisitions = [...ui.matchAll(/\bgetLocalStorage\s*\(/g)];
  assert.equal(acquisitions.length, 1);
  const store = ui.match(/\bconst\s+(\w+)\s*=\s*(?:RecipeApp\.)?getLocalStorage\s*\(\s*window\s*\)/)?.[1];
  assert.ok(store, 'pantry acquires local storage through getLocalStorage(window)');
  assert.match(ui, new RegExp(`\\bloadPantry\\s*\\(\\s*${store}\\s*\\)`));
  assert.match(ui, new RegExp(`\\bsavePantry\\s*\\(\\s*${store}\\s*,`));

  const keyDeclaration = core.match(/\bconst\s+(\w+)\s*=\s*(?:['"]recipe-app:pantry:v1['"]|`recipe-app:pantry:v\$\{(\w+)\}`)/);
  assert.ok(keyDeclaration, 'core defines the pantry storage key');
  const [, key, version] = keyDeclaration;
  if (version) assert.match(core, new RegExp(`\\bconst\\s+${version}\\s*=\\s*1\\s*;`));
  assert.deepEqual([...core.matchAll(/\b(getItem|setItem)\b/g)].map((match) => match[1]).sort(), ['getItem', 'setItem']);
  assert.match(core, new RegExp(`\\bgetItem\\s*\\(\\s*${key}\\s*\\)`));
  assert.match(core, new RegExp(`\\bsetItem\\s*\\(\\s*${key}\\s*,`));
});

test('PT-S04 keeps the CSP of the integrated page byte for byte', () => {
  const policies = [...html.matchAll(/<meta\b[^>]*>/gi)]
    .map(([tag]) => tag)
    .filter((tag) => attribute(tag, 'http-equiv')?.toLowerCase() === 'content-security-policy')
    .map((tag) => attribute(tag, 'content'));
  assert.deepEqual(policies, [CSP]);
});

test('PT-S05 loads the pantry scripts between storage and app with relative, deferred paths', () => {
  const scriptTags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.equal(scriptTags.length, [...html.matchAll(/<script\b/gi)].length);
  assert.deepEqual(scriptTags.map(([, attrs]) => attribute(attrs, 'src')), [
    './src/catalog.js',
    './i18n/i18n-core.js', './i18n/m-static.js', './i18n/m-app.js', './i18n/m-ai.js',
    './i18n/m-pantry.js', './i18n/m-plan.js', './i18n/m-health.js', './i18n/m-data.js', './i18n/i18n.js',
    './src/segment.js', './src/search.js', './src/planner.js', './src/storage.js',
    './recommend/config.js', './recommend/recommend-core.js', './recommend/recommend.js',
    './pantry/pantry-core.js', './pantry/pantry.js', './photo/photo-core.js', './photo/photo.js',
    './profile/profile-core.js', './profile/profile-ui-core.js', './profile/profile.js',
    './plan/plan-core.js', './plan/plan-ui-core.js', './plan/plan.js',
    './shopping/shopping-core.js', './shopping/shopping.js',
    './nutrition/nutrition-core.js', './substitute/substitute-core.js',
    './detail/detail-health-core.js', './detail/detail-health.js', './src/app.js',
  ]);
  for (const [, attrs, body] of scriptTags) {
    assert.match(attrs, /\sdefer(?:\s|=|$)/i);
    assert.notEqual(attribute(attrs, 'type')?.toLowerCase(), 'module');
    assert.equal(body.trim(), '');
  }
  const stylesheets = [...html.matchAll(/<link\b[^>]*>/gi)].map(([tag]) => tag)
    .filter((tag) => attribute(tag, 'rel')?.toLowerCase() === 'stylesheet')
    .map((tag) => attribute(tag, 'href'));
  assert.deepEqual(stylesheets, ['./styles.css', './i18n/i18n.css', './recommend/recommend.css', './pantry/pantry.css', './photo/photo.css', './profile/profile.css', './plan/plan.css', './shopping/shopping.css', './detail/detail-health.css']);
  assert.doesNotMatch(html, /<style\b|\s(?:on[a-z]+|style)\s*=/i);
});

test('PT-S06 pantry styles keep visible focus, hidden elements and local resources', () => {
  assert.doesNotMatch(css, /\boutline\s*:\s*(?:none|0)\b|\boutline-style\s*:\s*none\b|@import\b|\burl\s*\(\s*['"]?\s*(?:(?!data:)[a-z][a-z\d+.-]*:|\/\/)/i);
  assert.match(css, /:focus(?:-visible|-within)?\b[^{}]*\{[^{}]*[\w-]+\s*:/i);
  assert.match(css, /\[hidden\][^{}]*\{[^{}]*\bdisplay\s*:\s*none\b/i);
});

test('PT-S07 contains the exact validation and storage warning text from PANTRY §4', () => {
  const source = `${core}\n${ui}`;
  const messages = [
    '食材の名前を入力してください。',
    '名前は40文字までです。',
    'この名前は使えません。',
    '量は0より大きい数で入力してください（1,000,000まで）。',
    '量を入れるときは、単位（g・ml・個など）も入力してください。',
    '単位を入れるときは、量も入力してください。',
    '単位は8文字までです。',
    '調味料は「設定」で管理します。',
    '登録できるのは100品までです。',
    'この端末では保存できません。ページを閉じると消えます。',
  ];
  for (const message of messages) assert.ok(source.includes(message), message);
  assert.match(source, /「\$\{[^{}\r\n]+\}」はすでに登録されています。量を変えるときは、一覧の「編集」を使ってください。/);
});
