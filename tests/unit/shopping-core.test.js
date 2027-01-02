'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { deepFreeze } = require('../helpers/load.js');
const {
  SHOPPING_STORAGE_KEY, emptyShoppingList, sanitizeShoppingList, loadShoppingList, saveShoppingList,
  addShoppingItem, updateShoppingItem, toggleShoppingItem, removeShoppingItem, clearBoughtItems,
  mergePlanRows, memoText, counts,
} = require('../../shopping/shopping-core.js');

const item = (serial, name, fields) => ({
  id: `s${serial}`, name, ingredientId: null, quantity: null, unit: null, checked: false, ...fields,
});
const from = (items, nextId = 1) => ({ version: 1, nextId, items });
const fullList = () => from(Array.from({ length: 100 }, (_, i) => item(i + 1, `食材${i}`)), 101);
const planRow = (name, reason = 'missing', quantity = null, unit = null, ingredientId = null) =>
  ({ name, reason, quantity, unit, ingredientId });

test('sanitize accepts JSON and keeps only valid, unique items with a monotonic nextId', () => {
  for (const raw of [null, [], 'x', '{', 'null', {}, Object.prototype, { version: 2 }, { version: 1, items: 'x' }]) {
    assert.deepEqual(sanitizeShoppingList(raw), emptyShoppingList());
  }
  const invalid = [
    { id: 's0' }, { id: 'sx' }, { id: 's07' }, { id: 's1' },
    { name: '' }, { name: 'あ'.repeat(41) }, { name: 'あ\tい' },
    { quantity: 4 }, { unit: 'g' }, { quantity: 4, unit: '長'.repeat(9) },
    ...[NaN, Infinity, 0, -2, 1_000_001, '4'].map((quantity) => ({ quantity, unit: 'g' })),
    { ingredientId: 'unknown' }, { checked: 'yes' }, { name: 'MIXED NAME' },
    { name: '別名', ingredientId: 'soy-sauce' },
  ].map((fields, i) => item(i + 62, `項目${i}`, fields));
  const good = [
    item(1, 'Mixed Name'), item(5, '__proto__'), item(7, 'constructor', { checked: true }),
    item(12, 'しょうゆ', { ingredientId: 'soy-sauce', quantity: 10, unit: 'ml' }),
  ];
  const raw = from([{ ...good[0], name: '  Ｍｉｘｅｄ　　Name ' }, ...good.slice(1), ...invalid], 3);
  assert.deepEqual(sanitizeShoppingList(deepFreeze(raw)), from(good, 13));
  assert.deepEqual(sanitizeShoppingList(JSON.stringify({ ...raw, nextId: 51 })), from(good, 51));
  assert.deepEqual(sanitizeShoppingList('{"__proto__":{"version":1,"items":[]}}'), emptyShoppingList());
  assert.deepEqual(sanitizeShoppingList(from([...fullList().items, item(200, 'あふれたもの')])), fullList());
});

test('storage uses the specified key, sanitizes writes and handles unavailable storage', () => {
  let raw;
  const storage = {
    getItem(key) { assert.equal(key, 'recipe-app:shopping:v1'); return raw; },
    setItem(key, value) { assert.equal(key, SHOPPING_STORAGE_KEY); raw = value; },
  };
  assert.deepEqual(loadShoppingList(storage), emptyShoppingList());
  assert.equal(saveShoppingList(storage, from([item(0, '無効'), item(8, 'しいたけ')], 3)), true);
  assert.deepEqual(JSON.parse(raw), from([item(8, 'しいたけ')], 9));
  assert.deepEqual(loadShoppingList(storage), JSON.parse(raw));
  const unavailable = {
    getItem() { throw new Error('unavailable'); },
    setItem() { throw new Error('unavailable'); },
  };
  assert.deepEqual(loadShoppingList(unavailable), emptyShoppingList());
  assert.equal(saveShoppingList(unavailable, emptyShoppingList()), false);
  assert.equal(saveShoppingList(null, emptyShoppingList()), false);
});

test('add and update validate every field and keep checked state, ids and caller data', () => {
  const original = deepFreeze(from([item(1, '卵', {
    ingredientId: 'egg', checked: true, quantity: 4, unit: 'piece',
  }), item(2, 'しいたけ')], 3));
  const invalid = [
    [{ name: '　' }, 'empty_name'],
    [{ name: 'a\u0000' }, 'invalid_name'],
    [{ name: 'あ'.repeat(41) }, 'name_too_long'],
    [{ unit: 'ml' }, 'quantity_required'],
    [{ quantity: 1 }, 'unit_required'],
    [{ quantity: 4, unit: '長'.repeat(9) }, 'invalid_unit'],
    ...['0', '-1', '1,00', '1000001', NaN, Infinity].map((quantity) =>
      [{ quantity, unit: 'ml' }, 'invalid_quantity']),
    [{ quantity: '1000.1', unit: 'kg' }, 'invalid_quantity'],
  ];
  for (const [fields, code] of invalid) {
    const input = deepFreeze({ name: '卵', ...fields });
    assert.deepEqual(addShoppingItem(original, input), { ok: false, code });
    assert.deepEqual(updateShoppingItem(original, 's1', input), { ok: false, code });
  }
  assert.deepEqual(addShoppingItem(original, { name: 'egg' }), { ok: false, code: 'duplicate', existingId: 's1' });
  assert.deepEqual(updateShoppingItem(original, 's1', { name: 'しいたけ' }), { ok: false, code: 'duplicate', existingId: 's2' });
  assert.deepEqual(addShoppingItem(fullList(), { name: '卵' }), { ok: false, code: 'limit' });
  assert.deepEqual(updateShoppingItem(original, 's3', null), { ok: false, code: 'not_found' });
  const added = addShoppingItem(original, deepFreeze({ name: ' しょうゆ ', quantity: '１．２５', unit: 'kg' }));
  assert.deepEqual(added.item, item(3, 'しょうゆ', { ingredientId: 'soy-sauce', quantity: 1250, unit: 'g' }));
  assert.deepEqual(added.list, from([...original.items, added.item], 4));
  assert.equal(addShoppingItem(original, { name: '牛乳', quantity: '1.001', unit: 'L' }).item.quantity, 1001);
  assert.equal(addShoppingItem(original, { name: '牛乳', quantity: '0.0000001', unit: 'ml' }).item.quantity, 0.0000001);
  const updated = updateShoppingItem(original, 's1', deepFreeze({ name: 'egg', quantity: 2, unit: '個' }));
  assert.deepEqual(updated.item, item(1, 'egg', { ingredientId: 'egg', quantity: 2, unit: 'piece', checked: true }));
  assert.deepEqual(updated.list, from([updated.item, original.items[1]], 3));
  assert.equal(original.items[0].quantity, 4);
  assert.equal(updateShoppingItem(fullList(), 's1', { name: '新しい名前' }).ok, true);
});

test('toggle, remove and clear preserve unchecked entries and never reuse an id', () => {
  const a = item(1, '水');
  const b = item(3, 'しいたけ', { checked: true });
  const list = deepFreeze(from([a, b], 8));
  assert.deepEqual(toggleShoppingItem(list, 's1'), from([{ ...a, checked: true }, b], 8));
  assert.deepEqual(toggleShoppingItem(list, 's3'), from([a, { ...b, checked: false }], 8));
  assert.deepEqual(toggleShoppingItem(list, 's2'), list);
  assert.deepEqual(removeShoppingItem(list, 's2'), list);
  assert.deepEqual(removeShoppingItem(list, 's1'), from([b], 8));
  assert.deepEqual(clearBoughtItems(list), from([a], 8));
  assert.equal(addShoppingItem(clearBoughtItems(list), { name: '大根' }).item.id, 's8');
});

test('merge reports each skipped plan row in order and preserves existing quantities and flags', () => {
  const before = deepFreeze(from([
    item(1, 'しいたけ', { checked: true }), item(2, '牛乳', { quantity: 500, unit: 'ml' }),
  ], 3));
  const rows = deepFreeze([
    planRow('卵', 'missing', 4, 'piece', 'egg'), planRow('しょうゆ'), planRow('玉ねぎ', 'check'),
    planRow('牛乳', 'short', 200, 'ml'), planRow('卵', 'short', 2, 'piece'), planRow(''),
  ]);
  const result = mergePlanRows(before, rows);
  assert.deepEqual(result.added, ['卵', 'しょうゆ']);
  assert.deepEqual(result.skipped, [
    { name: '玉ねぎ', reason: 'check' }, { name: '牛乳', reason: 'already' },
    { name: '卵', reason: 'already' }, { name: '', reason: 'invalid' },
  ]);
  assert.deepEqual(result.list, from([
    ...before.items, item(3, '卵', { ingredientId: 'egg', quantity: 4, unit: 'piece' }),
    item(4, 'しょうゆ', { ingredientId: 'soy-sauce' }),
  ], 5));
  const bought = mergePlanRows(before, [planRow('しいたけ', 'missing', 3, 'piece')]);
  assert.deepEqual(bought, { list: before, added: [], skipped: [{ name: 'しいたけ', reason: 'already_bought' }] });
  assert.deepEqual(mergePlanRows(fullList(), [planRow('卵'), planRow('食材0')]).skipped, [
    { name: '卵', reason: 'limit' }, { name: '食材0', reason: 'already' },
  ]);
});

test('merge takes a known plan id and valid quantity pair as supplied, and rejects invalid pairs', () => {
  const { list, added, skipped } = mergePlanRows(null, [
    planRow('たまご', 'short', 1.2345, 'kg', 'egg'),
    planRow('別の名前', 'missing', null, null, 'egg'),
    planRow('しょうゆ', 'missing', null, null, '__proto__'),
    planRow('玉ねぎ', 'missing', 2), planRow('牛乳', 'missing', null, 'ml'),
    planRow('大豆', 'missing', 0, 'g'), planRow('豆腐', 'missing', 2, '\u0000'),
  ]);
  assert.deepEqual(added, ['たまご', 'しょうゆ']);
  assert.deepEqual(list, from([
    item(1, 'たまご', { ingredientId: 'egg', quantity: 1.2345, unit: 'kg' }),
    item(2, 'しょうゆ', { ingredientId: 'soy-sauce' }),
  ], 3));
  assert.deepEqual(sanitizeShoppingList(list), list);
  assert.deepEqual(skipped, [
    { name: '別の名前', reason: 'already' },
    ...['玉ねぎ', '牛乳', '大豆', '豆腐'].map((name) => ({ name, reason: 'invalid' })),
  ]);
});

test('memo and counts distinguish bought, quantified and unquantified entries', () => {
  const list = from([
    item(1, 'しいたけ'),
    item(2, '卵', { ingredientId: 'egg', checked: true, quantity: 2, unit: 'piece' }),
    item(3, '牛乳', { quantity: 1500, unit: 'ml' }),
  ], 4);
  assert.equal(memoText(list), 'しいたけ\n牛乳　1.5 L');
  assert.deepEqual(counts(list), { total: 3, bought: 1 });
  assert.equal(memoText(from([list.items[1]])), '');
  assert.equal(memoText(emptyShoppingList()), '');
});

test('public operations tolerate malformed and prototype-like values', () => {
  for (const raw of [null, 10, '__proto__', 'constructor', Object.create(null), 'x'.repeat(250_000)]) {
    assert.doesNotThrow(() => {
      emptyShoppingList();
      sanitizeShoppingList(raw);
      addShoppingItem(raw, raw);
      addShoppingItem(raw, { name: raw, quantity: raw, unit: raw });
      updateShoppingItem(raw, raw, raw);
      toggleShoppingItem(raw, raw);
      removeShoppingItem(raw, raw);
      clearBoughtItems(raw);
      mergePlanRows(raw, raw);
      mergePlanRows(raw, [raw, { name: raw, reason: 'missing' }]);
      memoText(raw);
      counts(raw);
      loadShoppingList(raw);
      saveShoppingList(raw, raw);
    });
  }
  const list = addShoppingItem(null, { name: '__proto__' }).list;
  assert.equal(addShoppingItem(list, { name: 'constructor' }).ok, true);
  assert.deepEqual(addShoppingItem(list, { name: '__PROTO__' }), { ok: false, code: 'duplicate', existingId: 's1' });
});
