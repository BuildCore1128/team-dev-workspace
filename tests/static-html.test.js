'use strict';
// PM-owned acceptance test (index.html / styles.css static checks). DO NOT EDIT.
const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./helpers/load.js');

const html = read('index.html');
const css = read('styles.css');
const appJs = read('src/app.js');

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src https://shokulink-api.ehj8464.workers.dev; base-uri 'none'; form-action 'none'";

const TESTIDS = [
  'setup-view', 'genre-checkbox', 'seasoning-checkbox', 'setup-save', 'setup-cancel', 'search-view', 'settings-summary',
  'open-settings', 'ingredient-input', 'search-button', 'results', 'result-count', 'recipe-card', 'preferred-badge',
  'unrecognized-notice', 'no-match', 'empty-input', 'recipe-detail', 'detail-title', 'detail-minutes',
  'detail-ingredient', 'detail-step', 'detail-back',
  'near-miss-list', 'near-miss-item', 'shopping-plan',
];

test('document basics: doctype, lang, viewport, title, charset', () => {
  assert.ok(/^\s*<!doctype html>/i.test(html), 'doctype');
  assert.ok(/<html[^>]*\slang="ja"/i.test(html), 'lang=ja');
  assert.ok(/<meta[^>]*charset="?utf-8"?/i.test(html), 'charset utf-8');
  assert.ok(/<meta[^>]*name="viewport"[^>]*content="width=device-width, initial-scale=1"/i.test(html), 'viewport');
  assert.ok(/<title(?: data-i18n="[^"]+")?>冷蔵庫にあるもので、何作る？<\/title>/.test(html), 'title');
});

test('CSP meta is exactly the one in SPEC §5', () => {
  const m = html.match(/<meta[^>]*http-equiv="Content-Security-Policy"[^>]*content="([^"]*)"/i);
  assert.ok(m, 'CSP meta tag');
  assert.equal(m[1], CSP);
});

test('no inline script / style, no event-handler attributes, no style attributes', () => {
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length >= 6, 'at least 6 script tags');
  for (const [, attrs, body] of scripts) {
    assert.ok(/\bsrc="/.test(attrs), `inline script found: ${attrs}`);
    assert.equal(body.trim(), '', 'script tag must be empty');
  }
  assert.ok(!/<style\b/i.test(html), 'inline <style>');
  assert.ok(!/\son[a-z]+\s*=/i.test(html), 'on* attribute');
  assert.ok(!/\sstyle\s*=/i.test(html), 'style attribute');
  assert.ok(!/javascript:/i.test(html), 'javascript: URL');
});

test('scripts: relative paths, defer, in the order catalog → segment → search → planner → storage → recommend → pantry → app', () => {
  const srcs = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/gi)].map((m) => m[1]);
  assert.deepEqual(srcs, ['./src/catalog.js',
    './i18n/i18n-core.js', './i18n/m-static.js', './i18n/m-app.js', './i18n/m-ai.js',
    './i18n/m-pantry.js', './i18n/m-plan.js', './i18n/m-health.js', './i18n/m-data.js', './i18n/i18n.js',
    './src/segment.js', './src/search.js', './src/planner.js', './src/storage.js',
    './recommend/config.js', './recommend/recommend-core.js', './recommend/recommend.js',
    './pantry/pantry-core.js', './pantry/pantry.js', './photo/photo-core.js', './photo/photo.js',
    './profile/profile-core.js', './profile/profile-ui-core.js', './profile/profile.js',
    './plan/plan-core.js', './plan/plan-ui-core.js', './plan/plan.js',
    './shopping/shopping-core.js', './shopping/shopping.js',
    './nutrition/nutrition-core.js', './substitute/substitute-core.js',
    './detail/detail-health-core.js', './detail/detail-health.js', './src/app.js']);
  for (const m of html.matchAll(/<script\b[^>]*>/gi)) assert.ok(/\bdefer\b/.test(m[0]), `defer: ${m[0]}`);
  assert.ok(!/\btype="module"/.test(html), 'type=module is not allowed');
});

test('stylesheet and icon links; no external resources; no absolute paths', () => {
  const stylesheets = [...html.matchAll(/<link[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/gi)].map((m) => m[1]);
  assert.deepEqual(stylesheets, ['./styles.css', './i18n/i18n.css', './recommend/recommend.css', './pantry/pantry.css', './photo/photo.css', './profile/profile.css', './plan/plan.css', './shopping/shopping.css', './detail/detail-health.css']);
  assert.ok(/<link[^>]*rel="icon"[^>]*href="data:,"/i.test(html), 'icon data:,');
  assert.ok(!/(href|src|action)="https?:\/\//i.test(html), 'external URL');
  assert.ok(!/(href|src|action)="\/[^/]/i.test(html), 'absolute path');
  assert.ok(!/(href|src)="\/\//i.test(html), 'protocol-relative URL');
});

test('noscript message', () => {
  assert.ok(/<noscript>[\s\S]*このアプリを使うにはJavaScriptを有効にしてください。[\s\S]*<\/noscript>/.test(html));
});

test('there is a form around the ingredient input and the submit button', () => {
  assert.ok(/<form\b[\s\S]*data-testid="ingredient-input"[\s\S]*data-testid="search-button"[\s\S]*<\/form>/.test(html));
  assert.ok(/data-testid="search-button"[^>]*type="submit"|type="submit"[^>]*data-testid="search-button"/.test(html));
});

test('every data-testid from SPEC §6.2 exists in index.html or src/app.js', () => {
  for (const id of TESTIDS) {
    const needle = new RegExp(`data-testid=["']${id}["']|['"\`]${id}['"\`]`);
    assert.ok(needle.test(html) || needle.test(appJs), `testid "${id}" not found`);
  }
});

test('the ingredient input has an associated label and the required placeholder', () => {
  assert.ok(/<label[^>]*>[\s\S]*冷蔵庫にある食材[\s\S]*<\/label>/.test(html));
  assert.ok(/placeholder="例：卵、ご飯、玉ねぎ"/.test(html));
});

test('results region is a polite live region that can take focus', () => {
  const m = html.match(/<[^>]*data-testid="results"[^>]*>/);
  assert.ok(m, 'results element');
  assert.ok(/tabindex="-1"/.test(m[0]));
  assert.ok(/aria-live="polite"/.test(m[0]));
});

test('detail title can take focus (tabindex=-1)', () => {
  const m = html.match(/<[^>]*data-testid="detail-title"[^>]*>/);
  assert.ok(m, 'detail-title element in index.html');
  assert.ok(/tabindex="-1"/.test(m[0]));
});

test('styles.css: no @import / external url(), no outline removal, readable base size', () => {
  assert.ok(!/@import/i.test(css), '@import');
  assert.ok(!/url\(\s*['"]?https?:/i.test(css), 'external url()');
  assert.ok(!/outline\s*:\s*(none|0)\b/i.test(css), 'outline: none/0 is not allowed');
  assert.ok(!/outline-style\s*:\s*none/i.test(css), 'outline-style: none is not allowed');
  assert.ok(!/font-size\s*:\s*(\d+(\.\d+)?)px/i.test(css) || [...css.matchAll(/font-size\s*:\s*(\d+(?:\.\d+)?)px/gi)].every((m) => Number(m[1]) >= 16),
    'font-size below 16px');
  assert.ok(/:focus/.test(css), 'focus style');
  assert.ok(/\[hidden\]/.test(css), 'must make [hidden] win over display rules');
});
