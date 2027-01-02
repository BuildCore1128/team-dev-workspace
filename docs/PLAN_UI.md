# 食事計画と買い足しの画面（PLAN_UI）仕様 — F06 の画面 / F12 の画面 / R-P0-05・R-P0-06・R-P1

> 正: ShokuLink PRD v2.1・v2.2（CEO 公式開発指示書 F06・F12）、`docs/PLAN.md`（データと関数。変えない）、`docs/PROFILE_UI.md`（条件の画面。この PR はその後ろに載る）。実装（Codex）と検収（PM）が同じものを見るための仕様。食い違ったら実装を直す。**価格・金額・原価・栄養の数字は、画面にも関数にも作らない**（PRD v2.2: P2・P3 は別の承認）。

> **前提**: このブランチは `feature/profile-ui-v1`（条件の画面。`profile/profile-ui-core.js` の `screenRecipe`・`window.ProfileUI.getProfile()`）の上にある。PM が確認済みの実測: 条件の値は `ProfileUI.getProfile()`（検査済み）を使う。**`ProfileUI` が無い・`getProfile()` が例外を出すときは、条件は空として扱い、画面を壊さない**。

## 0. 目的と範囲

**目的**: 1 日・7 日の食事（朝・昼・夜）を計画し、**在庫に照らして、足りない量・二重に使う量・確認が必要なものを見せ、買い足しの一覧を出す**。利用者の条件（アレルギー・避けたい食材・時間）を破る料理を、計画に入れない。

**入れるもの**: 計画の画面（§2）、料理の選択（§3）、自動の提案（§4）、評価の表示（§5）、買い足しの一覧（§6）。

**入れないもの**: AI・Worker（**送らない**）、AI のレシピの計画への追加（別の PR）、価格・金額・原価、栄養の数字、賞味期限、カレンダーの連携。

**守ること**: データは端末の `localStorage`（`recipe-app:plan:v1`）だけ。`plan/plan-core.js`・`pantry/`・`profile/`・`photo/`・`substitute/`・`worker/` は**変更しない**。`innerHTML` を使わない。CSP は 1 バイトも変えない。

## 1. ファイル

| パス | 内容 |
| --- | --- |
| `plan/plan-ui-core.js`（新規・UMD・DOM に触らない） | §7 の純粋な関数。単体試験の対象。ブラウザでは `window.PlanUICore` |
| `plan/plan.js`（新規） | 画面（DOM）。`window.PlanUI` |
| `plan/plan.css`（新規） | 見た目（`styles.css` の変数に合わせる。`styles.css` は変えない） |
| `index.html` | `#plan-view`、入口のボタン、`<link>`・`<script>`（§8） |
| `src/app.js` | 画面の切り替えの一覧に `planView`、`plan-open` のイベント（`pantry-open` と同じ作り）。最小限 |
| `package.json`（`e2e:plan`）・`ci.yml`・`pages.yml` | 既存の書き方に合わせる |
| 試験 | §9。既存の試験は**読み込む一覧の更新（足すだけ）以外で変えない** |

## 2. 計画の画面（`#plan-view`）

`<section class="panel" id="plan-view" data-testid="plan-view" aria-labelledby="plan-title" hidden>`。見出し `<h2 id="plan-title" tabindex="-1">食事の計画</h2>`（開いたとき、ここにフォーカス）。入口: 検索ページの設定のまとまり（`.settings`）の、「食事の条件を設定する」（`open-profile`。無ければ「食材を管理する」）の隣に `<button type="button" id="open-plan" data-testid="open-plan">食事を計画する</button>`。`plan.js` が自分でボタンを結び、`plan-open` イベントを出し、`app.js` が画面を切り替える。

**画面の部品（上から）**:

1. **期間**: ラジオ 2 つ（`data-testid="plan-days-1"`・`plan-days-7`）「1 日」「7 日」。既定は 1 日。**期間を替えても、保存された枠は消さない**（1 日に替えたとき、2〜7 日目の枠は、見えなくなるだけで残る。画面の注記 `data-testid="plan-hidden-note"`「2 日目以降の計画は、7 日に戻すと見られます。」を、隠れた枠があるときだけ表示）。
2. **人数の既定**: `<input type="text" inputmode="numeric" id="plan-servings" data-testid="plan-servings">`、ラベル「人数（1〜10）」。初期値は、`ProfileUI.getProfile()?.servings` があればそれ、なければ `2`。**枠ごとに変えられる**（§3）。不正な値は `PlanCore` の `invalid_servings` に合わせた文言: 「人数は 1〜10 の整数で入力してください。」（`data-testid="plan-servings-error"`、`role="alert"`）。
3. **枠の一覧**（`<ol data-testid="plan-days">`）: 日ごとに `<li data-testid="plan-day">`、見出し「{n} 日目」、その中に朝・昼・夜の 3 つの枠（`<div data-testid="plan-slot" data-day data-meal>`）。各枠に: 食事名（「朝」「昼」「夜」）、選んだ料理の名前と人数（なければ「未設定」）、ボタン「料理を選ぶ」（`data-testid="plan-pick"`）、選んであるときのボタン「はずす」（`data-testid="plan-clear"`、`aria-label`=`{n} 日目の{朝|昼|夜}の料理をはずす`）。
4. **自動の提案**: ボタン「自動で提案する」（`data-testid="plan-suggest"`）。§4。
5. **すべてはずす**: ボタン「計画をすべてはずす」（`data-testid="plan-clear-all"`）。押すと、計画を空にして保存する（確認の対話は出さない。**計画は取り消せない**ので、ボタンの `aria-describedby` に、`data-testid="plan-clear-all-note"`「押すと、すべての枠の料理がはずれます。」を付ける）。
6. **評価**（`data-testid="plan-evaluation"`、`aria-live="polite"`）: §5。
7. **買い足しの一覧**（`data-testid="plan-shopping"`）: §6。
8. **「食材を管理する」へ**: ボタン「食材を管理する」（`data-testid="plan-to-pantry"`）。`PantryUI.open()`。
9. **もどる**: 「もどる」（`data-testid="plan-back"`）。検索ページへ。フォーカスは `open-plan`。
10. **保存の失敗の案内**: `<p class="notice" data-testid="plan-storage-warning" role="status" hidden>`、`savePlan` が `false` のとき、**一字一句**「この端末では保存できません。ページを閉じると消えます。」

**保存**: 枠を変えるたび、`savePlan(storage, plan)`。読み込みは `loadPlan`（`sanitizePlan` が形だけを検査する）。**カタログにないレシピの枠（`unknown_recipe`）は、消さず、枠に「この料理は、今は見つかりません」と出す**（§5 と同じ）。

## 3. 料理の選択（枠ごと）

「料理を選ぶ」を押すと、**その枠の下に**、選択の領域（`data-testid="plan-picker"`）を開く（画面の外へ出ない。同時に開くのは 1 つだけ）。領域の中身:
- 候補の一覧（`<ul>`）: カタログの 10 品を、**`ProfileUI.getProfile()` の条件で分けて**出す。条件に**合う**料理は、ボタン（`data-testid="plan-pick-recipe"`、ラベル「{料理名}　約{n}分」）。条件（アレルギー・避けたい食材）に**合わない**料理は、**ボタンにせず**、理由つきの 1 行（`data-testid="plan-pick-blocked"`）「{料理名}：条件に合いません（{理由}）」（`ProfileUICore.screenRecipe` の `reasons`）。**黙って消さない**。
- 人数（この枠の人数）: 入力欄（`data-testid="plan-pick-servings"`、初期値は画面の人数）。
- 「とじる」（`data-testid="plan-pick-close"`）。Esc キーでも閉じる（日本語入力の変換中の Esc は無視: `isComposing`）。
- 料理を選ぶと、`setSlot(plan, day, meal, { recipeId, servings })`。`ok:false` なら、`PlanCore` のコードを文言にする: `invalid_servings` → 「人数は 1〜10 の整数で入力してください。」、それ以外 → 「この枠には入れられません。」。成功したら、領域を閉じて、フォーカスを**その枠の「料理を選ぶ」**へ。
- `maxMinutes` があり、料理の `minutes` がそれを超えるとき、ボタンの横にバッジ「時間の条件（{n} 分）を超えます」（`data-testid="plan-pick-time-badge"`）。**選べなくはしない**。
- `ProfileUI` が無い（読み込まれていない）とき、条件は空として扱う。

**すでに計画にある枠を選び直すと、置き換える**（確認の対話は出さない）。

## 4. 自動の提案

「自動で提案する」を押すと、`suggestPlan({ pantry, recipes: RECIPES, days, servings, allowed, maxMinutes, genres })` を呼ぶ。
- `pantry` = `PantryUI.getItems()` から作った `{ version: 1, items }`（`PantryUI` が無ければ空の在庫）。`days` = 画面の期間（1 か 7）。`servings` = 画面の人数（不正なら提案しない。§2 のエラー）。
- `allowed` = `(recipe) => !ProfileUICore.screenRecipe(profile, recipe).blocked`（条件が空なら、すべて可）。`maxMinutes` = `profile.maxMinutes`（`null` 可）。`genres` = **`[]`（渡さない）**（好みのジャンルは、この画面では使わない）。
- **すでに枠が埋まっているとき**: 提案は、**今の期間の、すべての枠を置き換える**ので、**実行の前に**、領域（`data-testid="plan-suggest-confirm"`、`role="alertdialog"` ではなく、ふつうの領域）に「今の計画を、提案で置き換えます。」と、ボタン「置き換える」（`data-testid="plan-suggest-apply"`）・「やめる」（`data-testid="plan-suggest-cancel"`）を出す。**枠が 1 つも埋まっていないときは、確認なしで実行**。**期間の外（1 日のとき、2〜7 日目）の枠は、置き換えない・消さない**。
- 候補が 0（条件がすべての料理を外した）のとき、計画は変えず、`<p class="notice" data-testid="plan-suggest-none">`「条件に合う料理が見つかりませんでした。」。
- 提案のあと、**「最適な計画」とは言わない**。注記（`data-testid="plan-suggest-note"`）を**一字一句**:「在庫と条件から、決まった規則で作った一つの案です。栄養の釣り合いは見ていません。好きなように入れ替えてください。」

## 5. 評価の表示

計画を変えるたびに、`evaluatePlan(plan, pantry, RECIPES)`（`pantry` は §4 と同じ作り）を呼び、次を出す:
- **要約**（`data-testid="plan-summary"`）: 「足りる {ok} 品／足りない {short} 品／登録がない {missing} 品／確認が必要 {unknown} 品」。`summary.unknownRecipes > 0` のとき、さらに「見つからない料理 {n} 件（数えていません）」。
- **枠が 1 つも無いとき**: 評価を出さず、「料理を選ぶか、「自動で提案する」を押してください。」（`data-testid="plan-empty"`）。
- **食材ごとの行**（`<ul data-testid="plan-ingredients">`、`<li data-testid="plan-ingredient" data-status>`）: `name`、必要な量（`need`/`unit`。`formatQuantity({quantity, unit})`）、在庫（`have`。**`null` なら「在庫の量は未設定」**）、状態のラベル（**色だけに頼らず、文字で**）: `ok` →「足ります」、`short` →「{shortBy の量}足りません」、`missing` →「登録がありません」、`unknown` →「在庫の量を確認してください」。**`unknown` を「足ります」と言わない**。`uses` が 2 件以上のとき、「{n} 日目{朝|昼|夜}・…で使います」（**二重に使う量の説明**。`data-testid="plan-uses"`）。
- `key:null` の行（名前が不正で、在庫と照合できない材料）は、`name` をテキストで出し、状態は「在庫の量を確認してください」。
- **枠の `status: 'unknown_recipe'`**: その枠に「この料理は、今は見つかりません」（`data-testid="plan-unknown-recipe"`）。

**「安全」「問題ありません」などの断定を出さない**。**カロリー・栄養・金額を出さない。**

## 6. 買い足しの一覧（F12）

`shoppingList(evaluation)` の結果を、`<ul data-testid="plan-shopping-list">`、`<li data-testid="plan-shopping-item" data-reason>` で出す。**各行に、理由の文字**:
- `missing` →「{name}　{量}」＋「登録がありません」（`quantity` が `null` なら、量は出さず「量は、レシピで確認してください」）。
- `short` →「{name}　{量}」＋「足りない分です」。
- `check` →「{name}」＋「在庫の量を確認してください（買う量ではありません）」。
- **価格・金額の欄・文言を作らない**（`¥`・`円`・`価格`・`原価`・`price`・`cost` を、`plan/` の新しいファイルに書かない。試験で禁止する）。
- 空なら、「買い足すものはありません。」（`data-testid="plan-shopping-empty"`。ただし、`unknown` の行が残るとき、**「買い足すものはありません」とは言わず**、「確認が必要な材料があります。」）。
- **コピーする**: ボタン「買い物メモをコピーする」（`data-testid="plan-shopping-copy"`）。`navigator.clipboard.writeText` で、1 行 1 品のテキスト（`ご飯 400 g`／`確認: 豆腐`）を書く。**クリップボードが使えない・失敗したときは、領域（`<textarea readonly data-testid="plan-shopping-text">`）に同じテキストを出して、選択できるようにする**。成功したら、`role="status"` で「コピーしました。」。**通信しない**。
- 一覧は**計画に連動**し、計画を変えると、すぐ更新。**在庫を自動で変えない**（買った・使ったで在庫を増減させる機能は、この PR にない）。

## 7. `plan-ui-core.js` の純粋な関数（DOM に触れない。入力を書き換えない）

| 関数 | 戻り値 |
| --- | --- |
| `mealLabel(meal)` | `breakfast`→「朝」、`lunch`→「昼」、`dinner`→「夜」。それ以外は `''` |
| `statusLabel(row)` | §5 の状態のラベル（`row` = `evaluatePlan` の食材の行）。`short` は `formatQuantity` で量を入れる |
| `usesText(uses)` | §5 の「{n} 日目{朝\|昼\|夜}・…で使います」。`uses` が 2 件未満なら `''` |
| `summaryText(summary)` | §5 の要約の文字列 |
| `shoppingLine(item)` | §6 の 1 行の文字列（画面用）。`reason` ごと |
| `shoppingText(list)` | コピー用のテキスト（1 行 1 品。`missing`・`short` は「{name} {量}」（量なしは名前だけ）、`check` は「確認: {name}」） |
| `visibleSlots(plan, days)` | `days`（1 か 7）の範囲の枠の一覧（日 → 朝・昼・夜の順、21 枠すべて）。各要素 `{ day, meal, slot: { recipeId, servings } \| null }` |
| `hiddenSlotCount(plan, days)` | `days` の外にあって、埋まっている枠の数 |
| `pantryFromItems(items)` | `{ version: 1, items }`（`PantryUI.getItems()` の戻りから。配列でなければ空） |

`plan-ui-core.js` は、`plan/plan-core.js`・`pantry/pantry-core.js`・`src/catalog.js` だけに依存する（ブラウザでは `window.RecipeApp`）。**`profile/`・`recommend/` には依存しない**（条件は `plan.js` が `window.ProfileUI`・`window.ProfileUICore` から受ける。`window.ProfileUICore` の関数は `screenRecipe(profile, recipe)`・`reasons` を使う）。

## 8. `index.html` の読み込みの順番
スタイル: …`profile/profile.css`、**`plan/plan.css`**。スクリプト（`defer`）: …`profile/profile-core.js`、`profile/profile-ui-core.js`、`profile/profile.js`、**`plan/plan-core.js`、`plan/plan-ui-core.js`、`plan/plan.js`**、`src/app.js`。ほかのページ（`chat.html` など）は、読み込まない。`plan.js` は、必要なもの（`PlanCore` の関数・`#plan-view`）が無いページでは、何もしない。**`window.ProfileUI` が無くても動く**（条件は空）。

## 9. 受け入れ基準

**単体（`tests/unit/plan-ui-core.test.js`）**: §7 の関数。`usesText` の 0・1・2・3 件、`shoppingText` の 3 種類、`visibleSlots` が常に 21 枠の日 → 朝・昼・夜の順で `days` の範囲だけ、`hiddenSlotCount`、`statusLabel` の `unknown` が「足ります」を含まない（全状態）、入力を書き換えない、変な入力（`null`・`5`・`'x'`）で例外を出さない。
**静的**: `plan/` の公開ファイルがちょうど 4 つ（`plan-core.js`・`plan-ui-core.js`・`plan.js`・`plan.css`）。`plan-static.test.js` の PL-S01 は、この新しい一覧に合わせて**更新してよい**（「`index.html` 以外のページは読み込まない」は**残す**）。新しい 3 ファイルに `innerHTML` `outerHTML` `insertAdjacentHTML` `eval` `new Function` `XMLHttpRequest` `sendBeacon` `WebSocket` `document.write` `sessionStorage` `indexedDB` `fetch(` が無い。`plan-ui-core.js` に `document`・`window`・`localStorage`・`navigator` が無い。**`plan/` のすべてのファイルに、`price` `cost` `yen` `円` `¥` `価格` `原価` が無い**。`http(s)://` が無い。`localStorage` を直接使わない。CSP が変わっていない。`pages.yml` が `plan` を公開する（`plan-core.js` を含め 4 ファイル）。
**ブラウザ（`tests/e2e/plan.e2e.mjs`、`npm run e2e:plan`。`photo.e2e.mjs` の CDP の作り）** — 少なくとも:
1. 入口・画面・見出しへのフォーカス・期間（1 日/7 日）・21 枠が 7 日で見える・1 日で 3 枠・隠れた枠の注記。
2. 料理を選ぶ → 枠に反映 → 保存 → 再読み込みで復元（`recipe-app:plan:v1` の形）。人数（枠ごと）の不正値の文言。選び直しで置き換え。「はずす」・「すべてはずす」。
3. **条件**: `recipe-app:profile:v1` に卵のアレルギーを入れて開くと、卵を使う料理が `plan-pick-blocked` になり、**ボタンにならない**（理由つき）。条件が空のとき、10 品すべてがボタン。
4. **自動の提案**: 在庫が空・十分（卵 6 個・ご飯 500 g・キムチ 200 g…）・条件つき（卵のアレルギー → 計画のどの枠にも卵の料理が入らない）。すでに枠があるときの確認（「置き換える」「やめる」）、空のときは確認なし。1 日のとき、2〜7 日目の枠が消えない。候補が 0 のとき `plan-suggest-none`。`plan-suggest-note` が一字一句。
5. **評価**: `docs/PLAN.md` の E1（足りない）・E2（二重消費。`plan-uses` に 2 つの枠）・E4（`unknown` → 「足ります」と出ない）・E7（`unknown_recipe`）を、`localStorage` に在庫と計画を入れて再現し、画面の数字と状態のラベルが期待どおり。**`unknown` の行に「足ります」が出ない**。
6. **買い足し**: E1 → ご飯 300 g（足りない分）・玉ねぎ 0.5 個（登録がない）。`check` の行に「買う量ではありません」。`unknown` だけのとき「買い足すものはありません」とは言わない。コピー（`navigator.clipboard` を差し替えて、書かれるテキストを確かめる。失敗したときの `plan-shopping-text`）。**価格・金額の文言が、画面のどこにもない**。
7. `<img src=x onerror=...>` のような文字（`localStorage` の計画の `recipeId`、在庫の名前）が**テキストとして**出て、実行されない。
8. 壊れた `recipe-app:plan:v1`（壊れた JSON・版違い・枠だけ不正）でも動き、正しい枠は残る。
9. **360px 幅**で、キーボードだけで、料理を選ぶ → 自動の提案 → 買い足しまで。横スクロールなし、タップできるものは 44px 以上、文字は 16px 以上、フォーカスの輪郭が見える（`photo.e2e.mjs` の `auditMobile` と同じ）。
10. 画面のどこにも「安全」「最適」「問題ありません」が出ない。
**既存の試験は、すべて通る**（`npm test`・`e2e`・`e2e:chat`・`e2e:recommend`・`e2e:pantry`・`e2e:photo`・`e2e:profile`・`worker:e2e`・`harness:test`）。

## 10. 既知の限界（PM が文書に残す）
- `suggestPlan` は貪欲法で、最適ではない。栄養の釣り合い・好みのジャンル・健康の目標は見ていない（この PR の範囲外）。
- AI のレシピを計画に足せない（カタログの 10 品だけ）。
- 調味料の不足は、在庫の量では検出しない（`docs/PLAN.md` §10）。
- 条件（アレルギー）は、`profile` の限界（完全一致）を引き継ぐ。
- 買い物メモは、端末の中のテキストだけ。価格・店・在庫の自動更新は無い。
