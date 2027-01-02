(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../src/catalog.js'), require('../pantry/pantry-core.js'));
  } else {
    root.RecipeApp = Object.assign(root.RecipeApp || {}, factory(root.RecipeApp, root.RecipeApp));
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (catalog, pantry) {
  'use strict';

  const VERSION = 1;
  const PROFILE_STORAGE_KEY = 'recipe-app:profile:v1';
  const AVOID_LIMIT = 30;
  const GOAL_LIMIT = 4;
  const CONTROL = /\p{Cc}/u;

  const ALLERGENS = Object.freeze({
    egg: {
      label: '卵', ingredientIds: ['egg'],
      aliases: ['卵', 'たまご', '玉子', '계란', '달걀', 'egg', 'eggs', '鸡蛋', '蛋'],
    },
    milk: {
      label: '乳', ingredientIds: ['cheese'],
      aliases: ['牛乳', '乳', 'ミルク', 'バター', 'チーズ', '粉チーズ', 'とろけるチーズ', 'ピザ用チーズ', '우유', '치즈', 'milk', 'butter', 'cheese', '牛奶', '奶酪', '起司'],
    },
    wheat: {
      label: '小麦', ingredientIds: ['spaghetti'],
      aliases: ['小麦', 'パン', 'うどん', 'パスタ', 'スパゲッティ', '밀', 'spaghetti', 'pasta', 'wheat', '意大利面', '小麦粉'],
    },
    soy: {
      label: '大豆', ingredientIds: ['tofu', 'soy-sauce', 'miso'],
      aliases: ['大豆', '豆腐', 'しょうゆ', '醤油', 'みそ', '味噌', '두부', '간장', '된장', 'tofu', 'soy', 'soybean', '酱油'],
    },
    sesame: {
      label: 'ごま', ingredientIds: ['sesame-oil'],
      aliases: ['ごま', '胡麻', 'ゴマ', '白ごま', 'ごま油', '참깨', '참기름', 'sesame', '芝麻', '香油'],
    },
    pork: {
      label: '豚肉', ingredientIds: ['pork'],
      aliases: ['豚肉', '豚', '돼지고기', 'pork', '猪肉'],
    },
    chicken: {
      label: '鶏肉', ingredientIds: ['chicken', 'chicken-stock'],
      aliases: ['鶏肉', '鶏', '닭고기', 'chicken', '鸡肉', '鶏がらスープ'],
    },
    fish: {
      label: '魚介・だし', ingredientIds: ['dashi', 'wakame'],
      aliases: ['魚', 'さかな', 'だし', '出汁', 'かつお', 'わかめ', '생선', '다시', 'fish', 'dashi', '鱼'],
    },
    shrimp: {
      label: 'えび', ingredientIds: [],
      aliases: ['えび', 'エビ', '海老', '蝦', '虾', '새우', 'shrimp', 'shrimps', 'prawn', 'prawns', '桜えび', '車海老', '芝えび'],
    },
    crab: {
      label: 'かに', ingredientIds: [],
      aliases: ['かに', 'カニ', '蟹', '螃蟹', '게', 'crab', 'crabs', 'ずわいがに', 'たらばがに', '毛がに'],
    },
    buckwheat: {
      label: 'そば', ingredientIds: [],
      aliases: ['そば', 'ソバ', '蕎麦', '荞麦', '메밀', 'buckwheat', 'soba', 'そば粉', '蕎麦粉'],
    },
    peanut: {
      label: '落花生', ingredientIds: [],
      aliases: ['落花生', 'ピーナッツ', 'ピーナツ', '南京豆', '花生', '땅콩', 'peanut', 'peanuts', 'groundnut'],
    },
    walnut: {
      label: 'くるみ', ingredientIds: [],
      aliases: ['くるみ', 'クルミ', '胡桃', '核桃', '호두', 'walnut', 'walnuts'],
    },
    cashew: {
      label: 'カシューナッツ', ingredientIds: [],
      aliases: ['カシューナッツ', 'カシュー', '캐슈넛', '腰果', 'cashew', 'cashews', 'cashew nut', 'cashew nuts'],
    },
  });
  for (const allergen of Object.values(ALLERGENS)) {
    Object.freeze(allergen.ingredientIds);
    Object.freeze(allergen.aliases);
    Object.freeze(allergen);
  }

  const PROFILE_GOALS = Object.freeze({
    balanced: 'バランス',
    low_sodium: '塩分控えめ',
    high_protein: '高たんぱく',
    more_vegetables: '野菜多め',
    low_calorie: '低カロリー',
    low_sugar: '糖質控えめ',
    low_fat: '脂質控えめ',
  });
  const GOAL_IDS = Object.freeze(Object.keys(PROFILE_GOALS));

  const PROFILE_ERRORS = Object.freeze({
    empty_name: '避けたい食材の名前を入力してください。',
    name_too_long: '名前は 40 文字までです。',
    invalid_name: 'この名前は使えません。',
    duplicate: (existingName) => `「${existingName}」はすでに登録されています。`,
    limit: '登録できるのは 30 件までです。',
    invalid_servings: '人数は 1〜10 の整数で入力してください。',
    invalid_minutes: '調理時間は 5〜180 分の整数で入力してください。',
    too_many_goals: '健康の目標は 4 つまで選べます。',
  });

  const allergenIds = Object.keys(ALLERGENS);
  const allergenByAlias = new Map(Object.entries(ALLERGENS).flatMap(([id, { aliases }]) =>
    aliases.map((alias) => [normalizeName(alias).toLowerCase(), id])
  ));
  const genreIds = catalog.GENRES.map(({ id }) => id);
  const labelsById = new Map(catalog.ITEMS.map(({ id, label }) => [id, label]));

  function normalizeName(text) {
    return typeof text === 'string' ? text.normalize('NFKC').trim().replace(/\s+/g, ' ') : '';
  }

  function nameError(raw, name) {
    if (!name) return 'empty_name';
    if (CONTROL.test(raw)) return 'invalid_name';
    if ([...name].length > 40) return 'name_too_long';
    return null;
  }

  function normalizeAvoidName(text) {
    const name = normalizeName(text);
    const error = nameError(text, name);
    if (error) return { error };
    return { name, ingredientId: pantry.resolveName(name).ingredientId };
  }

  function avoidNameKey(name) {
    return normalizeName(name).toLowerCase().replace(/\s/g, '');
  }

  function avoidKey({ name, ingredientId }) {
    return ingredientId === null ? `n:${avoidNameKey(name)}` : `i:${ingredientId}`;
  }

  function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function asArray(value) {
    return Array.isArray(value) ? value : [];
  }

  function selectIds(values, allowed) {
    return [...new Set(asArray(values).filter((id) => allowed.includes(id)))];
  }

  function orderedAllergens(values) {
    return allergenIds.filter((id) => asArray(values).includes(id));
  }

  function integerOrNull(value, min, max) {
    return Number.isInteger(value) && value >= min && value <= max ? value : null;
  }

  function emptyProfile() {
    return { version: VERSION, allergens: [], avoid: [], goals: [], genres: [], servings: null, maxMinutes: null };
  }

  function sanitizeProfile(raw) {
    if (!isRecord(raw) || raw.version !== VERSION) return emptyProfile();

    const avoid = [];
    const keys = new Set();
    for (const entry of asArray(raw.avoid)) {
      if (!isRecord(entry)) continue;
      const name = normalizeName(entry.name);
      if (nameError(entry.name, name)) continue;
      const { ingredientId } = entry;
      // 辞書が更新されても登録時の ID を保つ。
      if (ingredientId !== null && (typeof ingredientId !== 'string' || !ingredientId || /[\s\p{Cc}]/u.test(ingredientId))) continue;
      const item = { name, ingredientId };
      const key = avoidKey(item);
      if (keys.has(key)) continue;
      keys.add(key);
      avoid.push(item);
      if (avoid.length === AVOID_LIMIT) break;
    }

    return {
      version: VERSION,
      allergens: orderedAllergens(raw.allergens),
      avoid,
      goals: selectIds(raw.goals, GOAL_IDS).slice(0, GOAL_LIMIT),
      genres: selectIds(raw.genres, genreIds),
      servings: integerOrNull(raw.servings, 1, 10),
      maxMinutes: integerOrNull(raw.maxMinutes, 5, 180),
    };
  }

  function loadProfile(storage) {
    try {
      const stored = storage?.getItem(PROFILE_STORAGE_KEY);
      return typeof stored === 'string' ? sanitizeProfile(JSON.parse(stored)) : emptyProfile();
    } catch {
      return emptyProfile();
    }
  }

  function saveProfile(storage, profile) {
    try {
      storage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(sanitizeProfile(profile)));
      return true;
    } catch {
      return false;
    }
  }

  function updateProfile(profile, changes) {
    return { ok: true, profile: { ...sanitizeProfile(profile), ...changes } };
  }

  function setAllergens(profile, ids) {
    return updateProfile(profile, { allergens: orderedAllergens(ids) });
  }

  function setGoals(profile, ids) {
    const goals = selectIds(ids, GOAL_IDS);
    if (goals.length > GOAL_LIMIT) return { ok: false, code: 'too_many_goals' };
    return updateProfile(profile, { goals });
  }

  function setGenres(profile, ids) {
    return updateProfile(profile, { genres: selectIds(ids, genreIds) });
  }

  function setInteger(profile, field, value, min, max, code) {
    const input = typeof value === 'string' ? value.normalize('NFKC').trim() : value;
    if (input === null || input === '') return updateProfile(profile, { [field]: null });
    const numeric = typeof input === 'string' && /^[0-9]+$/.test(input) ? Number(input) : input;
    const integer = integerOrNull(numeric, min, max);
    if (integer === null) return { ok: false, code };
    return updateProfile(profile, { [field]: integer });
  }

  function setServings(profile, value) {
    return setInteger(profile, 'servings', value, 1, 10, 'invalid_servings');
  }

  function setMaxMinutes(profile, value) {
    return setInteger(profile, 'maxMinutes', value, 5, 180, 'invalid_minutes');
  }

  function addAvoid(profile, text) {
    const item = normalizeAvoidName(text);
    if (item.error) return { ok: false, code: item.error };

    const current = sanitizeProfile(profile);
    const key = avoidKey(item);
    const duplicate = current.avoid.find((entry) => avoidKey(entry) === key);
    if (duplicate) return { ok: false, code: 'duplicate', existingName: duplicate.name };
    if (current.avoid.length >= AVOID_LIMIT) return { ok: false, code: 'limit' };
    current.avoid.push(item);
    return { ok: true, profile: current };
  }

  function removeAvoid(profile, index) {
    const current = sanitizeProfile(profile);
    current.avoid = current.avoid.filter((entry, position) => position !== index);
    return current;
  }

  function resolveAllergen(text) {
    return allergenByAlias.get(normalizeName(text).toLowerCase()) ?? null;
  }

  function checkIngredients(profile, ingredients) {
    const { allergens, avoid } = sanitizeProfile(profile);
    const conflicts = [];
    for (const { id, label, name = label } of ingredients) {
      const allergen = resolveAllergen(label);
      for (const key of allergens) {
        if (allergen === key || ALLERGENS[key].ingredientIds.includes(id)) {
          conflicts.push({ type: 'allergen', key, ingredient: name });
        }
      }
      const nameKey = avoidNameKey(name);
      for (const entry of avoid) {
        if ((entry.ingredientId !== null && entry.ingredientId === id) || avoidNameKey(entry.name) === nameKey) {
          conflicts.push({ type: 'avoid', key: avoidKey(entry), ingredient: name });
        }
      }
    }
    // safe は、この照合で衝突が見つからなかったことだけを表す。
    return { safe: conflicts.length === 0, conflicts };
  }

  function checkRecipe(profile, recipe) {
    const ingredients = asArray(recipe?.ingredients).filter(isRecord).map(({ id, label }) => ({
      id, label, name: label ?? labelsById.get(id) ?? id,
    }));
    return checkIngredients(profile, ingredients);
  }

  function checkNames(profile, names) {
    const ingredients = asArray(names).filter((name) => typeof name === 'string').map((label) => ({
      id: pantry.resolveName(label).ingredientId, label,
    }));
    return checkIngredients(profile, ingredients);
  }

  return {
    PROFILE_STORAGE_KEY, ALLERGENS, GOAL_IDS, PROFILE_GOALS, PROFILE_ERRORS,
    emptyProfile, sanitizeProfile, loadProfile, saveProfile,
    setAllergens, setGoals, setGenres, setServings, setMaxMinutes,
    normalizeAvoidName, addAvoid, removeAvoid, resolveAllergen, checkRecipe, checkNames,
  };
}));
