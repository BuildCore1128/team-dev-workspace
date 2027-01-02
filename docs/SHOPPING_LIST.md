# 買い物リスト（保存・編集）（SHOPPING_LIST）仕様 — R-P1-06 / BL-10

> 正: ShokuLink PRD v2.1（P1「買い物リスト」）、PRD v2.2（価格・最安値・原価は作らない）、`docs/PLAN_UI.md`（計画の画面。今の「買い足しの一覧」は、計画から毎回作り直す表示で、保存も編集もできない）、`docs/PANTRY.md`（食材の管理。同じ書き方の手本）。実装（Codex）と検収（PM）が同じものを見るための仕様。食い違ったら実装を直す。

## 0. 目的と範囲

**目的**: 買い足すものを、**この端末に保存でき、あとから足したり・直したり・「買った」印をつけたり・消したりできる**リストにする。入れ方は 2 つ: (1) 食事の計画の「買い足しの一覧」から、ボタン 1 つで入れる。(2) 自分で名前・量・単位を入れて足す。

**最重要（黙って変えない・黙って落とさない）**:
- 計画から入れるとき、**入れなかったものを、名前つきで画面に告げる**（すでに入っている・確認が必要・リストがいっぱい）。
- **「確認が必要」の行（`reason: 'check'`。在庫の量が分からない材料）は、買う物として入れない**（「在庫の量を確認してください（買う量ではありません）」のとおり。買う量ではない）。入れなかったことを告げる。
- すでに入っている物の量・買った印を、**計画から入れる操作で書き換えない**（入れない。告げる）。
- **量を推測しない**。量が分からない物は、量なしで入れる（画面には `量は未設定` と出す）。
- 買った印をつけても、**食材の管理（在庫）は変わらない**。画面で、そう告げる。

**入れないもの**: 価格・金額・原価・最安値・店・予算（PRD v2.2。P2・P3 は作らない）、在庫の自動更新、計画の自動書き換え、アカウント・クラウド同期・共有、通知、並べ替え・カテゴリ分け、Worker・AI。

**守ること**: `src/`・`pantry/`・`plan/plan-core.js`・`plan/plan-ui-core.js`・`photo/`・`profile/`・`nutrition/`・`substitute/`・`detail/`・`recommend/`・`worker/`・`chat/` の**既存の動作を変えない**。CSP の `<meta>` は 1 バイトも変えない。ユーザーが入れた文字は `textContent`（`innerHTML` を使わない）。`window.RecipeApp` に名前を足さない（衝突する。`addItem` などが `pantry-core.js` にある）。

**文言の置き場所（あとで画面の言語を切り替えられるように）**: この作業で新しく作る**画面の文言**は、`shopping/shopping.js` と `shopping/shopping-core.js` の**先頭の 1 つの定数オブジェクト**（`const TEXT = Object.freeze({ ... })`。テンプレートが要るものは関数）に**まとめる**。処理の途中に文字列を散らさない。`index.html` の固定の文言は HTML に書いてよい。

**文言の書き方（この作業で新しく作る文言だけ。既存の文言は変えない）**: 数字と助数詞（品・件・日・人・分・個）の間に**スペースを入れない**（`3品`）。半角の英数字と日本語の間にも**スペースを入れない**（`AIで`）。句点は「。」、区切りは「、」、項目の区切りは全角スペースか「／」。ASCII の `:` は使わない（「：」）。

## 1. ファイル

| パス | 変更 |
| --- | --- |
| `shopping/shopping-core.js`（新規） | 純粋な関数（§3）。`window.ShoppingCore` に出す（`plan-ui-core.js` と同じ UMD。`module.exports` でも出す）。依存は `../src/catalog.js` と `../pantry/pantry-core.js` だけ |
| `shopping/shopping.js`（新規） | 画面（§4）と、計画からの受け口 `window.ShoppingUI`（§5） |
| `shopping/shopping.css`（新規） | 見た目（`pantry/pantry.css` の書き方。`#shopping-view [hidden] { display: none; }`、フォーカスの輪郭を消さない） |
| `index.html` | `#shopping-view` の区画、検索画面の `open-shopping` ボタン、`<link>` 1 つ、`<script>` 2 つ（`plan/plan.js` の後・`nutrition/nutrition-core.js` の前。`defer`）。**CSP の `<meta>` は 1 バイトも変えない** |
| `src/app.js` | `showView` の対象に `shoppingView` を足す。`shopping-open`・`shopping-close` の配線（§4.6）。**ほかは変えない** |
| `plan/plan.js`・`plan/plan.css`・`index.html`（`plan-shopping` の区画） | §5 のボタン 2 つと結果の表示を**足す**（既存の動作・文言は変えない） |
| `package.json`・`scripts/verify-all.mjs`・`.github/workflows/ci.yml`・`.github/workflows/pages.yml` | `e2e:shopping` の追加（`e2e:detail` と同じ書き方）、公開ファイルの一覧（`shopping/` の 3 ファイル。`cp -R` の行と `EXPECTED` の一覧） |
| 既存の試験 | **足すだけ**。`index.html` の `<script>`・`<link>` の一覧を固定している試験（`pantry-static`・`photo-static`・`recommend-static`・`detail-health-static`・`plan-static` など。`grep -rn "plan-ui-core.js" tests` で探す）には、新しい 3 ファイルを**正しい位置に足す**（期待値を緩めない）。`index.html` を読み込む**すべての e2e の `assets`** に 3 ファイルを足す（読み込めないと「公開ファイルだけを要求する」検査が落ちる） |
| 新しい試験 | `tests/unit/shopping-core.test.js`、`tests/unit/shopping-static.test.js`、`tests/e2e/shopping.e2e.mjs` |

**触ってはいけない**: 上の表にないすべて。変更が要るなら、報告の `open_questions` に。

## 2. データ

`localStorage` の `recipe-app:shopping:v1`（JSON）:

```json
{ "version": 1, "nextId": 3, "items": [
  { "id": "s1", "name": "卵", "ingredientId": "egg", "quantity": 4, "unit": "piece", "checked": false },
  { "id": "s2", "name": "しいたけ", "ingredientId": null, "quantity": null, "unit": null, "checked": true }
] }
```

- `id`: `s` + 正の整数（`nextId` から。消しても使い回さない）。
- `name`: NFKC で正規化・前後の空白を落とし・連続する空白を 1 つに（`pantry-core.js` の `normalizeName` と同じ）。1〜40 文字。制御文字は不可。
- `ingredientId`: `pantry-core.js` の `resolveName(name).ingredientId`（`null` 可）。**調味料の ID も可**（食材の管理と違い、調味料も買う物になる）。
- `quantity` / `unit`: **両方あるか、両方 `null`**。量は `parseQuantity`（0 より大きい・1,000,000 まで）、単位は `normalizeUnit`（`kg`→`g` に換算するなど、食材の管理と同じ。個は `piece`）。
- `checked`: 真偽値（買った印）。
- 重複の判定（`key`）: `ingredientId` があれば `i:{ingredientId}`、なければ `n:{名前を小文字にして空白を除いたもの}`（食材の管理と同じ）。**同じ `key` は 1 つだけ**。
- 上限 **100 品**。

`sanitizeShoppingList(raw)`（文字列でも受ける。壊れていたら空のリスト。**例外を出さない**）は、形を検査して、不正な項目（id・名前・量と単位の組・`ingredientId` が未知・`checked` が真偽値でない・重複・上限超え）を**捨てる**（残りは残す）。`nextId` は、残った項目の最大の連番 + 1 以上（保存された値が大きければそれを使う）。`__proto__`・`constructor` などの名前・キーで壊れない。

## 3. `ShoppingCore`（純粋。DOM に触れない。入力を書き換えない。例外を出さない）

| 関数 | 振る舞い |
| --- | --- |
| `SHOPPING_STORAGE_KEY` | `'recipe-app:shopping:v1'` |
| `emptyShoppingList()` | `{ version: 1, nextId: 1, items: [] }` |
| `sanitizeShoppingList(raw)` | §2 |
| `loadShoppingList(storage)` / `saveShoppingList(storage, list)` | 読めない・無い → 空のリスト。保存できれば `true`、例外なら `false`（保存するのは `sanitize` した値） |
| `addShoppingItem(list, input)` | `input = { name, quantity, unit }`（文字列でよい）。成功 `{ ok: true, list, item }`、失敗 `{ ok: false, code }`。`code`: `empty_name`・`invalid_name`・`name_too_long`・`quantity_required`（単位だけ）・`unit_required`（量だけ）・`invalid_quantity`・`invalid_unit`・`duplicate`（`existingId` つき）・`limit` |
| `updateShoppingItem(list, id, input)` | 同じ検査。`checked` は変えない。`id` が無ければ `{ ok: false, code: 'not_found' }`。自分自身との重複は重複ではない |
| `toggleShoppingItem(list, id)` | `checked` を反転。`id` が無ければ、リストをそのまま返す |
| `removeShoppingItem(list, id)` | その項目を消す |
| `clearBoughtItems(list)` | `checked: true` の項目だけを消す（`checked: false` は 1 つも消さない） |
| `mergePlanRows(list, rows)` | `rows` は `plan-core.js` の `shoppingList(evaluation)` の戻り値（`{ ingredientId, name, quantity, unit, reason }`）。戻り値 `{ list, added: [name], skipped: [{ name, reason }] }`。規則は下 |
| `memoText(list)` | 買った印のない項目だけを、1 行ずつ。量があれば `{名前} {formatQuantity}`（`pantry-core.js` の `formatQuantity`）、なければ `{名前}`。改行は `\n`。無ければ `''` |
| `counts(list)` | `{ total, bought }` |

**`mergePlanRows` の規則**（行を**順に**見る。`added`・`skipped` も行の順）:
1. `reason` が `missing` または `short` でない行（`check` など）は、**入れない**。`skipped` に `{ name, reason: 'check' }`。
2. 行の名前が検査を通らない（空・長すぎる・制御文字）、または量と単位の片方だけ・不正 → 入れない。`skipped` に `{ name, reason: 'invalid' }`。量が `null` で単位も `null` の行は**量なしで入れる**（`missing` で量が分からない物）。
3. 同じ `key` の項目が**すでにある**（買った印の有無を問わない）→ 入れない（量も印も**書き換えない**）。`skipped` に、買った印があれば `{ name, reason: 'already_bought' }`、なければ `{ name, reason: 'already' }`。**同じ呼び出しの中で、同じ `key` の行が 2 つあれば、2 つ目は `already`**。
4. 上限（100 品）に達している → 入れない。`skipped` に `{ name, reason: 'limit' }`。
5. それ以外 → 末尾に足す（`checked: false`。`quantity`・`unit` は行のまま。`ingredientId` は、**行の `ingredientId` がカタログ（`catalog.ITEMS`）にある ID ならそれ**、なければ `resolveName(name).ingredientId`（`null` 可））。`added` に名前。

## 4. 画面（`#shopping-view`）

### 4.1 構成（上から。`data-testid` は一字一句）
- `<h2 id="shopping-title" tabindex="-1">買い物リスト</h2>`
- `<p data-testid="shopping-note">` 「この買い物リストは、この端末の中だけに保存されます。食事の計画を変えても、自動では変わりません。買った印をつけても、食材の管理（在庫）は変わりません。」
- 追加の `<form id="shopping-form" data-testid="shopping-form" autocomplete="off">`: `<label>`「買うものの名前」+ `shopping-name`、`<label>`「量（省略できます）」+ `shopping-quantity`（`inputmode="decimal"`）、`<label>`「単位」+ `shopping-unit`（`list` で `<datalist>` に `g`・`kg`・`ml`・`L`・`個`）。ボタン `shopping-submit`「追加する」（編集中は「保存する」）、`shopping-cancel-edit`「やめる」（編集中だけ）。`<p class="notice" role="alert" data-testid="shopping-error" hidden>`。
- `<p data-testid="shopping-storage-warning" class="notice" role="status" hidden>`「この端末では保存できません。ページを閉じると消えます。」
- `<p data-testid="shopping-count" role="status">`: 買った印が 0 → `{total}品`。1 以上 → `{total}品（うち買った{bought}品）`。
- `<p data-testid="shopping-empty">`（項目が 0 のときだけ）「まだ何も入っていません。食事の計画の「買い物リストに入れる」か、上のフォームから追加してください。」
- `<ul data-testid="shopping-list">`（項目の順）。各 `<li data-testid="shopping-item" data-item-id="s1">`: チェックボックス `shopping-bought`（`<label>` で「買った」。`aria-label` は `{名前}を買った`。押せる大きさ 24px 以上）、`<strong data-testid="shopping-item-name">`、`<p data-testid="shopping-item-qty">`（`formatQuantity`。量なしは `量は未設定`）、`shopping-edit`「編集」、`shopping-delete`「削除」→ `shopping-delete-confirm`「削除する」と `shopping-delete-cancel`「やめる」（食材の管理と同じ 2 段階）。買った印のある項目は `data-checked="true"`（見た目は、取り消し線だけに頼らない。チェックボックスが状態を表す）。
- ボタン群: `shopping-copy`「買い物メモをコピーする」（`memoText` が空なら `hidden`）、`shopping-clear-bought`「買ったものをリストから消す」（買った印が 0 なら `hidden`。押すと 2 段階: `shopping-clear-bought-confirm`「消す」・`shopping-clear-bought-cancel`「やめる」。確認の文「買った印のある{n}品を、リストから消します。」）、`shopping-to-pantry`「食材を管理する」（`window.PantryUI?.open()`）、`shopping-back`「もどる」。
- `<p data-testid="shopping-copy-status" role="status">` と、コピーできないとき用の `<textarea readonly data-testid="shopping-text" aria-label="買い物メモ" hidden>`（計画の画面の `copyShopping` と同じ挙動。コピーできたら「コピーしました。」。できなければ、テキストエリアに出して選択する）。

### 4.2 追加・編集
- 追加: `addShoppingItem`。成功 → 保存・描画・フォームを空に・名前にフォーカス。失敗 → `shopping-error` に文言を出し、その欄にフォーカス。文言: `empty_name`「買うものの名前を入力してください。」／`invalid_name`「この名前は使えません。」／`name_too_long`「名前は40文字までです。」／`invalid_quantity`「量は0より大きい数で入力してください（1,000,000まで）。」／`unit_required`「量を入れるときは、単位（g・ml・個など）も入力してください。」／`quantity_required`「単位を入れるときは、量も入力してください。」／`invalid_unit`「単位は8文字までです。」／`limit`「入れられるのは100品までです。」／`duplicate`「「{名前}」はすでに入っています。量を変えるときは、一覧の「編集」を使ってください。」（既存の項目の `shopping-edit` にフォーカス）。
- 編集: 「編集」を押すと、フォームにその項目の値が入り、ボタンが「保存する」になり、「やめる」が出る。Escape でもやめる（`isComposing` 中は除く）。保存は `updateShoppingItem`。

### 4.3 買った印・削除・買ったものを消す
- チェックボックスで `toggleShoppingItem`。保存・描画。**フォーカスは、そのチェックボックスに残す**（描画で作り直すなら、同じ `data-item-id` のチェックボックスに戻す）。
- 削除・買ったものを消す: 2 段階。実行したら、次の項目（なければ名前の欄）にフォーカス。
- どの操作も、**保存に失敗したら**（`saveShoppingList` が `false`）`shopping-storage-warning` を出す（画面の中のリストは、そのまま使える）。

### 4.4 描画
すべて `textContent`。操作のたびに、リスト・件数・ボタンの出し入れを**作り直す**（前の文字を残さない）。

### 4.5 読み込み
`shopping.js` は、`loadShoppingList(getLocalStorage(window))` で読む（`getLocalStorage` は `window.RecipeApp` にある。`pantry.js` と同じ）。壊れた保存データ → 空のリスト（例外なし）。

### 4.6 画面の切り替え（`src/app.js`）
- 検索画面の `.settings` に、ボタン `<button type="button" id="open-shopping" data-testid="open-shopping">買い物リスト</button>`（`open-plan` の次）。押すと `window.ShoppingUI.open('search')`。
- `ShoppingUI.open(from)`（`from` は `'search'` か `'plan'`。それ以外は `'search'`）は、`#shopping-view` に `CustomEvent('shopping-open')` を送る。`app.js` は `showView(shoppingView, byId('shopping-title'))`。
- 「もどる」は、`CustomEvent('shopping-close', { detail: { to: from } })`。`app.js`: `to === 'plan'` なら `window.PlanUI.open()`（計画の画面を開き直す。計画の `render` が走る）、そうでなければ `showView(searchView, byId('open-shopping'))`。
- `showView` の中身（自動更新の予約など）は変えない。

## 5. 計画の画面との連携

`#plan-shopping` の区画（`plan-shopping-copy` の後）に:
- `<button type="button" id="plan-shopping-save" data-testid="plan-shopping-save" hidden>買い物リストに入れる</button>` — `missing` か `short` の行が **1 つ以上あるとき**だけ表示（`check` の行だけのときは、隠す）。
- `<button type="button" id="plan-shopping-open" data-testid="plan-shopping-open">買い物リストを見る</button>` — 常に表示。押すと `window.ShoppingUI?.open('plan')`。
- `<div data-testid="plan-shopping-save-status" role="status"></div>` — 入れた結果。**計画を変えるたび（`render()`）に空にする**（前の結果を残さない）。

「買い物リストに入れる」を押すと、`window.ShoppingUI.addFromPlan(rows)`（`rows` は、その時の `shoppingList(result)` の全行。`check` を含む）を呼び、戻り値 `{ message: string[], saved: boolean }` を `plan-shopping-save-status` に、1 行ずつ `<p>`（`textContent`）で出す。`window.ShoppingUI` が無い・例外 → 「買い物リストに入れられませんでした。」と出す（計画の画面は今までどおり動く）。

`addFromPlan(rows)` の `message`（この順）:
1. `added` が 1 つ以上 → 「{n}品を買い物リストに入れました。」。0 → 「入れたものはありません。」
2. `skipped` を**行の順に 1 行ずつ**: `already`「「{名前}」は、すでに入っています。」／`already_bought`「「{名前}」は、すでに入っています（買った印がついています）。」／`check`「「{名前}」は、在庫の量を確認する材料なので、入れていません（買う量が分からないため）。」／`invalid`「「{名前}」は、入れられませんでした（名前や量が使えない形です）。」／`limit`「「{名前}」は、入れられませんでした（リストがいっぱいです。100品まで）。」
3. 保存に失敗 → 最後に「この端末では保存できません。ページを閉じると消えます。」（`saved: false`）。

`addFromPlan` は、`#shopping-view` が隠れていても動く（メモリ上のリストを更新して保存し、描画も更新する）。

## 6. 受け入れ基準（試験）

**単体（`shopping-core.test.js`）**:
- (a) `sanitize`: `null`・配列・文字列・`{version:2}`・`__proto__`・`{items:'x'}` → 空。不正な項目（`id` が `s0`・`sx`・重複、名前が空・41 文字・制御文字、量だけ・単位だけ、`NaN`・`Infinity`・0・負・1,000,001、`ingredientId` が未知、`checked` が `'yes'`、同じ `key` の 2 つ目、101 個目）だけが消え、残りは残る。`nextId` の規則。
- (b) `add`/`update`: 全 `code`。`update` が `checked` を保てる・自分自身との重複は重複でない・`kg`→`g` 換算・`個`→`piece`・調味料の名前（`しょうゆ`）が入る・入力のリストを書き換えない（深く凍結して呼ぶ）。
- (c) `toggle`/`remove`/`clearBoughtItems`: `clearBoughtItems` が `checked: false` を 1 つも消さない。存在しない `id` でリストがそのまま。
- (d) `mergePlanRows`（手計算の例）: 行が [卵 4個 missing, しょうゆ 量なし missing, 玉ねぎ 量なし check, 牛乳 200ml short, 卵 2個 short, 空の名前 missing] で、リストに `しいたけ`（買った印あり）と `牛乳`（買った印なし）がある → `added = ['卵', 'しょうゆ']`、`skipped = [{玉ねぎ, check}, {牛乳, already}, {卵, already}, {'', invalid}]`、`check` の行は入っていない、牛乳の量が変わっていない。`already_bought`・`limit`（100 品）の例も。
- (e) `memoText`: 買った印のある項目を含まない・量なしは名前だけ・空は `''`。
- (f) 全部の関数が、敵対的な入力（`null`・数値・`__proto__`・巨大な文字列）で例外を出さない。

**静的（`shopping-static.test.js`）**: `index.html` の `<script>` の順と `<link>`（§1）・CSP の `<meta>` が変わっていない（`pantry-static.test.js` の `CSP` と同じ値）・`shopping/` の公開ファイルは 3 つだけ・`shopping-core.js` の依存は `catalog.js`・`pantry-core.js` だけ・`fetch`・`XMLHttpRequest`・`sendBeacon`・`innerHTML`・`eval`・`document.write` を使わない・`shopping/` の全文字列に **価格・金額・原価・最安・予算・安全・¥・円** の語がない・`pages.yml` の一覧に 3 ファイルがある・`package.json` に `e2e:shopping`。

**ブラウザ（`shopping.e2e.mjs`。`plan.e2e.mjs` の書き方。`auditMobile` 360px）**:
- S1 検索画面の `open-shopping` で開く → 空の文言・件数 `0品`・コピーのボタンなし → 「もどる」で検索画面に戻り、フォーカスが `open-shopping`。
- S2 手で追加（卵・4・個、しいたけ・量なし）→ 一覧・件数・`量は未設定`・再読み込みしても残る（`localStorage`）。重複の追加 → エラーと、既存の「編集」にフォーカス。量だけ・単位だけ → エラー。
- S3 編集（量を変える → 保存。Escape でやめる）。買った印 → 件数 `2品（うち買った1品）`・フォーカスが残る・再読み込みで印が残る。削除の 2 段階。買ったものを消す（確認の文・「やめる」で何も消えない・実行すると印のないものだけ残る）。
- S4 コピー: `navigator.clipboard` が使える → 「コピーしました。」。使えない → テキストエリアに、買った印のないものだけ。
- S5 計画から: 朝食に「卵焼き」、在庫が空で、計画の画面の「買い物リストに入れる」→ `plan-shopping-save-status` に件数と、入れなかった物の文（在庫の量が分からない物がある計画で `check` の文が出る）。「買い物リストを見る」→ 入った物が並ぶ → 「もどる」で計画の画面に戻る。もう一度入れる → 「すでに入っています」の文が行の順に出て、件数が変わらない。計画を変える（枠をはずす）と、結果の表示が消える。`check` の行だけの計画では「買い物リストに入れる」が隠れる。
- S6 保存できない（`localStorage.setItem` が例外）→ `shopping-storage-warning` が出て、リストは使える。壊れた保存データ（`'{'`）→ 空で開く。
- S7 360px: 横スクロールなし・文字 16px 以上・ボタンの高さ 44px 以上・項目が長い名前（40 文字）でも切れない。
- S8 公開ファイルだけを要求する・外部への通信なし・コンソールエラーなし。

**そのほか**: 既存のすべての試験が、**期待値を変えずに**通る（`index.html` の一覧を固定する試験に足す以外）。`node --check`（変更・新規の JavaScript すべて）。

## 7. 変異検査（必須）
一時的に入れて、試験が**失敗する**ことを確かめ、元に戻す。(a) `mergePlanRows` が `check` の行を入れる。(b) 同じ `key` のとき量を上書きする。(c) 同じ呼び出しの中の重複を見ない。(d) `clearBoughtItems` が印のない項目も消す。(e) `memoText` が買った印のある項目を含む。(f) `toggleShoppingItem` が入力を書き換える。(g) `sanitize` が上限を見ない。(h) 計画の画面で、`check` の行だけのときも「買い物リストに入れる」を出す。(i) 保存に失敗しても警告を出さない。(j) `addFromPlan` の `message` から `check` の文を落とす。

## 8. 決めていないこと（実装しない。報告の `open_questions` に、気づきがあれば）
買ったものを食材の管理（在庫）へ移す機能、並べ替え・カテゴリ、複数のリスト、共有。
