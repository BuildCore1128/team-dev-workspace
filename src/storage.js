(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./catalog.js'));
  } else {
    root.RecipeApp = Object.assign(root.RecipeApp || {}, factory(root.RecipeApp));
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (catalog) {
  'use strict';

  const SCHEMA_VERSION = 1;
  const STORAGE_KEY = `recipe-app:v${SCHEMA_VERSION}`;
  const genreIds = catalog.GENRES.map((genre) => genre.id);
  const seasoningIds = catalog.ITEMS.filter((item) => item.type === 'seasoning').map((item) => item.id);

  function defaultSettings() {
    return { version: SCHEMA_VERSION, configured: false, genres: [], seasonings: [] };
  }

  function selectedIds(values, ids) {
    if (!Array.isArray(values)) return [];
    return ids.filter((id) => Array.prototype.includes.call(values, id));
  }

  function sanitizeSettings(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.version !== SCHEMA_VERSION) {
      return defaultSettings();
    }

    return {
      version: SCHEMA_VERSION,
      configured: raw.configured === true,
      genres: selectedIds(raw.genres, genreIds),
      seasonings: selectedIds(raw.seasonings, seasoningIds),
    };
  }

  function loadSettings(storage) {
    try {
      const stored = storage?.getItem(STORAGE_KEY);
      if (typeof stored !== 'string') return defaultSettings();
      return sanitizeSettings(JSON.parse(stored));
    } catch {
      return defaultSettings();
    }
  }

  function saveSettings(storage, settings) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(sanitizeSettings(settings)));
      return true;
    } catch {
      return false;
    }
  }

  function getLocalStorage(root) {
    try {
      const storage = root?.localStorage;
      if (typeof storage?.getItem !== 'function' || typeof storage.setItem !== 'function') {
        return null;
      }
      return storage;
    } catch {
      return null;
    }
  }

  return {
    STORAGE_KEY,
    SCHEMA_VERSION,
    defaultSettings,
    sanitizeSettings,
    loadSettings,
    saveSettings,
    getLocalStorage,
  };
}));
