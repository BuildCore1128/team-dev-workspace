'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readdirSync } = require('node:fs');
const { join } = require('node:path');
const { root, read } = require('../helpers/load.js');

const core = read('plan/plan-core.js');

test('PL-S01 ships exactly one plain plan file', () => {
  const files = readdirSync(join(root, 'plan'), { withFileTypes: true });
  assert.deepEqual(files.map(({ name }) => name), ['plan-core.js']);
  assert.ok(files[0].isFile());
});

test('PL-S02 plan core contains no network APIs, external URLs, or unsafe HTML APIs', () => {
  const forbidden = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|eval|XMLHttpRequest|sendBeacon|WebSocket|sessionStorage|indexedDB)\b|\bnew\s+Function\b|\bfetch\s*\(|\bdocument\s*(?:\.\s*(?:write|cookie)\b|\[\s*['"](?:write|cookie)['"]\s*\])/;
  assert.doesNotMatch(core, forbidden);
  assert.doesNotMatch(core, /https?:\/\//i);
});

test('PL-S03 plan core does not access localStorage directly', () => {
  assert.doesNotMatch(core, /\blocalStorage\b/);
});

test('PL-S04 plan core does not load recommend or profile', () => {
  assert.doesNotMatch(core, /\b(?:recommend|profile)[\\/]/i);
});

test('PL-S05 plan core contains no pricing terms', () => {
  assert.doesNotMatch(core, /price|cost|yen|円|¥|￥|価格|原価|金額/i);
});

test('PL-S06 existing pages do not load the plan directory', () => {
  for (const page of ['index.html', 'chat.html']) {
    assert.doesNotMatch(read(page), /\b(?:plan[\\/]|plan-core\.js\b)/i, page);
  }
});
