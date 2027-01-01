'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { deepFreeze } = require('../helpers/load.js');
const { ITEMS } = require('../../src/catalog.js');
const { normalizeKey } = require('../../src/segment.js');
const {
  PANTRY_ALIASES, emptyPantry, sanitizePantry, loadPantry, savePantry, resolveName,
  normalizeUnit, parseQuantity, addItem, updateItem, removeItem, formatQuantity, checkNeeds,
} = require('../../pantry/pantry-core.js');

const EMPTY = { version: 1, nextId: 1, items: [] };
const PANTRY_KEY = 'recipe-app:pantry:v1';
const SETTINGS_KEY = 'recipe-app:v1';

function storedItem(id, name, ingredientId = null, quantity = null, unit = null) {
  return { id, name, ingredientId, quantity, unit };
}

function pantryWith(...inputs) {
  return inputs.reduce((pantry, input) => {
    const result = addItem(pantry, input);
    assert.equal(result.ok, true, input.name);
    return result.pantry;
  }, emptyPantry());
}

test('PT-U01 resolves every required Japanese, Korean, English, and Chinese name', () => {
  const examples = {
    egg: ['卵', 'たまご', '玉子', '계란', '달걀', 'egg', 'eggs', 'Egg', '鸡蛋', '蛋'],
    tofu: ['豆腐', '두부', 'tofu'],
    onion: ['玉ねぎ', '양파', 'onion', 'onions', '洋葱'],
    pork: ['돼지고기', 'pork', '猪肉'],
    chicken: ['鶏もも肉', '닭고기', 'chicken', '鸡肉'],
    kimchi: ['김치', 'kimchi', '泡菜'],
    'green-onion': ['대파'],
    tomato: ['토마토', 'tomato', 'tomatoes', '番茄', '西红柿'],
    rice: ['밥', 'rice', '米饭'],
    wakame: ['미역'],
    spaghetti: ['spaghetti'],
    cheese: ['cheese'],
    sausage: ['sausage'],
  };
  for (const [ingredientId, aliases] of Object.entries(examples)) {
    for (const alias of aliases) {
      assert.deepEqual(resolveName(alias), { ingredientId, type: 'ingredient' }, alias);
    }
  }
  assert.deepEqual(resolveName(' 　ＥｇＧ　 '), { ingredientId: 'egg', type: 'ingredient' });
});

test('PT-U02 all pantry and catalog aliases resolve and have unique owners', () => {
  const aliasOwners = new Map();
  assert.deepEqual(Object.keys(PANTRY_ALIASES).sort(), ITEMS.map(({ id }) => id).sort());
  for (const { id, type, label, aliases } of ITEMS) {
    assert.ok(PANTRY_ALIASES[id].length > 0, id);
    for (const alias of [label, ...aliases, ...PANTRY_ALIASES[id]]) {
      const key = normalizeKey(alias.normalize('NFKC').replace(/\s+/gu, ' '));
      assert.ok(key, id);
      assert.equal(aliasOwners.get(key) ?? id, id, `${alias} (${key})`);
      aliasOwners.set(key, id);
      assert.deepEqual(resolveName(alias), { ingredientId: id, type }, alias);
      if (type === 'seasoning') assert.deepEqual(addItem(EMPTY, { name: alias }), { ok: false, code: 'seasoning' }, alias);
    }
  }
  for (const alias of ['塩', 'salt', '소금']) {
    assert.deepEqual(resolveName(alias), { ingredientId: 'salt', type: 'seasoning' });
  }
});

test('PT-U03 uses exact name matches and preserves unknown multilingual names', () => {
  const unknown = ['ほうれん草', 'spinach', '시금치', '菠菜', 'eggshell', '卵玉ねぎ'];
  for (const name of unknown) {
    assert.deepEqual(resolveName(name), { ingredientId: null, type: null }, name);
  }
  assert.deepEqual(resolveName(undefined), { ingredientId: null, type: null });
  assert.deepEqual(pantryWith(...unknown.map((name) => ({ name })), { name: '　Ｂａｂｙ　　Ｓｐｉｎａｃｈ　 ' }).items,
    [...unknown, 'Baby Spinach'].map((name, index) => storedItem(`p${index + 1}`, name)));
});

test('PT-U04 rejects duplicates across aliases, languages, letter cases, widths, and spaces', () => {
  const eggs = deepFreeze(pantryWith({ name: '卵' }));
  for (const name of ['卵', '玉子', 'たまご', 'ﾀﾏｺﾞ', '계란', 'egg', 'Egg', 'ＥＧＧＳ', '鸡蛋']) {
    assert.deepEqual(addItem(eggs, { name }), { ok: false, code: 'duplicate', existingId: 'p1' }, name);
  }
  const unknown = deepFreeze(pantryWith({ name: 'Baby Spinach' }));
  for (const name of ['babyspinach', 'ＢＡＢＹ ＳＰＩＮＡＣＨ', 'Baby　　Spinach']) {
    assert.deepEqual(addItem(unknown, { name }), { ok: false, code: 'duplicate', existingId: 'p1' }, name);
  }
});

test('PT-U05 normalizes all specified unit aliases and preserves free units', () => {
  const cases = [
    ['g', 1, ['g', 'グラム', 'gram', 'grams', '그램', '克']],
    ['g', 1_000, ['kg', 'キロ', 'キログラム', '킬로', '킬로그램', '千克', '公斤', 'kilogram']],
    ['ml', 1, ['ml', 'ミリリットル', 'cc', '밀리리터', '毫升', 'milliliter']],
    ['ml', 1_000, ['l', 'L', 'リットル', '리터', '升', 'liter', 'litre']],
    ['piece', 1, ['個', 'こ', 'ヶ', 'ケ', 'pc', 'pcs', 'piece', 'pieces', '개', '个', '颗']],
  ];
  for (const [unit, factor, aliases] of cases) {
    for (const alias of aliases) assert.deepEqual(normalizeUnit(alias), { unit, factor }, alias);
  }
  assert.deepEqual(normalizeUnit('　ＫＧ　'), { unit: 'g', factor: 1_000 });
  for (const unit of ['本', '枚', 'パック', '袋', '丁', '🍅'.repeat(8)]) {
    assert.deepEqual(normalizeUnit(unit), { unit, factor: 1 }, unit);
  }
  assert.deepEqual(normalizeUnit('　ＢＯＸ　'), { unit: 'box', factor: 1 });
  for (const unit of ['', '　', '🍅'.repeat(9), 'x\u0000', undefined]) {
    assert.equal(normalizeUnit(unit), null, String(unit));
  }
});

test('PT-U06 parses, converts and rounds quantities at the storage boundaries', () => {
  for (const [input, value] of [[1, 1], [1e3, 1_000], [' １．５ ', 1.5], ['1,000', 1_000], ['１，０００', 1_000], ['1000000', 1_000_000]]) {
    assert.equal(parseQuantity(input), value, String(input));
  }
  const invalid = [0, -1, '1e7', '1e3', '1E3', '1e-2', '2e0', Number.NaN, Infinity, '1/2', '約2', '1,00', '1,2,3', '', '　', 'NaN', 'Infinity', true];
  for (const input of invalid) {
    assert.equal(parseQuantity(input), null, String(input));
    if (input === '' || input === '　') continue;
    assert.deepEqual(addItem(EMPTY, { name: '卵', quantity: input, unit: '個' }), { ok: false, code: 'invalid_quantity' }, String(input));
  }
  const conversions = [
    ['１．５', 'kg', 1_500, 'g'], ['1,000', 'g', 1_000, 'g'], [1_000, 'kg', 1_000_000, 'g'],
    [0.001, 'kg', 1, 'g'], [0.5, 'Ｌ', 500, 'ml'], ['1.2345', '本', 1.23, '本'],
    ['6', 'pcs', 6, 'piece'], [1_000_000, '個', 1_000_000, 'piece'],
  ];
  for (const [quantity, unit, value, base] of conversions) {
    const item = storedItem('p1', '卵', 'egg', value, base);
    assert.deepEqual(addItem(EMPTY, { name: '卵', quantity, unit }), {
      ok: true, pantry: { version: 1, nextId: 2, items: [item] }, item,
    });
  }
  for (const [quantity, unit] of [[0.001, 'g'], [1_000.001, 'kg'], [1_000_001, 'g']]) {
    assert.deepEqual(addItem(EMPTY, { name: '卵', quantity, unit }), { ok: false, code: 'invalid_quantity' });
  }
  assert.deepEqual(pantryWith({ name: '卵', quantity: ' ', unit: '　' }).items, [storedItem('p1', '卵', 'egg')]);
});

test('PT-U07 returns the first applicable validation code', () => {
  const full = deepFreeze(pantryWith({ name: '卵' }, ...Array.from({ length: 99 }, (_, index) => ({ name: `食材 ${index}` }))));
  const cases = [
    [{ name: '　', quantity: 1 }, 'empty_name'],
    [{ name: `x\u0000${'食'.repeat(40)}`, quantity: 1 }, 'invalid_name'],
    [{ name: '🍅'.repeat(41), quantity: 1 }, 'name_too_long'],
    [{ name: '塩', quantity: '', unit: '個'.repeat(9) }, 'quantity_required'],
    [{ name: '塩', quantity: 0, unit: '' }, 'unit_required'],
    [{ name: '塩', quantity: 0, unit: '個'.repeat(9) }, 'invalid_unit'],
    [{ name: '塩', quantity: 1, unit: '個\u0000' }, 'invalid_unit'],
    [{ name: '塩', quantity: 0, unit: '個' }, 'invalid_quantity'],
    [{ name: '塩' }, 'seasoning'],
    [{ name: '卵', quantity: 0, unit: '個' }, 'invalid_quantity'],
    [{ name: '卵' }, 'duplicate', 'p1'],
    [{ name: '新しい食材' }, 'limit'],
  ];
  for (const [input, code, existingId] of cases) {
    const expected = existingId ? { ok: false, code, existingId } : { ok: false, code };
    assert.deepEqual(addItem(full, input), expected, code);
  }
  const maxName = '🍅'.repeat(40);
  assert.equal(addItem(EMPTY, { name: maxName }).item.name, maxName);
  assert.equal(full.items.length, 100);
  assert.equal(full.items.at(-1).id, 'p100');
  assert.equal(updateItem(full, 'p100', { name: '別の食材' }).ok, true);
});

test('PT-U08 creates, updates and removes items without recycling IDs or changing inputs', () => {
  const initial = deepFreeze(emptyPantry());
  const entry = deepFreeze({ name: 'Ｅｇｇ', quantity: '6', unit: '個' });
  const first = addItem(initial, entry);
  assert.deepEqual(first, {
    ok: true,
    pantry: { version: 1, nextId: 2, items: [storedItem('p1', 'Egg', 'egg', 6, 'piece')] },
    item: storedItem('p1', 'Egg', 'egg', 6, 'piece'),
  });
  const second = deepFreeze(addItem(deepFreeze(first.pantry), { name: '豆腐' }).pantry);
  const changed = updateItem(second, 'p1', deepFreeze({ name: '계란', quantity: 8, unit: 'piece' }));
  const item = storedItem('p1', '계란', 'egg', 8, 'piece');
  assert.deepEqual(changed, {
    ok: true, pantry: { version: 1, nextId: 3, items: [item, storedItem('p2', '豆腐', 'tofu')] }, item,
  });
  assert.deepEqual(updateItem(second, 'p1', { name: '두부' }), { ok: false, code: 'duplicate', existingId: 'p2' });
  assert.deepEqual(updateItem(second, 'p9', { name: '卵' }), { ok: false, code: 'not_found' });
  assert.deepEqual(updateItem(second, 'p1', { name: '　' }), { ok: false, code: 'empty_name' });
  const removed = removeItem(deepFreeze(changed.pantry), 'p1');
  assert.deepEqual(removed, { version: 1, nextId: 3, items: [storedItem('p2', '豆腐', 'tofu')] });
  assert.deepEqual(removeItem(removed, 'p9'), removed);
  assert.notEqual(removeItem(removed, 'p9'), removed);
  assert.equal(addItem(removed, { name: '卵' }).item.id, 'p3');
  assert.deepEqual(initial, EMPTY);
  assert.notEqual(initial.items, emptyPantry().items);
  assert.notEqual(resolveName('卵'), resolveName('卵'));
  assert.notEqual(normalizeUnit('kg'), normalizeUnit('kg'));
  assert.notEqual(changed.pantry.items, second.items);
  assert.notEqual(changed.pantry.items[1], second.items[1]);
});

test('PT-U09 sanitizes invalid shapes, malformed items and duplicate keys', () => {
  for (const raw of [undefined, null, [], {}, 1, 'pantry', { version: '1', items: [] }, { version: 2, items: [] }, { version: 1, items: {} }]) {
    assert.deepEqual(sanitizePantry(raw), EMPTY);
  }
  const egg = storedItem('p8', '卵', 'egg', 6, 'piece');
  const spinach = storedItem('p3', 'Baby Spinach');
  const freeName = storedItem('p92', '塩');
  assert.deepEqual(sanitizePantry({ version: 2, nextId: 9, items: [egg] }), EMPTY);
  const raw = deepFreeze({
    version: 1, nextId: 1, items: [
      null, 42, [], {}, { ...egg, extra: true }, spinach, storedItem('p90', '계란', 'egg'), storedItem('p91', 'ＢＡＢＹＳＰＩＮＡＣＨ'),
      storedItem('p3', '玉ねぎ', 'onion'), storedItem('other', '豆腐', 'tofu'), storedItem('p0', '豆腐', 'tofu'),
      storedItem('p01', '豆腐', 'tofu'), storedItem('p4\n', '豆腐', 'tofu'),
      freeName, storedItem('p93', '豆腐', 'egg'), storedItem('p94', '魚', 'fish'),
      storedItem('p95', '', null), storedItem('p96', 'x\u0000'), storedItem('p97', '🍅'.repeat(41)),
      storedItem('p98', '豆腐', 'tofu', 3), storedItem('p99', '豆腐', 'tofu', null, 'piece'),
      storedItem('p100', '豆腐', 'tofu', 0, 'piece'), storedItem('p101', '豆腐', 'tofu', 1_000_001, 'g'),
      storedItem('p102', '豆腐', 'tofu', Number.NaN, 'g'), storedItem('p103', '豆腐', 'tofu', '2', 'piece'),
      storedItem('p104', '豆腐', 'tofu', 1, '🍅'.repeat(9)), storedItem('p105', '豆腐', 'tofu', 1, '本\u0000'),
    ],
  });
  const sanitized = sanitizePantry(raw);
  assert.deepEqual(sanitized, { version: 1, nextId: 93, items: [egg, spinach, freeName] });
  assert.notEqual(sanitized.items, raw.items);
  assert.notEqual(sanitized.items[0], egg);
  assert.deepEqual(sanitizePantry({ ...raw, nextId: 120 }), { ...sanitized, nextId: 120 });
  assert.deepEqual(sanitizePantry({ ...raw, nextId: 8.5 }), sanitized);
});

test('PT-U10 keeps the first 100 valid distinct items when sanitizing', () => {
  const items = Array.from({ length: 102 }, (_, index) => storedItem(`p${index + 1}`, `食材 ${index}`));
  const raw = deepFreeze({ version: 1, nextId: 0, items: [null, ...items] });
  assert.deepEqual(sanitizePantry(raw), { version: 1, nextId: 101, items: items.slice(0, 100) });
});

test('PT-U11 sanitizes unsafe IDs and keeps the exhausted sequence from recycling IDs', () => {
  const last = Number.MAX_SAFE_INTEGER - 1;
  const unsafe = { version: 1, nextId: Number.MAX_SAFE_INTEGER + 1, items: [
    storedItem(`p${Number.MAX_SAFE_INTEGER}`, '卵', 'egg'),
    storedItem(`p${Number.MAX_SAFE_INTEGER + 1}`, '豆腐', 'tofu'),
  ] };
  assert.deepEqual(sanitizePantry(unsafe), EMPTY);

  const item = storedItem(`p${last}`, '卵', 'egg');
  const exhausted = deepFreeze(sanitizePantry({ version: 1, nextId: 1, items: [item] }));
  assert.deepEqual(exhausted, { version: 1, nextId: Number.MAX_SAFE_INTEGER, items: [item] });
  assert.equal(updateItem(exhausted, item.id, { name: '玉子' }).ok, true);
  const removed = removeItem(exhausted, item.id);
  assert.deepEqual(removed, { version: 1, nextId: Number.MAX_SAFE_INTEGER, items: [] });
  assert.deepEqual(addItem(removed, { name: '豆腐' }), { ok: false, code: 'limit' });
});

test('PT-U12 persists sanitized JSON only under the pantry key', () => {
  const originalSettings = JSON.stringify({ version: 1, configured: true, genres: ['korean'], seasonings: ['salt'] });
  const data = new Map([[SETTINGS_KEY, originalSettings]]);
  const reads = [];
  const storage = {
    getItem(key) { reads.push(key); return data.get(key) ?? null; },
    setItem(key, value) { data.set(key, value); },
  };
  assert.deepEqual(loadPantry(storage), EMPTY);
  const pantry = deepFreeze(pantryWith({ name: 'Egg', quantity: 6, unit: '個' }, { name: '菠菜' }));
  assert.equal(savePantry(storage, { ...pantry, items: [...pantry.items, null] }), true);
  assert.deepEqual(JSON.parse(data.get(PANTRY_KEY)), pantry);
  const restored = loadPantry(storage);
  assert.deepEqual(restored, pantry);
  assert.notEqual(restored.items, pantry.items);
  data.set(PANTRY_KEY, JSON.stringify({ ...pantry, nextId: 1, items: [...pantry.items, null] }));
  assert.deepEqual(loadPantry(storage), pantry);
  assert.equal(data.get(SETTINGS_KEY), originalSettings);
  assert.deepEqual([...data.keys()], [SETTINGS_KEY, PANTRY_KEY]);
  assert.deepEqual(reads, [PANTRY_KEY, PANTRY_KEY, PANTRY_KEY]);
});

test('PT-U13 unavailable storage and bad JSON keep their errors inside the storage API', () => {
  for (const value of ['{bad', '', 'null', '[]', '{"version":2,"nextId":1,"items":[]}']) {
    assert.deepEqual(loadPantry({ getItem: () => value }), EMPTY, value);
  }
  const unavailable = {
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('quota'); },
  };
  for (const storage of [null, undefined, {}, unavailable]) {
    assert.deepEqual(loadPantry(storage), EMPTY);
    assert.equal(savePantry(storage, EMPTY), false);
  }
});

test('PT-U14 formats canonical and free units and an unspecified quantity', () => {
  const cases = [
    [1_500, 'g', '1.5 kg'], [1_000, 'g', '1 kg'], [500, 'g', '500 g'],
    [1_250, 'ml', '1.25 L'], [1_000, 'ml', '1 L'], [500, 'ml', '500 ml'],
    [6, 'piece', '6個'], [2, '本', '2本'], [2.5, 'パック', '2.5パック'], [null, null, '量は未設定'],
  ];
  for (const [quantity, unit, expected] of cases) {
    assert.equal(formatQuantity(storedItem('p1', '魚', null, quantity, unit)), expected);
  }
});

test('PT-U15 aggregates equivalent needs in first occurrence order before comparing stock', () => {
  const pantry = deepFreeze(pantryWith(
    { name: 'トマト', quantity: 0.5, unit: 'kg' }, { name: '卵', quantity: 6, unit: '個' },
    { name: '豆腐' }, { name: 'Leek', quantity: 2, unit: '本' }, { name: 'チーズ', quantity: 0.01, unit: 'g' },
  ));
  const needs = deepFreeze([
    { name: 'tomato', quantity: '0.4', unit: 'kg' }, { name: 'onions', quantity: 1, unit: 'piece' },
    { name: { ingredientId: 'egg' }, quantity: 6, unit: 'pcs' }, { name: '番茄', quantity: 150, unit: 'g' },
    { name: '계란', quantity: 100, unit: 'g' }, { name: '두부', quantity: 1, unit: '個' },
    { name: 'ＬＥＥＫ', quantity: 1.11, unit: '本' }, { name: 'leek', quantity: 0.9, unit: '本' },
    { name: 'leek', quantity: 1, unit: '袋' }, { name: 'tofu' }, { name: '菠菜' },
    { name: 'cheese', quantity: 0.004, unit: 'g' }, { name: '치즈', quantity: 0.004, unit: 'g' },
  ]);
  assert.deepEqual(checkNeeds(pantry, needs), [
    { key: 'i:tomato', status: 'short', need: 550, have: 500, shortBy: 50 },
    { key: 'i:onion', status: 'missing', need: 1, have: null, shortBy: null },
    { key: 'i:egg', status: 'ok', need: 6, have: 6, shortBy: null },
    { key: 'i:egg', status: 'unknown', need: 100, have: null, shortBy: null },
    { key: 'i:tofu', status: 'unknown', need: 1, have: null, shortBy: null },
    { key: 'n:leek', status: 'short', need: 2.01, have: 2, shortBy: 0.01 },
    { key: 'n:leek', status: 'unknown', need: 1, have: null, shortBy: null },
    { key: 'i:tofu', status: 'ok', need: null, have: null, shortBy: null },
    { key: 'n:菠菜', status: 'missing', need: null, have: null, shortBy: null },
    { key: 'i:cheese', status: 'ok', need: 0.01, have: 0.01, shortBy: null },
  ]);
  assert.deepEqual(checkNeeds(pantry, []), []);
  assert.notEqual(checkNeeds(pantry, []), checkNeeds(pantry, []));
  assert.deepEqual(checkNeeds(pantry, [
    { name: 'egg', quantity: '1/2', unit: 'piece' },
    { ingredientId: 'tomato', quantity: 1000.001, unit: 'kg' },
    { name: 'cheese', quantity: 0.004, unit: 'g' },
  ]), [
    { key: 'i:egg', status: 'unknown', need: null, have: null, shortBy: null },
    { key: 'i:tomato', status: 'unknown', need: null, have: null, shortBy: null },
    { key: 'i:cheese', status: 'unknown', need: null, have: null, shortBy: null },
  ]);
});

test('PT-U16 preserves stored ingredient IDs, quantities, and units when loading and saving', () => {
  const pantry = {
    version: 1, nextId: 5, items: [
      storedItem('p1', '卵'),
      storedItem('p2', 'Spinach', 'egg'),
      storedItem('p3', '水菜', null, 2, '升'),
      storedItem('p4', 'Baby Spinach', null, 0.001, '🍅'.repeat(8)),
    ],
  };
  const raw = { ...pantry, items: [...pantry.items.slice(0, 3), { ...pantry.items[3], name: '　Ｂａｂｙ　　Ｓｐｉｎａｃｈ　' }] };
  let value = JSON.stringify(raw);
  const storage = {
    getItem: () => value,
    setItem: (_key, saved) => { value = saved; },
  };
  const loaded = loadPantry(storage);
  assert.deepEqual(loaded, pantry);
  assert.equal(savePantry(storage, loaded), true);
  assert.deepEqual(JSON.parse(value), pantry);
  assert.deepEqual(loadPantry(storage), pantry);
});

test('PT-U17 rejects invalid stored ingredient IDs, quantity and unit pairs, and names', () => {
  const item = storedItem('p1', '豆腐', 'tofu', 2, '丁');
  const changes = [
    { ingredientId: 'salt' }, { ingredientId: 'nope' }, { ingredientId: 5 },
    { quantity: -1 }, { quantity: null }, { quantity: Number.NaN }, { quantity: Infinity }, { quantity: 1_000_001 },
    { unit: null }, { unit: 5 }, { unit: '　' }, { unit: '🍅'.repeat(9) }, { unit: '丁\u0000' },
    { name: '' }, { name: '　' }, { name: '㍻'.repeat(21) }, { name: '豆\t腐' },
  ];
  for (const change of changes) {
    assert.deepEqual(sanitizePantry({ version: 1, items: [{ ...item, ...change }] }), EMPTY, Object.entries(change).join('='));
  }
});
