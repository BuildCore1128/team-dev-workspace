'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const { deepFreeze, root } = require('../helpers/load.js');
const { RECIPES } = require('../../src/catalog.js');
const {
  PROFILE_STORAGE_KEY, ALLERGENS, GOAL_IDS, PROFILE_GOALS, PROFILE_ERRORS,
  emptyProfile, sanitizeProfile, loadProfile, saveProfile,
  setAllergens, setGoals, setGenres, setServings, setMaxMinutes,
  normalizeAvoidName, addAvoid, removeAvoid, resolveAllergen, checkRecipe, checkNames,
} = require('../../profile/profile-core.js');

const PROFILE_KEY = 'recipe-app:profile:v1';
const EMPTY = deepFreeze({ version: 1, allergens: [], avoid: [], goals: [], genres: [], servings: null, maxMinutes: null });
const ALIASES = {
  egg: ['卵', 'たまご', '玉子', '계란', '달걀', 'egg', 'eggs', '鸡蛋', '蛋'],
  milk: ['牛乳', '乳', 'ミルク', 'バター', 'チーズ', '粉チーズ', 'とろけるチーズ', 'ピザ用チーズ', '우유', '치즈', 'milk', 'butter', 'cheese', '牛奶', '奶酪', '起司'],
  wheat: ['小麦', 'パン', 'うどん', 'パスタ', 'スパゲッティ', '밀', 'spaghetti', 'pasta', 'wheat', '意大利面', '小麦粉'],
  soy: ['大豆', '豆腐', 'しょうゆ', '醤油', 'みそ', '味噌', '두부', '간장', '된장', 'tofu', 'soy', 'soybean', '豆腐', '酱油'],
  sesame: ['ごま', '胡麻', 'ゴマ', '白ごま', 'ごま油', '참깨', '참기름', 'sesame', '芝麻', '香油'],
  pork: ['豚肉', '豚', '돼지고기', 'pork', '猪肉'],
  chicken: ['鶏肉', '鶏', '닭고기', 'chicken', '鸡肉'],
  fish: ['魚', 'さかな', 'だし', '出汁', 'かつお', 'わかめ', '생선', '다시', 'fish', 'dashi', '鱼'],
  shrimp: ['えび', 'エビ', '海老', '蝦', '虾', '새우', 'shrimp', 'shrimps', 'prawn', 'prawns', '桜えび', '車海老', '芝えび'],
  crab: ['かに', 'カニ', '蟹', '螃蟹', '게', 'crab', 'crabs', 'ずわいがに', 'たらばがに', '毛がに'],
  buckwheat: ['そば', 'ソバ', '蕎麦', '荞麦', '메밀', 'buckwheat', 'soba', 'そば粉', '蕎麦粉'],
  peanut: ['落花生', 'ピーナッツ', 'ピーナツ', '南京豆', '花生', '땅콩', 'peanut', 'peanuts', 'groundnut'],
  walnut: ['くるみ', 'クルミ', '胡桃', '核桃', '호두', 'walnut', 'walnuts'],
  cashew: ['カシューナッツ', 'カシュー', '캐슈넛', '腰果', 'cashew', 'cashews', 'cashew nut', 'cashew nuts'],
};

// PROFILE §8 の PM が手で照合した期待値。
const RECIPE_ALLERGENS = {
  'kr-pork-kimchi': { pork: ['豚肉'], soy: ['しょうゆ'], sesame: ['白ごま'] },
  'kr-kimchi-chahan': { egg: ['卵'], soy: ['しょうゆ'], sesame: ['ごま油', '白ごま'] },
  'kr-egg-soup': { egg: ['卵'], chicken: ['鶏がらスープの素'], sesame: ['ごま油'] },
  'cn-onion-egg-chahan': { egg: ['卵'] },
  'cn-tomato-egg': { egg: ['卵'] },
  'jp-oyakodon': { chicken: ['鶏肉'], egg: ['卵'], soy: ['しょうゆ'] },
  'jp-tamagoyaki': { egg: ['卵'] },
  'jp-tofu-miso-soup': { soy: ['豆腐', 'みそ'], fish: ['だし', 'わかめ'] },
  'west-napolitan': { wheat: ['スパゲッティ'], milk: ['粉チーズ'] },
  'west-cheese-omelet': { egg: ['卵'], milk: ['チーズ'] },
};

test('PF-U01 empty conditions are fresh and invalid stored profiles fall back to empty', () => {
  const empty = emptyProfile();
  assert.deepEqual(empty, EMPTY);
  empty.allergens.push('egg');
  assert.deepEqual(emptyProfile(), EMPTY);

  for (const raw of [undefined, null, false, 1, 'profile', [], {}, { ...EMPTY, version: 2 }, { version: '1' }]) {
    assert.deepEqual(sanitizeProfile(raw), EMPTY);
  }
  for (const stored of [undefined, null, {}, '', '{', 'null', '[]', '{"version":2,"servings":2}']) {
    assert.deepEqual(loadProfile({ getItem: () => stored }), EMPTY);
  }
  const unavailable = {
    getItem() { throw new Error('read rejected'); },
    setItem() { throw new Error('write rejected'); },
  };
  assert.deepEqual(loadProfile(unavailable), EMPTY);
  assert.deepEqual(loadProfile(null), EMPTY);
  assert.equal(saveProfile(unavailable, EMPTY), false);
  assert.equal(saveProfile(null, EMPTY), false);
});

test('PF-U02 sanitizing rescues valid fields, validates avoid shapes and preserves stored IDs', () => {
  const raw = deepFreeze({
    ...EMPTY,
    allergens: ['fish', 'egg', 'soba', 'wheat', 'fish', null],
    goals: ['more_vegetables', 'unknown', 'low_sodium', 'more_vegetables', 'balanced', 'low_fat', 'low_sugar'],
    genres: ['western', 1, 'japanese', 'western', 'unknown'],
    avoid: [
      { name: '　卵　', ingredientId: null },
      { name: ' 卵 ', ingredientId: 'retired-id' },
      { name: '　Ｓｅａ　　Ｋａｌｅ　', ingredientId: null },
      { name: 'seaKale', ingredientId: null },
      { name: '同じ ID', ingredientId: 'retired-id' },
      { name: 'しょうゆ', ingredientId: 'soy-sauce' },
      null, 'トマト', [], { name: '玉ねぎ' }, { name: 'ねぎ', ingredientId: {} },
      { name: '油', ingredientId: '' }, { name: '油', ingredientId: 'a b' },
      { name: '', ingredientId: null }, { name: '塩\n', ingredientId: 'salt' },
      { name: '😀'.repeat(41), ingredientId: null },
    ],
    servings: 11,
    maxMinutes: 20,
    extra: 'discard',
  });
  assert.deepEqual(sanitizeProfile(raw), {
    ...EMPTY,
    allergens: ['egg', 'wheat', 'fish'],
    goals: ['more_vegetables', 'low_sodium', 'balanced', 'low_fat'],
    genres: ['western', 'japanese'],
    avoid: [
      { name: '卵', ingredientId: null },
      { name: '卵', ingredientId: 'retired-id' },
      { name: 'Sea Kale', ingredientId: null },
      { name: 'しょうゆ', ingredientId: 'soy-sauce' },
    ],
    maxMinutes: 20,
  });
  assert.deepEqual(sanitizeProfile({ version: 1, allergens: 'egg', goals: {}, genres: 2, avoid: '鶏肉', servings: 2, maxMinutes: 181 }), {
    ...EMPTY, servings: 2,
  });
  assert.deepEqual(sanitizeProfile({ version: 1, servings: '2', maxMinutes: '20' }), EMPTY);
});

test('PF-U03 sanitizing keeps the first 30 valid distinct avoid entries', () => {
  const entries = Array.from({ length: 31 }, (_, index) => ({ name: `食材 ${index}`, ingredientId: null }));
  const avoid = deepFreeze([null, entries[0], { name: '食材0', ingredientId: null }, ...entries.slice(1)]);
  assert.deepEqual(sanitizeProfile({ ...EMPTY, avoid }).avoid, entries.slice(0, 30));
});

test('PF-U04 all specified aliases resolve and normalized aliases have unique owners', () => {
  assert.deepEqual(Object.keys(ALLERGENS), Object.keys(ALIASES));
  assert.deepEqual(Object.values(ALLERGENS).map(({ label }) => label), ['卵', '乳', '小麦', '大豆', 'ごま', '豚肉', '鶏肉', '魚介・だし', 'えび', 'かに', 'そば', '落花生', 'くるみ', 'カシューナッツ']);
  for (const [id, aliases] of Object.entries(ALIASES)) {
    for (const alias of aliases) assert.equal(resolveAllergen(alias), id, alias);
  }
  assert.equal(resolveAllergen('　ＥｇＧ　 '), 'egg');
  for (const text of [undefined, ' ', 'eggplant', 'milk chocolate', '卵焼き']) {
    assert.equal(resolveAllergen(text), null);
  }

  assert.ok(Object.isFrozen(ALLERGENS));
  const seen = new Set();
  for (const [id, entry] of Object.entries(ALLERGENS)) {
    assert.ok(Object.isFrozen(entry) && Object.isFrozen(entry.ingredientIds) && Object.isFrozen(entry.aliases), id);
    for (const alias of entry.aliases) {
      const key = alias.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
      assert.ok(!seen.has(key), `duplicate alias: ${alias}`);
      seen.add(key);
      assert.equal(resolveAllergen(alias), id, alias);
    }
  }
});

test('PF-U05 the hand-checked allergen matrix covers the entire catalog', () => {
  assert.deepEqual(RECIPES.map(({ id }) => id).sort(), Object.keys(RECIPE_ALLERGENS).sort());
});

for (const [recipeId, expected] of Object.entries(RECIPE_ALLERGENS)) {
  test(`PF-U05 allergen matrix for ${recipeId}`, () => {
    const recipe = deepFreeze(structuredClone(RECIPES.find(({ id }) => id === recipeId)));
    const allergens = Object.keys(ALIASES);
    const all = checkRecipe(deepFreeze({ ...EMPTY, allergens }), recipe);
    assert.equal(all.safe, false);
    const expectedConflicts = [];
    for (const key of allergens) {
      const conflicts = (expected[key] ?? []).map((ingredient) => ({ type: 'allergen', key, ingredient }));
      expectedConflicts.push(...conflicts);
      const actual = checkRecipe(deepFreeze({ ...EMPTY, allergens: [key] }), recipe);
      assert.equal(actual.safe, conflicts.length === 0, key);
      assert.deepEqual(actual.conflicts.sort((a, b) => a.ingredient.localeCompare(b.ingredient)),
        conflicts.sort((a, b) => a.ingredient.localeCompare(b.ingredient)), key);
    }
    assert.deepEqual(all.conflicts.map((conflict) => JSON.stringify(conflict)).sort(),
      expectedConflicts.map((conflict) => JSON.stringify(conflict)).sort());
  });
}

test('PF-U06 sausage, ketchup and mirin require package checks even when no conflict is found', () => {
  const profile = deepFreeze({ ...EMPTY, allergens: Object.keys(ALIASES) });
  // 加工品の原材料は、パッケージで確認してください。
  for (const id of ['sausage', 'ketchup', 'mirin']) {
    assert.deepEqual(checkRecipe(profile, { ingredients: [{ id, amount: '少々' }] }), { safe: true, conflicts: [] }, id);
  }
  const names = ['ソーセージ', 'ウインナー', 'ケチャップ', 'みりん', 'sausage', 'ketchup', 'mirin'];
  for (const name of names) assert.equal(resolveAllergen(name), null, name);
  assert.deepEqual(checkNames(profile, names), { safe: true, conflicts: [] });
});

test('PF-U07 names match the allergen aliases or pantry IDs and exact avoid names', () => {
  const profile = deepFreeze({
    ...EMPTY,
    allergens: ['chicken', 'egg'],
    avoid: [
      { name: '卵', ingredientId: 'egg' },
      { name: '鶏肉', ingredientId: 'chicken' },
      { name: 'ほうれん草', ingredientId: null },
      { name: 'Sea Kale', ingredientId: null },
    ],
  });
  assert.equal(resolveAllergen('鶏がらスープ'), 'chicken');
  const names = deepFreeze(['鶏がらスープ', '鶏', 'chicken stock', '鶏肉団子', '계란', 'ほうれん草', 'ほうれん草パウダー', ' ＳＥＡ　　Ｋａｌｅ ']);
  assert.deepEqual(checkNames(profile, names), {
    safe: false,
    conflicts: [
      { type: 'allergen', key: 'chicken', ingredient: '鶏がらスープ' },
      { type: 'allergen', key: 'chicken', ingredient: '鶏' },
      { type: 'allergen', key: 'chicken', ingredient: 'chicken stock' },
      { type: 'allergen', key: 'egg', ingredient: '계란' },
      { type: 'avoid', key: 'i:egg', ingredient: '계란' },
      { type: 'avoid', key: 'n:ほうれん草', ingredient: 'ほうれん草' },
      { type: 'avoid', key: 'n:seakale', ingredient: ' ＳＥＡ　　Ｋａｌｅ ' },
    ],
  });
  assert.deepEqual(checkNames(profile, ['鶏肉団子', '豚骨', 'sea kale powder']), { safe: true, conflicts: [] });
});

test('PF-U08 recipes match both ID and label, including exact stored names and optional ingredients', () => {
  const profile = deepFreeze({
    ...EMPTY,
    allergens: ['egg', 'milk'],
    avoid: [
      { name: '계란', ingredientId: 'egg' },
      { name: '豚肉', ingredientId: null },
      { name: '白ごま', ingredientId: null },
    ],
  });
  const recipe = deepFreeze({ ingredients: [
    { id: 'egg', label: 'チーズ', amount: '1個' },
    { id: 'pork', amount: '100g' },
    { label: '白　ごま', kind: 'optional', amount: '少々' },
    { label: '白ごまペースト', amount: '少々' },
  ] });
  assert.deepEqual(checkRecipe(profile, recipe), {
    safe: false,
    conflicts: [
      { type: 'allergen', key: 'egg', ingredient: 'チーズ' },
      { type: 'allergen', key: 'milk', ingredient: 'チーズ' },
      { type: 'avoid', key: 'i:egg', ingredient: 'チーズ' },
      { type: 'avoid', key: 'n:豚肉', ingredient: '豚肉' },
      { type: 'avoid', key: 'n:白ごま', ingredient: '白　ごま' },
    ],
  });
  assert.deepEqual(checkRecipe(profile, { ingredients: [{ label: 'eggplant' }] }), { safe: true, conflicts: [] });
});

test('PF-U09 avoid registration normalizes display names and deduplicates by ID or exact name key', () => {
  assert.deepEqual(normalizeAvoidName('　Ｓｅａ　　Ｋａｌｅ　'), { name: 'Sea Kale', ingredientId: null });
  assert.deepEqual(normalizeAvoidName(' 간장 '), { name: '간장', ingredientId: 'soy-sauce' });
  const added = addAvoid(EMPTY, '　卵　');
  assert.deepEqual(added, { ok: true, profile: { ...EMPTY, avoid: [{ name: '卵', ingredientId: 'egg' }] } });
  const profile = deepFreeze(addAvoid(deepFreeze(added.profile), 'Sea Kale').profile);
  for (const alias of ['계란', 'ＥＧＧ', '鸡蛋']) {
    assert.deepEqual(addAvoid(profile, alias), { ok: false, code: 'duplicate', existingName: '卵' });
  }
  assert.deepEqual(addAvoid(profile, '　ＳＥＡＫＡＬＥ '), { ok: false, code: 'duplicate', existingName: 'Sea Kale' });
  assert.deepEqual(addAvoid(profile, '간장').profile.avoid[2], { name: '간장', ingredientId: 'soy-sauce' });
  assert.deepEqual(removeAvoid(profile, 0), { ...EMPTY, avoid: [{ name: 'Sea Kale', ingredientId: null }] });
  for (const index of [-1, 2, '0', 0.5]) assert.deepEqual(removeAvoid(profile, index), profile);
  assert.notEqual(removeAvoid(profile, 2).avoid[0], profile.avoid[0]);
});

test('PF-U10 name validation uses code points and reports only the first error, even at capacity', () => {
  const maxName = '😀'.repeat(40);
  assert.deepEqual(normalizeAvoidName(`　${maxName}　`), { name: maxName, ingredientId: null });
  const avoid = deepFreeze(Array.from({ length: 30 }, (_, index) => ({ name: `食材 ${index}`, ingredientId: null })));
  assert.equal(addAvoid({ ...EMPTY, avoid: avoid.slice(1) }, maxName).profile.avoid.length, 30);
  const full = deepFreeze({ ...EMPTY, avoid });
  for (const [input, error] of [
    ['', 'empty_name'], ['\t\n　', 'empty_name'], [2, 'empty_name'],
    ['\u0000', 'invalid_name'], ['塩\t', 'invalid_name'], [`${maxName}😀\n`, 'invalid_name'],
    [`${maxName}😀`, 'name_too_long'],
  ]) {
    assert.deepEqual(normalizeAvoidName(input), { error });
    assert.deepEqual(addAvoid(full, input), { ok: false, code: error });
  }
  assert.deepEqual(addAvoid(full, '食材0'), { ok: false, code: 'duplicate', existingName: '食材 0' });
  assert.deepEqual(addAvoid(full, '別の食材'), { ok: false, code: 'limit' });
});

test('PF-U11 setters enforce integer bounds and accept decimal text or an unspecified value', () => {
  const profile = deepFreeze({ ...EMPTY, servings: 3, maxMinutes: 20 });
  for (const [setter, field, code, goodValues, badValues] of [
    [setServings, 'servings', 'invalid_servings', [[1, 1], [10, 10], ['2', 2], ['　２　', 2]], [0, 11]],
    [setMaxMinutes, 'maxMinutes', 'invalid_minutes', [[5, 5], [180, 180], ['20', 20]], [4, 181]],
  ]) {
    for (const [input, value] of [...goodValues, [null, null], ['', null], ['　', null]]) {
      assert.deepEqual(setter(profile, input), { ok: true, profile: { ...profile, [field]: value } });
    }
    for (const input of [...badValues, 2.5, NaN, Infinity, false, undefined, [], '0xA', '1e1', '2.5']) {
      assert.deepEqual(setter(profile, input), { ok: false, code });
    }
  }
});

test('PF-U12 selectors keep allowed distinct IDs and reject a fifth accepted goal', () => {
  const profile = deepFreeze({ ...EMPTY, servings: 2 });
  assert.deepEqual(setAllergens(profile, Object.freeze(['fish', 'egg', 'fish', 'soba'])), {
    ok: true, profile: { ...profile, allergens: ['egg', 'fish'] },
  });
  assert.deepEqual(setGenres(profile, Object.freeze(['chinese', 'korean', 'japanese', 'western', 'chinese', 'other'])), {
    ok: true, profile: { ...profile, genres: ['chinese', 'korean', 'japanese', 'western'] },
  });
  const goals = ['more_vegetables', 'balanced', 'low_sodium', 'low_sugar'];
  assert.deepEqual(setGoals(profile, Object.freeze([...goals, 'balanced', 'other'])), {
    ok: true, profile: { ...profile, goals },
  });
  assert.deepEqual(setGoals(profile, Object.freeze([...goals, 'low_fat'])), { ok: false, code: 'too_many_goals' });
  assert.deepEqual(setGoals(profile, ['balanced', 'low_sodium', 'high_protein', 'more_vegetables', 'low_calorie', 'low_sugar']),
    { ok: false, code: 'too_many_goals' });
});

test('PF-U13 every validation message matches PROFILE §4', () => {
  const { duplicate, ...messages } = PROFILE_ERRORS;
  assert.deepEqual(messages, {
    empty_name: '避けたい食材の名前を入力してください。',
    name_too_long: '名前は 40 文字までです。',
    invalid_name: 'この名前は使えません。',
    limit: '登録できるのは 30 件までです。',
    invalid_servings: '人数は 1〜10 の整数で入力してください。',
    invalid_minutes: '調理時間は 5〜180 分の整数で入力してください。',
    too_many_goals: '健康の目標は 4 つまで選べます。',
  });
  const profile = { ...EMPTY, avoid: [{ name: '卵', ingredientId: 'egg' }] };
  assert.equal(duplicate(addAvoid(profile, 'eggs').existingName), '「卵」はすでに登録されています。');
});

test('PF-U14 saving sanitizes on write, retains unresolved stored names and uses only the profile key', () => {
  const existing = [['recipe-app:v1', 'settings data'], ['recipe-app:pantry:v1', 'pantry data']];
  const data = new Map(existing);
  const reads = [];
  const storage = {
    getItem(key) { reads.push(key); return data.get(key); },
    setItem(key, value) { data.set(key, value); },
  };
  assert.equal(PROFILE_STORAGE_KEY, PROFILE_KEY);
  const avoid = [{ name: '卵', ingredientId: null }, { name: 'しょうゆ', ingredientId: 'soy-sauce' }];
  const input = deepFreeze({ ...EMPTY, allergens: ['soba', 'pork'], avoid, servings: 0, maxMinutes: 180, extra: true });
  const expected = { ...EMPTY, allergens: ['pork'], avoid, maxMinutes: 180 };
  assert.equal(saveProfile(storage, input), true);
  const serialized = data.get(PROFILE_KEY);
  assert.deepEqual([...data], [...existing, [PROFILE_KEY, serialized]]);
  assert.deepEqual(JSON.parse(serialized), expected);
  const loaded = loadProfile(storage);
  assert.deepEqual(loaded, expected);
  assert.deepEqual(reads, [PROFILE_KEY]);
  assert.equal(saveProfile(storage, loaded), true);
  assert.equal(data.get(PROFILE_KEY), serialized);
});

test('PF-U15 the seven goal IDs and labels match the recommendation contract', (t) => {
  const expected = {
    balanced: 'バランス', low_sodium: '塩分控えめ', high_protein: '高たんぱく', more_vegetables: '野菜多め',
    low_calorie: '低カロリー', low_sugar: '糖質控えめ', low_fat: '脂質控えめ',
  };
  assert.deepEqual(PROFILE_GOALS, expected);
  assert.deepEqual([...GOAL_IDS].sort(), Object.keys(expected).sort());

  const recommend = join(root, 'recommend', 'recommend-core.js');
  if (existsSync(recommend)) {
    const { GOALS } = require(recommend);
    assert.deepEqual([...GOAL_IDS].sort(), Object.keys(GOALS).sort());
    assert.deepEqual(PROFILE_GOALS, GOALS);
  } else {
    t.diagnostic('The recommendation module is absent from this checkout. Compared against the specified seven goals.');
  }
});
