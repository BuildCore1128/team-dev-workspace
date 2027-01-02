'use strict';

const assert = require('node:assert/strict');
const { readdirSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');
const { root, read } = require('../helpers/load.js');

const directory = join(root, 'i18n');
const files = readdirSync(directory).filter((name) => /^m-.*\.js$/.test(name)).sort();
const params = (message) => [...new Set(Array.from(message.matchAll(/\{(\w+)\}/g), ([, name]) => name))].sort();
const kana = /[\p{Script=Hiragana}\p{Script=Katakana}ーｰ]/u;
const kanji = /\p{Script=Han}/u;

function isCatalogKey(key) {
  const unitPrefix = 'data.unit.';
  if (key.startsWith(unitPrefix)) {
    return /^[^.\s\p{Cc}{}<>]{1,8}$/u.test(key.slice(unitPrefix.length));
  }
  return /^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/.test(key);
}

test('unit keys require the data.unit prefix and a single valid unit', () => {
  assert.ok(isCatalogKey('data.unit.個'));
  for (const key of ['data.item.個', 'data.unit.a.b', 'data.unit.', 'data.unit.123456789']) {
    assert.equal(isCatalogKey(key), false, key);
  }
});

test('every dictionary has the same keys and placeholders in all four languages', () => {
  assert.ok(files.includes('m-static.js') && files.includes('m-app.js'));
  for (const file of files) {
    const dictionary = require(join(directory, file));
    const ja = dictionary.ja;
    assert.ok(ja && typeof ja === 'object', file);
    for (const [key, message] of Object.entries(ja)) {
      const location = file + ':' + key;
      assert.ok(typeof message === 'string' && message.trim(), location);
      for (const lang of ['en', 'ko', 'zh']) {
        assert.ok(Object.hasOwn(dictionary[lang] ?? {}, key), lang + ':' + location);
        const value = dictionary[lang][key];
        assert.ok(typeof value === 'string' && value.trim(), lang + ':' + location);
        assert.deepEqual(params(value), params(message), lang + ':' + location);
      }
    }
    for (const [lang, messages] of Object.entries(dictionary)) {
      assert.ok(['ja', 'en', 'ko', 'zh'].includes(lang), file + ':' + lang);
      for (const [key, value] of Object.entries(messages)) {
        const location = file + ':' + lang + ':' + key;
        assert.ok(isCatalogKey(key), location);
        if (key.endsWith('.one')) {
          assert.equal(lang, 'en', location);
          const base = key.slice(0, -4);
          assert.ok(Object.hasOwn(ja, base), location);
          assert.ok(typeof value === 'string' && value.trim(), location);
          assert.deepEqual(params(value), params(ja[base]), location);
        } else {
          assert.ok(Object.hasOwn(ja, key), location);
        }
        if (lang !== 'ja') assert.doesNotMatch(value, kana, location);
        if (lang === 'ko') assert.doesNotMatch(value, kanji, location);
      }
    }
  }
});

test('browser registration loads every dictionary without conflicts or missing Japanese keys', () => {
  const context = {};
  for (const name of ['i18n-core.js', ...files]) runInNewContext(read('i18n/' + name), context, { filename: name });
  assert.deepEqual(Array.from(context.I18n.conflicts()), []);
  for (const file of files) {
    for (const [key, value] of Object.entries(require(join(directory, file)).ja)) {
      const placeholders = Object.fromEntries(params(value).map((param) => [param, '{' + param + '}']));
      assert.equal(context.I18n.t(key, placeholders), value, file + ':' + key);
    }
  }
  assert.deepEqual(Array.from(context.I18n.missing()), []);
});
