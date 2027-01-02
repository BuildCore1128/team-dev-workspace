'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readdirSync } = require('node:fs');
const { join } = require('node:path');
const { root, read } = require('../helpers/load.js');

const html = read('index.html');
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src https://shokulink-api.ehj8464.workers.dev; base-uri 'none'; form-action 'none'";

test('photo ships exactly three public files', () => {
  const files = readdirSync(join(root, 'photo'), { withFileTypes: true });
  assert.deepEqual(files.map(({ name }) => name).sort(), ['photo-core.js', 'photo.css', 'photo.js']);
  assert.ok(files.every((entry) => entry.isFile()));
});

test('photo keeps the CSP meta content byte for byte', () => {
  const policies = [...html.matchAll(/<meta\b[^>]*\shttp-equiv\s*=\s*(['"]?)Content-Security-Policy\1(?=\s|\/?>)[^>]*>/gi)];
  assert.deepEqual(policies.map(([tag]) => tag.match(/\scontent\s*=\s*"([^"]*)"/i)?.[1]), [CSP]);
});

test('photo loads relative deferred scripts after pantry and before app', () => {
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.deepEqual(scripts.slice(-17).map(([, attrs]) => attrs.match(/\bsrc="([^"]+)"/)?.[1]), [
    './pantry/pantry-core.js', './pantry/pantry.js', './photo/photo-core.js', './photo/photo.js',
    './profile/profile-core.js', './profile/profile-ui-core.js', './profile/profile.js',
    './plan/plan-core.js', './plan/plan-ui-core.js', './plan/plan.js',
    './shopping/shopping-core.js', './shopping/shopping.js',
    './nutrition/nutrition-core.js', './substitute/substitute-core.js',
    './detail/detail-health-core.js', './detail/detail-health.js', './src/app.js',
  ]);
  for (const [, attrs, body] of scripts.slice(-15, -13)) {
    assert.match(attrs, /\sdefer(?:\s|$)/i);
    assert.doesNotMatch(attrs, /\btype\s*=\s*["']?module\b/i);
    assert.equal(body.trim(), '');
  }
  assert.match(html, /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="\.\/photo\/photo\.css"/i);
});

test('photo file input has no capture attribute', () => {
  const input = html.match(/<input\b[^>]*\sid="photo-file"[^>]*>/i)?.[0];
  assert.ok(input, '#photo-file input is present');
  assert.doesNotMatch(input, /\scapture(?=[\s=/>])/i);
});

test('the exact privacy message is present before the photo submit control', () => {
  const expected = '写真は、読み取りのために Google（Gemini）に送られ、保存されません。送る前に、カード番号・氏名・住所などが写っていないか確認してください。';
  const note = html.match(/<[^>]+\bdata-testid="photo-privacy-note"[^>]*>\s*([^<]+?)\s*<\//);
  assert.equal(note?.[1], expected);
  assert.doesNotMatch(note[0].split('>')[0], /\shidden\b/i);
  assert.match(html.slice(note.index + note[0].length), /\bdata-testid="photo-submit"/);
});

test('photo makes one fetch call and avoids new external URLs and prohibited APIs', () => {
  const forbidden = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|eval|XMLHttpRequest|sendBeacon|EventSource|WebSocket|WebTransport|localStorage|sessionStorage|indexedDB|import|export)\b|\bnew\s+Function\b|\bdocument\s*(?:\.\s*(?:write(?:ln)?|cookie)\b|\[\s*['"](?:write(?:ln)?|cookie)['"]\s*\])/;
  for (const name of ['photo-core.js', 'photo.js']) {
    const source = read(`photo/${name}`);
    assert.doesNotMatch(source, forbidden, name);
    assert.doesNotMatch(source, /https?:\/\/|['"`]\/\//i, name);
    assert.equal([...source.matchAll(/\bfetch\s*\(/g)].length, name === 'photo.js' ? 1 : 0, name);
  }
});

test('photo styles preserve focus and hidden elements and make no external requests', () => {
  const css = read('photo/photo.css');
  assert.doesNotMatch(css, /\boutline\s*:\s*(?:none|0)\b|\boutline-style\s*:\s*none\b|@import\b|\burl\s*\(\s*['"]?\s*(?:(?!data:)[a-z][a-z\d+.-]*:|\/\/)/i);
  assert.match(css, /:focus(?:-visible|-within)?\b[^{}]*\{[^{}]*\boutline(?:-color)?\s*:/i);
  assert.match(css, /\[hidden\][^{}]*\{[^{}]*\bdisplay\s*:\s*none\b/i);
});
