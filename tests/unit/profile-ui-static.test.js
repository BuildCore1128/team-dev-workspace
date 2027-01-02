'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('../helpers/load.js');

const csp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src https://shokulink-api.ehj8464.workers.dev; base-uri 'none'; form-action 'none'";

test('profile UI assets have no unsafe HTML APIs, network APIs, external URLs or direct storage access', () => {
  const forbidden = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|eval|XMLHttpRequest|sendBeacon|WebSocket|localStorage|sessionStorage|indexedDB)\b|\bnew\s+Function\b|\bfetch\s*\(/;
  const documentWrite = /\bdocument\s*(?:\.\s*write(?:ln)?\b|\[\s*['"]write(?:ln)?['"]\s*\])/;
  for (const file of ['profile-ui-core.js', 'profile.js', 'profile.css']) {
    const source = read(`profile/${file}`);
    assert.doesNotMatch(source, forbidden, file);
    assert.doesNotMatch(source, documentWrite, file);
    assert.doesNotMatch(source, /https?:\/\//i, file);
  }
  assert.doesNotMatch(read('profile/profile-ui-core.js'), /\b(?:document|window)\b/);
  assert.match(read('profile/profile.js'), /\bgetLocalStorage\s*\(/);
});

test('profile UI keeps the search page CSP meta tag byte for byte', () => {
  const html = read('index.html');
  const tags = [...html.matchAll(/<meta\b[^>]*\shttp-equiv\s*=\s*(['"]?)Content-Security-Policy\1(?=\s|\/?>)[^>]*>/gi)];
  assert.deepEqual(tags.map(([tag]) => tag), [`<meta http-equiv="Content-Security-Policy" content="${csp}">`]);
});

test('Pages publishes the four profile assets', () => {
  const workflow = read('.github/workflows/pages.yml');
  const directories = workflow.match(/^[ \t]*cp -R (.+) _site\/\r?$/m)?.[1].split(/\s+/) ?? [];
  assert.ok(directories.includes('profile'));
  const files = [...workflow.matchAll(/^[ \t]+_site\/profile\/(\S+)[ \t]*\r?$/gm)].map(([, file]) => file);
  assert.deepEqual(files, ['profile-core.js', 'profile-ui-core.js', 'profile.css', 'profile.js']);
});
