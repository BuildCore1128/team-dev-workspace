(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.RecipeApp = Object.assign(root.RecipeApp || {}, factory());
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MAX_KEY_LENGTH = 100;
  var CONNECTIVES = Object.freeze(['と', 'や']);
  var INF = 1e9;

  function normalizeKey(text) {
    if (typeof text !== 'string') return '';
    return text.normalize('NFKC').toLowerCase().trim()
      .replace(/[\u30A1-\u30F6]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0x60); });
  }

  function buildLexicon(items) {
    var lexicon = new Map();
    items.forEach(function (item) {
      item.aliases.forEach(function (alias) {
        var key = normalizeKey(alias);
        if (lexicon.has(key) && lexicon.get(key) !== item.id) {
          throw new Error('alias collision: "' + alias + '" belongs to both ' + lexicon.get(key) + ' and ' + item.id);
        }
        lexicon.set(key, item.id);
      });
    });
    return lexicon;
  }

  function comparator(items) {
    var index = new Map();
    (items || []).forEach(function (item, i) { index.set(item.id, i); });
    return function (a, b) {
      var ia = index.has(a) ? index.get(a) : Infinity;
      var ib = index.has(b) ? index.get(b) : Infinity;
      if (ia !== ib) return ia < ib ? -1 : 1;
      return a < b ? -1 : a > b ? 1 : 0;
    };
  }

  // Shortest path over states (position, afterItem, usedMust). Item tokens cost 1, connectives cost 0.
  function shortest(L, edges, must, forbid, wantPath) {
    var size = (L + 1) * 4;
    var cost = new Array(size).fill(INF);
    var prev = wantPath ? new Array(size).fill(-1) : null;
    var viaEdge = wantPath ? new Array(size).fill(null) : null;
    var at = function (i, f, u) { return i * 4 + f * 2 + u; };
    cost[at(0, 0, 0)] = 0;
    for (var i = 0; i < L; i += 1) {
      for (var f = 0; f < 2; f += 1) {
        for (var u = 0; u < 2; u += 1) {
          var here = cost[at(i, f, u)];
          if (here >= INF) continue;
          var list = edges[i];
          for (var e = 0; e < list.length; e += 1) {
            var edge = list[e];
            var to;
            var c;
            if (edge.conn) {
              if (f !== 1) continue;
              to = at(edge.j, 0, u);
              c = here;
            } else {
              if (forbid !== undefined && edge.id === forbid) continue;
              to = at(edge.j, 1, must !== undefined && edge.id === must ? 1 : u);
              c = here + 1;
            }
            if (c < cost[to]) {
              cost[to] = c;
              if (wantPath) { prev[to] = at(i, f, u); viaEdge[to] = edge; }
            }
          }
        }
      }
    }
    var end = at(L, 1, must !== undefined ? 1 : 0);
    var result = { min: cost[end] };
    if (wantPath && cost[end] < INF) {
      var ids = new Set();
      for (var s = end; s !== at(0, 0, 0); s = prev[s]) if (!viaEdge[s].conn) ids.add(viaEdge[s].id);
      result.ids = ids;
    }
    return result;
  }

  function analyzeWord(word, lexicon, items) {
    var unresolved = function () { return { kind: 'unresolved', items: [] }; };
    if (typeof word !== 'string') return unresolved();
    var key = normalizeKey(word);
    if (lexicon.has(key)) return { kind: 'exact', items: [lexicon.get(key)] };
    var L = key.length;
    if (L === 0 || L > MAX_KEY_LENGTH) return unresolved();

    var maxLen = 1;
    lexicon.forEach(function (_, k) { if (k.length > maxLen) maxLen = k.length; });
    var edges = [];
    var present = new Set();
    for (var i = 0; i < L; i += 1) {
      var list = [];
      for (var j = i + 1; j <= Math.min(L, i + maxLen); j += 1) {
        var w = key.slice(i, j);
        if (lexicon.has(w)) { list.push({ j: j, id: lexicon.get(w), conn: false }); present.add(lexicon.get(w)); }
        if (CONNECTIVES.indexOf(w) >= 0) list.push({ j: j, id: null, conn: true });
      }
      edges.push(list);
    }

    var base = shortest(L, edges, undefined, undefined, true);
    if (base.min >= INF) return unresolved();

    // Ambiguity is decided exactly without enumerating tilings: compare every minimal tiling with ONE reference set S*.
    // Some minimal tiling differs from S* iff it uses an item outside S*, or avoids an item inside S*.
    var ambiguous = false;
    present.forEach(function (id) {
      if (ambiguous) return;
      if (base.ids.has(id)) {
        if (shortest(L, edges, undefined, id, false).min === base.min) ambiguous = true;
      } else if (shortest(L, edges, id, undefined, false).min === base.min) {
        ambiguous = true;
      }
    });
    if (ambiguous) return { kind: 'ambiguous', items: [] };
    return { kind: 'tiled', items: Array.from(base.ids).sort(comparator(items)) };
  }

  return {
    MAX_KEY_LENGTH: MAX_KEY_LENGTH,
    CONNECTIVES: CONNECTIVES,
    normalizeKey: normalizeKey,
    buildLexicon: buildLexicon,
    analyzeWord: analyzeWord
  };
}));
