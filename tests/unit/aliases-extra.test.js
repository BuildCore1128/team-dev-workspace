'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveItem } = require('../../src/search.js');

for (const [alias, itemId] of [
  ['鶏卵', 'egg'],
  ['豚こま切れ', 'pork'],
  ['豚こま切れ肉', 'pork'],
  ['鶏むね', 'chicken'],
  ['鶏むね肉', 'chicken'],
  ['鶏胸肉', 'chicken'],
]) {
  test(`「${alias}」を ${itemId} として解決する`, () => {
    assert.equal(resolveItem(alias), itemId);
  });
}
