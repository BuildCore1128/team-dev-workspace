'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { globSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { root, read } = require('../helpers/load.js');

const files = ['detail-health-core.js', 'detail-health.css', 'detail-health.js'];
const html = read('index.html');
const core = read('detail/detail-health-core.js');
const allAssets = /\b(?:(?:detail|nutrition|substitute)[/\\]|(?:detail-health(?:-core)?|nutrition-core|substitute-core)\.(?:js|css))/i;

test('only the index loads the three detail files and both calculation scripts, in order', () => {
  const entries = readdirSync(join(root, 'detail'), { withFileTypes: true });
  assert.deepEqual(entries.map(({ name }) => name).sort(), files);
  assert.ok(entries.every((entry) => entry.isFile()));
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/gi)];
  const expected = [
    './plan/plan.js', './shopping/shopping-core.js', './shopping/shopping.js',
    './nutrition/nutrition-core.js', './substitute/substitute-core.js',
    './detail/detail-health-core.js', './detail/detail-health.js', './src/app.js',
  ];
  const plan = scripts.findIndex(([, src]) => src === expected[0]);
  assert.ok(plan > 0);
  assert.deepEqual(scripts.slice(plan).map(([, src]) => src), expected);
  for (const [tag] of scripts.slice(plan)) assert.match(tag, /\sdefer(?:\s|>)/i);
  const stylesheetPaths = [...html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/gi)]
    .map(([, href]) => href);
  assert.deepEqual(stylesheetPaths.slice(-3), ['./plan/plan.css', './shopping/shopping.css', './detail/detail-health.css']);
  for (const page of globSync('**/*.html', { cwd: root })) {
    if (page === 'index.html') continue;
    assert.doesNotMatch(read(page), allAssets, page);
  }
});

test('the detail placeholder follows the pantry status and the CSP is unchanged', () => {
  assert.match(html, /<section[^>]* id="recipe-detail"[^>]*>[\s\S]*?<p[^>]* data-testid="detail-pantry-status"[^>]*><\/p>\s*<section id="detail-health" data-testid="detail-health" aria-labelledby="detail-health-title" hidden><\/section>\s*<h3(?: data-i18n="[^"]+")?>作り方<\/h3>/u);
  const connect = html.match(/<meta\b[^>]*http-equiv="Content-Security-Policy"[^>]*content="([^"]*)"/i);
  assert.equal(connect?.[1], "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src https://shokulink-api.ehj8464.workers.dev; base-uri 'none'; form-action 'none'");
});

test('detail assets have no direct browser storage, network, HTML insertion or forbidden wording', () => {
  const forbiddenApi = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|eval|XMLHttpRequest|sendBeacon|WebSocket|localStorage|sessionStorage|indexedDB)\b|\bnew\s+Function\b|\bfetch\s*\(|https?:\/\//i;
  const forbiddenWords = /価格|金額|原価|円|¥|￥|price|cost|yen|安全|アレルギーフリー|ヘルシー|太る|やせる|痩せ|低カロリー|高カロリー|健康|医療|治|効く|効果|予防|改善|おすすめ|点/i;
  const hint = "'「条件」で、塩分控えめ・糖質控えめ・脂質控えめ・低カロリーのどれかを選ぶと、材料のくふうの案を出せます。'";
  for (const file of files) {
    const source = read(`detail/${file}`);
    assert.doesNotMatch(source, forbiddenApi, file);
    const literals = source.match(/'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"|`(?:\\[\s\S]|[^`\\])*`/g);
    assert.ok(literals?.length, file);
    for (const literal of literals) {
      const checked = file === 'detail-health-core.js' && literal === hint ? literal.replace('低カロリー', '') : literal;
      assert.doesNotMatch(checked, forbiddenWords, file);
    }
  }
  assert.doesNotMatch(core, /\b(?:document|window|navigator)\b/);
});

test('browser script order exposes the detail core without changing RecipeApp exports', () => {
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="\.\/([^"]+)"[^>]*>/gi)].map(([, src]) => src);
  const context = {};
  for (const script of scripts.slice(0, scripts.indexOf('detail/detail-health-core.js'))) {
    if (script.startsWith('src/') || script.endsWith('-core.js')) {
      runInNewContext(read(script), context, { filename: script });
    }
  }
  const app = context.RecipeApp;
  const exportsBefore = { ...app };
  runInNewContext(core, context);
  assert.equal(context.RecipeApp, app);
  assert.deepEqual({ ...app }, exportsBefore);
  assert.deepEqual(Object.keys(context.DetailHealthCore).sort(), ['TARGET_GOALS', 'nutritionView', 'substituteView']);
  const pork = context.RecipeApp.RECIPES.find(({ id }) => id === 'kr-pork-kimchi');
  assert.equal(context.DetailHealthCore.nutritionView(pork).rows[0].text, 'エネルギー　259 kcal');
  assert.equal(context.DetailHealthCore.substituteView(pork, context.RecipeApp.emptyProfile()).state, 'hint');
});
