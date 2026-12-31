'use strict';
// PM-owned acceptance test (static checks of src/ and packaging). DO NOT EDIT.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { root, read, fixture } = require('./helpers/load.js');

const FILES = ['catalog.js', 'segment.js', 'search.js', 'planner.js', 'storage.js', 'app.js'];
const UMD = ['catalog.js', 'segment.js', 'search.js', 'planner.js', 'storage.js'];
const REQUIRES = {
  'catalog.js': [],
  'segment.js': [],
  'search.js': ['./catalog.js', './segment.js'],
  'planner.js': ['./catalog.js'],
  'storage.js': ['./catalog.js'],
};

test('src/ contains exactly the expected files', () => {
  const got = fs.readdirSync(path.join(root, 'src')).sort();
  assert.deepEqual(got, [...FILES].sort());
});

for (const f of FILES) {
  test(`src/${f}: no forbidden APIs, no external URLs, no ES module syntax (comments included)`, () => {
    const text = read(`src/${f}`);
    const forbidden = [
      [/\binnerHTML\b/, 'innerHTML'],
      [/\bouterHTML\b/, 'outerHTML'],
      [/insertAdjacentHTML/, 'insertAdjacentHTML'],
      [/document\s*\.\s*write/, 'document.write'],
      [/\beval\s*\(/, 'eval('],
      [/new\s+Function\b/, 'new Function'],
      [/\bfetch\s*\(/, 'fetch('],
      [/XMLHttpRequest/, 'XMLHttpRequest'],
      [/\bsendBeacon\b/, 'sendBeacon'],
      [/\bWebSocket\b/, 'WebSocket'],
      [/https?:\/\//, 'http(s):// URL'],
      [/^\s*import\s/m, 'import statement'],
      [/^\s*export\s/m, 'export statement'],
      [/\bimport\s*\(/, 'dynamic import'],
      [/\bsetTimeout\s*\(\s*['"`]/, 'setTimeout with string'],
      [/\bWorker\s*\(/, 'Worker'],
      [/\bSharedArrayBuffer\b/, 'SharedArrayBuffer'],
    ];
    for (const [re, name] of forbidden) assert.ok(!re.test(text), `${f} must not contain ${name}`);
  });
}

test('module dependency graph is exactly the documented one (no cycles, no stray requires)', () => {
  for (const [f, allowed] of Object.entries(REQUIRES)) {
    const text = read(`src/${f}`);
    const reqs = [...text.matchAll(/\brequire\s*\(\s*(['"`])(.*?)\1\s*\)/g)].map((m) => m[2]).sort();
    assert.deepEqual(reqs, [...allowed].sort(), `${f} requires ${JSON.stringify(reqs)}`);
  }
});

test('catalog / segment / search / planner / storage are UMD (module.exports for Node, RecipeApp global for browsers)', () => {
  for (const f of UMD) {
    const text = read(`src/${f}`);
    assert.ok(/module\.exports/.test(text), `${f}: module.exports`);
    assert.ok(/RecipeApp/.test(text), `${f}: RecipeApp`);
  }
});

test('classic-script load order works with no module system (as in a browser)', () => {
  const ctx = vm.createContext({});
  for (const f of UMD) {
    new vm.Script(read(`src/${f}`), { filename: f }).runInContext(ctx);
  }
  const app = vm.runInContext('RecipeApp', ctx);
  for (const name of ['GENRES', 'ITEMS', 'RECIPES',
    'MAX_KEY_LENGTH', 'CONNECTIVES', 'normalizeKey', 'buildLexicon', 'analyzeWord',
    'search', 'splitInput', 'resolveItem',
    'createPlanner', 'plan', 'nearMisses', 'verifyUniverse',
    'STORAGE_KEY', 'SCHEMA_VERSION', 'defaultSettings', 'sanitizeSettings', 'loadSettings', 'saveSettings', 'getLocalStorage']) {
    assert.ok(name in app, `RecipeApp.${name} missing`);
  }
  const sample = JSON.parse(JSON.stringify(app.search({ input: '卵、ご飯、玉ねぎ', seasonings: ['salt', 'oil'], genres: [] })));
  assert.deepEqual(sample.matches, ['cn-onion-egg-chahan']);
  const glued = JSON.parse(JSON.stringify(app.search({ input: '卵ご飯玉ねぎ', seasonings: ['salt', 'oil'], genres: [] })));
  assert.deepEqual(glued.matches, ['cn-onion-egg-chahan']);
  assert.equal(JSON.parse(JSON.stringify(app.RECIPES)).length, fixture('recipe-contract.json').recipes.length);
});

test('catalog.js can be loaded twice without leaking state between loads', () => {
  const a = vm.createContext({});
  const b = vm.createContext({});
  for (const ctx of [a, b]) new vm.Script(read('src/catalog.js')).runInContext(ctx);
  assert.equal(vm.runInContext('RecipeApp.RECIPES.length', a), vm.runInContext('RecipeApp.RECIPES.length', b));
});

test('package.json: no dependencies, no module type, scripts present', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
  assert.notEqual(pkg.type, 'module');
  assert.equal(pkg.scripts.test, 'node --test');
  assert.ok(pkg.scripts.e2e);
});

test('repo has no build artifacts or vendored libraries', () => {
  for (const p of ['node_modules', 'dist', 'build', 'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'vendor']) {
    assert.ok(!fs.existsSync(path.join(root, p)), `${p} must not exist`);
  }
});

test('README keeps the project description (developer must not rewrite it)', () => {
  const readme = read('README.md');
  assert.ok(readme.includes('冷蔵庫にあるもので、何作る？'));
  assert.ok(readme.includes('Team Dev Workspace'));
});
