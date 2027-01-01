# 食事計画と量の検証（PLAN）仕様 — F06 / R-P0-05・R-P0-06（＋F12 の土台）

> 正: ShokuLink PRD v2.1・v2.2（CEO 公式開発指示書 F06）。実装（Codex）と検収（PM）が同じものを見るための仕様。食い違ったら実装を直す。**この PR は純粋な関数（`plan/plan-core.js`）と試験だけ。画面・AI・Worker への接続は、統合の後の別の PR。**

## 0. 目的と範囲

**目的**: 1 日・7 日の食事（朝・昼・夜）を計画し、**必要な食材の量を計算して、食材管理（PR #15 の `pantry`）の在庫と照らし、足りない量・二重に使う量・確認が必要なものを決まった規則で出す**。AI が作る食事と、量の検証は**分ける**（PRD F06）。この PR の検証は AI を使わない決まった計算。

**入れるもの**: 計画のデータ・保存、レシピの量の読み取り、必要量の合計、在庫との照合、買い足しの一覧（F12 の土台）、決まった規則の自動提案（`suggestPlan`）。

**入れないもの**: 画面、AI・Worker、アレルギー・避けたい食材の検査（`profile` の別の PR。画面側が `profile.checkRecipe` を呼ぶ）、**価格・金額・原価**（PRD v2.2 の P2・P3。**価格の欄・関数・文言を一切作らない**。ただし後で価格を結び付けられるように、買い足しの 1 件が `{ ingredientId | name, quantity, unit }` を必ず持つ形にする）、賞味期限、栄養。

**守ること**: データは端末の `localStorage` だけ。`src/`・`pantry/`・`index.html`・`.github/`・`package.json` は**変更しない**（この PR では、ページに読み込まない）。

## 1. データ

保存先: キー **`recipe-app:plan:v1`**（`recipe-app:v1`・`recipe-app:pantry:v1` には触らない）。

```json
{ "version": 1,
  "slots": { "1:dinner": { "recipeId": "kr-kimchi-chahan", "servings": 2 },
             "2:lunch":  { "recipeId": "cn-onion-egg-chahan", "servings": 2 } } }
```

- キーは `"<day>:<meal>"`。`day` は 1〜7 の整数、`meal` は `breakfast` `lunch` `dinner`。**最大 21 枠**。
- `recipeId`: 1〜64 文字（コードポイント）・制御文字なし。**読み込み時にカタログと照合しない**（カタログが変わっても、保存した計画を消さないため。PR #15 の教訓）。照合は評価のとき（§4）。
- `servings`: 1〜10 の整数。
- 読み込み（`sanitizePlan`）: JSON が壊れている・版が違う・形が違う → 空の計画。**枠ごとに形だけ**を検査し、不正な枠はその枠だけ捨てる（ほかは残す）。`__proto__` などの危険なキーを持ち込まない（`Object.create(null)` かキーの検査）。
- `emptyPlan()` = `{ version: 1, slots: {} }`。

## 2. 量の読み取り（`parseAmount(text)`）

カタログのレシピの量（1 人分）と、あとで AI のレシピの量（`2개`・`200 g` など）を、同じ関数で読む。`pantry/pantry-core.js` の `normalizeUnit`（単位の別名・換算）を**再利用**する（単位表を二重に持たない）。

- 形: `<数><単位>`。数は整数・小数（`0.5`）・分数（`1/4`）。全角・半角どちらも（NFKC）。単位の前後の空白を許す（`200 g`）。
- 戻り値: `{ quantity, unit }`（`unit` は基準単位: `g`・`ml`・`piece`、または自由な単位の文字。`kg` → g に、`L` → ml に換算済み。小数 2 桁に丸める）、または **`null`（量として数えない）**。
- **`null` になるもの（推測しない）**: 数がない（`少々`・`乾燥ひとつまみ`・`適量`・`a pinch`）、単位がない数だけ（`3`）、計量スプーン（`小さじ1`・`大さじ3`・`1큰술`・`1 tbsp`。**重さに換算しない**）、範囲（`2〜3個`）、0 以下、`1e3` のような指数、`NaN`、1,000,000 を超える、文字列でない値。
- `cm`（ねぎの長さ）・`丁`（豆腐）・`本`（ソーセージ）は、**自由な単位**として読む（換算しない。同じ文字の単位どうしだけが比べられる）。
- 実例（**全件を試験に入れる**）:

| 入力 | 結果 |
| --- | --- |
| `100g` | `{100, g}` |
| `80g` `200g` `50g` `30g` | `{80, g}` `{200, g}` `{50, g}` `{30, g}` |
| `1個` `2個` | `{1, piece}` `{2, piece}` |
| `1/4個` | `{0.25, piece}` |
| `10cm` | `{10, cm}` |
| `1/4丁` | `{0.25, 丁}` |
| `2本` | `{2, 本}` |
| `1.5kg` `0.5 L` | `{1500, g}` `{500, ml}` |
| `2개` `2 pcs` | `{2, piece}` |
| `乾燥ひとつまみ` `少々` `小さじ1` `大さじ3` `1 tbsp` `2〜3個` `3` `0個` `` | `null` |

## 3. 必要量（`recipeNeeds(recipe, servings)`）

- レシピは次の 2 つの形のどちらも受ける: **カタログの形**（`{ id, name, minutes, genre, ingredients: [{ id?, label?, amount, kind? }] }`）と、**一般の形**（`{ id, name, ingredients: [{ name, amount, kind }] }`。`kind` は `main` `seasoning` `optional`）。
- 数える材料: カタログの形では `id` が**カタログの食材（`type: 'ingredient'`）**で、`kind` が `optional`・`assumed` でないもの。一般の形では `kind` が `main` のもの（名前は `pantry.resolveName` で解く。**調味料に解けたら数えない**）。**調味料（`type: 'seasoning'`）・`optional`・`assumed`（水）・`id` も名前もないものは数えない**（調味料は設定が持ち、量を持たない）。
- 量は `parseAmount(amount)` × `servings`（1 人分 × 人数）。小数 2 桁に丸める。`parseAmount` が `null` のものは、**量なしの必要**（食材名だけ。`quantity: null, unit: null`）。
- 戻り値: `[{ ingredientId, name, quantity, unit }]`。`ingredientId` はカタログの `id`（一般の形は `resolveName` の結果か `null`）。`name` はカタログのラベル（一般の形は入れた名前）。順番はレシピの材料の順。同じレシピの同じ食材が 2 回あれば、**そのまま 2 件**（合計は §4）。
- `servings` が 1〜10 の整数でなければ `[]`。

## 4. 計画の評価（`evaluatePlan(plan, pantry, recipes)`）

`recipes` は、レシピの配列（カタログの `RECIPES`、あるいは AI のレシピを足したもの）。`plan.slots` を **日 → 朝・昼・夜の順**に走査する。

1. 各枠の `recipeId` が `recipes` に無ければ、その枠は `status: 'unknown_recipe'` で、**数えない**（消さない・例外を出さない）。
2. 数える枠の `recipeNeeds` を集め、**食材ごと・単位ごと**に、必要量を**先に合計**する（食材の重複キーは `pantry` の `itemKey` と同じ規則: `ingredientId` があれば `i:<id>`、なければ `n:<NFKC・小文字・空白除去の名前>`。**別の言語で書いた同じ食材は同じものとして合計**する）。`g` と `kg` のような換算できる単位は、基準単位（g・ml）に揃えてから合計する。**量なしの必要**は、量ありとは**別の行**にする（`checkNeeds` の規則）。
3. 各行を、**`pantry.checkNeeds` に委ねて**判定する（判定の規則を二重に持たない。食材ごと・単位ごとに 1 回ずつ呼び、単位が分かる形で結果を束ねる）:
   - `ok`（在庫があり、足りる／量なしの必要で登録がある）、`short`（同じ単位で在庫の量が必要量より少ない。`shortBy` = 差）、`unknown`（在庫の量が未設定、または単位が違って比べられない。**足りるとは言わない**）、`missing`（登録がない）。
3b. **行を黙って捨てない（安全のための決まり）**: 一般の形のレシピの材料で、`pantry` が重複キーを作れない名前（空・41 文字以上・制御文字を含む）は、**計算から消さない**。1 件ずつ**別の行**にして、`{ key: null, ingredientId: null, name: <入れた名前そのまま>, unit: <読み取れた単位か null>, status: 'unknown', need: <読み取れた量か null>, have: null, shortBy: null, uses }` とする（同じ名前でも統合しない。最初に使われた枠の順）。`summary.unknown` に数え、`shoppingList` では `reason: 'check'`（**買う量とは言わない**）。**理由: AI のレシピの材料が、名前の形の問題だけで「不足なし」に見えてはならない。**
4. 戻り値:
```
{ slots: [{ day, meal, recipeId, servings, status: 'counted' | 'unknown_recipe' }],
  ingredients: [{ key, ingredientId, name, unit, status, need, have, shortBy,
                  uses: [{ day, meal, recipeId, quantity }] }],
  summary: { ok, short, missing, unknown, unknownRecipes },
  hasShortage: <short または missing が 1 つでもある> }
```
   `uses` は、その食材を使う枠と量（合計の内訳。二重消費の説明に使う）。`ingredients` の順番は、**最初に使われた枠の順**。

**実例（PM が手で確かめた。試験に、この値をそのまま書く）**:

| # | 計画（枠 = レシピ × 人数） | 在庫（`pantry`） | 期待する結果 |
| --- | --- | --- | --- |
| E1 | 1:dinner = `kr-kimchi-chahan` × 2、2:lunch = `cn-onion-egg-chahan` × 2 | ご飯 500 g、卵 6 個、キムチ 200 g | ご飯 need **800** g → `short`、shortBy **300**。卵 need **4** 個 → `ok`（have 6）。キムチ need **100** g → `ok`（have 200）。玉ねぎ need **0.5** 個 → `missing`。`hasShortage` = true。`summary` = ok 2・short 1・missing 1・unknown 0 |
| E2 | 1:breakfast = `jp-tamagoyaki` × 2、1:lunch = `west-cheese-omelet` × 2 | 卵 6 個 | 卵 need **8** 個（4 + 4）→ `short`、have 6、shortBy **2**、`uses` は 2 件。チーズ need **60** g → `missing`。**二重消費の検出**（在庫 6 個を 2 つの枠が別々に使えない） |
| E3 | 1:dinner = `jp-oyakodon` × 1 | 鶏肉 100 g、卵 2 個、玉ねぎ 200 g、ご飯 200 g | 鶏肉 80 g `ok`、卵 2 個 `ok`（have 2。ちょうど・境界）、玉ねぎ need 0.25 **個** vs 在庫 **g** → `unknown`（換算しない）、ご飯 200 g `ok`（have 200。境界） |
| E4 | 1:dinner = `jp-tofu-miso-soup` × 2 | 豆腐（量なし） | 豆腐 need **0.5 丁** → `unknown`（在庫の量が未設定。足りるとは言わない）。わかめ（カタログの量は `乾燥ひとつまみ` で、`parseAmount` が `null` → **量なしの必要**。`need`・`unit` は `null`）→ 登録なしなので `missing`。`summary` = ok 0・short 0・missing 1・unknown 1 |
| E5 | E4 と同じで、わかめを量なしで登録 | 豆腐（量なし）、わかめ（量なし） | わかめ（量なしの必要）→ `ok`。豆腐 → `unknown` |
| E6 | 1:dinner = `kr-kimchi-chahan` × 1（1 枠だけ） | ご飯 0.5 kg（`g` に換算され 500 で保存）、卵 1 個、キムチ 50 g | ご飯 need 200 g → `ok`（have **500**）、キムチ need 50 g → `ok`（have 50。ちょうど・境界）、卵 need 1 個 → `ok`（have 1。ちょうど・境界）。`hasShortage` = false |
| E7 | 1:dinner = `nope-recipe` × 2 | （なんでも） | 枠は `unknown_recipe`、`ingredients` は `[]`、`summary.unknownRecipes` = 1、`hasShortage` = false |
| E8 | 1:dinner = `kr-egg-soup` × 1、2:dinner = `cn-tomato-egg` × 1（卵は 1 + 2） | 卵を「계란」3 個で登録 | 卵 need **3** 個 → `ok`（have 3。別の言語の名前でも同じ食材・境界）。ねぎ need **10 cm** → `missing`（単位は自由な単位 `cm`）。トマト need **1** 個 → `missing`。`summary` = ok 1・short 0・missing 2・unknown 0 |

## 5. 買い足しの一覧（`shoppingList(evaluation)`）— F12 の土台

`evaluatePlan` の結果から、**買う必要がある（または確認が必要な）もの**を返す。**価格・金額の欄を持たない**。

- `missing`（量あり）→ `{ ingredientId, name, quantity: need, unit, reason: 'missing' }`
- `missing`（量なしの必要）→ `{ …, quantity: null, unit: null, reason: 'missing' }`
- `short` → `{ …, quantity: shortBy, unit, reason: 'short' }`（**足りない分だけ**）
- `unknown` → `{ …, quantity: need, unit, reason: 'check' }`（「在庫の量が分からないため、確認が必要」。**買う量とは言わない**）
- `ok` は含めない。順番は `evaluatePlan.ingredients` の順。同じ重複キー・同じ単位は 1 件に統合（`evaluatePlan` の行が、もともと 1 件にまとまっているので、そのまま）。
- 実例: E1 → `[ご飯 300 g short、玉ねぎ 0.5 個 missing]`。E2 → `[卵 2 個 short、チーズ 60 g missing]`。E4 → `[豆腐 0.5 丁 check、わかめ null missing]`。

## 6. 自動の提案（`suggestPlan(options)`）— 決まった規則（AI は使わない）

`options`: `{ pantry, recipes, days (1 か 7。既定 1), meals (既定: 3 つ), servings (1〜10。既定 2), allowed (レシピ → 真偽。既定: すべて可), maxMinutes (5〜180 か null。既定 null), genres (配列。空ならすべて) }`。戻り値: `{ plan, evaluation }`（`plan` は §1 の形）。

候補 = `recipes` のうち、`allowed` が真、`minutes` が `maxMinutes` 以下（指定があれば）、ジャンルが `genres` に含まれる（指定があれば）もの。候補が 0 なら、空の計画。

**枠を日 → 朝・昼・夜の順に 1 つずつ決める（貪欲法）。** 各枠で、**それまでに決めた枠 + その候補**を `evaluatePlan` で評価し、次の**比較の組**が**最小**の候補を選ぶ（辞書式）:

1. `short` の行の数（少ないほうがよい）
2. `missing` の行の数（少ないほうがよい）
3. 同じ日に同じレシピが既にあるか（無いほうがよい。0 か 1）
4. 同じレシピが計画に既にある回数（少ないほうがよい）
5. `ok` の行のうち、**在庫に登録があるもの**の数（多いほうがよい。在庫を使い切る）
6. `minutes`（短いほうがよい）
7. `id`（辞書順）

- **決定的**（同じ入力 → 同じ出力。乱数・時刻を使わない）。入力を書き換えない。
- 最適とは言わない（貪欲法）。**保証するのは、次の性質だけ**（試験で、小さな入力を総当たりして確かめる）: **各枠で、選ばれた候補の比較の組より真に小さい候補は存在しない**。`allowed` が偽のレシピは、**決して選ばない**。`maxMinutes`・ジャンルの条件を破るレシピは選ばない。
- 在庫が空なら、量の不足（`short`）は起きない（`missing` の最小 → 材料の少ないレシピ）。在庫が十分ならば、**`short` は 0**。

## 7. 純粋な関数と書き方（`plan/plan-core.js`。UMD。DOM・ネットワークに触らない）

`pantry/pantry-core.js`・`src/catalog.js` に依存してよい（ブラウザでは `window.RecipeApp`。`pantry-core.js` の書き方に合わせる）。**`recommend/`・`profile/` には依存しない。** すべて**入力を書き換えない**。

公開: `PLAN_STORAGE_KEY` `MEALS` `emptyPlan` `sanitizePlan` `loadPlan` `savePlan` `setSlot(plan, day, meal, { recipeId, servings })`（`{ ok, plan }` か `{ ok:false, code }`。コード: `invalid_slot` `invalid_recipe` `invalid_servings`）`clearSlot(plan, day, meal)` `parseAmount` `recipeNeeds` `evaluatePlan` `shoppingList` `suggestPlan`。

## 8. ファイル

| パス | 内容 |
| --- | --- |
| `plan/plan-core.js`（新規） | §1〜§7 |
| `tests/unit/plan-core.test.js`（新規） | §9 の単体試験 |
| `tests/unit/plan-static.test.js`（新規） | 静的検査（`pantry-static.test.js` の書き方）: `plan/` に公開ファイルがちょうど 1 つ、`innerHTML` `eval` `fetch(` `XMLHttpRequest` `sendBeacon` `WebSocket` `document.write` `sessionStorage` `indexedDB` が無い、`http(s)://` の URL が無い、`localStorage` を直接使わない、`recommend/`・`profile/` を読み込まない、**価格・金額に関する語（`price` `cost` `yen` `円` `¥` `価格` `原価`）が `plan/` に無い**（P2・P3 は作らない） |

**変更禁止**: `index.html`・`src/`・`pantry/`・`recommend/`・`profile/`・`worker/`・`.github/`・`package.json`・`docs/`（この文書を除く）・既存の試験。**ページに読み込まない。**

## 9. 受け入れ基準（PL-U01〜）

- `parseAmount` の実例表（§2）の全件。`recipeNeeds` は、**カタログの 10 レシピ全部**について、PM の期待値（調味料・`optional`・`assumed` を数えず、`servings` 倍する）と一致する。1 人・2 人・10 人、`servings` が 0・11・2.5・`"2"`・`null` の境界。一般の形（`2개` の卵など）と、調味料に解ける名前を数えない。
- `evaluatePlan`: §4 の **E1〜E8 を、そのまま**。加えて: 空の計画、21 枠すべて、同じレシピの複数枠、`uses` の内訳の合計が `need` と一致、`g` と `kg`・`ml` と `L` の混在、入力を書き換えない（凍結した入力）。
- `shoppingList`: §5 の実例（E1・E2・E4）と、`ok` を含まない、価格の欄が**どこにもない**（返り値のキーの集合を固定して試験）。
- `suggestPlan`: 決定的（2 回呼んで同じ）、`allowed`・`maxMinutes`・ジャンルの順守、在庫が空・在庫が十分・在庫が一部、候補が 0、`days` 1 と 7、`meals` の一部。**総当たりの性質の検査**: 小さな入力（在庫 2〜3 品 × 候補 10 × 1 日 3 枠）で、**各枠で選ばれた候補より真に小さい比較の組が存在しない**ことを、**`evaluatePlan` を使わず `pantry.checkNeeds` から自分で書いた別の計算**（試験の中の単純な実装）で確かめる。
- `sanitizePlan`: 壊れた JSON・版違い・形違い → 空。不正な枠だけ捨てる（`servings` が 11 の枠だけ消え、ほかは残る）。**カタログに無い `recipeId` は残る**。`"0:lunch"`・`"8:dinner"`・`"1:snack"` は捨てる。`__proto__` のキー。22 枠以上は捨てる。再保存で内容が変わらない。
- **変異検査**（足した防御ごとに、外すと足した試験が失敗する。最低 8 種）: 調味料を数える／`optional` を数える／`servings` を掛けない／合計せず枠ごとに判定する／`g`・`kg` を揃えない／単位違いを `unknown` でなく `ok` にする／量なしの在庫を `ok` にする／`unknown_recipe` を消す／`suggestPlan` が `allowed` を無視する／`hasShortage` の条件を反転する。
- **AI・価格・画面に依存しない**（静的検査）。

## 10. 既知の限界（PM が文書に残す）

- `suggestPlan` は貪欲法で、最適ではない。**栄養の釣り合い・健康目標は見ていない**（栄養は F10。目標は `profile` の別の PR で、`allowed` に渡す形で反映する）。
- 計量スプーン（`大さじ`・`小さじ`）・`少々` は、量として数えない（重さへの換算は、食品ごとの密度が要り、**推測しない**）。**そのため、在庫の量では、調味料の不足は検出しない**（調味料は設定が持つ）。
- 食材の別名は、`pantry` の辞書の範囲（カタログの 13 食材＋調味料）。辞書にない食材は名前の完全一致だけで合計する。
- カタログのレシピは 10 品だけ。AI のレシピ（`recommend`）を計画に足すのは、統合の後の別の PR。

**E9（黙って捨てない）**: 一般の形のレシピ `ai1`（`ingredients: [{ name: 41 文字の名前, amount: '100g', kind: 'main' }, { name: 'ほうれん草', amount: '1束', kind: 'main' }, { name: 'ok\u0007name', amount: '2個', kind: 'main' }]`）× 1 人、在庫が空 → `ingredients` は**3 行**: 41 文字の名前（`unknown`、need 100、unit `g`）、ほうれん草（`missing`、need 1、unit `束`）、`ok\u0007name`（`unknown`、need 2、unit `piece`）。`summary` = ok 0・short 0・missing 1・unknown 2。`shoppingList` は 3 件（`check`・`missing`・`check`）。

### 9.1 `recipeNeeds` の期待値（PM が手で確かめた。1 人分。**2 人分以上は、量を人数倍**）

| レシピ | 数える材料（量なしの必要は `?`） |
| --- | --- |
| `kr-pork-kimchi` | 豚肉 100 g、キムチ 80 g |
| `kr-kimchi-chahan` | ご飯 200 g、キムチ 50 g、卵 1 個 |
| `kr-egg-soup` | 卵 1 個、ねぎ 10 cm |
| `cn-onion-egg-chahan` | ご飯 200 g、卵 1 個、玉ねぎ 0.25 個 |
| `cn-tomato-egg` | トマト 1 個、卵 2 個 |
| `jp-oyakodon` | 鶏肉 80 g、卵 2 個、玉ねぎ 0.25 個、ご飯 200 g |
| `jp-tamagoyaki` | 卵 2 個 |
| `jp-tofu-miso-soup` | 豆腐 0.25 丁、わかめ `?`（量なし） |
| `west-napolitan` | スパゲッティ 100 g、玉ねぎ 0.25 個、ソーセージ 2 本 |
| `west-cheese-omelet` | 卵 2 個、チーズ 30 g |

**数えないもの**（試験で、含まれていないことを確かめる）: 調味料（油・しょうゆ・塩・砂糖・ごま油・鶏がらスープの素・みそ・だし・ケチャップ・みりん・こしょう）、`optional`（白ごま・三つ葉・粉チーズ）、`assumed`（水）。**`jp-oyakodon` の鶏肉は 80 g**（`chicken`）、**`kr-egg-soup` の `chicken-stock` は調味料なので数えない**。

## 11. 実装の状態と検証の記録（2027-01-02）

| 項目 | 状態 |
| --- | --- |
| F06 1 日・7 日の計画（朝・昼・夜）と端末内の保持 | DONE（純粋な関数。**画面は未実装**） |
| 必要量の合計・単位の正規化・在庫との照合・二重消費の検出 | DONE（E1〜E9 と、10 レシピの必要量の表に一致） |
| 不足・未登録・要確認の買い足し一覧（F12 の土台） | DONE（**価格の欄なし**。PRD v2.2 の P2 以降） |
| 決まった規則の自動提案（AI なし） | DONE（決定的・7 つの比較基準のすべてを変異検査で確認） |
| 健康目標・アレルギーの反映 | TODO（`allowed` に `profile.checkRecipe` を渡す形で、統合の PR） |
| 画面 | TODO（統合ブランチで実装） |

**検証（PM が Codex のサンドボックスの外で実行）**: `npm test` 384/384（plan 31 件を含む）。PM の探り 40 項目、PM の変異 14 種（調味料・optional・人数倍・合計・換算・単位違い・量未設定・未知レシピ・`allowed`・不足フラグ・group key・7 つの比較基準）をすべて検出。

**PM が見つけて直させた欠陥（Codex の試験は通っていたもの）**: (1) AI のレシピの材料名が 41 文字以上・制御文字を含むと、評価から**黙って消え**、買い物の一覧から漏れて「不足なし」に見えた（F6b。E9 を追加）。(2) 自動提案の「同じ日に同じレシピを避ける」基準を外しても試験が通っていた（400 通りの在庫のうち 32 通りで計画が変わる）。試験を追加（F6c）。

**既知の限界**: 自動提案は貪欲法で最適ではない。栄養の釣り合い・健康目標は見ていない。計量スプーン・`少々` は量として数えない（調味料の不足は検出しない）。カタログのレシピは 10 品だけ。
