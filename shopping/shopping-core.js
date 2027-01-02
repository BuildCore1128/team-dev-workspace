(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../src/catalog.js'), require('../pantry/pantry-core.js'));
  } else {
    root.ShoppingCore = factory(root.RecipeApp, root.RecipeApp);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (catalog, pantryCore) {
  'use strict';

  const TEXT = Object.freeze({
    memoLine: (name, amount) => `${name}　${amount}`,
  });
  const { resolveName, normalizeUnit, parseQuantity, formatQuantity } = pantryCore;
  const SHOPPING_STORAGE_KEY = 'recipe-app:shopping:v1';
  const ITEM_LIMIT = 100;
  const ingredientIds = new Set(catalog.ITEMS.map(({ id }) => id));
  const control = /\p{Cc}/u;

  function emptyShoppingList() {
    return { version: 1, nextId: 1, items: [] };
  }

  function normalizeName(name) {
    return typeof name === 'string' ? name.normalize('NFKC').trim().replace(/\s+/g, ' ') : '';
  }

  function nameError(raw, name) {
    if (!name) return 'empty_name';
    if (control.test(raw)) return 'invalid_name';
    if ([...name].length > 40) return 'name_too_long';
    return null;
  }

  function itemKey({ name, ingredientId }) {
    return ingredientId ? `i:${ingredientId}` : `n:${name.toLowerCase().replace(/\s/g, '')}`;
  }

  function validPair(quantity, unit) {
    return (quantity === null && unit === null) ||
      (typeof quantity === 'number' && parseQuantity(quantity) !== null &&
        typeof unit === 'string' && [...unit].length <= 8 && normalizeUnit(unit) !== null);
  }

  function sanitizeShoppingList(raw) {
    try {
      if (typeof raw === 'string') raw = JSON.parse(raw);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.version !== 1 || !Array.isArray(raw.items)) {
        return emptyShoppingList();
      }
      const list = emptyShoppingList();
      const ids = new Set();
      const keys = new Set();
      for (const stored of raw.items) {
        if (!stored || typeof stored !== 'object' || Array.isArray(stored)) continue;
        const { id, ingredientId, quantity, unit, checked } = stored;
        if (typeof id !== 'string' || ids.has(id)) continue;
        const serial = Number(id.slice(1));
        if (!Number.isSafeInteger(serial) || serial < 1 || serial >= Number.MAX_SAFE_INTEGER || id !== `s${serial}`) continue;
        const name = normalizeName(stored.name);
        if (nameError(stored.name, name) || (ingredientId !== null && !ingredientIds.has(ingredientId))) continue;
        if (typeof checked !== 'boolean' || !validPair(quantity, unit)) continue;
        const item = { id, name, ingredientId, quantity, unit, checked };
        const key = itemKey(item);
        if (keys.has(key)) continue;
        ids.add(id);
        keys.add(key);
        list.items.push(item);
        list.nextId = Math.max(list.nextId, serial + 1);
        if (list.items.length === ITEM_LIMIT) break;
      }
      if (Number.isSafeInteger(raw.nextId)) list.nextId = Math.max(list.nextId, raw.nextId);
      return list;
    } catch {
      return emptyShoppingList();
    }
  }

  function loadShoppingList(storage) {
    try {
      const raw = storage?.getItem(SHOPPING_STORAGE_KEY);
      return typeof raw === 'string' ? sanitizeShoppingList(raw) : emptyShoppingList();
    } catch {
      return emptyShoppingList();
    }
  }

  function saveShoppingList(storage, list) {
    try {
      storage.setItem(SHOPPING_STORAGE_KEY, JSON.stringify(sanitizeShoppingList(list)));
      return true;
    } catch {
      return false;
    }
  }

  function supplied(value) {
    return value != null && (typeof value !== 'string' || value.trim() !== '');
  }

  function validateInput({ name: rawName, quantity, unit }) {
    const name = normalizeName(rawName);
    const code = nameError(rawName, name);
    if (code) return { ok: false, code };
    const hasQuantity = supplied(quantity);
    const hasUnit = supplied(unit);
    if (hasUnit && !hasQuantity) return { ok: false, code: 'quantity_required' };
    if (hasQuantity && !hasUnit) return { ok: false, code: 'unit_required' };
    let amount = null;
    let baseUnit = null;
    if (hasUnit) {
      const normalized = normalizeUnit(unit);
      if (!normalized) return { ok: false, code: 'invalid_unit' };
      const parsed = parseQuantity(quantity);
      if (parsed === null) return { ok: false, code: 'invalid_quantity' };
      // Shift the decimal point without introducing errors such as 1.001 × 1000.
      const [mantissa, exponent = '0'] = String(parsed).split('e');
      amount = parseQuantity(Number(`${mantissa}e${Number(exponent) + Math.log10(normalized.factor)}`));
      if (amount === null) return { ok: false, code: 'invalid_quantity' };
      baseUnit = normalized.unit;
    }
    return { ok: true, item: { name, ingredientId: resolveName(name).ingredientId, quantity: amount, unit: baseUnit } };
  }

  function atLimit(list) {
    return list.items.length >= ITEM_LIMIT || list.nextId >= Number.MAX_SAFE_INTEGER;
  }

  function appendItem(list, values) {
    const item = { id: `s${list.nextId}`, ...values, checked: false };
    list.nextId += 1;
    list.items.push(item);
    return item;
  }

  function writeItem(list, input, index) {
    const validated = validateInput(input ?? {});
    if (!validated.ok) return validated;
    const key = itemKey(validated.item);
    const existing = list.items.find((item, position) => position !== index && itemKey(item) === key);
    if (existing) return { ok: false, code: 'duplicate', existingId: existing.id };
    if (index < 0) {
      if (atLimit(list)) return { ok: false, code: 'limit' };
      return { ok: true, list, item: appendItem(list, validated.item) };
    }
    const item = { ...list.items[index], ...validated.item };
    list.items[index] = item;
    return { ok: true, list, item };
  }

  function addShoppingItem(list, input) {
    return writeItem(sanitizeShoppingList(list), input, -1);
  }

  function updateShoppingItem(list, id, input) {
    const current = sanitizeShoppingList(list);
    const index = current.items.findIndex((item) => item.id === id);
    return index < 0 ? { ok: false, code: 'not_found' } : writeItem(current, input, index);
  }

  function toggleShoppingItem(list, id) {
    const current = sanitizeShoppingList(list);
    const item = current.items.find((item) => item.id === id);
    if (item) item.checked = !item.checked;
    return current;
  }

  function removeShoppingItem(list, id) {
    const current = sanitizeShoppingList(list);
    current.items = current.items.filter((item) => item.id !== id);
    return current;
  }

  function clearBoughtItems(list) {
    const current = sanitizeShoppingList(list);
    current.items = current.items.filter((item) => !item.checked);
    return current;
  }

  function mergePlanRows(list, rows) {
    const current = sanitizeShoppingList(list);
    const added = [];
    const skipped = [];
    const itemsByKey = new Map(current.items.map((item) => [itemKey(item), item]));
    for (const row of Array.isArray(rows) ? rows : []) {
      const { name: rawName, quantity, unit, reason, ingredientId } = row ?? {};
      const label = typeof rawName === 'string' ? rawName : '';
      if (reason !== 'missing' && reason !== 'short') {
        skipped.push({ name: label, reason: 'check' });
        continue;
      }
      const name = normalizeName(rawName);
      if (nameError(rawName, name) || !validPair(quantity, unit)) {
        skipped.push({ name: label, reason: 'invalid' });
        continue;
      }
      const values = { name, ingredientId: ingredientIds.has(ingredientId) ? ingredientId : resolveName(name).ingredientId, quantity, unit };
      const key = itemKey(values);
      const existing = itemsByKey.get(key);
      if (existing) {
        skipped.push({ name: label, reason: existing.checked ? 'already_bought' : 'already' });
      } else if (atLimit(current)) {
        skipped.push({ name: label, reason: 'limit' });
      } else {
        itemsByKey.set(key, appendItem(current, values));
        added.push(name);
      }
    }
    return { list: current, added, skipped };
  }

  function memoText(list) {
    return sanitizeShoppingList(list).items.filter((item) => !item.checked).map((item) =>
      item.quantity === null ? item.name : TEXT.memoLine(item.name, formatQuantity(item))).join('\n');
  }

  function counts(list) {
    const { items } = sanitizeShoppingList(list);
    return { total: items.length, bought: items.filter((item) => item.checked).length };
  }

  return {
    SHOPPING_STORAGE_KEY, emptyShoppingList, sanitizeShoppingList, loadShoppingList, saveShoppingList,
    addShoppingItem, updateShoppingItem, toggleShoppingItem, removeShoppingItem, clearBoughtItems,
    mergePlanRows, memoText, counts,
  };
}));
