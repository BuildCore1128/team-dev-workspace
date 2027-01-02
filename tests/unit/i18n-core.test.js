'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { runInNewContext } = require('node:vm');
const { read } = require('../helpers/load.js');
const { ITEMS } = require('../../src/catalog.js');

const key = 'recipe-app:lang:v1';
const core = read('i18n/i18n-core.js');
const fresh = () => {
  const window = { RecipeApp: { ITEMS }, navigator: { language: 'ko-KR', languages: ['ko-KR', 'en'] } };
  runInNewContext(core, Object.assign(window, { window }));
  return window.I18n;
};

test('default and supported languages use exact codes', () => {
  const i18n = fresh();
  assert.equal(i18n.DEFAULT_LANG, 'ja');
  assert.deepEqual(structuredClone(i18n.LANGUAGES), [
    { code: 'ja', label: '日本語', htmlLang: 'ja' },
    { code: 'en', label: 'English', htmlLang: 'en' },
    { code: 'ko', label: '한국어', htmlLang: 'ko' },
    { code: 'zh', label: '中文', htmlLang: 'zh-Hans' },
  ]);
  for (const { code } of i18n.LANGUAGES) assert.equal(i18n.sanitizeLang(code), code);
  for (const invalid of ['fr', 'en-US', 'EN', 'zh-Hans', '__proto__', 'constructor', ' en ', '', ['en'], 1, null, undefined]) {
    assert.equal(i18n.sanitizeLang(invalid), 'ja');
  }
});

test('language storage defaults to Japanese even with a Korean browser locale', () => {
  const i18n = fresh();
  assert.equal(i18n.loadLang(), 'ja');
  const broken = { getItem() { throw new Error(); }, setItem() { throw new Error(); } };
  assert.equal(i18n.loadLang(broken), 'ja');
  assert.equal(i18n.saveLang(broken, 'en'), false);
  const storage = (value) => ({ getItem(name) { assert.equal(name, key); return value; } });
  for (const invalid of [null, '{', '[]', '1', '"en"', '{}', '{"version":2,"lang":"en"}',
    '{"version":"1","lang":"en"}', '{"version":1,"lang":["en"]}', '{"version":1,"lang":"__proto__"}']) {
    assert.equal(i18n.loadLang(storage(invalid)), 'ja', invalid);
  }
  assert.equal(i18n.loadLang(storage('{"version":1,"lang":"en"}')), 'en');
});

test('saveLang writes a versioned, sanitized value', () => {
  const i18n = fresh();
  const values = new Map();
  const storage = { getItem: (name) => values.get(name), setItem: (name, value) => values.set(name, value) };
  for (const [input, lang] of [['zh', 'zh'], ['constructor', 'ja'], [['en'], 'ja']]) {
    assert.equal(i18n.saveLang(storage, input), true);
    assert.deepEqual([...values], [[key, JSON.stringify({ version: 1, lang })]]);
    assert.equal(i18n.loadLang(storage), lang);
  }
});

test('translation uses Japanese for absent or invalid messages and records missing keys', () => {
  const i18n = fresh();
  i18n.register({
    ja: { present: '日本語', absent: '日本語', empty: '日本語', blank: '日本語', invalid: '日本語' },
    en: { present: 'English', empty: '', blank: '  ', invalid: 12 },
  });
  assert.equal(i18n.t('present'), '日本語');
  i18n.setLang('en');
  assert.equal(i18n.t('present'), 'English');
  for (const name of ['absent', 'empty', 'blank', 'invalid']) {
    assert.equal(i18n.translate('en', name), '日本語');
  }
  assert.equal(i18n.translate('__proto__', 'present'), '日本語');
  assert.equal(i18n.t('missing.key'), '');
  assert.equal(i18n.t('constructor'), '');
  assert.deepEqual(Array.from(i18n.missing()), ['missing.key', 'constructor']);
});

test('placeholder substitution is single-pass and accepts only own strings and finite numbers', () => {
  const i18n = fresh();
  i18n.register({ ja: Object.freeze({ example: '{name}|{absent}|{undef}|{zero}|{bad}|{constructor}' }) });
  const params = Object.freeze({ name: '<b>{x}</b>', x: 'wrong', undef: undefined, zero: 0, bad: Infinity });
  assert.equal(i18n.t('example', params), '<b>{x}</b>|||0||');
  assert.equal(i18n.t('example', { name: false, zero: -1.5 }), '|||-1.5||');
  assert.equal(i18n.t('example'), '|||||');
  assert.equal(i18n.t('example', Object.create({ name: 'inherited' })), '|||||');
});

test('English singular variants require an integer and a plural category of one', () => {
  const i18n = fresh();
  i18n.register({
    ja: { count: '{count}品', base: '{count}枚' },
    en: { count: '{count} items', 'count.one': '{count} item', base: '{count} sheets' },
    ko: { count: '{count}개' }, zh: { count: '{count} 项' },
  });
  for (const count of [1, -1]) assert.equal(i18n.translate('en', 'count', { count }), count + ' item');
  for (const count of [0, 2, 1.5, '1']) assert.equal(i18n.translate('en', 'count', { count }), count + ' items');
  assert.equal(i18n.translate('en', 'base', { count: 1 }), '1 sheets');
  assert.equal(i18n.translate('en', 'count', { count: NaN }), ' items');
  assert.equal(i18n.translate('ja', 'count', { count: 1 }), '1品');
  assert.equal(i18n.translate('ko', 'count', { count: 1 }), '1개');
  assert.equal(i18n.translate('zh', 'count', { count: 1 }), '1 项');
});

test('dictionary conflicts are recorded and keep the first translation', () => {
  const i18n = fresh();
  i18n.register(Object.freeze({ ja: Object.freeze({ title: '先' }), en: Object.freeze({ title: 'First' }) }));
  i18n.register({ ja: { title: '後', other: '別' }, ko: { title: '처음' } });
  assert.equal(i18n.t('title'), '先');
  assert.equal(i18n.t('other'), '別');
  assert.equal(i18n.translate('en', 'title'), 'First');
  assert.equal(i18n.translate('ko', 'title'), '처음');
  assert.deepEqual(Array.from(i18n.conflicts()), ['ja:title']);
  assert.deepEqual(Array.from(i18n.missing()), []);
});

test('label and recipe localize available fields without modifying frozen catalog data', () => {
  const i18n = fresh();
  const source = Object.freeze({
    id: 'example', name: '卵料理',
    ingredients: Object.freeze([Object.freeze({ id: 'egg', amount: '1個' }), Object.freeze({ label: '水', amount: '50 ml' })]),
    steps: Object.freeze(['一', '二']),
  });
  const before = {
    name: '卵料理', ingredients: [{ label: '卵', amount: '1個' }, { label: '水', amount: '50 ml' }], steps: ['一', '二'],
  };
  assert.deepEqual(structuredClone(i18n.recipe(source)), before);
  i18n.register({ en: {
    'data.recipe.example.name': 'Egg dish', 'data.item.egg': 'Egg', 'data.recipe.example.ing.0.amount': '1 egg',
    'data.recipe.example.ing.1.label': 'Water', 'data.recipe.example.step.1': 'Two', 'data.genre.japanese': 'Japanese',
  } });
  i18n.setLang('en');
  assert.equal(i18n.label('genre', 'japanese', '和食'), 'Japanese');
  assert.equal(i18n.label('goal', 'unknown', '目標'), '目標');
  assert.deepEqual(structuredClone(i18n.recipe(source)), {
    name: 'Egg dish', ingredients: [{ label: 'Egg', amount: '1 egg' }, { label: 'Water', amount: '50 ml' }], steps: ['一', 'Two'],
  });
  i18n.setLang('ja');
  assert.deepEqual(structuredClone(i18n.recipe(source)), before);
});
