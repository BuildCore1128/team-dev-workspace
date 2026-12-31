// PM-only oracle generator. Lives OUTSIDE the repo on purpose (Codex must not see/modify the oracle logic).
// Usage: node gen-fixtures.mjs <repoRoot>
import fs from 'node:fs';
import path from 'node:path';

import { pathToFileURL } from 'node:url';

const GENRES = [
  ['korean', '韓国料理'], ['chinese', '中華料理'], ['japanese', '和食'], ['western', '洋食'],
];
const GENRE_IDS = GENRES.map(g => g[0]);

// [id, type, label, aliases]  (label MUST be included in aliases)
const ITEMS = [
  ['egg', 'ingredient', '卵', ['卵', 'たまご', 'タマゴ', '玉子', 'ﾀﾏｺﾞ', '生卵']],
  ['rice', 'ingredient', 'ご飯', ['ご飯', 'ごはん', 'ゴハン', 'ライス', '白ご飯', '白米']],
  ['onion', 'ingredient', '玉ねぎ', ['玉ねぎ', 'たまねぎ', 'タマネギ', '玉葱', 'オニオン']],
  ['pork', 'ingredient', '豚肉', ['豚肉', 'ぶた肉', '豚バラ', '豚こま', '豚バラ肉']],
  ['chicken', 'ingredient', '鶏肉', ['鶏肉', 'とり肉', '鳥肉', '鶏もも', 'チキン', '鶏もも肉']],
  ['kimchi', 'ingredient', 'キムチ', ['キムチ', '白菜キムチ', 'きむち']],
  ['green-onion', 'ingredient', 'ねぎ', ['ねぎ', 'ネギ', '長ねぎ', '青ねぎ', '小ねぎ', '万能ねぎ']],
  ['tomato', 'ingredient', 'トマト', ['トマト', 'とまと', 'ミニトマト']],
  ['tofu', 'ingredient', '豆腐', ['豆腐', 'とうふ', '木綿豆腐', '絹ごし豆腐']],
  ['wakame', 'ingredient', 'わかめ', ['わかめ', 'ワカメ', '乾燥わかめ']],
  ['spaghetti', 'ingredient', 'スパゲッティ', ['スパゲッティ', 'スパゲティ', 'パスタ', 'spaghetti']],
  ['sausage', 'ingredient', 'ソーセージ', ['ソーセージ', 'ウインナー', 'ウィンナー', 'ウインナーソーセージ']],
  ['cheese', 'ingredient', 'チーズ', ['チーズ', 'とろけるチーズ', 'ピザ用チーズ']],
  ['salt', 'seasoning', '塩', ['塩', 'しお', '食塩']],
  ['oil', 'seasoning', '油', ['油', 'サラダ油', '植物油', 'あぶら']],
  ['soy-sauce', 'seasoning', 'しょうゆ', ['しょうゆ', '醤油', 'しょう油', 'ショウユ']],
  ['miso', 'seasoning', 'みそ', ['みそ', '味噌', 'ミソ']],
  ['ketchup', 'seasoning', 'ケチャップ', ['ケチャップ', 'トマトケチャップ']],
  ['sugar', 'seasoning', '砂糖', ['砂糖', 'さとう', '上白糖']],
  ['pepper', 'seasoning', 'こしょう', ['こしょう', '胡椒', 'コショウ', 'ブラックペッパー']],
  ['mirin', 'seasoning', 'みりん', ['みりん', '味醂', 'ミリン']],
  ['sesame-oil', 'seasoning', 'ごま油', ['ごま油', '胡麻油', 'ゴマ油']],
  ['chicken-stock', 'seasoning', '鶏がらスープの素', ['鶏がらスープの素', '鶏ガラスープの素', '鶏がらスープ', '鶏がら']],
  ['dashi', 'seasoning', 'だし', ['だし', '出汁', 'ダシ', 'ほんだし', '和風だし', 'だしの素']],
];
const ITEM_IDS = ITEMS.map(i => i[0]);
const SEASONING_IDS = ITEMS.filter(i => i[1] === 'seasoning').map(i => i[0]);
const INGREDIENT_LABELS = ITEMS.filter(i => i[1] === 'ingredient').map(i => i[2]);

const W = (amount) => ({ label: '水', amount, kind: 'assumed' });
const OPT = (label, amount) => ({ label, amount, kind: 'optional' });
const E = (id, amount) => ({ id, amount });

// id, name, genre, minutes, ingredients (per 1 serving)
const RECIPE_DEFS = [
  ['kr-pork-kimchi', '豚キムチ炒め', 'korean', 15,
    [E('pork', '100g'), E('kimchi', '80g'), E('oil', '小さじ1'), E('soy-sauce', '小さじ1/2'), OPT('白ごま', '少々')]],
  ['kr-kimchi-chahan', 'キムチチャーハン', 'korean', 10,
    [E('rice', '200g'), E('kimchi', '50g'), E('egg', '1個'), E('sesame-oil', '小さじ1'), E('soy-sauce', '小さじ1/2'), OPT('白ごま', '少々')]],
  ['kr-egg-soup', '韓国風卵スープ', 'korean', 10,
    [E('egg', '1個'), E('green-onion', '10cm'), E('chicken-stock', '小さじ1'), E('sesame-oil', '小さじ1/2'), E('salt', '少々'), W('250ml')]],
  ['cn-onion-egg-chahan', '玉ねぎと卵のチャーハン', 'chinese', 15,
    [E('rice', '200g'), E('egg', '1個'), E('onion', '1/4個'), E('salt', '少々'), E('oil', '大さじ1')]],
  ['cn-tomato-egg', 'トマトと卵の炒め物', 'chinese', 10,
    [E('tomato', '1個'), E('egg', '2個'), E('salt', '少々'), E('oil', '大さじ1'), E('sugar', '小さじ1')]],
  ['jp-oyakodon', '親子丼', 'japanese', 25,
    [E('chicken', '80g'), E('egg', '2個'), E('onion', '1/4個'), E('rice', '200g'), E('soy-sauce', '大さじ1'), E('mirin', '大さじ1'), E('sugar', '小さじ1'), W('100ml'), OPT('三つ葉', '少々')]],
  ['jp-tamagoyaki', '卵焼き', 'japanese', 10,
    [E('egg', '2個'), E('sugar', '小さじ1'), E('salt', '少々'), E('oil', '少々')]],
  ['jp-tofu-miso-soup', '豆腐とわかめのみそ汁', 'japanese', 10,
    [E('tofu', '1/4丁'), E('wakame', '乾燥ひとつまみ'), E('miso', '大さじ1'), E('dashi', '小さじ1/2'), W('200ml')]],
  ['west-napolitan', 'ナポリタン', 'western', 20,
    [E('spaghetti', '100g'), E('onion', '1/4個'), E('sausage', '2本'), E('ketchup', '大さじ3'), E('oil', '小さじ1'), E('salt', '少々'), W('1L（ゆで湯）'), OPT('粉チーズ', '少々')]],
  ['west-cheese-omelet', 'チーズオムレツ', 'western', 10,
    [E('egg', '2個'), E('cheese', '30g'), E('salt', '少々'), E('pepper', '少々'), E('oil', '小さじ1')]],
];
const RECIPES = RECIPE_DEFS.map(([id, name, genre, minutes, ingredients]) => ({
  id, name, genre, minutes,
  required: ingredients.filter(x => x.id).map(x => x.id).sort(),
  ingredients,
}));

// ---------- alias-cases: unresolved texts must NEVER resolve (no partial / fuzzy) ----------
// Includes Object.prototype names: an alias index built on a plain object would wrongly resolve them.
const UNRESOLVED = ['にんじん', '人参', '肉', '豚', '鶏', '玉', '牛乳', 'ミルク', 'ねぎま', '<img', 'おから',
  'constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf'];

// ---------- oracle implementation ----------
const kata2hira = s => s.replace(/[\u30A1-\u30F6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
const key = s => kata2hira(s.normalize('NFKC').toLowerCase().trim());
const split = t => t.normalize('NFKC').split(/[、,;\/・。\s]+/).map(s => s.trim()).filter(Boolean);

const idx = new Map();
for (const [id, , label, aliases] of ITEMS) {
  if (!aliases.includes(label)) throw new Error('label not in aliases: ' + id);
  for (const a of aliases) {
    const k = key(a);
    if (idx.has(k) && idx.get(k) !== id) throw new Error('alias collision: ' + a);
    idx.set(k, id);
  }
}
for (const u of UNRESOLVED) if (idx.has(key(u))) throw new Error('UNRESOLVED text resolves: ' + u);
for (const r of RECIPES) {
  if (r.required.some(x => !ITEM_IDS.includes(x))) throw new Error('unknown id in recipe ' + r.id);
  if (!GENRE_IDS.includes(r.genre)) throw new Error('bad genre ' + r.id);
}

function search({ input, seasonings = [], genres = [] }) {
  const tokens = split(input);
  if (!tokens.length) return { status: 'empty-input', matches: [], preferred: [], recognized: [], unrecognized: [] };
  const rec = [], unr = [], seen = new Set();
  for (const t of tokens) {
    const id = idx.get(key(t));
    if (id) { if (!rec.includes(id)) rec.push(id); }
    else { const k = key(t); if (!seen.has(k)) { seen.add(k); unr.push(t); } }
  }
  const have = new Set([...rec, ...seasonings.filter(s => SEASONING_IDS.includes(s))]);
  const m = RECIPES.filter(r => r.required.every(x => have.has(x)))
    .map(r => ({ r, p: genres.includes(r.genre) }))
    .sort((a, b) => (b.p - a.p) || (a.r.minutes - b.r.minutes) || (a.r.id < b.r.id ? -1 : a.r.id > b.r.id ? 1 : 0));
  return {
    status: m.length ? 'ok' : 'no-match',
    matches: m.map(x => x.r.id),
    preferred: m.filter(x => x.p).map(x => x.r.id),
    recognized: rec,
    unrecognized: unr,
  };
}

const ALL = SEASONING_IDS;
const CASES = [
  ['G01', 'README の例: 塩・油 + 卵・ご飯・玉ねぎ → 玉ねぎと卵のチャーハンのみ', { input: '卵、ご飯、玉ねぎ', seasonings: ['salt', 'oil'] }],
  ['G02', '全調味料 + 卵だけ → 卵焼きのみ', { input: '卵', seasonings: ALL }],
  ['G03a', '全調味料 + 卵・ご飯・玉ねぎ・鶏肉 / 好み指定なし (時間→id順)', { input: '卵、ご飯、玉ねぎ、鶏肉', seasonings: ALL }],
  ['G03b', '同上 / 和食を優先', { input: '卵、ご飯、玉ねぎ、鶏肉', seasonings: ALL, genres: ['japanese'] }],
  ['G03c', '同上 / 中華を優先', { input: '卵、ご飯、玉ねぎ、鶏肉', seasonings: ALL, genres: ['chinese'] }],
  ['G03d', '同上 / 4ジャンルすべて選択 = 優先なしと同じ並び', { input: '卵、ご飯、玉ねぎ、鶏肉', seasonings: ALL, genres: GENRE_IDS }],
  ['G04', 'トマト・卵: 同じ10分は id 昇順 (cn-tomato-egg → jp-tamagoyaki)', { input: 'トマト、卵', seasonings: ALL }],
  ['G05a', '豚肉・キムチ・ご飯・卵 / 優先なし', { input: '豚肉、キムチ、ご飯、卵', seasonings: ALL }],
  ['G05b', '同上 / 韓国料理を優先', { input: '豚肉、キムチ、ご飯、卵', seasonings: ALL, genres: ['korean'] }],
  ['G06', '調味料なし → 該当なし', { input: '卵、ご飯、玉ねぎ', seasonings: [] }],
  ['G07', '調味料名を食材欄に書いても使える', { input: '卵、ご飯、玉ねぎ、塩、油', seasonings: [] }],
  ['G08', '表記ゆれ: ひらがな・カタカナ', { input: 'タマゴ、ごはん、たまねぎ', seasonings: ['salt', 'oil'] }],
  ['G09', '表記ゆれ: 半角カナ・漢字', { input: 'ﾀﾏｺﾞ、ごはん、玉葱', seasonings: ['salt', 'oil'] }],
  ['G10', '未登録の食材は無視せず unrecognized に出す', { input: '卵、ご飯、玉ねぎ、にんじん', seasonings: ['salt', 'oil'] }],
  ['G11', '空入力', { input: '', seasonings: ['salt', 'oil'] }],
  ['G12', '区切り記号と空白だけの入力も空入力', { input: '、，  　;/・。\n', seasonings: ['salt', 'oil'] }],
  ['G13', '重複入力は1つにまとめる (卵/たまご)', { input: '卵、卵、たまご、ご飯、玉ねぎ', seasonings: ['salt', 'oil'] }],
  ['G14', '入力順は結果に影響しない', { input: '玉ねぎ、卵、ご飯', seasonings: ['salt', 'oil'] }],
  ['G15', '存在しない調味料IDは無視', { input: '卵、ご飯、玉ねぎ', seasonings: ['salt', 'oil', 'no-such-id'] }],
  ['G16', '調味料欄に食材IDを入れても調味料扱いしない', { input: 'ご飯、玉ねぎ', seasonings: ['salt', 'oil', 'egg'] }],
  ['G17', '好みのジャンルは除外条件ではない (韓国を選んでも中華が出る)', { input: '卵、ご飯、玉ねぎ', seasonings: ['salt', 'oil'], genres: ['korean'] }],
  ['G18', '区切り文字いろいろ (半角/全角カンマ・セミコロン・スラッシュ・改行)', { input: '卵,ご飯，玉ねぎ;塩／油\n', seasonings: [] }],
  ['G19', 'HTML風の入力はただの未登録文字列 (記号で分割される)', { input: '<img src=x onerror=alert(1)>、卵、ご飯、玉ねぎ', seasonings: ['salt', 'oil'] }],
  ['G20', '未登録だけ → no-match', { input: 'にんじん', seasonings: ALL }],
  ['G21a', '13食材すべて + 全調味料 → 10品すべて / 優先なし', { input: INGREDIENT_LABELS.join('、'), seasonings: ALL }],
  ['G21b', '同上 / 洋食を優先', { input: INGREDIENT_LABELS.join('、'), seasonings: ALL, genres: ['western'] }],
  ['G21c', '同上 / 韓国+和食を優先 (優先グループ内も 時間→id 順)', { input: INGREDIENT_LABELS.join('、'), seasonings: ALL, genres: ['korean', 'japanese'] }],
  ['G22', '全角英字・大文字小文字 (SPAGHETTI は解決、Onion は未登録)', { input: 'ＳＰＡＧＨＥＴＴＩ、玉ねぎ、ソーセージ、Onion', seasonings: ALL }],
  ['G23', '空白区切り', { input: 'トマト 卵', seasonings: ALL }],
  ['G24', '同じ食材の表記違いは recognized に1つだけ', { input: 'たまご、タマゴ、ﾀﾏｺﾞ、卵、ご飯、玉ねぎ', seasonings: ['salt', 'oil'] }],
  ['G25', '未登録の重複は1つにまとめる (ニンジン=にんじん)、最初の表記を残す', { input: '人参、にんじん、ニンジン、卵、ご飯、玉ねぎ', seasonings: ['salt', 'oil'] }],
  ['G26', '調味料配列の重複・順不同は無影響', { input: '卵、ご飯、玉ねぎ', seasonings: ['oil', 'salt', 'salt'] }],
  ['G27', '好みジャンルに存在しないIDが混ざっても無視', { input: '卵、ご飯、玉ねぎ', seasonings: ['salt', 'oil'], genres: ['no-such-genre', 'chinese'] }],
  ['G28', 'Object.prototype の名前を入力しても未登録語として扱う (素朴なオブジェクトで索引を作ると壊れる)', { input: '__proto__、constructor、toString、卵、ご飯、玉ねぎ', seasonings: ['salt', 'oil'] }],
  ['G29', 'seasonings に Object.prototype の名前が混ざっても無視', { input: '卵、ご飯、玉ねぎ', seasonings: ['salt', 'oil', '__proto__', 'constructor'], genres: ['__proto__', 'toString'] }],
].map(([id, title, args]) => ({ id, title, genres: [], seasonings: [], ...args, expect: search(args) }));

export { GENRES, GENRE_IDS, ITEMS, ITEM_IDS, SEASONING_IDS, INGREDIENT_LABELS, RECIPES, UNRESOLVED, CASES, search, key, split };

// ---------- write ----------
export function writeFixtures(repo) {
const out = path.join(repo, 'tests', 'fixtures');
fs.mkdirSync(out, { recursive: true });
const J = o => JSON.stringify(o, null, 2) + '\n';

fs.writeFileSync(path.join(out, 'recipe-contract.json'), J({
  _note: 'PM-owned contract. DO NOT EDIT. src/catalog.js exports GENRES, ITEMS, RECIPES that must match this file: genres/items (id,type,label) and recipes (id,name,genre,minutes,required,ingredients). Ingredient order inside a recipe is free. ITEMS[].aliases and RECIPES[].steps are authored by Codex and validated by other tests.',
  version: 1,
  genres: GENRES.map(([id, label]) => ({ id, label })),
  items: ITEMS.map(([id, type, label]) => ({ id, type, label })),
  recipes: RECIPES,
}));
fs.writeFileSync(path.join(out, 'golden-cases.json'), J({
  _note: 'PM-owned oracle. DO NOT EDIT. search({input, seasonings, genres}) from src/search.js must deep-equal `expect`. matches/preferred are recipe ids in display order.',
  cases: CASES,
}));
const resolve = [];
for (const [id, , , aliases] of ITEMS) for (const a of aliases) resolve.push([a, id]);
fs.writeFileSync(path.join(out, 'alias-cases.json'), J({
  _note: 'PM-owned. DO NOT EDIT. Each [text,id] must resolve to id. Each `unresolved` text must NOT resolve (no partial/fuzzy guessing). You may ADD aliases but not remove, and may not make an unresolved text resolve.',
  resolve,
  unresolved: UNRESOLVED,
}));

for (const c of CASES) {
  const e = c.expect;
  console.log(c.id.padEnd(5), e.status.padEnd(12), JSON.stringify(e.matches), 'pref=' + JSON.stringify(e.preferred), 'rec=' + e.recognized.length, 'unr=' + JSON.stringify(e.unrecognized));
}
console.log('recipes', RECIPES.length, 'items', ITEMS.length, 'cases', CASES.length, 'alias pairs', resolve.length);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const repo = process.argv[2];
  if (!repo) throw new Error('usage: node gen-fixtures.mjs <repoRoot>');
  writeFixtures(repo);
}
