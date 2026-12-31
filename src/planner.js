(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./catalog.js'));
  } else {
    root.RecipeApp = Object.assign(root.RecipeApp || {}, factory(root.RecipeApp));
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (catalog) {
  'use strict';

  function countBits(mask) {
    let count = 0;
    for (let bits = mask; bits !== 0; bits &= bits - 1) count += 1;
    return count;
  }

  function byDisplay(a, b) {
    return a.minutes - b.minutes || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  }

  function createPlanner(items, recipes) {
    if (items.length > 30) throw new RangeError('A planner supports at most 30 items');

    const ids = items.map(({ id }) => id);
    const fullMask = (1 << ids.length) - 1;
    const bitsById = new Map(ids.map((id, index) => [id, 1 << index]));
    const masksByType = new Map();
    for (const { id, type } of items) {
      masksByType.set(type, (masksByType.get(type) ?? 0) | bitsById.get(id));
    }
    const rules = recipes.map(({ id, genre, minutes, required }) => {
      let mask = 0;
      for (const itemId of required) {
        const bit = bitsById.get(itemId);
        if (bit === undefined) throw new Error(`Unknown required item: ${itemId}`);
        mask |= bit;
      }
      return { id, genre, minutes, required: mask };
    });
    const displayRules = [...rules].sort(byDisplay);

    function ownedMask(have) {
      let mask = 0;
      if (Array.isArray(have)) {
        for (const id of have) {
          if (typeof id === 'string') mask |= bitsById.get(id) ?? 0;
        }
      }
      return mask;
    }

    function itemIds(mask) {
      const result = [];
      for (let bits = mask; bits !== 0; bits &= bits - 1) {
        const bit = bits & -bits;
        result.push(ids[31 - Math.clz32(bit)]);
      }
      return result;
    }

    function candidates(have) {
      const owned = ownedMask(have);
      return rules.filter(({ required }) => (required & ~owned) === 0).map(({ id }) => id);
    }

    function plan(options) {
      const { have, budget, only } = options ?? {};
      if (!Number.isInteger(budget) || budget < 1 || budget > 4) return { add: [], unlocks: [], gain: 0 };

      const owned = ownedMask(have);
      const allowed = only === 'ingredient' || only === 'seasoning' ? masksByType.get(only) ?? 0 : fullMask;
      const eligible = [];
      let useful = 0;
      for (const { id, required } of displayRules) {
        const missing = required & ~owned;
        if (missing !== 0 && (missing & ~allowed) === 0 && countBits(missing) <= budget) {
          eligible.push({ id, missing });
          useful |= missing;
        }
      }

      // An item outside every achievable missing set cannot improve an optimal plan.
      const choices = [];
      for (let bits = useful; bits !== 0; bits &= bits - 1) choices.push(bits & -bits);
      let bestMask = 0;
      let bestGain = 0;

      function visit(start, left, add) {
        if (left === 0) {
          let gain = 0;
          for (const { missing } of eligible) {
            if ((missing & ~add) === 0) gain += 1;
          }
          if (gain > bestGain) {
            bestMask = add;
            bestGain = gain;
          }
          return;
        }
        for (let index = start; index <= choices.length - left; index += 1) {
          visit(index + 1, left - 1, add | choices[index]);
        }
      }

      // Visit smaller sizes first, then catalog order. The first plan wins a tie.
      for (let size = 1; size <= budget && size <= choices.length; size += 1) {
        visit(0, size, 0);
        if (bestGain === eligible.length) break;
      }
      const unlocks = eligible.filter(({ missing }) => (missing & ~bestMask) === 0).map(({ id }) => id);
      return { add: itemIds(bestMask), unlocks, gain: bestGain };
    }

    function nearMisses(options) {
      const { have, genres, maxMissing } = options ?? {};
      if (!Number.isInteger(maxMissing) || maxMissing < 1 || maxMissing > 3) return [];

      const owned = ownedMask(have);
      const preferred = new Set(Array.isArray(genres) ? genres : []);
      const rows = [];
      for (const recipe of rules) {
        const missing = recipe.required & ~owned;
        const count = countBits(missing);
        if (count > 0 && count <= maxMissing) rows.push({ recipe, missing, count });
      }
      rows.sort((a, b) => a.count - b.count
        || Number(preferred.has(b.recipe.genre)) - Number(preferred.has(a.recipe.genre))
        || byDisplay(a.recipe, b.recipe));
      return rows.map(({ recipe, missing }) => ({ recipeId: recipe.id, missing: itemIds(missing) }));
    }

    function verifyUniverse() {
      if (ids.length > 26 || rules.length > 31) {
        throw new RangeError('The verifier supports at most 26 items and 31 recipes');
      }
      const states = 1 << ids.length;
      // The second 16-bit lane is only needed for recipe bits 16 through 30.
      const hasUpperLane = rules.length > 16;
      const table = new Uint16Array(hasUpperLane ? 2 * states : states);
      for (const [index, { required }] of rules.entries()) {
        const offset = index < 16 ? 0 : states;
        const recipeBit = 1 << (index % 16);
        const optional = fullMask ^ required;
        // Every qualifying state is the required mask plus a subset of the other items.
        for (let extra = optional; ; extra = (extra - 1) & optional) {
          table[offset + (required | extra)] |= recipeBit;
          if (extra === 0) break;
        }
      }

      function recipeMask(state) {
        return table[state] | (hasUpperLane ? table[states + state] << 16 : 0);
      }

      const histogram = new Array(rules.length + 1).fill(0);
      let maxCandidates = 0;
      let monotonicityViolations = 0;
      for (let state = 0; state < states; state += 1) {
        const current = recipeMask(state);
        const count = countBits(current);
        histogram[count] += 1;
        maxCandidates = Math.max(maxCandidates, count);
        if (current === 0) continue;
        for (let absent = fullMask ^ state; absent !== 0; absent &= absent - 1) {
          const next = state | (absent & -absent);
          if ((current & ~recipeMask(next)) !== 0) monotonicityViolations += 1;
        }
      }
      return { states, recipes: rules.length, monotonicityViolations, zeroStates: histogram[0], maxCandidates, histogram };
    }

    return { plan, nearMisses, candidates, verifyUniverse };
  }

  const { plan, nearMisses, verifyUniverse } = createPlanner(catalog.ITEMS, catalog.RECIPES);
  return { createPlanner, plan, nearMisses, verifyUniverse };
}));
