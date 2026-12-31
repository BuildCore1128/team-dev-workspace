(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./catalog.js'), require('./segment.js'));
  } else {
    root.RecipeApp = Object.assign(root.RecipeApp || {}, factory(root.RecipeApp, root.RecipeApp));
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (catalog, segment) {
  'use strict';

  var SEPARATORS = /[、,;\/・。\s]+/;
  var SEASONING_IDS = catalog.ITEMS.filter(function (i) { return i.type === 'seasoning'; }).map(function (i) { return i.id; });
  var normalizeKey = segment.normalizeKey;
  var lexicon = segment.buildLexicon(catalog.ITEMS);

  function splitInput(text) {
    if (typeof text !== 'string') return [];
    return text.normalize('NFKC').split(SEPARATORS).map(function (s) { return s.trim(); }).filter(Boolean);
  }

  function resolveItem(text) {
    var key = normalizeKey(text);
    if (!key) return null;
    return lexicon.has(key) ? lexicon.get(key) : null;
  }

  function compare(a, b) {
    if (a.preferred !== b.preferred) return a.preferred ? -1 : 1;
    if (a.recipe.minutes !== b.recipe.minutes) return a.recipe.minutes - b.recipe.minutes;
    if (a.recipe.id < b.recipe.id) return -1;
    return a.recipe.id > b.recipe.id ? 1 : 0;
  }

  function search(args) {
    var a = args && typeof args === 'object' ? args : {};
    var seasonings = Array.isArray(a.seasonings) ? a.seasonings : [];
    var genres = Array.isArray(a.genres) ? a.genres : [];
    var tokens = splitInput(a.input);
    if (!tokens.length) {
      return { status: 'empty-input', matches: [], preferred: [], recognized: [], unrecognized: [] };
    }
    var recognized = [];
    var unrecognized = [];
    var seen = new Set();
    tokens.forEach(function (token) {
      var r = segment.analyzeWord(token, lexicon, catalog.ITEMS);
      if (r.kind === 'exact' || r.kind === 'tiled') {
        r.items.forEach(function (id) { if (recognized.indexOf(id) < 0) recognized.push(id); });
        return;
      }
      var key = normalizeKey(token);
      if (!seen.has(key)) {
        seen.add(key);
        unrecognized.push(token);
      }
    });
    var have = new Set(recognized);
    seasonings.forEach(function (id) { if (SEASONING_IDS.indexOf(id) >= 0) have.add(id); });

    var found = catalog.RECIPES
      .filter(function (r) { return r.required.every(function (id) { return have.has(id); }); })
      .map(function (r) { return { recipe: r, preferred: genres.indexOf(r.genre) >= 0 }; })
      .sort(compare);

    return {
      status: found.length ? 'ok' : 'no-match',
      matches: found.map(function (x) { return x.recipe.id; }),
      preferred: found.filter(function (x) { return x.preferred; }).map(function (x) { return x.recipe.id; }),
      recognized: recognized,
      unrecognized: unrecognized
    };
  }

  return { normalizeKey: normalizeKey, splitInput: splitInput, resolveItem: resolveItem, search: search };
}));
