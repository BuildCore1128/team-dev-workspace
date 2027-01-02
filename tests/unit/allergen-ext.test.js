'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('../helpers/load.js');
const { RECIPES } = require('../../src/catalog.js');
const { ALLERGENS, emptyProfile, sanitizeProfile, loadProfile, resolveAllergen, checkNames, checkRecipe } = require('../../profile/profile-core.js');
const { FILTER_NOTE, reasonLabels, screenRecipe, screenNames, summaryText } = require('../../profile/profile-ui-core.js');
const { SUBSTITUTE_RULES, suggestSubstitutes } = require('../../substitute/substitute-core.js');

// ALLERGEN_EXT §1 の期待値。
const additions = {
  shrimp: {
    label: 'えび',
    aliases: ['えび', 'エビ', '海老', '蝦', '虾', '새우', 'shrimp', 'shrimps', 'prawn', 'prawns', '桜えび', '車海老', '芝えび'],
  },
  crab: {
    label: 'かに',
    aliases: ['かに', 'カニ', '蟹', '螃蟹', '게', 'crab', 'crabs', 'ずわいがに', 'たらばがに', '毛がに'],
  },
  buckwheat: {
    label: 'そば',
    aliases: ['そば', 'ソバ', '蕎麦', '荞麦', '메밀', 'buckwheat', 'soba', 'そば粉', '蕎麦粉'],
  },
  peanut: {
    label: '落花生',
    aliases: ['落花生', 'ピーナッツ', 'ピーナツ', '南京豆', '花生', '땅콩', 'peanut', 'peanuts', 'groundnut'],
  },
  walnut: {
    label: 'くるみ',
    aliases: ['くるみ', 'クルミ', '胡桃', '核桃', '호두', 'walnut', 'walnuts'],
  },
  cashew: {
    label: 'カシューナッツ',
    aliases: ['カシューナッツ', 'カシュー', '캐슈넛', '腰果', 'cashew', 'cashews', 'cashew nut', 'cashew nuts'],
  },
};

const allergenIds = [
  'egg', 'milk', 'wheat', 'soy', 'sesame', 'pork', 'chicken', 'fish',
  'shrimp', 'crab', 'buckwheat', 'peanut', 'walnut', 'cashew',
];
const fold = (text) => text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

test('AX-01 the allergen IDs are ordered and every entry is frozen', () => {
  assert.deepEqual(Object.keys(ALLERGENS), allergenIds);
  assert.ok(Object.isFrozen(ALLERGENS));
  for (const [id, entry] of Object.entries(ALLERGENS)) {
    assert.ok(Object.isFrozen(entry), id);
    assert.ok(Object.isFrozen(entry.ingredientIds), id);
    assert.ok(Object.isFrozen(entry.aliases), id);
  }
  for (const [id, { label }] of Object.entries(additions)) {
    assert.equal(ALLERGENS[id].label, label, id);
    assert.deepEqual(ALLERGENS[id].ingredientIds, [], id);
  }
});

test('AX-02 every designated ingredient in Schedule 14 is selectable', () => {
  const designated = ['えび', 'カシューナッツ', 'かに', 'くるみ', '小麦', 'そば', '卵', '乳', '落花生'];
  const labels = Object.values(ALLERGENS).map(({ label }) => label);
  for (const label of designated) assert.ok(labels.includes(label), label);
});

test('AX-03 aliases are exact and unique after normalization, with compound names left unmatched', () => {
  const seen = new Set();
  for (const { aliases } of Object.values(ALLERGENS)) {
    for (const alias of aliases) {
      const key = fold(alias);
      assert.ok(!seen.has(key), `duplicate alias: ${alias}`);
      seen.add(key);
    }
  }
  for (const [id, { aliases }] of Object.entries(additions)) {
    for (const alias of aliases) assert.equal(resolveAllergen(alias), id, alias);
    assert.deepEqual(ALLERGENS[id].aliases, aliases, id);
  }
  for (const name of ['えびせんべい', 'かに玉', 'そば粉パン', 'ピーナッツバター', 'eggplant']) {
    assert.equal(resolveAllergen(name), null, name);
  }
});

test('AX-04 selected aliases cause conflicts in names and AI ingredients', () => {
  const empty = emptyProfile();
  assert.equal(RECIPES.length, 10);
  for (const [id, { aliases }] of Object.entries(additions)) {
    const profile = { ...empty, allergens: [id] };
    for (const alias of aliases) {
      const recipe = { ingredients: [{ label: alias }] };
      const expected = { safe: false, conflicts: [{ type: 'allergen', key: id, ingredient: alias }] };
      assert.deepEqual(checkNames(profile, [alias]), expected, alias);
      assert.deepEqual(checkRecipe(profile, recipe), expected, alias);
      assert.deepEqual(checkNames(empty, [alias]), { safe: true, conflicts: [] }, alias);
      assert.deepEqual(checkRecipe(empty, recipe), { safe: true, conflicts: [] }, alias);
    }
    for (const recipe of RECIPES) {
      assert.deepEqual(checkRecipe(profile, recipe), { safe: true, conflicts: [] }, `${id}: ${recipe.id}`);
    }
  }
});

test('AX-05 previous ingredient IDs and aliases still apply to saved conditions', () => {
  const previous = {
    egg: { ingredientIds: ['egg'], aliases: ['卵', 'たまご', '玉子', '계란', '달걀', 'egg', 'eggs', '鸡蛋', '蛋'] },
    milk: { ingredientIds: ['cheese'], aliases: ['牛乳', '乳', 'ミルク', 'バター', 'チーズ', '粉チーズ', 'とろけるチーズ', 'ピザ用チーズ', '우유', '치즈', 'milk', 'butter', 'cheese', '牛奶', '奶酪', '起司'] },
    wheat: { ingredientIds: ['spaghetti'], aliases: ['小麦', 'パン', 'うどん', 'パスタ', 'スパゲッティ', '밀', 'spaghetti', 'pasta', 'wheat', '意大利面', '小麦粉'] },
    soy: { ingredientIds: ['tofu', 'soy-sauce', 'miso'], aliases: ['大豆', '豆腐', 'しょうゆ', '醤油', 'みそ', '味噌', '두부', '간장', '된장', 'tofu', 'soy', 'soybean', '酱油'] },
    sesame: { ingredientIds: ['sesame-oil'], aliases: ['ごま', '胡麻', 'ゴマ', '白ごま', 'ごま油', '참깨', '참기름', 'sesame', '芝麻', '香油'] },
    pork: { ingredientIds: ['pork'], aliases: ['豚肉', '豚', '돼지고기', 'pork', '猪肉'] },
    chicken: { ingredientIds: ['chicken', 'chicken-stock'], aliases: ['鶏肉', '鶏', '닭고기', 'chicken', '鸡肉', '鶏がらスープ'] },
    fish: { ingredientIds: ['dashi', 'wakame'], aliases: ['魚', 'さかな', 'だし', '出汁', 'かつお', 'わかめ', '생선', '다시', 'fish', 'dashi', '鱼'] },
  };
  for (const [id, expected] of Object.entries(previous)) {
    const { ingredientIds, aliases } = ALLERGENS[id];
    assert.deepEqual({ ingredientIds, aliases }, expected, id);
  }
  const storage = { getItem: () => '{"version":1,"allergens":["egg","fish"]}' };
  assert.deepEqual(loadProfile(storage), { ...emptyProfile(), allergens: ['egg', 'fish'] });
  const allergens = ['peanuts', ...allergenIds.toReversed(), '__proto__'];
  assert.deepEqual(sanitizeProfile({ version: 1, allergens }).allergens, allergenIds);
});

test('AX-06 the six selections leave all twelve substitution results and withheld counts unchanged', () => {
  const empty = emptyProfile();
  assert.equal(SUBSTITUTE_RULES.length, 12);
  for (const { id, from, label, note } of SUBSTITUTE_RULES) {
    const recipe = { ingredients: [{ id: from }] };
    const expected = suggestSubstitutes({ recipe, profile: empty });
    assert.deepEqual(expected.suggestions.map(({ ruleId }) => ruleId), [id]);
    for (const [allergen, { aliases }] of Object.entries(additions)) {
      for (const alias of aliases) {
        assert.ok(![label, note].some((text) => fold(text).includes(fold(alias))), `${id}: ${alias}`);
      }
      const profile = { ...empty, allergens: [allergen] };
      assert.deepEqual(suggestSubstitutes({ recipe, profile }), expected, `${id}: ${allergen}`);
    }
  }
});

test('AX-07 filtering shows each item in its reason and conditions summary', () => {
  assert.equal(FILTER_NOTE, 'アレルギー・避けたい食材の条件で絞り込んでいます。加工品の原材料や、言い換えの名前までは確認できません。必ず、食品の原材料の表示を確認してください。');
  for (const [id, { label, aliases }] of Object.entries(additions)) {
    const profile = { ...emptyProfile(), allergens: [id] };
    const reasons = [`${label}（アレルギー）`];
    assert.deepEqual(reasonLabels([{ type: 'allergen', key: id, ingredient: label }]), reasons, id);
    assert.deepEqual(screenRecipe(profile, { ingredients: [{ label }] }), { blocked: true, reasons }, id);
    assert.deepEqual(screenNames(profile, [aliases.at(-1)]), { blocked: true, reasons }, id);
    assert.equal(summaryText(profile), `食事の条件：アレルギー・食べられない食材：${label}`, id);
  }
});

test('AX-08 profile core string literals omit prohibited claims and monetary terms', () => {
  const source = read('profile/profile-core.js');
  const tokens = /\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|(['"`])(?:\\[\s\S]|(?!\1)[^\\])*\1/g;
  for (const [token, quote] of source.matchAll(tokens)) {
    if (quote) assert.doesNotMatch(token, /安全|アレルギーフリー|価格|原価|円|¥|price|cost/iu);
  }
});

test('the limit note explains how to enter an item outside the list', () => {
  const note = read('index.html').match(/<p\b[^>]*\bdata-testid="profile-allergen-limit-note"[^>]*>([^<]*)<\/p>/u);
  assert.equal(note?.[1], 'この一覧にない食材（アーモンド・いか・牛肉など）は、まだ選べません。下の「避けたい食材」に名前を入れると、同じ名前の材料を避けます（言い換えは見つけられません）。');
});
