(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../plan/plan-core.js'), require('../src/catalog.js'));
  } else {
    root.RecipeApp = Object.assign(root.RecipeApp || {}, factory(root.RecipeApp, root.RecipeApp));
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (planCore, catalog) {
  'use strict';

  const SOURCES = Object.freeze({
    mext: '出典：文部科学省「日本食品標準成分表2020年版（八訂）」（https://www.mext.go.jp/a_menu/syokuhinseibun/mext_01110.html）を加工して作成',
    usda: '1 個の重さの目安：U.S. Department of Agriculture, Agricultural Research Service. FoodData Central, 2019. fdc.nal.usda.gov.',
  });
  const ESTIMATE_NOTE = '栄養の値は、食品成分表の値と材料の量からの推定です。調味料・油は含みません。実際の値とは異なります。医療上の助言ではありません。';
  const NUTRIENTS = Object.freeze([
    Object.freeze({ id: 'kcal', label: 'エネルギー', unit: 'kcal' }),
    Object.freeze({ id: 'protein', label: 'たんぱく質', unit: 'g' }),
    Object.freeze({ id: 'fat', label: '脂質', unit: 'g' }),
    Object.freeze({ id: 'carbs', label: '炭水化物', unit: 'g' }),
  ]);

  function food(foodNo, foodName, refusePct, per100g, note = '') {
    return Object.freeze({ foodNo, foodName, refusePct, per100g: Object.freeze(per100g), note });
  }

  const NUTRITION_DATA = Object.freeze({
    egg: food('12004', '鶏卵 全卵 生', 14,
      { kcal: 142, protein: 12.2, fat: 10.2, carbs: 0.4 }),
    rice: food('01088', 'こめ ［水稲めし］ 精白米 うるち米', 0,
      { kcal: 156, protein: 2.5, fat: 0.3, carbs: 37.1 }, '炊いたご飯の値です。'),
    onion: food('06153', '（たまねぎ類） たまねぎ りん茎 生', 6,
      { kcal: 33, protein: 1.0, fat: 0.1, carbs: 8.4 }),
    pork: food('11119', '＜畜肉類＞ ぶた ［大型種肉］ かたロース 脂身つき 生', 0,
      { kcal: 237, protein: 17.1, fat: 19.2, carbs: 0.1 },
      '部位で大きく変わります（もも 171、ばら 366 kcal／100 g）。かたロースの値を使っています。'),
    chicken: food('11221', '＜鳥肉類＞ にわとり ［若どり・主品目］ もも 皮つき 生', 0,
      { kcal: 190, protein: 16.6, fat: 14.2, carbs: 0 },
      '皮つきのもも肉の値です（むね肉・皮つきは 133 kcal／100 g）。'),
    kimchi: food('06236', 'はくさい 漬物 キムチ', 0,
      { kcal: 27, protein: 2.3, fat: 0.1, carbs: 5.4 }),
    'green-onion': food('06226', '（ねぎ類） 根深ねぎ 葉 軟白 生', 40,
      { kcal: 35, protein: 1.4, fat: 0.1, carbs: 8.3 }),
    tomato: food('06182', '（トマト類） 赤色トマト 果実 生', 3,
      { kcal: 20, protein: 0.7, fat: 0.1, carbs: 4.7 }),
    tofu: food('04033', 'だいず ［豆腐・油揚げ類］ 絹ごし豆腐', 0,
      { kcal: 56, protein: 5.3, fat: 3.5, carbs: 2.0 }),
    wakame: food('09040', 'わかめ 乾燥わかめ 素干し', 0,
      { kcal: 164, protein: 13.6, fat: 1.6, carbs: 41.3 }, '乾燥の値です。'),
    spaghetti: food('01063', 'こむぎ ［マカロニ・スパゲッティ類］ マカロニ・スパゲッティ 乾', 0,
      { kcal: 347, protein: 12.9, fat: 1.8, carbs: 73.1 }, '乾燥の値です（ゆでる前の重さ）。'),
    sausage: food('11186', '＜畜肉類＞ ぶた ［ソーセージ類］ ウインナーソーセージ', 0,
      { kcal: 319, protein: 11.5, fat: 30.6, carbs: 3.3 }),
    cheese: food('13040', '＜牛乳及び乳製品＞ （チーズ類） プロセスチーズ', 0,
      { kcal: 313, protein: 22.7, fat: 26.0, carbs: 1.3 }),
  });

  const PIECE_WEIGHTS = Object.freeze({
    egg: Object.freeze({ grams: 50, source: 'USDA FoodData Central SR Legacy 171287「Egg, whole, raw, fresh」large = 50 g' }),
    onion: Object.freeze({ grams: 110, source: 'USDA FoodData Central SR Legacy 170000「Onions, raw」medium (2-1/2" dia) = 110 g' }),
    tomato: Object.freeze({ grams: 123, source: 'USDA FoodData Central SR Legacy 170457「Tomatoes, red, ripe, raw」medium whole = 123 g' }),
  });

  function rawIngredient(need, fromRecipe = false) {
    const { ingredientId, name, quantity, unit } = need ?? {};
    const food = typeof ingredientId === 'string' && Object.hasOwn(NUTRITION_DATA, ingredientId)
      ? NUTRITION_DATA[ingredientId] : null;
    const line = {
      ingredientId: typeof ingredientId === 'string' ? ingredientId : null,
      name: typeof name === 'string' ? name : '',
      status: 'unknown', reason: null, grams: null, nutrients: null, note: food?.note ?? '',
    };
    if (!food) line.reason = 'no_data';
    else if (quantity === null) line.reason = 'no_quantity';
    else if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) line.reason = 'invalid_quantity';
    else if (unit === 'g' || unit === 'kg') {
      line.grams = unit === 'kg' ? quantity * 1000 : quantity;
      line.status = 'weight';
    } else if (unit === 'piece') {
      if (Object.hasOwn(PIECE_WEIGHTS, ingredientId)) {
        line.grams = quantity * PIECE_WEIGHTS[ingredientId].grams;
        line.status = 'piece';
      } else {
        line.reason = 'no_piece_weight';
      }
    } else {
      line.reason = 'unsupported_unit';
    }
    if (line.grams !== null) {
      // recipeNeeds の小数 2 桁の量を整数の 0.01 g 単位に戻します。
      const centigrams = fromRecipe ? Math.round(line.grams * 100) : line.grams * 100;
      line.nutrients = Object.fromEntries(NUTRIENTS.map(({ id }) => [id, food.per100g[id] * 10 * centigrams]));
    }
    return line;
  }

  function sumRaw(values) {
    let total = null;
    for (const value of values) {
      if (value === null) continue;
      if (total === null) total = { ...value };
      else for (const { id } of NUTRIENTS) total[id] += value[id];
    }
    return total;
  }

  function roundNutrients(raw, servings = 1) {
    if (raw === null) return null;
    return Object.fromEntries(NUTRIENTS.map(({ id }) => {
      const factor = id === 'kcal' ? 1 : 10;
      const scaled = raw[id] / (100_000 / factor * servings);
      return [id, Math.round(scaled + Number.EPSILON * scaled) / factor];
    }));
  }

  function roundLine(line) {
    return { ...line, nutrients: roundNutrients(line.nutrients) };
  }

  function estimateIngredient(need) {
    return roundLine(rawIngredient(need));
  }

  function usedSources(total, hasPieceEstimate) {
    if (total === null) return [];
    return hasPieceEstimate ? [SOURCES.mext, SOURCES.usda] : [SOURCES.mext];
  }

  function recipeEstimate(recipe, servings) {
    const rawLines = planCore.recipeNeeds(recipe, servings).map((need) => rawIngredient(need, true));
    const rawTotal = sumRaw(rawLines.map(({ nutrients }) => nutrients));
    const counted = { weight: 0, piece: 0, unknown: 0 };
    for (const { status } of rawLines) counted[status] += 1;
    const hasPieceEstimate = counted.piece > 0;
    const estimate = {
      servings, lines: rawLines.map(roundLine),
      total: roundNutrients(rawTotal), perServing: roundNutrients(rawTotal, servings),
      counted, complete: rawLines.length > 0 && counted.unknown === 0, hasPieceEstimate,
      sources: usedSources(rawTotal, hasPieceEstimate), note: ESTIMATE_NOTE,
    };
    return { estimate, rawTotal };
  }

  function estimateRecipe(recipe, servings) {
    return recipeEstimate(recipe, servings).estimate;
  }

  function estimatePlan(plan, recipes = catalog.RECIPES) {
    const { slots } = planCore.sanitizePlan(plan);
    const byId = new Map();
    for (const recipe of Array.isArray(recipes) ? recipes : []) {
      if (typeof recipe?.id === 'string' && !byId.has(recipe.id)) byId.set(recipe.id, recipe);
    }

    const groups = new Map();
    // 整形済みの枠は日付順、朝・昼・夜の順です。
    for (const [key, { recipeId, servings }] of Object.entries(slots)) {
      const [dayText, meal] = key.split(':');
      const day = Number(dayText);
      const recipe = byId.get(recipeId);
      const { estimate, rawTotal } = recipe ? recipeEstimate(recipe, servings) : { estimate: null, rawTotal: null };
      const slot = { meal, recipeId, status: recipe ? 'counted' : 'unknown_recipe', estimate };
      if (!groups.has(day)) groups.set(day, []);
      groups.get(day).push({ slot, rawTotal });
    }

    const rawDays = [];
    const days = Array.from(groups, ([day, group]) => {
      const slots = group.map(({ slot }) => slot);
      const rawTotal = sumRaw(group.map((entry) => entry.rawTotal));
      rawDays.push(rawTotal);
      return {
        day, slots, total: roundNutrients(rawTotal),
        counted: slots.filter(({ status }) => status === 'counted').length,
        complete: slots.every(({ estimate }) => estimate?.counted.unknown === 0),
        hasPieceEstimate: slots.some(({ estimate }) => estimate?.hasPieceEstimate),
      };
    });
    const rawTotal = sumRaw(rawDays);
    const hasPieceEstimate = days.some((day) => day.hasPieceEstimate);
    return {
      days, total: roundNutrients(rawTotal), complete: days.length > 0 && days.every((day) => day.complete),
      hasPieceEstimate, sources: usedSources(rawTotal, hasPieceEstimate), note: ESTIMATE_NOTE,
    };
  }

  return { estimateIngredient, estimateRecipe, estimatePlan, NUTRIENTS, NUTRITION_DATA, PIECE_WEIGHTS, SOURCES, ESTIMATE_NOTE };
}));
