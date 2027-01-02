'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const read = (file) => readFileSync(path.join(root, file), 'utf8');
const html = read('index.html');
const script = read('recommend/recommend.js');
const config = read('recommend/config.js');
const css = read('recommend/recommend.css');
const publicFiles = ['config.js', 'recommend-core.js', 'recommend.css', 'recommend.js'];

test('the search page permits only the configured Worker connection and keeps the original CSP directives', () => {
  const csp = html.match(/<meta[^>]*http-equiv="Content-Security-Policy"[^>]*content="([^"]*)"/i)?.[1];
  const apiBase = config.match(/\bapiBase:\s*["']([^"']+)["']/)?.[1];
  assert.equal(new URL(apiBase).origin, apiBase);
  assert.equal(csp, `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src ${apiBase}; base-uri 'none'; form-action 'none'`);
  assert.match(config, /\btimeoutMs:\s*30000\b/);
});

test('AI assets load after the shared assets and before app.js with no inline code or handlers', () => {
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.equal([...html.matchAll(/<script\b/gi)].length, scripts.length);
  assert.deepEqual(scripts.map(([, attrs]) => attrs.match(/\bsrc="([^"]+)"/)?.[1]), [
    './src/catalog.js',
    './i18n/i18n-core.js', './i18n/m-static.js', './i18n/m-app.js', './i18n/m-ai.js',
    './i18n/m-pantry.js', './i18n/m-plan.js', './i18n/m-health.js', './i18n/m-data.js', './i18n/i18n.js',
    './src/segment.js', './src/search.js', './src/planner.js', './src/storage.js',
    './recommend/config.js', './recommend/recommend-core.js', './recommend/recommend.js',
    './pantry/pantry-core.js', './pantry/pantry.js', './photo/photo-core.js', './photo/photo.js',
    './profile/profile-core.js', './profile/profile-ui-core.js', './profile/profile.js',
    './plan/plan-core.js', './plan/plan-ui-core.js', './plan/plan.js',
    './shopping/shopping-core.js', './shopping/shopping.js',
    './nutrition/nutrition-core.js', './substitute/substitute-core.js',
    './detail/detail-health-core.js', './detail/detail-health.js', './src/app.js',
  ]);
  for (const [, attrs, body] of scripts) {
    assert.match(attrs, /\sdefer(?:\s|$)/i);
    assert.doesNotMatch(attrs, /\btype\s*=\s*["']?module\b/i);
    assert.equal(body.trim(), '');
  }
  assert.deepEqual([...html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/gi)].map(([, href]) => href),
    ['./styles.css', './i18n/i18n.css', './recommend/recommend.css', './pantry/pantry.css', './photo/photo.css', './profile/profile.css', './plan/plan.css', './shopping/shopping.css', './detail/detail-health.css']);
  assert.doesNotMatch(html, /<style\b|\s(?:on[a-z]+|style)\s*=/i);
});

test('the hidden AI notice follows the search form and the hidden live region directly precedes results', () => {
  const search = html.match(/<section\b[^>]*id="search-view"[^>]*>([\s\S]*?)<\/section>/)?.[1];
  assert.match(search, /<form\b[^>]*id="search-form"[^>]*>[\s\S]*?<\/form>\s*<div\b([^>]*data-testid="ai-notice"[^>]*)>[\s\S]*?<p data-testid="ai-hint"(?: data-i18n="[^"]+")?>/);
  assert.match(search.match(/<div\b[^>]*data-testid="ai-notice"[^>]*>/)[0], /\shidden\b/);
  const region = search.match(/<div\b[^>]*id="ai-region"[^>]*><\/div>\s*<div\b[^>]*id="results"/);
  assert.ok(region);
  for (const attribute of ['data-testid="ai-region"', 'aria-live="polite"', 'tabindex="-1"', 'hidden']) {
    assert.ok(region[0].split('>')[0].includes(attribute), attribute);
  }
});

test('the privacy notice, input hint and safety note match their specified copy verbatim', () => {
  const spec = read('docs/AI_RECOMMEND.md');
  const copy = (heading) => spec.match(new RegExp(`\\*\\*${heading}\\*\\*[^\n]*?: 「(.+?)」(?:入力欄|\\r?$)`, 'm'))?.[1];
  assert.equal(html.match(/data-testid="ai-notice"[^>]*>\s*<p(?: data-i18n="[^"]+")?>([^<]+)<\/p>/)?.[1], 'AIで探すため、入力した内容はGoogle（Gemini）に送られ、サービスの改善に使われることがあります。名前・住所・電話番号などの個人情報は入力しないでください。AI機能は18歳以上の方向けです。AI検索とチャットを合わせて、1日20回までご利用いただけます。');
  assert.equal(html.match(/data-testid="ai-hint"(?: data-i18n="[^"]+")?>([^<]+)<\/p>/)?.[1], copy('使い方のヒント'));
  assert.equal(script.match(/notice\('ai-safety-note', '([^']+)'\)/)?.[1], 'AIの提案です。栄養や分量は目安で、医療上の助言ではありません。アレルギーや食事制限のある方は、必ず食材の表示を確認してください。');
  for (const heading of ['プライバシーの案内', '使い方のヒント', '固定の注意書き']) assert.ok(copy(heading), heading);
});

test('recommend has four public files and keeps network access and unsafe APIs out of the other scripts', () => {
  assert.deepEqual(readdirSync(path.join(root, 'recommend')).sort(), publicFiles);
  const forbidden = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|eval|XMLHttpRequest|sendBeacon|WebSocket|import|export|localStorage|sessionStorage|indexedDB)\b|\bnew\s+Function\b|\bdocument\s*\.\s*write\b/;
  for (const file of publicFiles.filter((name) => name.endsWith('.js'))) {
    const source = read(`recommend/${file}`);
    assert.doesNotMatch(source, forbidden, file);
    assert.equal([...source.matchAll(/\bfetch\s*\(/g)].length, file === 'recommend.js' ? 1 : 0, file);
    if (file !== 'config.js') assert.doesNotMatch(source, /https?:\/\//i, file);
  }
  const src = readdirSync(path.join(root, 'src')).map((file) => `src/${file}`);
  for (const file of src) assert.doesNotMatch(read(file), /\bfetch\s*\(|https?:\/\//i, file);
  for (const file of ['index.html', ...src, ...publicFiles.map((name) => `recommend/${name}`)]) {
    assert.doesNotMatch(read(file), /openai|anthropic|claude|codex|chatgpt|gpt-/i, file);
  }
});

test('AI styles keep focus and hidden elements intact and make no external requests', () => {
  assert.doesNotMatch(css, /outline\s*:\s*(?:none|0)\b|outline-style\s*:\s*none\b|@import|url\(\s*["']?(?:https?:)?\/\//i);
  assert.match(css, /:focus\s*{[^}]*outline\s*:/);
  assert.match(css, /\[hidden\]\s*{[^}]*display:\s*none\s*!important/);
});
