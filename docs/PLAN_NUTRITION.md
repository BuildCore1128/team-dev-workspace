# 食事計画の画面に「1 日の栄養の目安」を出す（PLAN_NUTRITION）仕様 — F10 × F06 / R-P1-04

> 正: ShokuLink PRD v2.1 F10（栄養の推定。数値と出典を一緒に。未確定は未確定と表示。推定値と明記）、PRD v2.2（価格・原価は作らない）、`docs/NUTRITION.md`（計算。変えない）、`docs/PLAN_UI.md`（計画の画面。この作業はその上に足す）、`docs/DETAIL_HEALTH.md`（料理の詳細の栄養。同じ書き方）。実装（Codex）と検収（PM）が同じものを見るための仕様。食い違ったら実装を直す。

## 0. 目的と範囲

**目的**: 食事計画の画面（`#plan-view`）の、**日ごとの枠の下**に、その日の**栄養の目安**（エネルギー・たんぱく質・脂質・炭水化物の合計）を出す。計算は、すでにある `estimatePlan(plan, recipes)`（`window.RecipeApp`）の結果を**そのまま見せる**。この作業は画面と配線。

**最重要（黙って少なく見せない）**: `estimatePlan` の日の合計は、**数えられた料理・材料だけ**の合計。数えられなかったもの（見つからない料理、量が分からない材料だけの料理、一部の材料が未確定の料理）が**あるのに、合計だけを見せると、実際より少ない数字を、正しいように見せてしまう**。だから、**数えなかったものを、必ず日ごとに、名前つきで告げる**（§2.3）。

**入れないもの**: 7 日ぶんの総合計（丸めた日の値を足すと、丸めが二重になる。日の値だけ）、目標値・基準値との比較、点数・「良い／悪い」・「足りない／摂りすぎ」、医療・効能の言葉、**価格・金額・原価**、Worker・AI。

**守ること**: `nutrition/`・`substitute/`・`profile/`・`pantry/`・`src/catalog.js`・`plan/plan-core.js`・`detail/` は変更しない。CSP の `<meta>` は 1 バイトも変えない。ユーザー・保存データの文字は `textContent`。**`<script>` の読み込み順は変えない**（`nutrition-core.js` は `plan.js` の後に読み込まれる。**`window.RecipeApp.estimatePlan` は、描画のたびに取り出す**。無い・例外のときは、栄養の領域を出さず、計画の画面は今までどおり動く）。

## 1. ファイル

| パス | 変更 |
| --- | --- |
| `plan/plan-ui-core.js` | 純粋な関数 `nutritionDayViews(plan, recipes, days, nutrition)` を**足す**（§3）。`nutrition` は引数で受ける（`{ estimatePlan, ESTIMATE_NOTE }`）。**`require` を増やさない**（`plan-core.js`・`pantry-core.js` だけ、のまま） |
| `plan/plan.js` | 日ごとの栄養の領域（§2）と、画面の下の注記・出典（§2.4）。`nutritionDayViews` を、`window.RecipeApp` を渡して呼ぶ |
| `plan/plan.css` | 見た目（`plan.css` の書き方） |
| `tests/unit/plan-ui-core.test.js` | §5 の単体を**足す**（既存の期待値は変えない） |
| `tests/e2e/plan.e2e.mjs` | §5 のブラウザの場面を**足す**。`assets` に `nutrition/nutrition-core.js` を足す（ほかの既存の場面は変えない） |
| `tests/unit/plan-ui-static.test.js` ほか | 必要なら**足すだけ**（「`plan-ui-core.js` の依存は `plan-core.js`・`pantry-core.js` だけ」は残す。`plan/` の公開ファイルは 4 つのまま） |

**触ってはいけない**: 上の表にないすべて（`index.html` も。**領域は `plan.js` が作る**）。変更が要るなら、報告の `open_questions` に。

## 2. 画面

`#plan-days` の各日（`<li class="plan-day">`）の、**3 つの枠の後**に、その日に**枠が 1 つ以上ある**とき（`estimatePlan` の `days` にある日だけ）、領域 `<div data-testid="plan-nutrition-day" data-day="{n}">` を出す。**見える日（1 日表示のときは 1 日目だけ）にだけ**出す。枠が 0 の日には、何も出さない。

### 2.1 数字（`total !== null` のとき）
`<h4>`「栄養の目安（この日の計画の人数ぶんの合計）」、4 行の `<ul>`、各 `<li data-testid="plan-nutrient">`、文字は `{label}　{値} {単位}`（全角スペース 1 つ。例: `エネルギー　854 kcal`）。順番は `NUTRIENTS`。値は日の `total`（**言い換えない・「約」をつけない・丸め直さない**）。

### 2.2 数字が出せないとき（`total === null`）
4 行は出さず、`<p data-testid="plan-nutrition-none">`「この日は、量が分かる材料がないため、栄養の目安は出せません。」

### 2.3 数えなかったものの告知（**必須**。`complete === false` のとき。`total` が `null` でも出す）
`<p data-testid="plan-nutrition-partial">`「数えていない料理・材料があります。この数字は、数えられた分だけの合計です。」（`total === null` のときは、この文は出さず、次の一覧だけ）と、`<ul data-testid="plan-nutrition-uncounted">` に、**枠の順**（朝・昼・夜）に 1 行ずつ `<li>`:
- 枠が `unknown_recipe`: `{朝|昼|夜}：見つからない料理（数えていません）`。
- 枠が `counted` で、その枠の `estimate.total === null`: `{朝|昼|夜}の{料理名}：量が分かる材料がないため、数えていません`。
- 枠が `counted` で、`estimate.total !== null` かつ `estimate.complete === false`: `{朝|昼|夜}の{料理名}：一部の材料（{未確定の材料名を「、」でつなぐ}）は、数えていません`（`estimate.lines` の `status === 'unknown'` の `name`）。
- 上のどれにも当たらない枠（完全に数えられた枠）は、出さない。

### 2.4 個数の注記
日の `hasPieceEstimate === true` のとき、`<p data-testid="plan-nutrition-piece">`「個数の材料は、1 個の重さの目安（米国の標準の大きさ）で計算しています。」

### 2.5 画面の下の共通の注記と出典
評価の領域（`#plan-evaluation`）の**中の最後**に、見えている日のどれかが 1 つでも栄養の領域を出したとき、`<div data-testid="plan-nutrition-footer">` に、`<p data-testid="plan-nutrition-note">` = `ESTIMATE_NOTE`（そのまま）、`<p data-testid="plan-nutrition-source">` = **見えている日だけの**計画（`{ ...plan, slots: 見えている日の枠だけ }` を `estimatePlan` に渡した結果）の `sources` の各文を 1 つずつ（そのまま。順番もそのまま）。**見えていない日（1 日表示のときの 2〜7 日目）は、出典の判定に入れない**（入れると、見えていない日の個数の材料のために、USDA の文が出てしまう）。

### 2.6 共通
- 領域の中に、ボタン・入力・リンクは作らない。
- **価格・金額・原価・点数・「良い／悪い」・「安全」・「足りない／摂りすぎ」・医療／効能の言葉を、どこにも作らない**（§5 の試験で、`plan/` の全文字列を走査）。
- 計画を変える操作（選ぶ・はずす・自動で提案・期間の切り替え・人数）のたびに、栄養の領域も**作り直す**（前の文字を残さない）。
- 360px 幅で、横スクロールなし、文字は 16px 以上、折り返しで切れない（`auditMobile` と同じ）。

## 3. `nutritionDayViews(plan, recipes, days, nutrition)`（純粋。DOM に触れない。入力を書き換えない。例外を出さない）
- `days`（1 か 7）に従い、**見えている日だけ**を対象にする（`visibleSlots` と同じ規則。1 日表示のとき、2〜7 日目の枠を**無いものとして扱う**）。
- 戻り値: `{ days: [{ day, state: 'numbers' | 'none', rows: [{ label, text }], partial: string | '', uncounted: string[], piece: string | '' }], footer: null | { note, sources: string[] } }`。`days` は、枠のある日だけ、日の昇順。文言は §2 のとおり（`rows[].text` は `{label}　{値} {単位}`、無いものは `''`・`[]`）。`footer` は、`days` が 1 日以上あるとき `{ note: nutrition.ESTIMATE_NOTE, sources }`（`sources` は §2.5 の規則）、無いとき `null`。
- `nutrition` が無い・`estimatePlan` が無い・例外 → `{ days: [], footer: null }`。`recipes` は `RECIPES` の配列（`id` で引く）。`plan` が壊れていても例外を出さない（`sanitizePlan`）。

## 4. 手計算の例（PM が確認済み。試験に、この値をそのまま書く）
計画: 1 日目の朝 = `jp-tamagoyaki`（1 人）、昼 = `west-napolitan`（2 人）、夜 = `jp-tofu-miso-soup`（1 人）。2 日目の夜 = `gone`（存在しない料理・1 人）。`days = 7` のとき:
- **1 日目**: 合計 = **854 kcal・たんぱく質 38.6 g・脂質 13.9 g・炭水化物 151.2 g**（朝 142・12.2・10.2・0.4 ＋ 昼 712.15・26.35・3.655・150.82 ＋ 夜 0 → 丸める前の合計を、最後に 1 回だけ丸める）。`partial` あり。`uncounted` = `['昼のナポリタン：一部の材料（ソーセージ）は、数えていません', '夜の豆腐とわかめのみそ汁：量が分かる材料がないため、数えていません']`。`piece` あり。
- **2 日目**: `total === null` → `state: 'none'`。`partial` は `''`（`total === null` のとき、`partial` の文は出さない）。`uncounted` = `['夜：見つからない料理（数えていません）']`。`piece` は `''`。
- `footer.sources` = `[MEXT, USDA]`（1 日目の個数の材料のため）。
- **`days = 1`** のとき: 1 日目だけ。2 日目は出ない。`footer.sources` は 1 日目だけから決まる。
- 朝だけ `jp-tamagoyaki`（1 人）の計画: 合計 = 142・12.2・10.2・0.4、`partial` は `''`、`uncounted` は `[]`、`piece` あり、`sources` = `[MEXT, USDA]`。
- 朝だけ `kr-pork-kimchi`（1 人）: 259・18.9・19.3・4.4、`piece` は `''`、`sources` = `[MEXT]`（USDA は出ない）。
- 枠が 0 件の計画: `days: []`、`footer: null`。

## 5. 受け入れ基準

**単体（`plan-ui-core.test.js` に足す）**: §4 の 6 つの例を、`nutritionDayViews` に対して。10 レシピ × 人数 1〜10 × 1 枠の計画で、`rows` が `estimateRecipe` の `total` と一致し、`uncounted` が、`estimate.complete === false` と一致（**完全に数えられた料理だけのとき、`partial` が `''`・`uncounted` が `[]`**）。総当たり: 10 レシピから 3 枠を選ぶ全組み合わせ（1,000 通り）で、`uncounted` の行数 = 数えられなかった枠の数、かつ、**数えられなかった料理があるのに `partial` が空になる組み合わせが 0**。`nutrition` が `null`・`{}`・`estimatePlan` が例外を投げる偽物 → `{ days: [], footer: null }`。`plan` が `null`・`5`・壊れた値でも例外なし。入力（凍結したオブジェクト）を書き換えない。栄養の領域を作るコード（`nutritionDayViews` と、`plan.js` の栄養の描画）の文字列リテラルの走査で、`価格|原価|円|¥|price|cost|安全|アレルギーフリー|ヘルシー|太る|やせる|痩せ|健康|予防|おすすめ|摂りすぎ|不足` が無い（計画の評価の既存の文言「足りません」などは、栄養の領域ではないので対象外）。

**ブラウザ（`plan.e2e.mjs` に足す）**:
1. §4 の計画を保存して開く（7 日）: 1 日目の 4 行が 854 / 38.6 / 13.9 / 151.2、`plan-nutrition-partial`・`plan-nutrition-uncounted` の 2 行（一字一句）・`plan-nutrition-piece`、2 日目は `plan-nutrition-none` と `uncounted` の 1 行、`plan-nutrition-note` が `ESTIMATE_NOTE`、`plan-nutrition-source` が 2 つ。
2. 期間を 1 日にする: 2 日目の領域が消える（保存データの 2 日目の枠は残る）。朝だけ `kr-pork-kimchi` の計画で、出典が 1 つだけ。
3. 完全に数えられる計画（朝 = 豚キムチ炒め）: `plan-nutrition-partial` も `uncounted` も**無い**。
4. 枠が 0: 栄養の領域が**どこにも無い**（`plan-empty` の文だけ）。
5. 「はずす」「自動で提案する」で、栄養の数字が作り直される（前の数字が残らない）。
6. `RecipeApp.estimatePlan` が無い状態（`initScript` で消す）でも、計画の画面が今までどおり動き、`page.problems` が空。
7. 360px 幅、キーボードだけで、計画 → 栄養の領域まで。`auditMobile` が通る。ページ全体で `page.problems` が空、リクエストは公開ファイルだけ。

**変異検査（必須。報告に方法と結果）**: (a) `uncounted` の一覧を出さない、(b) `total === null` の日でも `partial` の文を出す、(c) `unknown_recipe` の枠を `uncounted` に入れない、(d) 日の値を、枠の丸めた値の合計にする（`estimatePlan` を使わず自分で足す）、(e) `footer.sources` を、見えていない日も含めた計画から作る、(f) `footer.sources` を常に 2 つにする、(g) 描画のたびに前の中身を消さない、(h) `days = 1` でも 2〜7 日目の領域を出す — それぞれ一時的に入れて、試験が**失敗する**ことを確かめ、元に戻す。

## 6. 既知の限界（PM が文書に残す）
- 日の合計は、**計画の人数ぶんの合計**（1 人あたりではない）。枠ごとに人数が違っても、合計だけを見せる。
- 調味料・油を含まないため、**低めに出る**。画面は `ESTIMATE_NOTE` を必ず出す。
- 固定カタログの 10 料理だけ（計画に入るのは固定カタログの料理）。
- 7 日の総合計は出さない（丸めた日の値を足さないため）。
