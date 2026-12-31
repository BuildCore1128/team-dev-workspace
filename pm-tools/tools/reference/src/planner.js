(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./catalog.js'));
  } else {
    root.RecipeApp = Object.assign(root.RecipeApp || {}, factory(root.RecipeApp));
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (catalog) {
  'use strict';

  function popcount(x) {
    var c = 0;
    var v = x >>> 0;
    while (v) { v &= v - 1; c += 1; }
    return c;
  }

  function createPlanner(items, recipes) {
    if (items.length > 30) throw new RangeError('at most 30 items are supported');
    var bit = new Map();
    items.forEach(function (item, i) { bit.set(item.id, 1 << i); });
    var req = recipes.map(function (r) {
      return r.required.reduce(function (m, id) {
        if (!bit.has(id)) throw new Error('recipe ' + r.id + ' requires unknown item ' + id);
        return m | bit.get(id);
      }, 0);
    });
    var byDisplay = function (a, b) {
      return (a.minutes - b.minutes) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    };

    function toMask(ids) {
      var m = 0;
      if (!Array.isArray(ids)) return 0;
      ids.forEach(function (id) { if (typeof id === 'string' && bit.has(id)) m |= bit.get(id); });
      return m;
    }
    function makeableMask(state) {
      var m = 0;
      for (var r = 0; r < req.length; r += 1) if ((req[r] & ~state) === 0) m |= (1 << r);
      return m >>> 0;
    }
    function idsOf(mask) {
      var out = [];
      items.forEach(function (item, i) { if (mask & (1 << i)) out.push(item.id); });
      return out;
    }

    function plan(args) {
      var empty = function () { return { add: [], unlocks: [], gain: 0 }; };
      var a = args && typeof args === 'object' ? args : {};
      var budget = a.budget;
      if (!Number.isInteger(budget) || budget < 1 || budget > 4) return empty();
      var mode = a.only === 'ingredient' || a.only === 'seasoning' ? a.only : 'any';
      var have = toMask(a.have);
      var pool = [];
      items.forEach(function (item, i) {
        if ((have & (1 << i)) === 0 && (mode === 'any' || item.type === mode)) pool.push(i);
      });
      var base = makeableMask(have);
      var best = null;
      for (var size = 1; size <= budget; size += 1) {
        var pick = new Array(size);
        var rec = function (start, depth, mask) {
          if (depth === size) {
            var gain = popcount(makeableMask(have | mask) & ~base);
            if (gain > 0 && (best === null || gain > best.gain)) best = { gain: gain, mask: mask };
            return;
          }
          for (var k = start; k < pool.length; k += 1) {
            pick[depth] = pool[k];
            rec(k + 1, depth + 1, mask | (1 << pool[k]));
          }
        };
        rec(0, 0, 0);
      }
      if (!best) return empty();
      var now = makeableMask(have | best.mask) & ~base;
      var unlocks = recipes.filter(function (r, i) { return (now >>> i) & 1; }).sort(byDisplay).map(function (r) { return r.id; });
      return { add: idsOf(best.mask), unlocks: unlocks, gain: best.gain };
    }

    function nearMisses(args) {
      var a = args && typeof args === 'object' ? args : {};
      var maxMissing = a.maxMissing;
      if (!Number.isInteger(maxMissing) || maxMissing < 1 || maxMissing > 3) return [];
      var have = toMask(a.have);
      var genres = Array.isArray(a.genres) ? a.genres : [];
      var rows = [];
      recipes.forEach(function (r, i) {
        var missing = req[i] & ~have;
        var n = popcount(missing);
        if (n >= 1 && n <= maxMissing) rows.push({ r: r, missing: idsOf(missing) });
      });
      var preferred = function (r) { return genres.indexOf(r.genre) >= 0; };
      rows.sort(function (x, y) {
        return (x.missing.length - y.missing.length)
          || (Number(preferred(y.r)) - Number(preferred(x.r)))
          || byDisplay(x.r, y.r);
      });
      return rows.map(function (x) { return { recipeId: x.r.id, missing: x.missing }; });
    }

    function candidates(haveIds) {
      var m = makeableMask(toMask(haveIds));
      return recipes.filter(function (r, i) { return (m >>> i) & 1; }).map(function (r) { return r.id; });
    }

    // Model checking: evaluate every one of the 2^n pantry states.
    function verifyUniverse() {
      var n = items.length;
      if (n > 26) throw new RangeError('universe too large to enumerate');
      if (recipes.length > 31) throw new RangeError('at most 31 recipes are supported');
      var N = 1 << n;
      var table = recipes.length <= 16 ? new Uint16Array(N) : new Uint32Array(N);
      for (var s = 0; s < N; s += 1) table[s] = makeableMask(s);
      var violations = 0;
      var histogram = new Array(recipes.length + 1).fill(0);
      for (var t = 0; t < N; t += 1) {
        var c = table[t];
        histogram[popcount(c)] += 1;
        for (var b = 0; b < n; b += 1) if ((c & ~table[t | (1 << b)]) !== 0) violations += 1;
      }
      return {
        states: N,
        recipes: recipes.length,
        monotonicityViolations: violations,
        zeroStates: histogram[0],
        maxCandidates: histogram.length - 1 - histogram.slice().reverse().findIndex(function (v) { return v > 0; }),
        histogram: histogram
      };
    }

    return { plan: plan, nearMisses: nearMisses, candidates: candidates, verifyUniverse: verifyUniverse };
  }

  var defaults = createPlanner(catalog.ITEMS, catalog.RECIPES);
  return {
    createPlanner: createPlanner,
    plan: defaults.plan,
    nearMisses: defaults.nearMisses,
    verifyUniverse: defaults.verifyUniverse
  };
}));
