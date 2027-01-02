'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readdirSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { root, read } = require('../helpers/load.js');
const core = read('profile/profile-core.js');

test('PF-S01 ships exactly four profile files and loads them only on the index page', () => {
  const files = readdirSync(join(root, 'profile'), { withFileTypes: true });
  assert.deepEqual(files.map(({ name }) => name).sort(), ['profile-core.js', 'profile-ui-core.js', 'profile.css', 'profile.js']);
  assert.ok(files.every((entry) => entry.isFile()));
  for (const page of readdirSync(root).filter((name) => name.endsWith('.html'))) {
    if (page === 'index.html') continue;
    assert.doesNotMatch(read(page), /\bprofile(?:[\\/]|(?:-core|-ui-core)?\.js\b|\.css\b)/i, page);
  }
});

test('PF-S02 profile core has no network, DOM, or direct browser storage access', () => {
  const forbidden = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|eval|XMLHttpRequest|sendBeacon|WebSocket|document|localStorage|sessionStorage|indexedDB)\b|\bnew\s+Function\b|\bfetch\s*\(/;
  assert.doesNotMatch(core, forbidden);
  assert.doesNotMatch(core, /https?:\/\//i);
  assert.doesNotMatch(core, /\bgetLocalStorage\s*\(/);
  assert.deepEqual([...core.matchAll(/\b(getItem|setItem)\b/g)].map((match) => match[1]).sort(), ['getItem', 'setItem']);
  assert.match(core, /\bstorage\?\.getItem\(PROFILE_STORAGE_KEY\)/);
  assert.match(core, /\bstorage\.setItem\(PROFILE_STORAGE_KEY,/);
});

test('PF-S03 profile core depends only on the catalog and pantry core', () => {
  assert.doesNotMatch(core, /(?:^|[/'"\\])recommend(?:[/\\]|-core\.js)/m);
  const dependencies = [...core.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)].map((match) => match[1]);
  assert.deepEqual(dependencies.sort(), ['../pantry/pantry-core.js', '../src/catalog.js']);
});

test('PF-S04 the browser UMD branch extends RecipeApp without a DOM', () => {
  const context = { RecipeApp: { existing: true } };
  const dependencies = ['src/catalog.js', 'src/segment.js', 'pantry/pantry-core.js'];
  runInNewContext([...dependencies.map(read), core].join('\n'), context);
  const { RecipeApp } = context;
  assert.equal(RecipeApp.existing, true);
  assert.equal(RecipeApp.PROFILE_STORAGE_KEY, 'recipe-app:profile:v1');
  assert.equal(RecipeApp.resolveAllergen('계란'), 'egg');
  assert.equal(RecipeApp.normalizeAvoidName('酱油').ingredientId, 'soy-sauce');
  assert.equal(RecipeApp.emptyProfile().version, 1);
});
