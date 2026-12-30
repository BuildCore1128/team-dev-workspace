(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./catalog.js'));
  } else {
    root.RecipeApp = Object.assign(root.RecipeApp || {}, factory(root.RecipeApp));
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (catalog) {
  'use strict';

  const { ITEMS, RECIPES } = catalog;

  function normalizeKey(text) {
    if (typeof text !== 'string') return '';
    return text.normalize('NFKC').toLowerCase().trim()
      .replace(/[\u30A1-\u30F6]/g, (kana) => String.fromCharCode(kana.charCodeAt(0) - 0x60));
  }

  function splitInput(text) {
    if (typeof text !== 'string') return [];
    return text.normalize('NFKC').split(/[、,;\/・。\s]+/).map((word) => word.trim()).filter(Boolean);
  }

  const idsByAlias = new Map();
  const seasoningIds = new Set();
  for (const item of ITEMS) {
    if (item.type === 'seasoning') seasoningIds.add(item.id);
    for (const alias of item.aliases) idsByAlias.set(normalizeKey(alias), item.id);
  }

  function resolveItem(text) {
    return idsByAlias.get(normalizeKey(text)) ?? null;
  }

  function search(options) {
    const available = new Set();
    let words;
    let preferredGenres;
    try {
      const { input, seasonings, genres } = options ?? {};
      words = splitInput(input);
      if (Array.isArray(seasonings)) {
        for (const id of seasonings) {
          if (seasoningIds.has(id)) available.add(id);
        }
      }
      preferredGenres = new Set(Array.isArray(genres) ? genres : []);
    } catch {
      words = [];
    }

    if (words.length === 0) {
      return { status: 'empty-input', matches: [], preferred: [], recognized: [], unrecognized: [] };
    }

    const recognized = new Set();
    const unrecognized = new Map();
    for (const word of words) {
      const key = normalizeKey(word);
      const id = idsByAlias.get(key);
      if (id !== undefined) {
        recognized.add(id);
        available.add(id);
      } else if (!unrecognized.has(key)) {
        unrecognized.set(key, word);
      }
    }

    const candidates = RECIPES.filter((recipe) => recipe.required.every((id) => available.has(id)));
    candidates.sort((a, b) =>
      Number(preferredGenres.has(b.genre)) - Number(preferredGenres.has(a.genre))
      || a.minutes - b.minutes
      || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    );

    return {
      status: candidates.length > 0 ? 'ok' : 'no-match',
      matches: candidates.map((recipe) => recipe.id),
      preferred: candidates.filter((recipe) => preferredGenres.has(recipe.genre)).map((recipe) => recipe.id),
      recognized: [...recognized],
      unrecognized: [...unrecognized.values()],
    };
  }

  return { normalizeKey, splitInput, resolveItem, search };
}));
