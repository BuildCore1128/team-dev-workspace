'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { globSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { root, read } = require('../helpers/load.js');

const core = read('nutrition/nutrition-core.js');
const mextUrl = 'https://www.mext.go.jp/a_menu/syokuhinseibun/mext_01110.html';

test('NU-S01 ships exactly one nutrition file and only index.html loads it', () => {
  const files = readdirSync(join(root, 'nutrition'), { withFileTypes: true });
  assert.deepEqual(files.map(({ name }) => name), ['nutrition-core.js']);
  assert.ok(files[0].isFile());
  assert.ok(read('index.html').includes('./nutrition/nutrition-core.js'));
  for (const page of globSync('**/*.html', { cwd: root })) {
    if (page === 'index.html') continue;
    assert.doesNotMatch(read(page), /\b(?:nutrition[\\/]|nutrition-core\.js\b)/i, page);
  }
});

test('NU-S02 has no DOM, network, or browser storage access and contains only the source URL', () => {
  const forbidden = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|eval|XMLHttpRequest|sendBeacon|WebSocket|document|window|localStorage|sessionStorage|indexedDB|getLocalStorage|getItem|setItem|removeItem)\b|\bnew\s+Function\b|\bfetch\s*\(/;
  assert.doesNotMatch(core, forbidden);
  assert.deepEqual(core.match(/https?:\/\/[^\s）)'"`]+/gi), [mextUrl]);
});

test('NU-S03 depends only on plan core and the catalog', () => {
  const dependencies = [...core.matchAll(/\brequire\s*\(\s*(['"])([^'"]+)\1\s*\)/g)].map((match) => match[2]);
  assert.deepEqual(dependencies.sort(), ['../plan/plan-core.js', '../src/catalog.js']);
  assert.equal([...core.matchAll(/\brequire\s*\(/g)].length, dependencies.length);
  assert.doesNotMatch(core, /\bimport\s*\(/);
});

test('NU-S04 does not include health judgments, additional nutrient labels, or pricing terms', () => {
  const forbidden = /ヘルシー|太る|やせる|低カロリー|高カロリー|健康|治|効|予防|適正|おすすめ|点|ナトリウム|食塩相当量|ビタミン|ミネラル|\b(?:sodium|salt|vitamins?|minerals?)\b/i;
  const literals = core.match(/'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"|`(?:\\[\s\S]|[^`\\])*`/g);
  assert.ok(literals?.length);
  for (const literal of literals) assert.doesNotMatch(literal, forbidden);
  assert.doesNotMatch(core, /price|cost|yen|円|¥|￥|価格|原価|金額/i);
});

test('NU-S05 the browser UMD branch preserves RecipeApp and adds the nutrition exports', () => {
  const context = { RecipeApp: { existing: true } };
  const dependencies = ['src/catalog.js', 'src/segment.js', 'pantry/pantry-core.js', 'plan/plan-core.js'];
  runInNewContext(dependencies.map(read).join('\n'), context);
  const existing = { ...context.RecipeApp };
  runInNewContext(core, context);

  const app = context.RecipeApp;
  for (const [key, value] of Object.entries(existing)) assert.equal(app[key], value, key);
  assert.deepEqual(Object.keys(app).filter((key) => !Object.hasOwn(existing, key)).sort(), [
    'ESTIMATE_NOTE', 'NUTRIENTS', 'NUTRITION_DATA', 'PIECE_WEIGHTS', 'SOURCES',
    'estimateIngredient', 'estimatePlan', 'estimateRecipe',
  ]);
  assert.ok(app.SOURCES.mext.includes(mextUrl));
  const recipe = app.RECIPES.find(({ id }) => id === 'kr-pork-kimchi');
  assert.equal(app.estimateRecipe(recipe, 1).perServing.kcal, 259);
});
