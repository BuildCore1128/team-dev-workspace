(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../src/catalog.js'), require('../pantry/pantry-core.js'));
  } else {
    root.RecipeApp = Object.assign(root.RecipeApp || {}, factory(root.RecipeApp, root.RecipeApp));
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (catalog, pantryCore) {
  'use strict';

  const VERSION = 1;
  const PLAN_STORAGE_KEY = 'recipe-app:plan:v1';
  const MAX_CHECK_QUANTITY = 1_000_000;
  const MEALS = Object.freeze(['breakfast', 'lunch', 'dinner']);
  const SLOTS = Array.from({ length: 7 }, (_, index) => index + 1).flatMap((day) =>
    MEALS.map((meal) => ({ day, meal, key: `${day}:${meal}` }))
  );
  const items = new Map(catalog.ITEMS.map((item) => [item.id, item]));
  const SPOON = /^(?:[大小]さじ|[大小]匙|(?:큰|작은)\s*술|tbs(?:p)?|tsp|table\s*spoons?|tea\s*spoons?)$/iu;

  function emptyPlan() {
    return { version: VERSION, slots: {} };
  }

  function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function validSlot(day, meal) {
    return Number.isInteger(day) && day >= 1 && day <= 7 && MEALS.includes(meal);
  }

  function validRecipeId(id) {
    return typeof id === 'string' && id.length > 0 && [...id].length <= 64 && !/\p{Cc}/u.test(id);
  }

  function validServings(servings) {
    return Number.isInteger(servings) && servings >= 1 && servings <= 10;
  }

  function sanitizePlan(raw) {
    if (typeof raw === 'string') {
      try {
        raw = JSON.parse(raw);
      } catch {
        return emptyPlan();
      }
    }
    const plan = emptyPlan();
    if (!isRecord(raw) || raw.version !== VERSION || !isRecord(raw.slots)) return plan;
    for (const { key } of SLOTS) {
      if (!Object.hasOwn(raw.slots, key) || !isRecord(raw.slots[key])) continue;
      const { recipeId, servings } = raw.slots[key];
      if (validRecipeId(recipeId) && validServings(servings)) plan.slots[key] = { recipeId, servings };
    }
    return plan;
  }

  function loadPlan(storage) {
    try {
      const stored = storage?.getItem(PLAN_STORAGE_KEY);
      return typeof stored === 'string' ? sanitizePlan(stored) : emptyPlan();
    } catch {
      return emptyPlan();
    }
  }

  function savePlan(storage, plan) {
    try {
      storage.setItem(PLAN_STORAGE_KEY, JSON.stringify(sanitizePlan(plan)));
      return true;
    } catch {
      return false;
    }
  }

  function setSlot(plan, day, meal, slot) {
    if (!validSlot(day, meal)) return { ok: false, code: 'invalid_slot' };
    const { recipeId, servings } = slot ?? {};
    if (!validRecipeId(recipeId)) return { ok: false, code: 'invalid_recipe' };
    if (!validServings(servings)) return { ok: false, code: 'invalid_servings' };
    const updated = sanitizePlan(plan);
    updated.slots[`${day}:${meal}`] = { recipeId, servings };
    return { ok: true, plan: updated };
  }

  function clearSlot(plan, day, meal) {
    const updated = sanitizePlan(plan);
    if (validSlot(day, meal)) delete updated.slots[`${day}:${meal}`];
    return updated;
  }

  function roundQuantity(quantity) {
    return Math.round((quantity + Number.EPSILON * quantity) * 100) / 100;
  }

  function parseAmount(text) {
    if (typeof text !== 'string') return null;
    const input = text.normalize('NFKC').trim();
    const number = input.match(/^(\d+)\s*[/⁄]\s*(\d+)|^(?:\d+(?:\.\d+)?|\.\d+)/u);
    if (!number) return null;
    const unitText = input.slice(number[0].length).trim();
    if (!/^[\p{L}\p{S}][\p{L}\p{M}\p{S}\p{Zs}]*$/u.test(unitText) || SPOON.test(unitText)) return null;
    const normalized = pantryCore.normalizeUnit(unitText);
    if (!normalized) return null;
    const amount = number[2] === undefined ? Number(number[0]) : Number(number[1]) / Number(number[2]);
    const converted = pantryCore.parseQuantity(amount * normalized.factor);
    const quantity = converted === null ? 0 : roundQuantity(converted);
    return quantity > 0 ? { quantity, unit: normalized.unit } : null;
  }

  function recipeNeeds(recipe, servings) {
    if (!validServings(servings) || !Array.isArray(recipe?.ingredients)) return [];
    const needs = [];
    for (const entry of recipe.ingredients) {
      if (!isRecord(entry) || entry.kind === 'optional' || entry.kind === 'assumed') continue;
      let ingredientId;
      let name;
      if (entry.id !== undefined) {
        const item = items.get(entry.id);
        if (item?.type !== 'ingredient') continue;
        ingredientId = item.id;
        name = item.label;
      } else {
        if (entry.kind !== 'main' || typeof entry.name !== 'string' ||
            (!entry.name.trim() && !/\p{Cc}/u.test(entry.name))) continue;
        const resolved = pantryCore.resolveName(entry.name);
        if (resolved.type === 'seasoning') continue;
        ingredientId = resolved.ingredientId;
        name = entry.name;
      }
      const amount = parseAmount(entry.amount);
      needs.push({ ingredientId, name, quantity: amount ? roundQuantity(amount.quantity * servings) : null, unit: amount?.unit ?? null });
    }
    return needs;
  }

  function indexRecipes(recipes) {
    const byId = new Map();
    for (const recipe of Array.isArray(recipes) ? recipes : []) {
      if (validRecipeId(recipe?.id) && !byId.has(recipe.id)) byId.set(recipe.id, recipe);
    }
    return byId;
  }

  function checkTotal(pantry, reference, quantity, unit) {
    const entries = [];
    // 個々の必要量にある上限を超えても、合計は pantry で照合できます。
    while (quantity > MAX_CHECK_QUANTITY) {
      entries.push({ name: reference, quantity: MAX_CHECK_QUANTITY, unit });
      quantity = roundQuantity(quantity - MAX_CHECK_QUANTITY);
    }
    entries.push({ name: reference, quantity, unit });
    return pantryCore.checkNeeds(pantry, entries)[0];
  }

  function evaluatePlan(plan, pantry, recipes) {
    const current = sanitizePlan(plan);
    const byId = indexRecipes(recipes);
    const slots = [];
    const ingredients = [];
    const summary = { ok: 0, short: 0, missing: 0, unknown: 0, unknownRecipes: 0 };
    const keys = new Map();
    const groups = new Map();
    for (const { day, meal, key: slotKey } of SLOTS) {
      const slot = current.slots[slotKey];
      if (!slot) continue;
      const { recipeId, servings } = slot;
      const recipe = byId.get(recipeId);
      slots.push({ day, meal, recipeId, servings, status: recipe ? 'counted' : 'unknown_recipe' });
      if (!recipe) {
        summary.unknownRecipes += 1;
        continue;
      }
      for (const { ingredientId, name, quantity, unit } of recipeNeeds(recipe, servings)) {
        const reference = ingredientId === null ? name : { ingredientId };
        const identity = JSON.stringify([ingredientId, ingredientId === null ? name : null]);
        // pantry の公開 API から、在庫に依存しない重複キーを得ます。
        if (!keys.has(identity)) keys.set(identity, pantryCore.checkNeeds(undefined, [{ name: reference }])[0]?.key);
        const key = keys.get(identity);
        const groupKey = key === undefined ? Symbol() : JSON.stringify([key, unit]);
        if (!groups.has(groupKey)) groups.set(groupKey, { key, ingredientId, name, reference, unit, uses: [], total: null });
        const group = groups.get(groupKey);
        const use = group.uses.at(-1);
        if (use?.day === day && use.meal === meal) {
          if (quantity !== null) use.quantity = roundQuantity(use.quantity + quantity);
        } else {
          group.uses.push({ day, meal, recipeId, quantity });
        }
        if (quantity !== null) group.total = roundQuantity((group.total ?? 0) + quantity);
      }
    }
    for (const { key: pantryKey, ingredientId, name, reference, unit, uses, total } of groups.values()) {
      const { key, status, need, have, shortBy } = pantryKey === undefined
        ? { key: null, status: 'unknown', need: total, have: null, shortBy: null }
        : checkTotal(pantry, reference, total, unit);
      ingredients.push({ key, ingredientId, name, unit, status, need, have, shortBy, uses });
      summary[status] += 1;
    }
    return { slots, ingredients, summary, hasShortage: summary.short > 0 || summary.missing > 0 };
  }

  function shoppingList(evaluation) {
    return evaluation.ingredients.filter(({ status }) => status !== 'ok').map(
      ({ ingredientId, name, unit, status, need, shortBy }) => ({
        ingredientId, name, quantity: status === 'short' ? shortBy : need, unit,
        reason: status === 'unknown' ? 'check' : status,
      })
    );
  }

  function suggestPlan(options) {
    const {
      pantry, recipes, days = 1, meals = MEALS, servings = 2,
      allowed = () => true, maxMinutes = null, genres = [],
    } = options ?? {};
    const plan = emptyPlan();
    let evaluation = evaluatePlan(plan, pantry, recipes);
    if ((days !== 1 && days !== 7) || !Array.isArray(meals) || !validServings(servings) ||
        typeof allowed !== 'function' || !Array.isArray(genres) ||
        (maxMinutes !== null && (!Number.isFinite(maxMinutes) || maxMinutes < 5 || maxMinutes > 180))) {
      return { plan, evaluation };
    }
    const candidates = [...indexRecipes(recipes).values()].filter((recipe) => allowed(recipe) &&
      (maxMinutes === null || (Number.isFinite(recipe.minutes) && recipe.minutes <= maxMinutes)) &&
      (genres.length === 0 || genres.includes(recipe.genre))
    );
    if (candidates.length === 0) return { plan, evaluation };

    for (const { day, meal, key } of SLOTS) {
      if (day > days || !meals.includes(meal)) continue;
      let best;
      for (const recipe of candidates) {
        const slot = { recipeId: recipe.id, servings };
        const trial = { version: VERSION, slots: { ...plan.slots, [key]: slot } };
        const result = evaluatePlan(trial, pantry, recipes);
        const repeats = evaluation.slots.filter(({ recipeId }) => recipeId === recipe.id);
        const { short, missing, ok } = result.summary;
        const score = [short, missing, Number(repeats.some((slot) => slot.day === day)), repeats.length,
          -ok, Number.isFinite(recipe.minutes) ? recipe.minutes : Infinity, recipe.id];
        const difference = best ? score.findIndex((value, index) => value !== best.score[index]) : -1;
        if (!best || (difference >= 0 && score[difference] < best.score[difference])) {
          best = { slot, score, evaluation: result };
        }
      }
      plan.slots[key] = best.slot;
      evaluation = best.evaluation;
    }
    return { plan, evaluation };
  }

  return {
    PLAN_STORAGE_KEY, MEALS, emptyPlan, sanitizePlan, loadPlan, savePlan, setSlot, clearSlot,
    parseAmount, recipeNeeds, evaluatePlan, shoppingList, suggestPlan,
  };
}));
