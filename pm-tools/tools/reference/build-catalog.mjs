// PM reference build (NOT given to Codex). Produces reference/src/catalog.js from the oracle data + PM-written steps.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GENRES, ITEMS, RECIPES } from '../gen-fixtures.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

const STEPS = {
  'kr-pork-kimchi': [
    '豚肉は食べやすい大きさ（3cm幅）に切ります。',
    'フライパンに油を入れ、中火で熱します。',
    '豚肉を入れて炒め、色が変わって火が通るまで3分ほど炒めます。',
    'キムチを加え、強火で1分ほど炒め合わせます。',
    'しょうゆを回し入れ、全体を混ぜたら火を止めます。',
    '器に盛り、好みで白ごまを振ります。',
  ],
  'kr-kimchi-chahan': [
    'キムチは細かく刻みます。',
    'フライパンにごま油を入れ、中火で熱して溶いた卵を流し入れます。',
    '卵が半熟になったら、ご飯を加えて強火で炒めます。',
    'ご飯がほぐれたらキムチを加え、さらに1分ほど炒めます。',
    'しょうゆを鍋肌から回し入れ、全体を混ぜます。',
    '器に盛り、好みで白ごまを振ります。',
  ],
  'kr-egg-soup': [
    'ねぎは小口切りにします。卵は割りほぐします。',
    '小鍋に水250mlと鶏がらスープの素を入れ、中火にかけます。',
    '煮立ったら弱火にして、溶き卵を細く回し入れます。',
    '卵がふわっと固まったらねぎを加え、塩で味を調えます。',
    'ごま油を回しかけて、火を止めます。',
  ],
  'cn-onion-egg-chahan': [
    '玉ねぎは5mm角のみじん切りにします。卵は溶きほぐします。',
    'フライパンに油を入れ、強火で熱して卵を流し入れます。',
    '卵が半熟のうちにご飯を加え、お玉の背で押しつけるようにほぐします。',
    '玉ねぎを加え、強火でパラパラになるまで2分ほど炒めます。',
    '塩を振って全体を混ぜ、器に盛ります。',
  ],
  'cn-tomato-egg': [
    'トマトはヘタを取り、一口大のくし形に切ります。',
    '卵に塩を少々加えて、よく溶きほぐします。',
    'フライパンに油を入れて強火で熱し、卵を入れて大きく混ぜ、半熟で一度取り出します。',
    '同じフライパンにトマトを入れ、中火で1分ほど炒めます。',
    '砂糖を加えて混ぜ、取り出した卵を戻してさっと合わせます。',
  ],
  'jp-oyakodon': [
    '鶏肉は一口大に、玉ねぎは薄切りにします。卵は軽く溶きほぐします。',
    '小さめのフライパンに水100ml、しょうゆ、みりん、砂糖を入れ、中火にかけます。',
    '煮立ったら鶏肉と玉ねぎを入れ、ふたをして5分ほど煮ます。',
    '鶏肉に火が通ったのを確かめ、溶き卵を回し入れて、ふたをして1分蒸らします。',
    'どんぶりにご飯を盛り、手順4をのせます。好みで三つ葉を飾ります。',
  ],
  'jp-tamagoyaki': [
    'ボウルに卵を割り入れ、砂糖と塩を加えてよく溶きほぐします。',
    '卵焼き器に油を薄くひき、中火で熱します。',
    '卵液の三分の一を流し入れ、半熟のうちに奥から手前へ巻きます。',
    '空いたところに油を薄くひき、残りの卵液を2回に分けて同じように巻きます。',
    '粗熱がとれたら食べやすい大きさに切ります。',
  ],
  'jp-tofu-miso-soup': [
    '豆腐は1.5cm角に切ります。乾燥わかめは水で戻して水気を切ります。',
    '鍋に水200mlとだしを入れ、中火にかけます。',
    '煮立ったら豆腐とわかめを加え、弱火で1分ほど温めます。',
    '火を止め、みそを溶き入れます。',
    '再び温めて、煮立つ前に火を止めます。',
  ],
  'west-napolitan': [
    '玉ねぎは薄切り、ソーセージは斜め薄切りにします。',
    '大きめの鍋に水1Lを沸かし、塩を入れてスパゲッティを袋の表示時間どおりにゆでます。',
    'フライパンに油を入れ、中火で玉ねぎとソーセージを2分ほど炒めます。',
    'ケチャップを加え、1分ほど炒めて水分を飛ばします。',
    'ゆでたスパゲッティを加え、全体にからめるように炒め合わせます。',
    '器に盛り、好みで粉チーズを振ります。',
  ],
  'west-cheese-omelet': [
    'ボウルに卵を割り入れ、塩とこしょうを加えてよく溶きほぐします。',
    'フライパンに油を入れ、中火で熱します。',
    '卵液を流し入れ、箸で大きく混ぜて半熟にします。',
    '中央にチーズをのせ、卵を半分に折りたたみます。',
    '形を整えて器に盛ります。',
  ],
};

const genres = GENRES.map(([id, label]) => ({ id, label }));
const items = ITEMS.map(([id, type, label, aliases]) => ({ id, type, label, aliases }));
const recipes = RECIPES.map((r) => ({ ...r, steps: STEPS[r.id] }));
for (const r of recipes) if (!r.steps) throw new Error('no steps for ' + r.id);

const body = `(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.RecipeApp = Object.assign(root.RecipeApp || {}, factory());
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var GENRES = ${JSON.stringify(genres, null, 2)};

  var ITEMS = ${JSON.stringify(items, null, 2)};

  var RECIPES = ${JSON.stringify(recipes, null, 2)};

  return { GENRES: GENRES, ITEMS: ITEMS, RECIPES: RECIPES };
}));
`;
fs.mkdirSync(path.join(here, 'src'), { recursive: true });
fs.writeFileSync(path.join(here, 'src', 'catalog.js'), body);
console.log('catalog.js written', body.length, 'bytes');
