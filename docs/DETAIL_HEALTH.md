# 料理の詳細画面の「栄養の目安」と「材料のくふう」（DETAIL_HEALTH）仕様 — F10・F11 の画面 / R-P1-04・R-P1-05

> 正: ShokuLink PRD v2.1 F10（栄養の推定）・F11（健康的な代替食材）、PRD v2.2（価格・原価は作らない）、`docs/NUTRITION.md`（栄養の計算。変えない）、`docs/SUBSTITUTE.md`（代替の表。変えない）、`docs/PROFILE_UI.md`（条件の画面）。実装（Codex）と検収（PM）が同じものを見るための仕様。食い違ったら実装を直す。

## 0. 目的と範囲

**目的**: 固定カタログの料理の詳細画面（`#recipe-detail`）に、(1) **栄養の目安（1 人分）**と、(2) 利用者が選んだ健康の目標に合う**材料のくふう（案）**を出す。どちらも、**すでにある純粋な関数**（`window.RecipeApp` の `estimateRecipe`、`window.RecipeApp` の `suggestSubstitutes`）の結果を**そのまま見せる**。この作業は**画面と配線**。計算・表・データは変えない。

**入れないもの**: AI のレシピ（`recommend/`。材料が文字で、食材 ID がない）への表示、食事計画の画面への表示（別の作業）、Worker・AI、**価格・金額・原価**、点数・「良い／悪い」・目標値との比較、**「安全」「アレルギーフリー」の断定**、医療・効能の言葉。

**守ること**: `nutrition/nutrition-core.js`・`substitute/substitute-core.js`・`profile/`・`plan/`・`pantry/`・`src/catalog.js` は**変更しない**。CSP の `<meta>` は 1 バイトも変えない。ユーザー・保存データの文字は `textContent`（`innerHTML` を使わない）。

## 1. ファイル

| パス | 内容 |
| --- | --- |
| `detail/detail-health-core.js`（新規） | §3 の純粋な関数。DOM に触れない。UMD（`window.DetailHealthCore`。`plan/plan-ui-core.js` の書き方。`window.RecipeApp` には何も足さない） |
| `detail/detail-health.js`（新規） | 画面。`window.DetailHealth.show(recipe)` を 1 つだけ公開 |
| `detail/detail-health.css`（新規） | 見た目（`plan/plan.css` の書き方。トークンは `styles.css` のものを使う） |
| `index.html` | `#detail-health` の領域、`<link>`、`<script>` だけ。CSP は変えない |
| `src/app.js` | `openRecipe` の最後（`showView` の前）に `window.DetailHealth?.show(recipe)` を呼ぶ 1 行だけ（`DetailHealth` が無くても動く） |
| `package.json` | `e2e:detail` |
| `.github/workflows/ci.yml`・`pages.yml` | `e2e:detail` の実行、公開ファイル一覧に `detail/` の 3 ファイル |
| `scripts/verify-all.mjs` | `e2e:detail` が `package.json` にあれば走らせる 1 行（`e2e:plan` と同じ書き方） |
| 既存の試験 | **読み込むファイル一覧への追加だけ**（期待値を消す・緩める更新は禁止）。`tests/unit/nutrition-static.test.js` の「どの HTML も読み込まない」は `index.html` に限って許す、`tests/unit/substitute-static.test.js` も同様。ほかのページ（`chat.html`）は読み込まない、を残す |
| 新しい試験 | `tests/unit/detail-health-core.test.js`、`tests/unit/detail-health-static.test.js`、`tests/e2e/detail.e2e.mjs` |

**`index.html` の読み込み順**: `plan/plan.js` の後、`src/app.js` の前に、`nutrition/nutrition-core.js` → `substitute/substitute-core.js` → `detail/detail-health-core.js` → `detail/detail-health.js`（すべて `defer`）。`<link>` は `plan/plan.css` の後。`nutrition-core.js` と `substitute-core.js` は、すでにある `RecipeApp`（`plan-core.js`・`profile-core.js`・`pantry-core.js`・`catalog.js`）が先に読み込まれていること。

## 2. 画面（`#recipe-detail` の中。`data-testid="detail-pantry-status"` の `<p>` の後、「作り方」の前）

`<section id="detail-health" data-testid="detail-health" aria-labelledby="detail-health-title">`。`show(recipe)` のたびに、**中身を作り直す**（前の料理の文字を残さない）。

### 2.1 栄養の目安（`data-testid="detail-nutrition"`）
- 見出し `<h3 id="detail-health-title">` 「栄養の目安（1 人分）」。
- **計算に入った材料が 1 つ以上**（`estimateRecipe(recipe, 1).total !== null`）のとき:
  - 4 行の `<ul>`、各 `<li data-testid="detail-nutrient">`、文字は `{label}　{値} {単位}`（全角スペース 1 つ。例: `エネルギー　259 kcal`、`たんぱく質　18.9 g`、`脂質　19.3 g`、`炭水化物　4.4 g`）。順番は `NUTRIENTS`。値は `perServing`（1 人分なので `total` と同じ）。**値を「約」などで飾らない・言い換えない**。
  - 計算に入らなかった材料があるとき（`complete === false`）: `<p data-testid="detail-nutrition-partial">`「計算に入れなかった材料（未確定）：{名前を「、」でつなぐ}。この数字は、入れた材料だけの合計です。」（名前は `status === 'unknown'` の行の `name`、`recipeNeeds` の順）。
  - 個数から計算した材料があるとき（`hasPieceEstimate === true`）: `<p data-testid="detail-nutrition-piece">`「個数の材料（{名前を「、」でつなぐ}）は、1 個の重さの目安（米国の標準の大きさ）で計算しています。」（`status === 'piece'` の行の名前）。
  - 材料ごとの注記: 計算に入った行（`status` が `weight`・`piece`）のうち `note` が空でないものを、`<ul data-testid="detail-nutrition-foodnotes">` の `<li>` に、`{名前}：{note}`。
  - `<p data-testid="detail-nutrition-note">` に `ESTIMATE_NOTE`（そのまま）。`sources` の各文を、`<p data-testid="detail-nutrition-source">` に 1 つずつ（そのまま。`sources` の順）。
- **計算に入った材料が 0 件**（`total === null`）のとき: 4 行・注記・出典は出さず、`<p data-testid="detail-nutrition-none">`「量が分かる材料がないため、栄養の目安は出せません。」だけ。
- **例外が出たとき**（`estimateRecipe` が無い・投げた）: `<p data-testid="detail-nutrition-none">` と同じ文。画面全体を壊さない。

### 2.2 材料のくふう（案）（`data-testid="detail-substitutes"`）
条件は `window.ProfileUI.getProfile()`（すでに検査済み。無い・例外のときは `null`）。**対象の目標** = `profile.goals` のうち `low_sodium`・`low_sugar`・`low_fat`・`low_calorie` だけ（表に行がある 4 つ。`balanced`・`high_protein`・`more_vegetables` は対象外）。

- `profile === null` → 領域ごと `hidden`（何も出さない）。
- 対象の目標が 0 → `<p data-testid="detail-substitutes-hint">`「「条件」で、塩分控えめ・糖質控えめ・脂質控えめ・低カロリーのどれかを選ぶと、材料のくふうの案を出せます。」だけ（見出しなし）。
- 対象の目標が 1 つ以上 → `suggestSubstitutes({ recipe, profile, goals: 対象の目標 })` を呼ぶ。
  - 見出し `<h3>`「材料のくふう（案）」。`<p data-testid="detail-substitute-goals">`「選んだ目標：{目標の日本語名を「、」でつなぐ}」（`ProfileCore.PROFILE_GOALS` の名前。対象の目標だけ。`GOAL_IDS` の順）。
  - `suggestions` があるとき: `<ul>`、各 `<li data-testid="detail-substitute">` に `{from.name} → {label}`、その下に `<span data-testid="detail-substitute-note">{note}</span>`（同じ `<li>` の中）。順番はそのまま（表の順）。
  - `suggestions` が 0 のとき（`withheld` も 0）: `<p data-testid="detail-substitute-none">`「このレシピには、選んだ目標に合う案がありません。」
  - `withheld > 0` のとき: `<p data-testid="detail-substitute-withheld">`「あなたの条件に合わない案 {n} 件は、表示していません。」（`suggestions` が 0 でも出す。`detail-substitute-none` は `suggestions` が 0 **かつ** `withheld` が 0 のときだけ）。
  - 案が 1 件以上のとき、`<p data-testid="detail-substitute-caveat">`「これは、決まった表から出した案です。商品の表示や、ご自身の条件をあらためて確認してください。」
- **例外が出たとき**: 領域を `hidden`（理由の文は出さない）。

### 2.3 共通
- 領域の中に、ボタン・入力・リンクは作らない（読むだけ）。
- **価格・金額・原価・点数・「良い／悪い」・「安全」・「アレルギーフリー」・医療／効能の言葉を、どこにも作らない**（§5 の試験で、`detail/` の全文字列を走査）。
- 360px 幅で、横スクロールなし、文字は 16px 以上、行の折り返しで切れない（`auditMobile` と同じ）。

## 3. `detail-health-core.js` の純粋な関数（DOM に触れない。入力を書き換えない。例外を出さない）

依存は、ブラウザでは `window.RecipeApp`（`estimateRecipe`・`NUTRIENTS`・`ESTIMATE_NOTE`・`suggestSubstitutes`・`PROFILE_GOALS`・`GOAL_IDS`）、node では `../nutrition/nutrition-core.js`・`../substitute/substitute-core.js`・`../profile/profile-core.js`（`plan-ui-core.js` の書き方）。

- `TARGET_GOALS` = `['low_sodium', 'low_sugar', 'low_fat', 'low_calorie']`（凍結）。
- `nutritionView(recipe)` → `{ state: 'numbers' | 'none', rows: [{ label, text }], partial: string | '', piece: string | '', foodNotes: string[], note: string, sources: string[] }`。文言は §2.1 のとおり（`rows[].text` は `{label}　{値} {単位}`、`partial`・`piece` は文そのもの、無いときは `''`）。`total === null`・例外のとき `{ state: 'none', rows: [], partial: '', piece: '', foodNotes: [], note: '', sources: [] }`。
- `substituteView(recipe, profile)` → `{ state: 'hidden' | 'hint' | 'list', goals: string（「選んだ目標：…」の文）, items: [{ text: '{from.name} → {label}', note }], none: boolean, withheld: string | ''（§2.2 の文）, caveat: string | '', hint: string | '' }`。`profile` が `null` か壊れた値 → `hidden`。対象の目標が 0 → `hint`。それ以外 → `list`。`profile` は `ProfileCore.sanitizeProfile` を通す（壊れた値は空の条件 → `hidden` ではなく `hint`。**`null`・`undefined` だけが `hidden`**）。

## 4. `detail-health.js`（画面）
`window.DetailHealth.show(recipe)` だけを公開。`DetailHealthCore` の戻り値を、`textContent` で DOM に置く。`recipe` が無い・壊れているとき、領域を空にして `hidden`。`ProfileUI.getProfile()` は呼ぶたびに読み直す（条件を変えたあとに詳細を開き直すと、最新）。

## 5. 受け入れ基準

**単体（`detail-health-core.test.js`）**: `nutritionView` を、カタログの 10 レシピすべてで、`estimateRecipe(recipe, 1)` の結果と**別に書き写した期待値**で照合（手計算済みの例: 豚キムチ炒め = 259 kcal・18.9・19.3・4.4、`complete`、`partial` なし、出典 1 つ。卵焼き = 142・12.2・10.2・0.4、`piece` の文あり、出典 2 つ。豆腐とわかめのみそ汁 = `none`。ナポリタン = 356・13.2・1.8・75.4、`partial` に「ソーセージ」、`piece` に「玉ねぎ」）。`substituteView` を、`profile` = `null`・空の条件・目標のみ・目標 + アレルギー・目標 + 避けたい食材・壊れた値で。**総当たり**: 10 レシピ × 8 アレルゲン（単独）× 4 目標（単独）で、`items` のどれも、選んだアレルゲンを `allergens` に持つ行に由来しない（`suggestSubstitutes` の結果と照合）、`withheld` の文が件数と一致。`null`・`undefined`・`5`・`'x'`・`[]` を渡しても例外なし。入力（凍結したオブジェクト）を書き換えない。**`detail/` のすべての文字列リテラルの走査**で、`価格|原価|円|¥|price|cost|yen|安全|アレルギーフリー|ヘルシー|太る|やせる|痩せ|低カロリー（ただし、目標名 `PROFILE_GOALS.low_calorie` の「低カロリー」は、`hint` の文だけに許す）|高カロリー|健康|治|効く|効果|予防|改善|おすすめ|点` が無い。

**静的（`detail-health-static.test.js`）**: `detail/` の公開ファイルがちょうど 3 つ、`index.html` 以外のページは読み込まない、`innerHTML` `outerHTML` `insertAdjacentHTML` `eval` `new Function` `XMLHttpRequest` `sendBeacon` `WebSocket` `localStorage` `sessionStorage` `indexedDB` `fetch(` が無い、`http(s)://` が無い、`index.html` の読み込み順（§1）、CSP の `<meta>` が変わっていない（`git` の元と一致ではなく、`connect-src` が `https://shokulink-api.ehj8464.workers.dev` のみ、を検査）。

**ブラウザ（`detail.e2e.mjs`。`plan.e2e.mjs` の書き方。`auditMobile`）**:
1. 豚キムチ炒めを開く（空の条件）: 4 行の文字（259 / 18.9 / 19.3 / 4.4）、`detail-nutrition-note`・`detail-nutrition-source` が `ESTIMATE_NOTE`・`SOURCES.mext` と一字一句、`detail-nutrition-partial` なし、`detail-nutrition-foodnotes` に豚肉の注記、`detail-substitutes-hint` の文。
2. 卵焼き: `detail-nutrition-piece` に「卵」、出典が 2 つ。
3. 豆腐とわかめのみそ汁: `detail-nutrition-none` だけ（`detail-nutrient` が 0、`detail-nutrition-note` なし）。
4. ナポリタン: `detail-nutrition-partial` に「ソーセージ」、`detail-nutrition-piece` に「玉ねぎ」。
5. 条件 `goals: ['low_sodium']` で豚キムチ炒め: `detail-substitute` が出る（減塩タイプのしょうゆ）、`detail-substitute-caveat`、`detail-substitute-goals`。さらに大豆のアレルギー: しょうゆの案が**出ず**、`detail-substitute-withheld` に件数。
6. 条件 `goals: ['low_fat']` + 避けたい食材「鶏肉」でナポリタン: ソーセージ→鶏肉の案が出ず、`withheld`。`goals: ['balanced']` だけ: `hint`。条件が無い（`null`）・壊れた保存データ: 例外・`console.error` なし。
7. 料理 A を開く → 一覧にもどる → 料理 B を開く: A の文字が残らない。
8. 360px 幅で、キーボードだけで一覧から詳細に進み、`auditMobile` が通る。ページ全体で `page.problems` が空、リクエストは公開ファイルだけ。

**変異検査（必須。報告に方法と結果）**: (a) `nutritionView` が `unknown` の材料を `partial` に入れない、(b) `rows` の値を `total` ではなく別の値に、(c) `piece` の文を常に出す、(d) `substituteView` が `goals` を絞らず `profile.goals` をそのまま渡す、(e) `withheld` の文を件数ぬきにする、(f) `sources` を空にして出す、(g) `show()` が前の中身を消さない、(h) `detail-substitute-caveat` を出さない — それぞれ一時的に入れて、試験が**失敗する**ことを確かめ、元に戻す。

## 6. 既知の限界（PM が文書に残す）
- 固定カタログの 10 料理だけ（AI のレシピは、材料が文字で、食材 ID がないため対象外）。
- 栄養は、調味料・油を含まないため、**低めに出る**。画面は `ESTIMATE_NOTE` を必ず出す。
- 「材料のくふう」は、12 行の表から出す案。提案は、**安全を保証しない**（画面の文も「案」「確認してください」）。加工品の原材料や交差汚染は見ていない。
- 食事計画の画面への栄養の合計の表示は、別の作業。
