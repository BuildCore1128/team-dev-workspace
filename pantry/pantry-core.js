(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../src/catalog.js'), require('../src/segment.js'));
  } else {
    root.RecipeApp = Object.assign(root.RecipeApp || {}, factory(root.RecipeApp, root.RecipeApp));
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (catalog, segment) {
  'use strict';

  const VERSION = 1;
  const PANTRY_STORAGE_KEY = 'recipe-app:pantry:v1';
  const ITEM_LIMIT = 100;
  const MAX_QUANTITY = 1_000_000;
  const CONTROL = /\p{Cc}/u;
  const DECIMAL = /^\+?(?:(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]*)?|\.[0-9]+)$/;

  const PANTRY_ALIASES = Object.freeze({
    egg: ['계란', '달걀', 'egg', 'eggs', '鸡蛋', '雞蛋', '蛋'],
    rice: ['밥', 'rice', 'cooked rice', '米饭', '米飯'],
    onion: ['양파', 'onion', 'onions', '洋葱', '洋蔥'],
    pork: ['돼지고기', 'pork', '猪肉', '豬肉'],
    chicken: ['닭고기', 'chicken', '鸡肉', '雞肉'],
    kimchi: ['김치', 'kimchi', '泡菜', '韩国泡菜', '韓國泡菜'],
    'green-onion': ['대파', 'green onion', 'green onions', 'scallion', 'scallions', '葱', '蔥', '大葱', '大蔥', '青葱', '青蔥'],
    tomato: ['토마토', 'tomato', 'tomatoes', '番茄', '西红柿', '西紅柿'],
    tofu: ['두부', 'tofu'],
    wakame: ['미역', 'wakame', '裙带菜', '裙帶菜'],
    spaghetti: ['스파게티', '意大利面', '義大利麵'],
    sausage: ['소시지', 'sausage', 'sausages', '香肠', '香腸'],
    cheese: ['치즈', 'cheese', '奶酪', '起司', '芝士'],
    salt: ['소금', 'salt', '盐', '鹽'],
    oil: ['기름', '식용유', 'oil', 'cooking oil', 'vegetable oil', '食用油'],
    'soy-sauce': ['간장', 'soy sauce', '酱油', '醬油'],
    miso: ['미소', '미소된장', 'miso', 'miso paste', '日本味噌'],
    ketchup: ['케첩', '케찹', 'ketchup', 'tomato ketchup', '番茄酱', '番茄醬'],
    sugar: ['설탕', 'sugar', '糖', '白糖'],
    pepper: ['후추', 'pepper', 'black pepper', '胡椒粉', '黑胡椒'],
    mirin: ['미림', 'mirin', '味淋'],
    'sesame-oil': ['참기름', 'sesame oil', '芝麻油', '香油'],
    'chicken-stock': ['치킨스톡', '치킨 스톡', '닭 육수', 'chicken stock', 'chicken bouillon', '鸡高汤', '雞高湯'],
    dashi: ['다시', '다시 국물', 'dashi', 'dashi stock', '日式高汤', '日式高湯'],
  });
  Object.values(PANTRY_ALIASES).forEach((aliases) => Object.freeze(aliases));

  const typesById = new Map(catalog.ITEMS.map(({ id, type }) => [id, type]));
  const names = new Map(catalog.ITEMS.flatMap(({ id, aliases }) =>
    [...aliases, ...(PANTRY_ALIASES[id] ?? [])].map((alias) => [segment.normalizeKey(normalizeName(alias)), id])
  ));
  const units = new Map();
  for (const [unit, factor, aliases] of [
    ['g', 1, ['g', 'グラム', 'gram', 'grams', '그램', '克']],
    ['g', 1000, ['kg', 'キロ', 'キログラム', '킬로', '킬로그램', '千克', '公斤', 'kilogram']],
    ['ml', 1, ['ml', 'ミリリットル', 'cc', '밀리리터', '毫升', 'milliliter']],
    ['ml', 1000, ['l', 'リットル', '리터', '升', 'liter', 'litre']],
    ['piece', 1, ['個', 'こ', 'ヶ', 'ケ', 'pc', 'pcs', 'piece', 'pieces', '개', '个', '颗']],
  ]) {
    for (const alias of aliases) units.set(alias, { unit, factor });
  }

  function normalizeName(text) {
    return typeof text === 'string' ? text.normalize('NFKC').trim().replace(/\s+/g, ' ') : '';
  }

  function resolveName(name) {
    const ingredientId = names.get(segment.normalizeKey(normalizeName(name))) ?? null;
    return { ingredientId, type: typesById.get(ingredientId) ?? null };
  }

  function itemKey(name, ingredientId) {
    return ingredientId ? `i:${ingredientId}` : `n:${name.toLowerCase().replace(/\s/g, '')}`;
  }

  function normalizeUnit(text) {
    if (typeof text !== 'string' || CONTROL.test(text)) return null;
    const key = text.normalize('NFKC').toLowerCase().trim();
    if (!key) return null;
    const known = units.get(key);
    if (known) return { ...known };
    return [...key].length <= 8 ? { unit: key, factor: 1 } : null;
  }

  function parseQuantity(text) {
    let quantity = text;
    if (typeof text === 'string') {
      const normalized = text.normalize('NFKC').trim();
      if (!DECIMAL.test(normalized)) return null;
      quantity = Number(normalized.replace(/,/g, ''));
    }
    return Number.isFinite(quantity) && quantity > 0 && quantity <= MAX_QUANTITY ? quantity : null;
  }

  function roundQuantity(quantity) {
    return Math.round((quantity + Number.EPSILON * quantity) * 100) / 100;
  }

  function supplied(value) {
    return value != null && (typeof value !== 'string' || value.trim() !== '');
  }

  function nameError(raw, name) {
    if (!name) return 'empty_name';
    if (CONTROL.test(raw)) return 'invalid_name';
    if ([...name].length > 40) return 'name_too_long';
    return null;
  }

  function validateItem(input) {
    const { name, quantity, unit } = input ?? {};
    const displayName = normalizeName(name);
    const error = nameError(name, displayName);
    if (error) return { ok: false, code: error };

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
      const converted = parsed * normalized.factor;
      amount = roundQuantity(converted);
      if (amount <= 0 || converted > MAX_QUANTITY) return { ok: false, code: 'invalid_quantity' };
      baseUnit = normalized.unit;
    }

    const { ingredientId, type } = resolveName(displayName);
    if (type === 'seasoning') return { ok: false, code: 'seasoning' };
    return { ok: true, item: { name: displayName, ingredientId, quantity: amount, unit: baseUnit } };
  }

  function emptyPantry() {
    return { version: VERSION, nextId: 1, items: [] };
  }

  function sanitizePantry(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.version !== VERSION || !Array.isArray(raw.items)) {
      return emptyPantry();
    }
    const pantry = emptyPantry();
    const ids = new Set();
    const keys = new Set();
    for (const stored of raw.items) {
      if (!stored || typeof stored !== 'object' || Array.isArray(stored)) continue;
      const { id, ingredientId, quantity, unit } = stored;
      if (typeof id !== 'string' || ids.has(id)) continue;
      const serial = Number(id.slice(1));
      if (!Number.isSafeInteger(serial) || serial < 1 || serial >= Number.MAX_SAFE_INTEGER || id !== `p${serial}`) continue;

      const name = normalizeName(stored.name);
      if (nameError(stored.name, name)) continue;
      if (ingredientId !== null && typesById.get(ingredientId) !== 'ingredient') continue;
      if (quantity !== null || unit !== null) {
        if (!Number.isFinite(quantity) || quantity <= 0 || quantity > MAX_QUANTITY) continue;
        if (typeof unit !== 'string' || !unit.trim() || CONTROL.test(unit) || [...unit].length > 8) continue;
      }
      const key = itemKey(name, ingredientId);
      if (keys.has(key)) continue;

      ids.add(id);
      keys.add(key);
      pantry.items.push({ id, name, ingredientId, quantity, unit });
      pantry.nextId = Math.max(pantry.nextId, serial + 1);
      if (pantry.items.length === ITEM_LIMIT) break;
    }
    if (Number.isSafeInteger(raw.nextId)) pantry.nextId = Math.max(pantry.nextId, raw.nextId);
    return pantry;
  }

  function loadPantry(storage) {
    try {
      const stored = storage?.getItem(PANTRY_STORAGE_KEY);
      return typeof stored === 'string' ? sanitizePantry(JSON.parse(stored)) : emptyPantry();
    } catch {
      return emptyPantry();
    }
  }

  function savePantry(storage, pantry) {
    try {
      storage.setItem(PANTRY_STORAGE_KEY, JSON.stringify(sanitizePantry(pantry)));
      return true;
    } catch {
      return false;
    }
  }

  function writeItem(pantry, input, index) {
    const validated = validateItem(input);
    if (!validated.ok) return validated;
    const { item: values } = validated;
    const key = itemKey(values.name, values.ingredientId);
    const duplicate = pantry.items.find((item, position) => position !== index && itemKey(item.name, item.ingredientId) === key);
    if (duplicate) return { ok: false, code: 'duplicate', existingId: duplicate.id };

    if (index < 0) {
      if (pantry.items.length >= ITEM_LIMIT || pantry.nextId >= Number.MAX_SAFE_INTEGER) return { ok: false, code: 'limit' };
      const item = { id: `p${pantry.nextId}`, ...values };
      pantry.items.push(item);
      pantry.nextId += 1;
      return { ok: true, pantry, item };
    }

    const item = { id: pantry.items[index].id, ...values };
    pantry.items[index] = item;
    return { ok: true, pantry, item };
  }

  function addItem(pantry, input) {
    return writeItem(sanitizePantry(pantry), input, -1);
  }

  function updateItem(pantry, id, input) {
    const current = sanitizePantry(pantry);
    const index = current.items.findIndex((item) => item.id === id);
    return index < 0 ? { ok: false, code: 'not_found' } : writeItem(current, input, index);
  }

  function removeItem(pantry, id) {
    const current = sanitizePantry(pantry);
    current.items = current.items.filter((item) => item.id !== id);
    return current;
  }

  function formatQuantity(item) {
    const { quantity, unit } = item;
    if (quantity == null || unit == null) return '量は未設定';
    if (unit === 'g' || unit === 'ml') {
      if (quantity < 1000) return `${quantity} ${unit}`;
      const amount = Number((quantity / 1000).toFixed(5));
      return `${amount} ${unit === 'g' ? 'kg' : 'L'}`;
    }
    return `${quantity}${unit === 'piece' ? '個' : unit}`;
  }

  function needKey(name) {
    if (typeof name === 'string') {
      const normalized = normalizeName(name);
      return nameError(name, normalized) ? null : itemKey(normalized, resolveName(normalized).ingredientId);
    }
    const id = name?.ingredientId;
    return typesById.has(id) ? itemKey('', id) : null;
  }

  function checkNeeds(pantry, needs) {
    if (!Array.isArray(needs)) return [];
    const inventory = new Map(sanitizePantry(pantry).items.map((item) => [itemKey(item.name, item.ingredientId), item]));
    const groups = new Map();
    for (const entry of needs) {
      const key = needKey(entry?.name ?? entry);
      if (!key) continue;
      const quantified = supplied(entry.quantity) || supplied(entry.unit);
      const normalized = normalizeUnit(entry.unit);
      const parsed = parseQuantity(entry.quantity);
      const amount = normalized && parsed !== null ? parsed * normalized.factor : null;
      const valid = amount !== null && amount <= MAX_QUANTITY;
      const unit = valid ? normalized.unit : null;
      const groupKey = JSON.stringify([key, unit, quantified]);
      const group = groups.get(groupKey);
      if (group && valid) group.quantity += amount;
      if (!group) groups.set(groupKey, { key, unit, quantified, quantity: valid ? amount : null });
    }

    return Array.from(groups.values(), ({ key, unit, quantified, quantity }) => {
      const item = inventory.get(key);
      const need = quantity === null ? null : roundQuantity(quantity) || null;
      if (!item) return { key, status: 'missing', need, have: null, shortBy: null };
      if (!quantified) return { key, status: 'ok', need, have: item.quantity, shortBy: null };
      // 在庫量が未設定なら単位も null なので、必要量の単位と一致しない。
      if (need === null || item.unit !== unit) {
        return { key, status: 'unknown', need, have: null, shortBy: null };
      }
      const have = item.quantity;
      if (have >= need) return { key, status: 'ok', need, have, shortBy: null };
      return { key, status: 'short', need, have, shortBy: roundQuantity(need - have) };
    });
  }

  return {
    PANTRY_ALIASES,
    PANTRY_STORAGE_KEY,
    emptyPantry,
    sanitizePantry,
    loadPantry,
    savePantry,
    resolveName,
    normalizeUnit,
    parseQuantity,
    addItem,
    updateItem,
    removeItem,
    formatQuantity,
    checkNeeds,
  };
}));
