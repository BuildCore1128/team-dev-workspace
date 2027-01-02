'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { globSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { root, read } = require('../helpers/load.js');
const core = read('substitute/substitute-core.js');

test('SUB-S01 substitute ships one file and only index.html loads it', () => {
  const files = readdirSync(join(root, 'substitute'), { withFileTypes: true });
  assert.deepEqual(files.map(({ name }) => name), ['substitute-core.js']);
  assert.ok(files[0].isFile());
  assert.ok(read('index.html').includes('./substitute/substitute-core.js'));
  for (const page of globSync('**/*.html', { cwd: root })) {
    if (page === 'index.html') continue;
    assert.doesNotMatch(read(page), /substitute-core\.js/i, page);
  }
});

test('SUB-S02 substitute core has no DOM, network or browser storage access', () => {
  const forbidden = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|eval|XMLHttpRequest|sendBeacon|WebSocket|document|localStorage|sessionStorage|indexedDB)\b|\bnew\s+Function\b|\bfetch\s*\(/;
  assert.doesNotMatch(core, forbidden);
  assert.doesNotMatch(core, /https?:\/\//i);
});

test('SUB-S03 substitute core depends only on the catalog, pantry core and profile core', () => {
  const dependencies = [...core.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)].map((match) => match[1]);
  assert.deepEqual(dependencies.sort(), ['../pantry/pantry-core.js', '../profile/profile-core.js', '../src/catalog.js']);
  assert.doesNotMatch(core, /\brecommend[/\\]|\bimport\s*\(/);
});

test('SUB-S04 the browser UMD branch adds exports and preserves existing RecipeApp keys', () => {
  const app = { existing: true };
  const context = { RecipeApp: app };
  const dependencies = ['src/catalog.js', 'src/segment.js', 'pantry/pantry-core.js', 'profile/profile-core.js'];
  runInNewContext(dependencies.map(read).join('\n'), context);
  const existing = { ...app };
  runInNewContext(core, context);
  assert.equal(context.RecipeApp, app);
  for (const [key, value] of Object.entries(existing)) assert.equal(app[key], value, key);
  assert.equal(app.MAX_SUGGESTIONS, 6);
  assert.equal(app.SUBSTITUTE_RULES.length, 12);
  const result = app.suggestSubstitutes({ recipe: { ingredients: [{ name: '간장' }] } });
  assert.equal(result.suggestions[0].ruleId, 'sub-soy-sauce-low-sodium');

  const substituteExports = { ...app };
  runInNewContext(core, context);
  for (const [key, value] of Object.entries(substituteExports)) assert.equal(app[key], value, key);
});
