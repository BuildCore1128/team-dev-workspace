# 栄養の推定（NUTRITION）仕様 — F10 / R-P1-04・R-ARC-04・R-HLT-02

> 正: ShokuLink PRD v2.1 スライド 15・16・18（栄養計算の設計／健康機能の受け入れ基準）、v2.2（価格 DB と栄養 DB を分ける。P2・P3 は作らない）。実装（Codex）と検収（PM）が同じものを見るための仕様。食い違ったら実装を直す。**この PR は純粋な関数・データ（`nutrition/`）と試験だけ。画面・Worker・AI への接続は、別の PR。**

## 0. 目的と範囲

**目的**: レシピ・食事計画の、**エネルギー・たんぱく質・脂質・炭水化物**を、**公的な食品成分表の値と、材料の量**から**推定**する。PRD 15: 「AI의 추측을 영양 수치로 확정하지 않는다」。**AI が作った数値は、1 つも使わない。** 量が分からない材料は**計算に入れず、分からないと告げる**（0 として足さない）。**数値と出典を一緒に返す**。

**入れるもの**: 食品成分表のデータ（カタログの 13 食材）、1 個の重さの表（§3）、材料 1 件・レシピ・食事計画の推定（§5）、出典の表示文（§2）。

**入れないもの**: 画面、Worker・AI、**調味料・油の栄養**（§4。量が大さじ・小さじで、重さへの換算を推測しないため）、塩分・ナトリウム（調味料が大半のため、**出さない**）、ビタミン・ミネラル、健康の「点数」・「良い／悪い」の判定、目標値との比較、医療の助言、価格・原価（PRD v2.2）。

**守ること**: データは**端末の中だけ**（ネットワークに出ない。実行時に、外部の API を呼ばない）。`plan/plan-core.js`・`pantry/`・`profile/`・`src/` は**変更しない**。既存の試験は変えない。

## 1. 出典とライセンス（PM が一次の文書で確かめた。2027-01-02）

| 出典 | 確かめたこと | 表示の義務 |
| --- | --- | --- |
| **日本食品標準成分表2020年版（八訂）**（文部科学省。本表の Excel「第2章」、更新日 2021-12-28。正誤表〔令和 3 年 12 月 27 日付〕を確認済み。選んだ 13 食品のうち、正誤の対象は 12004（鶏卵 全卵 生）の**廃棄部位の備考の文言だけ**で、数値は変わらない） | 文部科学省のサイトの利用ルール（`https://www.mext.go.jp/b_menu/1351168.htm`）: 「どなたでも…複製、公衆送信、翻訳・変形等の翻案等、自由に利用できます。商用利用も可能です。」、「数値データ、簡単な表・グラフ等は著作権の対象ではありません」。**出典の記載**と、**編集・加工したことの記載**が必要。「あたかも国が作成したかのような態様」で公表しない | §2 の出典の文 |
| **USDA FoodData Central**（SR Legacy。2019-04-01 公開。1 個の重さにだけ使う） | USDA の API の案内: 「public domain … CC0 1.0 Universal … No permission is needed」。**出典として FoodData Central を示すことを求めている** | §2 の出典の文 |

**AI・Web から、栄養の数値を得ない。** データは、この仕様の §3 の表にある値だけ（PM が、上の出典の原本から取り出した。**Codex は、この表をそのまま写す**。独自に、値を足さない・丸めない・補わない）。

## 2. 出典の文（`SOURCES`。**一字一句**）

```js
SOURCES = Object.freeze({
  mext: '出典：文部科学省「日本食品標準成分表2020年版（八訂）」（https://www.mext.go.jp/a_menu/syokuhinseibun/mext_01110.html）を加工して作成',
  usda: '1 個の重さの目安：U.S. Department of Agriculture, Agricultural Research Service. FoodData Central, 2019. fdc.nal.usda.gov.',
});
ESTIMATE_NOTE = '栄養の値は、食品成分表の値と材料の量からの推定です。調味料・油は含みません。実際の値とは異なります。医療上の助言ではありません。';
```

## 3. データ（`NUTRITION_DATA`・`PIECE_WEIGHTS`。**凍結**。値は可食部 100 g 当たり）

エネルギー = 成分識別子 `ENERC_KCAL`（kcal）、たんぱく質 = `PROT-`、脂質 = `FAT-`、炭水化物 = `CHOCDF-`（差引き法。利用可能炭水化物ではない）。**日本食品標準成分表の括弧つきの値（推定値）・`Tr`・`-` は、選んだ食品には 1 つもない**（PM が確認）。

| `ingredientId` | 食品番号 | 食品名（成分表の表記） | 廃棄率 % | kcal | たんぱく質 g | 脂質 g | 炭水化物 g | `note`（画面にそのまま出す文） |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `egg` | 12004 | 鶏卵 全卵 生 | 14 | 142 | 12.2 | 10.2 | 0.4 | （なし） |
| `rice` | 01088 | こめ ［水稲めし］ 精白米 うるち米 | 0 | 156 | 2.5 | 0.3 | 37.1 | 炊いたご飯の値です。 |
| `onion` | 06153 | （たまねぎ類） たまねぎ りん茎 生 | 6 | 33 | 1.0 | 0.1 | 8.4 | （なし） |
| `pork` | 11119 | ＜畜肉類＞ ぶた ［大型種肉］ かたロース 脂身つき 生 | 0 | 237 | 17.1 | 19.2 | 0.1 | 部位で大きく変わります（もも 171、ばら 366 kcal／100 g）。かたロースの値を使っています。 |
| `chicken` | 11221 | ＜鳥肉類＞ にわとり ［若どり・主品目］ もも 皮つき 生 | 0 | 190 | 16.6 | 14.2 | 0 | 皮つきのもも肉の値です（むね肉・皮つきは 133 kcal／100 g）。 |
| `kimchi` | 06236 | はくさい 漬物 キムチ | 0 | 27 | 2.3 | 0.1 | 5.4 | （なし） |
| `green-onion` | 06226 | （ねぎ類） 根深ねぎ 葉 軟白 生 | 40 | 35 | 1.4 | 0.1 | 8.3 | （なし） |
| `tomato` | 06182 | （トマト類） 赤色トマト 果実 生 | 3 | 20 | 0.7 | 0.1 | 4.7 | （なし） |
| `tofu` | 04033 | だいず ［豆腐・油揚げ類］ 絹ごし豆腐 | 0 | 56 | 5.3 | 3.5 | 2.0 | （なし） |
| `wakame` | 09040 | わかめ 乾燥わかめ 素干し | 0 | 164 | 13.6 | 1.6 | 41.3 | 乾燥の値です。 |
| `spaghetti` | 01063 | こむぎ ［マカロニ・スパゲッティ類］ マカロニ・スパゲッティ 乾 | 0 | 347 | 12.9 | 1.8 | 73.1 | 乾燥の値です（ゆでる前の重さ）。 |
| `sausage` | 11186 | ＜畜肉類＞ ぶた ［ソーセージ類］ ウインナーソーセージ | 0 | 319 | 11.5 | 30.6 | 3.3 | （なし） |
| `cheese` | 13040 | ＜牛乳及び乳製品＞ （チーズ類） プロセスチーズ | 0 | 313 | 22.7 | 26.0 | 1.3 | （なし） |

各行 `{ foodNo, foodName, refusePct, per100g: { kcal, protein, fat, carbs }, note }`（`note` が「（なし）」のとき `''`）。**調味料（油・しょうゆ・塩・砂糖・ごま油・鶏がらスープの素・みそ・だし・ケチャップ・みりん・こしょう）と水は、データを持たない**（§4）。

**1 個の重さ（`PIECE_WEIGHTS`。`unit: 'piece'` の量にだけ使う。目安）**: 

| `ingredientId` | 1 個（`piece`）の重さ g | 出典（`source` に、そのまま） |
| --- | --- | --- |
| `egg` | 50 | USDA FoodData Central SR Legacy 171287「Egg, whole, raw, fresh」large = 50 g |
| `onion` | 110 | USDA FoodData Central SR Legacy 170000「Onions, raw」medium (2-1/2" dia) = 110 g |
| `tomato` | 123 | USDA FoodData Central SR Legacy 170457「Tomatoes, red, ripe, raw」medium whole = 123 g |

**これ以外の食材の 1 個・1 本・1 丁・1 cm の重さは、持たない（推測しない）。** 日本の野菜は、米国の標準の大きさと違うことがある。だから、`piece` から計算した値は**目安**（`status: 'piece'`）と区別して返す。

## 4. 量の読み方と、計算に入れないもの

入力は `plan-core.js` の `recipeNeeds(recipe, servings)` の戻り（`[{ ingredientId, name, quantity, unit }]`。`docs/PLAN.md` §3。**調味料・`optional`・`assumed`（水）は、すでに含まれない**。`servings` 倍済み）。各行を、次で分ける（**最初に当たった 1 つ**）:

1. `ingredientId` が `NUTRITION_DATA` に無い → `status: 'unknown'`、`reason: 'no_data'`。
2. `quantity` が `null`（量なしの必要。例: わかめの「ひとつまみ」）→ `'unknown'`、`reason: 'no_quantity'`。
3. `quantity` が有限の正の数でない、または 1,000,000 を超える → `'unknown'`、`reason: 'invalid_quantity'`。
4. `unit` が `g` → 重さ = `quantity`（`status: 'weight'`）。`kg` → `quantity × 1000`（`'weight'`）。`plan-core` は `kg` を `g` に揃えて返すので、`kg` は来ないが、**来ても正しく扱う**。
5. `unit` が `piece` で、`PIECE_WEIGHTS` に `ingredientId` がある → 重さ = `quantity × 1 個の重さ`（`status: 'piece'`）。
6. `unit` が `piece` で `PIECE_WEIGHTS` に無い → `'unknown'`、`reason: 'no_piece_weight'`。
7. それ以外の単位（`cm`・`本`・`丁`・`束`・`ml` など）→ `'unknown'`、`reason: 'unsupported_unit'`（**換算しない**）。

`weight`・`piece` の行の栄養 = `per100g × 重さ / 100`（**丸めは最後に 1 回だけ**。途中で丸めない）。**廃棄率は、掛けない**（レシピの量は、可食部の量として扱う。`refusePct` は、データとして持つだけ。画面が必要なら出せる）。

## 5. 関数（`nutrition/nutrition-core.js`。UMD。DOM・ネットワーク・保存に触れない）

依存は `../plan/plan-core.js`（`recipeNeeds`・`sanitizePlan`）・`../src/catalog.js` だけ（ブラウザでは `window.RecipeApp`。`plan-core.js` の書き方）。**入力を書き換えない**。例外を出さない（変な入力は、空・`unknown` として扱う）。

- `NUTRIENTS` = `[{ id: 'kcal', label: 'エネルギー', unit: 'kcal' }, { id: 'protein', label: 'たんぱく質', unit: 'g' }, { id: 'fat', label: '脂質', unit: 'g' }, { id: 'carbs', label: '炭水化物', unit: 'g' }]`（凍結）、`NUTRITION_DATA`、`PIECE_WEIGHTS`、`SOURCES`、`ESTIMATE_NOTE`（§2・§3）。
- `estimateIngredient({ ingredientId, name, quantity, unit })` → `{ ingredientId, name, status: 'weight' | 'piece' | 'unknown', reason: null | '…'（§4）, grams: number | null, nutrients: { kcal, protein, fat, carbs } | null, note: string }`。`nutrients` の丸め: `kcal` は**整数**、ほかは**小数 1 桁**（四捨五入。`Number.EPSILON` の扱いで、`x.x5` の境界が、二重の丸めにならないこと）。**`unknown` のとき `nutrients` は `null`（0 にしない）**。`note` は `NUTRITION_DATA[id].note`（無ければ `''`）。
- `estimateRecipe(recipe, servings)` → `{ servings, lines: [estimateIngredient…（recipeNeeds の順）], total: { kcal, protein, fat, carbs } | null, perServing: 同じ形 | null, counted: { weight, piece, unknown }, complete: boolean, hasPieceEstimate: boolean, sources: string[], note: ESTIMATE_NOTE }`。
  - `servings` は 1〜10 の整数。そうでなければ `lines: []`・`total: null`・`perServing: null`・`counted` は全部 0・`complete: false`。
  - `total` = `weight`・`piece` の行の**丸める前の値**の合計を、最後に 1 回だけ丸めたもの。**計算に入った行が 0 件なら `null`**（`0` ではない）。`perServing` = 丸める前の合計 ÷ `servings` を、丸めたもの。
  - `complete` = `unknown` の行が 0 件で、かつ行が 1 件以上。`hasPieceEstimate` = `piece` の行が 1 件以上。
  - `sources`: 計算に使った出典の文。`weight` か `piece` の行があれば `SOURCES.mext`。`piece` の行があれば、さらに `SOURCES.usda`。順番は `[mext, usda]`。行が無ければ `[]`。
- `estimatePlan(plan, recipes)` → `{ days: [{ day, slots: [{ meal, recipeId, status: 'counted' | 'unknown_recipe', estimate }], total, counted, complete, hasPieceEstimate }], total, complete, hasPieceEstimate, sources, note }`。`plan` は `sanitizePlan` を通す。`recipes` は `catalog` の形の配列（`id` で引く）。`days` は、**枠のある日だけ**、日の昇順。枠の順は朝・昼・夜。`recipeId` が `recipes` に無い枠は `'unknown_recipe'`（**数えない・消さない**。`estimate: null`）。日の `total` = その日の `counted` の枠の `estimateRecipe(...).total`（`null` でないもの）の、丸める前の値の合計を丸めたもの。`complete` = その日（全体）に、`unknown_recipe` の枠も `unknown` の行も無く、枠が 1 件以上。**丸めた値を足さない**（丸め誤差を溜めない）。
- **丸める前の値を、内部で持ち回す**ため、内部の関数 `sumRaw` などを使ってよい（公開しない）。

## 6. 健康・安全（PRD §10・スライド 16。**絶対**）
1. **AI の数値を使わない**。データは §3 の表だけ。
2. `unknown` を 0 として足さない。**計算に入らなかった材料があれば、`complete: false` で告げる**。
3. 出力の文字（`note`・`SOURCES`・`ESTIMATE_NOTE`・`label`・`reason`）に、「ヘルシー」「太る」「やせる」「低カロリー」「高カロリー」「健康」「治」「効」「予防」「適正」「おすすめ」「点」のような、**判断・効能・点数の言葉を入れない**（試験で、`nutrition/` のすべての文字列を走査）。
4. ナトリウム・食塩相当量・ビタミン・ミネラルを**出さない**。価格・金額・原価（`price` `cost` `yen` `円` `¥` `価格` `原価`）の語を、`nutrition/` に一切置かない。
5. 数値は**推定**。`ESTIMATE_NOTE` と `sources` を、必ず一緒に返す。

## 7. ファイル

| パス | 内容 |
| --- | --- |
| `nutrition/nutrition-core.js`（新規） | §2〜§5。**データ（§3）も、このファイルに凍結して置く**（公開ファイルを増やさない） |
| `tests/unit/nutrition-core.test.js`（新規） | §8 の単体試験 |
| `tests/unit/nutrition-static.test.js`（新規） | 静的検査（`profile-static.test.js` の書き方）: `nutrition/` の公開ファイルがちょうど 1 つ、どの `.html` も読み込まない、`innerHTML` `eval` `new Function` `XMLHttpRequest` `sendBeacon` `WebSocket` `document` `window` `localStorage` `sessionStorage` `indexedDB` `fetch(` が無い、`http(s)://` は `SOURCES.mext` の 1 か所だけ、依存は `../plan/plan-core.js`・`../src/catalog.js` だけ、§6 の 3・4 の語が無い |

**変更禁止**: それ以外すべて（`docs/`〔この文書を除く〕・`index.html`・`src/`・`plan/`・`profile/`・`pantry/`・`package.json`・`.github/`・既存の試験）。**どのページにも読み込まない。**

## 8. 受け入れ基準（NU-U01〜）
- **データ**: §3 の 13 行のすべてを、試験の中に**別に書き写した期待値**（`foodNo`・`foodName`・`refusePct`・`per100g`・`note`）と、1 つずつ照合。`PIECE_WEIGHTS` の 3 行。`NUTRITION_DATA` に、**調味料の ID が無い**（`ITEMS` の `type: 'seasoning'` のすべてが、キーに無い）。凍結（`Object.isFrozen` を行・`per100g` まで）。`NUTRITION_DATA` のキーは、すべて `ITEMS` の `type: 'ingredient'` の ID。
- **手計算の実例**（試験に、この値をそのまま書く。PM が手で確かめた）:
  - **N1** `kr-pork-kimchi` × 1 人（豚肉 100 g、キムチ 80 g）: 豚肉 = 237 kcal・17.1・19.2・0.1。キムチ 80 g = 21.6 kcal（→ 丸める前）・1.84・0.08・4.32。**合計**: kcal 258.6 → **259**、たんぱく質 18.94 → **18.9**、脂質 19.28 → **19.3**、炭水化物 4.42 → **4.4**。`counted` = weight 2・piece 0・unknown 0、`complete: true`、`hasPieceEstimate: false`、`sources` = `[mext]`。
  - **N2** `kr-pork-kimchi` × 2 人: 合計 kcal 517.2 → **517**、たんぱく質 37.88 → **37.9**、脂質 38.56 → **38.6**、炭水化物 8.84 → **8.8**。`perServing` は N1 と同じ（259・18.9・19.3・4.4）。
  - **N3** `jp-tamagoyaki` × 1 人（卵 2 個 = 100 g、`piece` の目安。卵 100 g ぶん = 100 g 当たりの値そのまま）: kcal **142**、たんぱく質 **12.2**、脂質 **10.2**、炭水化物 **0.4**。`counted` = piece 1、`hasPieceEstimate: true`、`complete: true`、`sources` = `[mext, usda]`。
  - **N4** `jp-tofu-miso-soup` × 1 人: 豆腐 0.25 丁（`unit: '丁'` → `unsupported_unit`）、わかめ（量なし → `no_quantity`）。`counted` = 0・0・2、`total: null`、`perServing: null`、`complete: false`、`sources: []`。
  - **N5** `west-napolitan` × 1 人: スパゲッティ 100 g = 347・12.9・1.8・73.1、玉ねぎ 0.25 個 = 27.5 g（`piece`）= 9.075 kcal・0.275・0.0275・2.31、ソーセージ 2 本（`unsupported_unit`、unknown）。合計（計算に入った行）: kcal 356.075 → **356**、たんぱく質 13.175 → **13.2**、脂質 1.8275 → **1.8**、炭水化物 75.41 → **75.4**。`counted` = weight 1・piece 1・unknown 1、`complete: false`。
  - **N6** `kr-egg-soup` × 1 人: 卵 1 個 = 50 g（71 kcal・6.1・5.1・0.2）、ねぎ 10 cm（`unsupported_unit`）。`complete: false`、合計は卵だけ。
- **性質**（小さな入力を総当たりして）: 10 レシピ × 人数 1〜10 で、`total` ≈ `perServing` × `servings`（丸めの範囲）、`total` が人数に対して**単調**（人数が増えて、減らない）、**どの値も 0 以上・有限**、`lines` の順が `recipeNeeds` と同じ、入力を書き換えない（凍結した入力）、決定的。`estimateIngredient` の 7 つの分岐（§4）のすべてに、1 件ずつ。`kg`・`piece`（重さあり・なし）。`quantity` が `0`・`-1`・`NaN`・`Infinity`・`'100'`（文字）・`1000001` → `unknown`（`invalid_quantity`）。`ingredientId` が `'__proto__'`・`'constructor'`・`'toString'` → `no_data`（**`Object.hasOwn` で引く**。プロトタイプを引かない）。
- **丸め**: 丸める前の合計の境界（例: 0.05・0.15・0.25 が、二重に丸められない）。`estimatePlan` の日の合計が、**丸めた値の合計ではなく**、丸める前の合計から作られる（2 つのレシピで、丸めた値の合計と 1 ずれる入力を、探して固定する）。
- **`estimatePlan`**: 2 日・4 枠の計画（`recipes` は `RECIPES`）で、日ごとの `total`・`complete`・`hasPieceEstimate`。`unknown_recipe` の枠が、**数えられず・消えず**、その日が `complete: false`。枠が 0 なら `days: []`・`total: null`。`plan` が `null`・壊れた値でも、例外を出さない。
- **文字の検査**（§6 の 3・4）: `nutrition-core.js` のすべての文字列リテラルの走査。
- **変異検査（必須。報告に、方法と結果）**: (a) `unknown` を 0 として合計に足す、(b) 丸めを行ごとにする（二重の丸め）、(c) `piece` の重さに `PIECE_WEIGHTS` ではなく 100 g を使う、(d) `kg` の ×1000 を外す、(e) `perServing` の ÷`servings` を外す、(f) データの 1 つの値（例: 卵の kcal）を 1 ずらす、(g) `sources` に `usda` を、`piece` の行が無いときも入れる、(h) `Object.hasOwn` をプロトタイプ引きにする、(i) `complete` の条件から `unknown` の検査を外す — それぞれ一時的に入れて、**試験が失敗する**ことを確かめ、元に戻す。

## 9. 既知の限界（PM が文書に残す）
- 13 食材だけ（カタログ）。AI のレシピ（カタログにない食材）は、`no_data` になる。別の PR で、名前から食品を結ぶ規則を足すかを決める。
- **調味料・油を含まない**ので、エネルギーは**低めに出る**（油 大さじ 1 = 約 110 kcal が抜ける）。画面は、`ESTIMATE_NOTE` を必ず出す。塩分は出さない。
- 1 個の重さは、米国の標準の大きさ（3 食材のみ）。日本の大きさと違うことがある（`status: 'piece'` = 目安）。
- 部位・品種・調理（ゆで・焼き）で、値は変わる。ご飯は炊いた値、スパゲッティは乾燥の値（ゆでると重さが約 2.2 倍になるが、レシピの量は乾燥の重さ）。
- 日本食品標準成分表は、版が更新される。この PR は 2020 年版（八訂）。更新の取り込みは別の作業（出典の日付を、`SOURCES` に持つ）。
