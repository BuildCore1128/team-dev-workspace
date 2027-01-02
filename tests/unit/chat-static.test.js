'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const read = (file) => readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const filesUnder = (dir) => readdirSync(path.join(root, dir), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)));
const html = read('chat.html');
const index = read('index.html');
const config = read('chat/config.js');
const tagById = (id) => html.match(new RegExp(`<[^>]+data-testid="${id}"[^>]*>`))?.[0] ?? '';

test('chat document metadata, CSP, and noscript match the specification', () => {
  assert.match(html, /^<!doctype html>\s*<html lang="ja">/);
  assert.match(html, /<meta charset="utf-8">/);
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
  assert.match(html, /<title(?: data-i18n="[^"]+")?>AIに相談する｜冷蔵庫にあるもので、何作る？<\/title>/);
  assert.match(html, /<noscript>\s*<p(?: data-i18n="[^"]+")?>このページを使うにはJavaScriptを有効にしてください。<\/p>\s*<\/noscript>/);
  assert.match(html, /<header class="site-header">\s*<h1(?: data-i18n="[^"]+")?>AIに相談する<\/h1>\s*<div class="lang-switch">\s*<label for="ui-lang">言語 \/ Language<\/label>\s*<select id="ui-lang" data-testid="ui-lang">(?:\s*<option value="[^"]+">[^<]+<\/option>){4}\s*<\/select>\s*<\/div>\s*<\/header>/);
  assert.equal([...html.matchAll(/<h1\b/gi)].length, 1);
  const csp = html.match(/<meta[^>]*http-equiv="Content-Security-Policy"[^>]*content="([^"]*)"/i)?.[1];
  const spec = read('docs/AI_CHAT.md').match(/`(default-src 'none';[^`]+)`/)?.[1];
  assert.ok(spec, 'CSP in docs/AI_CHAT.md');
  assert.equal(csp, spec);
  const apiBase = config.match(/\bapiBase:\s*["']([^"']+)["']/)?.[1];
  assert.equal(apiBase, 'https://shokulink-api.ehj8464.workers.dev');
  assert.match(config, /\btimeoutMs:\s*30000\b/);
  const connectSrc = csp.match(/\bconnect-src ([^;]+)/)?.[1];
  assert.equal(new URL(connectSrc).host, new URL(apiBase).host);
});

test('chat assets are relative and use only deferred classic scripts and external stylesheets', () => {
  assert.match(html, /<link rel="icon" href="data:,">/);
  assert.deepEqual([...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/gi)].map((m) => m[1]),
    ['./styles.css', './i18n/i18n.css', './chat/chat.css']);
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.equal([...html.matchAll(/<script\b/gi)].length, scripts.length);
  assert.deepEqual(scripts.map(([, attrs]) => attrs.match(/\bsrc="([^"]+)"/)?.[1]),
    ['./src/catalog.js',
    './i18n/i18n-core.js', './i18n/m-static.js', './i18n/m-app.js', './i18n/m-ai.js',
    './i18n/m-pantry.js', './i18n/m-plan.js', './i18n/m-health.js', './i18n/m-data.js', './i18n/i18n.js',
    './chat/config.js', './chat/chat-core.js', './chat/chat.js']);
  for (const [, attrs, body] of scripts) {
    assert.match(attrs, /\sdefer(?:\s|$)/i);
    assert.doesNotMatch(attrs, /\btype\s*=\s*["']?module\b/i);
    assert.equal(body.trim(), '');
  }
  for (const [, url] of html.matchAll(/\s(?:href|src|action)\s*=\s*["']([^"']+)["']/gi)) {
    assert.ok(url.startsWith('./') || url === 'data:,', url);
  }
  assert.doesNotMatch(html, /<style\b|\s(?:on[a-z]+|style)\s*=|javascript\s*:/i);
});

test('chat test IDs, input label and live region semantics are available', () => {
  for (const id of ['chat-view', 'chat-notice', 'chat-examples', 'chat-log', 'chat-form', 'chat-input', 'chat-send',
    'chat-status', 'chat-error', 'chat-remaining', 'chat-reset', 'back-to-search']) {
    assert.ok(tagById(id), id);
  }
  assert.equal([...html.matchAll(/data-testid="chat-example"/g)].length, 3);
  assert.match(tagById('back-to-search'), /\bhref="\.\/index\.html"/);
  assert.match(read('chat/chat.js'), /\bdataset\.testid\s*=\s*['"]chat-message['"]/);
  assert.match(tagById('chat-log'), /\brole="log"/);
  assert.match(tagById('chat-log'), /\baria-live="polite"/);
  assert.match(tagById('chat-error'), /\brole="alert"/);
  assert.match(tagById('chat-input'), /^<input\b[^>]*\btype="text"/);
  assert.match(tagById('chat-input'), /\bmaxlength="200"/);
  assert.match(html, /<label for="chat-input"(?: data-i18n="[^"]+")?>[^<]+<\/label>/);
});

test('the search page links to chat directly after its heading', () => {
  assert.match(index, /<h1\b[^>]*>[\s\S]*?<\/h1>\s*<p class="header-link"><a href="\.\/chat\.html" data-testid="open-chat"(?: data-i18n="[^"]+")?>AIに相談する<\/a><\/p>/);
});

test('the search page has no unclosed scripts or network API calls', () => {
  const scripts = [...index.matchAll(/<script\b[^>]*>[\s\S]*?<\/script>/gi)];
  assert.equal([...index.matchAll(/<script\b/gi)].length, scripts.length);
  assert.doesNotMatch(index, /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|WebTransport)\s*\(/);
});

test('chat scripts avoid HTML parsing, alternate network APIs, and browser storage', () => {
  const forbidden = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|eval|XMLHttpRequest|sendBeacon|WebSocket|import|export|localStorage|sessionStorage|indexedDB)\b|\bnew\s+Function\b|\bdocument\s*\.\s*(?:write|cookie)\b/;
  for (const file of filesUnder('chat').filter((name) => name.endsWith('.js'))) {
    const script = read(file);
    const basename = path.basename(file);
    assert.doesNotMatch(script, forbidden, file);
    assert.equal([...script.matchAll(/\bfetch\s*\(/g)].length, basename === 'chat.js' ? 1 : 0, file);
    if (basename !== 'config.js') assert.doesNotMatch(script, /https?:\/\//i, file);
  }
});

test('search code stays outside the chat service boundary', () => {
  const src = filesUnder('src');
  for (const file of ['index.html', 'styles.css', 'chat.html', ...src, ...filesUnder('chat')]) {
    assert.doesNotMatch(read(file), /openai|anthropic|claude|codex|chatgpt|gpt-/i, file);
  }
  for (const file of src.filter((name) => name.endsWith('.js'))) {
    assert.doesNotMatch(read(file), /shokulink/i, file);
  }
});

test('stylesheets keep visible focus and use no external CSS resources', () => {
  for (const file of ['styles.css', 'chat/chat.css']) {
    assert.doesNotMatch(read(file), /outline\s*:\s*(?:none|0)\b|outline-style\s*:\s*none\b|@import|url\(\s*["']?(?:https?:)?\/\//i, file);
  }
});
