'use strict';
// PM-owned acceptance test (input normalization / alias resolution). DO NOT EDIT.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load } = require('./helpers/load.js');

const { normalizeKey, splitInput, resolveItem } = load('search.js');
const catalog = load('catalog.js');
const { resolve, unresolved } = fixture('alias-cases.json');

test('every required alias resolves to its item', () => {
  for (const [text, id] of resolve) {
    assert.equal(resolveItem(text), id, `"${text}" should resolve to ${id}`);
  }
});

test('unresolved texts must not resolve (no partial / fuzzy matching)', () => {
  for (const text of unresolved) {
    assert.equal(resolveItem(text), null, `"${text}" must not resolve`);
  }
});

test('every alias written in the catalog resolves to its own item', () => {
  for (const item of catalog.ITEMS) {
    for (const a of item.aliases) assert.equal(resolveItem(a), item.id, `${item.id}: ${a}`);
  }
});

test('resolveItem is surrounded-whitespace and width tolerant', () => {
  assert.equal(resolveItem('  卵  '), 'egg');
  assert.equal(resolveItem('\u3000卵\u3000'), 'egg');
  assert.equal(resolveItem('ＳＰＡＧＨＥＴＴＩ'), 'spaghetti');
  assert.equal(resolveItem('Spaghetti'), 'spaghetti');
  assert.equal(resolveItem('ﾀﾏｺﾞ'), 'egg');
});

test('resolveItem returns null for non-strings and empty strings', () => {
  for (const v of [undefined, null, 0, 1, {}, [], true, '', ' ', '\u3000']) {
    assert.equal(resolveItem(v), null);
  }
});

test('normalizeKey: NFKC, lower-case, trim, katakana to hiragana', () => {
  assert.equal(normalizeKey('タマゴ'), 'たまご');
  assert.equal(normalizeKey('ﾀﾏｺﾞ'), 'たまご');
  assert.equal(normalizeKey('ＥＧＧ'), 'egg');
  assert.equal(normalizeKey('  卵  '), '卵');
  assert.equal(normalizeKey('ケチャップ'), 'けちゃっぷ');
  assert.equal(normalizeKey('ー'), 'ー');
});

test('normalizeKey returns an empty string for non-strings', () => {
  for (const v of [undefined, null, 5, {}, []]) assert.equal(normalizeKey(v), '');
});

test('splitInput: separators', () => {
  assert.deepEqual(splitInput('卵、ご飯，玉ねぎ\u3000塩/油\n豚肉・キムチ'), [
    '卵', 'ご飯', '玉ねぎ', '塩', '油', '豚肉', 'キムチ',
  ]);
  assert.deepEqual(splitInput('卵,ご飯;玉ねぎ／塩'), ['卵', 'ご飯', '玉ねぎ', '塩']);
  assert.deepEqual(splitInput('  卵   ご飯  '), ['卵', 'ご飯']);
  assert.deepEqual(splitInput('、、，；。'), []);
  assert.deepEqual(splitInput(''), []);
});

test('splitInput applies NFKC to the words it returns', () => {
  assert.deepEqual(splitInput('ＥＧＧ、ﾀﾏｺﾞ'), ['EGG', 'タマゴ']);
});

test('splitInput returns [] for non-strings', () => {
  for (const v of [undefined, null, 5, {}, []]) assert.deepEqual(splitInput(v), []);
});
