'use strict';
// PM-owned acceptance test (settings persistence). DO NOT EDIT.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, deepFreeze } = require('./helpers/load.js');

const storage = load('storage.js');
const {
  STORAGE_KEY, SCHEMA_VERSION, defaultSettings, sanitizeSettings, loadSettings, saveSettings, getLocalStorage,
} = storage;

const DEFAULT = { version: 1, configured: false, genres: [], seasonings: [] };

function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { data.set(k, String(v)); },
  };
}

test('constants', () => {
  assert.equal(STORAGE_KEY, 'recipe-app:v1');
  assert.equal(SCHEMA_VERSION, 1);
});

test('defaultSettings returns a fresh default each time', () => {
  assert.deepEqual(defaultSettings(), DEFAULT);
  const a = defaultSettings();
  a.genres.push('korean');
  assert.deepEqual(defaultSettings(), DEFAULT);
  assert.notEqual(defaultSettings(), defaultSettings());
});

test('sanitizeSettings: non-objects and wrong versions fall back to the default', () => {
  for (const v of [null, undefined, 'x', 5, true, [], [1, 2], () => {}]) {
    assert.deepEqual(sanitizeSettings(v), DEFAULT, String(v));
  }
  assert.deepEqual(sanitizeSettings({}), DEFAULT);
  assert.deepEqual(sanitizeSettings({ configured: true, genres: ['korean'], seasonings: ['salt'] }), DEFAULT, 'missing version');
  assert.deepEqual(sanitizeSettings({ version: 2, configured: true, genres: ['korean'] }), DEFAULT);
  assert.deepEqual(sanitizeSettings({ version: '1', configured: true, genres: ['korean'] }), DEFAULT);
  assert.deepEqual(sanitizeSettings({ version: 0, configured: true }), DEFAULT);
});

test('sanitizeSettings: keeps valid ids, in catalog order, without duplicates', () => {
  const got = sanitizeSettings({
    version: 1,
    configured: true,
    genres: ['japanese', 'korean', 'korean', 'nope', 5, null, {}],
    seasonings: ['oil', 'salt', 'oil', 'egg', 'x', 7],
  });
  assert.deepEqual(got, { version: 1, configured: true, genres: ['korean', 'japanese'], seasonings: ['salt', 'oil'] });
});

test('sanitizeSettings: seasoning order follows the catalog (not the input order)', () => {
  const all = ['dashi', 'chicken-stock', 'sesame-oil', 'mirin', 'pepper', 'sugar', 'ketchup', 'miso', 'soy-sauce', 'oil', 'salt'];
  const got = sanitizeSettings({ version: 1, configured: true, genres: [], seasonings: all });
  assert.deepEqual(got.seasonings, [...all].reverse());
});

test('sanitizeSettings: configured is true only for boolean true', () => {
  for (const v of ['true', 1, 'yes', {}, [], null, undefined, false, 0]) {
    assert.equal(sanitizeSettings({ version: 1, configured: v }).configured, false, String(v));
  }
  assert.equal(sanitizeSettings({ version: 1, configured: true }).configured, true);
});

test('sanitizeSettings: non-array genres/seasonings become []', () => {
  const got = sanitizeSettings({ version: 1, configured: true, genres: 'korean', seasonings: { 0: 'salt' } });
  assert.deepEqual(got, { version: 1, configured: true, genres: [], seasonings: [] });
});

test('sanitizeSettings: only the four known keys survive; input is not mutated; arrays are fresh', () => {
  const raw = deepFreeze({ version: 1, configured: true, genres: ['korean'], seasonings: ['salt'], extra: 1, __proto__x: 2 });
  const got = sanitizeSettings(raw);
  assert.deepEqual(Object.keys(got).sort(), ['configured', 'genres', 'seasonings', 'version']);
  assert.notEqual(got.genres, raw.genres);
  assert.notEqual(got.seasonings, raw.seasonings);
  got.genres.push('x');
  assert.deepEqual(raw.genres, ['korean']);
});

test('sanitizeSettings: hostile JSON (__proto__) does not pollute anything', () => {
  const raw = JSON.parse('{"__proto__":{"polluted":true},"version":1,"configured":true,"genres":["korean"],"seasonings":[]}');
  const got = sanitizeSettings(raw);
  assert.deepEqual(got, { version: 1, configured: true, genres: ['korean'], seasonings: [] });
  assert.equal({}.polluted, undefined);
  assert.equal(got.polluted, undefined);
});

test('loadSettings: missing key / bad JSON / bad shape → default', () => {
  assert.deepEqual(loadSettings(fakeStorage()), DEFAULT);
  assert.deepEqual(loadSettings(fakeStorage({ [STORAGE_KEY]: '{bad' })), DEFAULT);
  assert.deepEqual(loadSettings(fakeStorage({ [STORAGE_KEY]: 'null' })), DEFAULT);
  assert.deepEqual(loadSettings(fakeStorage({ [STORAGE_KEY]: '[]' })), DEFAULT);
  assert.deepEqual(loadSettings(fakeStorage({ [STORAGE_KEY]: '"text"' })), DEFAULT);
  assert.deepEqual(loadSettings(fakeStorage({ [STORAGE_KEY]: '' })), DEFAULT);
  assert.deepEqual(loadSettings(fakeStorage({ [STORAGE_KEY]: '{"version":99}' })), DEFAULT);
});

test('loadSettings: reads and sanitizes stored settings', () => {
  const s = fakeStorage({
    [STORAGE_KEY]: JSON.stringify({ version: 1, configured: true, genres: ['western', 'x'], seasonings: ['oil', 'salt'] }),
  });
  assert.deepEqual(loadSettings(s), { version: 1, configured: true, genres: ['western'], seasonings: ['salt', 'oil'] });
});

test('loadSettings never throws: getItem throws, storage null, storage without getItem', () => {
  assert.deepEqual(loadSettings({ getItem() { throw new Error('denied'); }, setItem() {} }), DEFAULT);
  assert.deepEqual(loadSettings(null), DEFAULT);
  assert.deepEqual(loadSettings(undefined), DEFAULT);
  assert.deepEqual(loadSettings({}), DEFAULT);
});

test('saveSettings: writes sanitized JSON under STORAGE_KEY and returns true', () => {
  const s = fakeStorage();
  const ok = saveSettings(s, { version: 1, configured: true, genres: ['japanese', 'zzz'], seasonings: ['oil', 'salt', 'egg'] });
  assert.equal(ok, true);
  assert.deepEqual(JSON.parse(s.data.get(STORAGE_KEY)), {
    version: 1, configured: true, genres: ['japanese'], seasonings: ['salt', 'oil'],
  });
});

test('saveSettings then loadSettings round-trips', () => {
  const s = fakeStorage();
  const want = { version: 1, configured: true, genres: ['korean', 'chinese'], seasonings: ['salt', 'oil', 'dashi'] };
  assert.equal(saveSettings(s, want), true);
  assert.deepEqual(loadSettings(s), want);
});

test('saveSettings never throws and returns false when storage is unusable', () => {
  const settings = { version: 1, configured: true, genres: [], seasonings: [] };
  assert.equal(saveSettings({ getItem() { return null; }, setItem() { throw new Error('quota'); } }, settings), false);
  assert.equal(saveSettings(null, settings), false);
  assert.equal(saveSettings(undefined, settings), false);
  assert.equal(saveSettings({}, settings), false);
});

test('saveSettings sanitizes garbage input instead of writing it', () => {
  const s = fakeStorage();
  assert.equal(saveSettings(s, 'garbage'), true);
  assert.deepEqual(JSON.parse(s.data.get(STORAGE_KEY)), DEFAULT);
});

test('getLocalStorage: returns the storage, or null when access fails / unsupported', () => {
  const fake = fakeStorage();
  assert.equal(getLocalStorage({ localStorage: fake }), fake);
  assert.equal(getLocalStorage({}), null);
  assert.equal(getLocalStorage(null), null);
  assert.equal(getLocalStorage(undefined), null);
  const throwing = {};
  Object.defineProperty(throwing, 'localStorage', { get() { throw new Error('SecurityError'); } });
  assert.equal(getLocalStorage(throwing), null);
});
