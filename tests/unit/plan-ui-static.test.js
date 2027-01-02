'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');
const { read } = require('../helpers/load.js');

const assets = ['plan-core.js', 'plan-ui-core.js', 'plan.css', 'plan.js'];

test('plan assets contain no network, unsafe markup, direct storage, or price terms', () => {
  const forbidden = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|eval|XMLHttpRequest|sendBeacon|WebSocket|localStorage|sessionStorage|indexedDB)\b|\bnew\s+Function\b|\bfetch\s*\(|\bdocument\s*(?:\.\s*write(?:ln)?\b|\[\s*['"]write(?:ln)?['"]\s*\])/;
  for (const file of assets) {
    const source = read(`plan/${file}`);
    assert.doesNotMatch(source, forbidden, file);
    assert.doesNotMatch(source, /https?:\/\//i, file);
    assert.doesNotMatch(source, /price|cost|yen|円|¥|￥|価格|原価|金額/i, file);
  }
  assert.doesNotMatch(read('plan/plan-ui-core.js'), /\b(?:document|window|localStorage|navigator)\b/);
  assert.match(read('plan/plan.js'), /\bgetLocalStorage\s*\(/);
});

test('Pages publishes all four plan assets', () => {
  const workflow = read('.github/workflows/pages.yml');
  const directories = workflow.match(/^[ \t]*cp -R (.+) _site\/\r?$/m)?.[1].split(/\s+/) ?? [];
  assert.ok(directories.includes('plan'));
  const files = [...workflow.matchAll(/^[ \t]+_site\/plan\/(\S+)[ \t]*\r?$/gm)].map(([, file]) => file);
  assert.deepEqual(files, assets);
});

test('the browser UI core has its own namespace and keeps the shared helpers intact', () => {
  const dependencies = ['src/catalog.js', 'src/segment.js', 'pantry/pantry-core.js', 'plan/plan-core.js'];
  const context = {};
  runInNewContext(dependencies.map(read).join('\n'), context);
  const app = context.RecipeApp;
  const helpers = Object.keys(app);
  runInNewContext(read('plan/plan-ui-core.js'), context);
  assert.equal(context.RecipeApp, app);
  assert.deepEqual(Object.keys(app), helpers);
  assert.equal(context.PlanUICore.visibleSlots(app.emptyPlan(), 7).length, 21);
});

test('the plan UI core still requires only the plan and pantry helpers', () => {
  const source = read('plan/plan-ui-core.js');
  assert.deepEqual([...source.matchAll(/\brequire\(['"]([^'"]+)['"]\)/g)].map(([, path]) => path),
    ['./plan-core.js', '../pantry/pantry-core.js']);
});

test('nutrition UI string literals contain no forbidden wording', () => {
  const forbidden = /価格|原価|金額|円|¥|price|cost|点数|安全|アレルギーフリー|ヘルシー|太る|やせる|痩せ|健康|医療|効能|予防|おすすめ|摂りすぎ|不足|足りない|良い|悪い/i;
  for (const [file, functions] of [
    ['plan-ui-core.js', ['nutritionDayViews']],
    ['plan.js', ['renderNutritionDay', 'renderNutritionFooter']],
  ]) {
    const source = read(`plan/${file}`);
    for (const name of functions) {
      const body = source.match(new RegExp(`^  function ${name}\\([\\s\\S]*?^  }`, 'm'))?.[0];
      const literals = body?.match(/'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"|`(?:\\[\s\S]|[^`\\])*`/g);
      assert.ok(literals?.length, name);
      for (const literal of literals) assert.doesNotMatch(literal, forbidden, name);
    }
  }
});
