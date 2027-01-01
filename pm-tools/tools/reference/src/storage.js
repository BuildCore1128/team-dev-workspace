(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./catalog.js'));
  } else {
    root.RecipeApp = Object.assign(root.RecipeApp || {}, factory(root.RecipeApp));
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (catalog) {
  'use strict';

  var STORAGE_KEY = 'recipe-app:v1';
  var SCHEMA_VERSION = 1;
  var GENRE_IDS = catalog.GENRES.map(function (g) { return g.id; });
  var SEASONING_IDS = catalog.ITEMS.filter(function (i) { return i.type === 'seasoning'; }).map(function (i) { return i.id; });

  function defaultSettings() {
    return { version: SCHEMA_VERSION, configured: false, genres: [], seasonings: [] };
  }

  function pickIds(list, order) {
    if (!Array.isArray(list)) return [];
    return order.filter(function (id) { return list.indexOf(id) >= 0; });
  }

  function sanitizeSettings(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.version !== SCHEMA_VERSION) {
      return defaultSettings();
    }
    return {
      version: SCHEMA_VERSION,
      configured: raw.configured === true,
      genres: pickIds(raw.genres, GENRE_IDS),
      seasonings: pickIds(raw.seasonings, SEASONING_IDS)
    };
  }

  function loadSettings(storage) {
    try {
      if (!storage || typeof storage.getItem !== 'function') return defaultSettings();
      var text = storage.getItem(STORAGE_KEY);
      if (text === null || text === undefined) return defaultSettings();
      return sanitizeSettings(JSON.parse(text));
    } catch (e) {
      return defaultSettings();
    }
  }

  function saveSettings(storage, settings) {
    try {
      if (!storage || typeof storage.setItem !== 'function') return false;
      storage.setItem(STORAGE_KEY, JSON.stringify(sanitizeSettings(settings)));
      return true;
    } catch (e) {
      return false;
    }
  }

  function getLocalStorage(scope) {
    try {
      return scope && scope.localStorage ? scope.localStorage : null;
    } catch (e) {
      return null;
    }
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    SCHEMA_VERSION: SCHEMA_VERSION,
    defaultSettings: defaultSettings,
    sanitizeSettings: sanitizeSettings,
    loadSettings: loadSettings,
    saveSettings: saveSettings,
    getLocalStorage: getLocalStorage
  };
}));
