# 食材管理（PANTRY）仕様 — F04 / R-P0-04

> 正: ShokuLink PRD v2.1（CEO 公式開発指示書 F04）。この文書は、実装（Codex）と検収（PM）が同じものを見るための仕様です。文書と実装が食い違ったら、実装を直します。

## 0. 目的と範囲

**目的**: 家にある食材を、登録・一覧・編集・削除でき、量と単位を持て、同じ食材の二重登録を防ぎ、足りない食材を確認でき、ページを再読み込みしても残る。

**入れるもの**: 食材の CRUD、名前の正規化（多言語）、単位の正規化、重複の防止、在庫の充足判定の関数（F06 の土台）、レシピ詳細での「登録にない材料」の表示、検索への引き渡し。

**入れないもの（バックログ）**: 賞味期限・鮮度（写真やレシートから**推測しない**。PRD F09）、サーバー保存・アカウント、画像入力（F08・F09）、食事計画（F06 本体）、調味料の管理（既存の「設定」が持つ）、PWA。

**守ること**: 食材のデータは**端末の `localStorage` だけ**に置き、どこにも送らない（送るのは、利用者が検索ボタンを押したときの検索欄の文字だけ。既存の動作）。`src/` の既存ファイルの動作を変えない（既存の試験を弱めない）。

## 1. データ

保存先: `localStorage` のキー **`recipe-app:pantry:v1`**（既存の設定 `recipe-app:v1` には**触らない**）。

```json
{ "version": 1, "nextId": 3,
  "items": [ { "id": "p1", "name": "卵", "ingredientId": "egg", "quantity": 6, "unit": "piece" },
             { "id": "p2", "name": "ほうれん草", "ingredientId": null, "quantity": null, "unit": null } ] }
```

- `id`: `p` + 連番（`nextId` で払い出す。削除しても再利用しない）。
- `name`: 利用者が入れた名前（NFKC 正規化し、前後の空白を除き、連続する空白を 1 つに。**大文字小文字は保つ**）。表示はこの文字。
- `ingredientId`: カタログ（`src/catalog.js`）の `type: 'ingredient'` の `id`。辞書に無い名前は `null`（自由な名前のまま持つ）。
- `quantity`: 0 より大きい有限の数、または `null`（**量が分からない。推測しない**）。基準単位に換算した値を、小数 2 桁に丸めて持つ。
- `unit`: `'g'` `'ml'` `'piece'`、または自由な単位（§3）、または `null`。**`quantity` と `unit` は、両方 `null` か両方あるか**のどちらか。
- 読み込み（`sanitize`）: JSON が壊れている・版が違う・形が違う → 空の食材管理にする（例外を出さない）。項目ごとに検査し、不正な項目は**捨てる**。**検査するのは「形」だけ**: `id` の形（`p` + 1 以上の整数）、`name` が §4 の名前の規則を満たす、`ingredientId` が `null` か**カタログの食材の `id`**（調味料の `id`・未知の `id` は不正）、`quantity`・`unit` が「両方 `null` か、`quantity` が 0 より大きく 1,000,000 以下の有限の数で `unit` が §3 の基準単位か自由な単位の文字（8 文字まで・制御文字なし）」。**保存された `ingredientId`・`quantity`・`unit` を、辞書や単位表で解き直して比べ、違うことを理由に捨ててはならない**（あとで辞書・単位の別名を増やしても、利用者がすでに保存したデータが消えないようにするため。`addItem`・`updateItem` は今までどおり解き直してよい）。同じ重複キー（§2）の項目が複数あれば**最初の 1 つだけ**残す。100 件を超える分は捨てる。`nextId` は、残った `id` の最大 + 1 以上に直す。

## 2. 名前の正規化と重複の防止

- **重複キー**: `ingredientId` があれば `i:<ingredientId>`、無ければ `n:<NFKC・小文字・空白除去の名前>`。同じ重複キーの項目は 2 つ作れない。
- **辞書**（名前 → `ingredientId`）: カタログの既存の別名（日本語）に加えて、**韓国語・英語・中国語の別名**を `pantry/pantry-core.js` に、**カタログとは別の表**として持つ（`src/catalog.js` の別名と検索の動作は変えない）。照合は、正規化した**完全一致**だけ（部分一致・曖昧一致はしない）。
- 対象: カタログの食材 13 品すべてと、調味料すべて（調味料は §2.1 のため）。別名は**ほかの品と衝突しない**こと（試験で全別名の一意性を確かめる）。
- **必ず解決できる実例（試験で固定する）**:

| 言語 | 入力 → 解決先 |
| --- | --- |
| 日本語 | 卵・たまご・玉子 → egg / 豆腐 → tofu / 玉ねぎ → onion / 鶏もも肉 → chicken |
| 한국어 | 계란・달걀 → egg / 두부 → tofu / 양파 → onion / 돼지고기 → pork / 닭고기 → chicken / 김치 → kimchi / 대파 → green-onion / 토마토 → tomato / 밥 → rice / 미역 → wakame |
| English | egg・eggs・Egg → egg / tofu → tofu / onion・onions → onion / pork → pork / chicken → chicken / tomato・tomatoes → tomato / kimchi → kimchi / rice → rice / spaghetti → spaghetti / cheese → cheese / sausage → sausage |
| 中文 | 鸡蛋・蛋 → egg / 豆腐 → tofu / 洋葱 → onion / 猪肉 → pork / 鸡肉 → chicken / 番茄・西红柿 → tomato / 米饭 → rice / 泡菜 → kimchi |

- **辞書に無い名前**（例: ほうれん草・spinach・시금치・菠菜）は、`ingredientId: null` で、そのまま登録できる（多言語の入力を拒まない）。
- 別の言語で同じ食材を入れたら重複になる（例: 「卵」を登録済みで「계란」→ `duplicate`）。

### 2.1 調味料

調味料（`type: 'seasoning'`）は、既存の「設定」が持っている。食材管理には**入れない**（二重管理を避ける）。辞書で調味料に解決された名前は `seasoning` で拒む。

## 3. 量と単位

- 基準単位: **g**（`kg` は ×1000）、**ml**（`L` は ×1000）、**piece**（表示は「個」）。
- 別名（NFKC・小文字で照合）: g = g・グラム・gram・grams・그램・克 / kg = kg・キロ・キログラム・킬로・킬로그램・千克・公斤・kilogram / ml = ml・ミリリットル・cc・밀리리터・毫升・milliliter / L = l・リットル・리터・升・liter・litre / piece = 個・こ・ヶ・ケ・pc・pcs・piece・pieces・개・个・颗。
- 上に無い単位（本・枚・パック・袋・丁など）は、**自由な単位**として、正規化した文字（NFKC・小文字・前後の空白除去、**8 文字（コードポイント）まで**）のまま持つ。**換算しない**。同じ文字の自由な単位どうしだけが比べられる。
- **量は、単位とセット**。量だけ（単位なし）は `unit_required`、単位だけ（量なし）は `quantity_required`。**単位を推測して補わない**。
- 量: 数として読める（全角の数字・`,` の桁区切りを許す。`1/2`・`約`・**指数表記（`1e3`）**は**許さない**）、**0 より大きく**、換算後が 1,000,000 以下。`NaN`・`Infinity`・負・0・空文字は `invalid_quantity`。換算後に小数 2 桁へ丸めて 0 になるほど小さい量も `invalid_quantity`。
- 表示（`formatQuantity`）: g は 1000 以上で kg（`1.5 kg`、末尾の 0 は消す）、ml は 1000 以上で L、piece は「6個」、自由な単位は「2本」のように、量 + 単位。`null` は「量は未設定」。

## 4. 入力の検査と、エラーのコードと文言

名前は 1〜40 文字（コードポイント）、制御文字なし。食材は最大 **100 件**。

| コード | いつ | 画面の文言（一字一句） |
| --- | --- | --- |
| `empty_name` | 名前が空・空白だけ | 食材の名前を入力してください。 |
| `name_too_long` | 41 文字以上 | 名前は 40 文字までです。 |
| `invalid_name` | 制御文字を含む | この名前は使えません。 |
| `invalid_quantity` | §3 の量の検査に失敗 | 量は 0 より大きい数で入力してください（1,000,000 まで）。 |
| `unit_required` | 量あり・単位なし | 量を入れるときは、単位（g・ml・個など）も入力してください。 |
| `quantity_required` | 単位あり・量なし | 単位を入れるときは、量も入力してください。 |
| `invalid_unit` | 自由な単位が 9 文字以上・制御文字 | 単位は 8 文字までです。 |
| `duplicate` | 重複キーが同じ項目がある（自分自身は除く） | 「{既存の名前}」はすでに登録されています。量を変えるときは、一覧の「編集」を使ってください。 |
| `seasoning` | 調味料に解決された | 調味料は「設定」で管理します。 |
| `limit` | 101 件目の追加 | 登録できるのは 100 品までです。 |
| （保存失敗） | `setItem` が例外・`localStorage` が使えない | この端末では保存できません。ページを閉じると消えます。 |

検査の順番（最初に当たった 1 つだけを返す）: `empty_name` → `invalid_name` → `name_too_long` → 量と単位（`quantity_required` → `unit_required` → `invalid_unit` → `invalid_quantity`）→ `seasoning` → `duplicate` → `limit`。

## 5. 純粋な関数（`pantry/pantry-core.js`。UMD。DOM・ネットワークに触らない）

すべて**入力を書き換えず**、新しい値を返す。

- `emptyPantry()` / `sanitizePantry(raw)` / `loadPantry(storage)` / `savePantry(storage, pantry)`（成功で `true`）。
- `resolveName(name)` → `{ ingredientId, type }`（辞書に無ければ `{ ingredientId: null, type: null }`）。
- `normalizeUnit(text)` → `{ unit, factor }`（自由な単位は `factor: 1`）、`parseQuantity(text)` → 数 or `null`。
- `addItem(pantry, { name, quantity, unit })` / `updateItem(pantry, id, { name, quantity, unit })` / `removeItem(pantry, id)`。`add`・`update` は `{ ok: true, pantry, item }` または `{ ok: false, code, existingId? }`。`quantity` は文字でも数でもよい。`update` は、存在しない `id` で `{ ok: false, code: 'not_found' }`。
- `formatQuantity(item)`。
- **`checkNeeds(pantry, needs)`**（F06 の土台）: `needs` は `[{ name, quantity?, unit? }]`（`name` は名前、または `{ ingredientId }`）。同じ重複キー・同じ単位の必要量は、**先に合計**する（同じ食材を 2 回使う計画で、在庫を二重に使わせない）。合計は小数 2 桁に丸める。各食材の結果は `{ key, status, need, have, shortBy }`:
  - `ok`（登録があり、量が足りる／必要量の指定がない）
  - `short`（同じ単位で、登録の量 < 必要量。`shortBy` = 差）
  - `unknown`（登録はあるが、量が未設定、または**単位が違って比べられない**。**足りると言わない**）
  - `missing`（登録がない）
  - 順番は `needs` の最初の出現順。`g` と `kg` のような**換算できる単位は換算して比べる**（g に揃える）。`piece` と `g` のような異なる系統は `unknown`。

## 6. 画面

### 6.1 入口
`index.html` の `#search-view` の設定の欄の近く（「設定を変える」の隣）に、ボタン **「食材を管理する」**（`data-testid="open-pantry"`）。押すと `#pantry-view` を出し、`#search-view` を隠す。**既存の要素・`data-testid`・文言・属性は変えない**（`tests/static-html.test.js`・`npm run e2e` の 52 件が、そのまま通ること）。

### 6.2 `#pantry-view`（新しい `<section class="panel" id="pantry-view" data-testid="pantry-view" aria-labelledby="pantry-title" hidden>`）
- 見出し `h2#pantry-title`（`tabindex="-1"`）「食材の管理」。説明 1 行「家にある食材を登録すると、料理の詳細で、足りない材料が分かります。このデータはこの端末の中だけに保存されます。」。
- フォーム（`data-testid="pantry-form"`、`autocomplete="off"`）: 名前の入力（`pantry-name`、`<label>` 付き「食材の名前」、`maxlength` は付けない。検査で伝える）、量（`pantry-quantity`、`type="text"`、`inputmode="decimal"`、「量（省略できます）」）、単位（`pantry-unit`、`type="text"`、`list` の `<datalist>`（g・kg・ml・L・個）、「単位」）、送信（`pantry-submit`「追加する」。編集中は「保存する」）、編集のやめる（`pantry-cancel-edit`「やめる」。編集中だけ出す）。
- エラー（`pantry-error`、`role="alert"`）: §4 の文言を 1 行。エラーのとき、入力欄は**入力した文字を残す**。フォーカスは、名前の欄（名前のエラー）か、該当の欄へ。`duplicate` のときは、既存の項目の「編集」ボタンへ。
- 保存の警告（`pantry-storage-warning`、`role="status"`）: 保存に失敗したときだけ（§4 の文言）。画面の操作は続けられる（メモリの中では動く）。
- 件数（`pantry-count`「N 品」）、一覧（`pantry-list`、`<ul>`）、各項目（`pantry-item`、`data-item-id`）: 名前（`pantry-item-name`）、量（`pantry-item-qty`、`formatQuantity`）、「編集」（`pantry-edit`）、「削除」（`pantry-delete`）。
- **削除**: 「削除」→ その項目の中に「削除する」（`pantry-delete-confirm`）と「やめる」（`pantry-delete-cancel`）が出る（`window.confirm` は使わない）。削除したら、フォーカスは一覧の次の項目、なければ名前の入力欄へ。
- **編集**: 「編集」→ フォームにその項目の値が入り、ボタンが「保存する」になる。保存で更新。量は**表示用の文字**ではなく、編集しやすい形（換算後の値を、g なら g のまま）で入れる。単位の欄には、**内部の名前（`piece`）ではなく、利用者が読める文字**（`piece` → `個`、`g`・`ml`・自由な単位はそのまま）を入れる。編集して保存しても、量・単位が変わらない。
- 空のとき（`pantry-empty`）: 「まだ登録がありません。上のフォームから追加してください。」
- **「この食材で料理を探す」**（`pantry-search`。1 件以上のときだけ出す）: 検索欄 `#ingredient-input` に、登録した食材の名前を「、」でつないで入れる。カタログの食材は**日本語のラベル**（既存の検索が解く形）、辞書に無い名前は入れた名前のまま。その後 `#search-view` に戻り、フォーカスを検索欄へ。**自動で検索・AI の呼び出しはしない**（押すのは利用者）。
- 「もどる」（`pantry-back`）: `#search-view` へ。フォーカスは「食材を管理する」ボタンへ。
- 表示は `textContent` だけ（`innerHTML` などの禁止）。食材の名前に `<img onerror=...>` が入っても、文字のまま。

### 6.3 レシピ詳細
`#recipe-detail` の材料の一覧の直後に、`<p id="detail-pantry-status" data-testid="detail-pantry-status" hidden>`。**食材が 1 件以上登録されているとき**だけ出す。カタログの `id` を持つ、`kind` が `optional` でない材料について、「登録あり」= 食材管理に `ingredientId` が一致する項目がある、または、設定の調味料に含まれる。
- 登録にない材料があれば:「登録にない材料：{ラベルを、でつなぐ}」
- なければ:「必要な材料は、すべて登録されています。」
- **量が足りるとは言わない**（レシピの分量は文字で、計算に使っていないため。`detail-ingredient` の `li` の文字は**変えない**）。

### 6.4 モバイル・アクセシビリティ
360px 幅で横スクロールなし、操作できる部分は 44px 以上、入力欄の文字は 16px 以上（iOS のズームを避ける）、コントラスト 4.5:1 以上、色だけに頼らない、フォーカスの見た目を消さない、`[hidden]` が効く、Tab・Enter・Escape（編集のやめる）で操作できる。`styles.css` のトークンに合わせる。

## 7. ファイル

| パス | 内容 |
| --- | --- |
| `pantry/pantry-core.js`（新規） | §1〜§5。UMD。`RecipeApp`（catalog・segment・storage）に依存してよい（`src/storage.js` と同じ書き方）。 |
| `pantry/pantry.js`（新規） | §6 の画面。`window.RecipeApp` の読み込み後に動く。`src/app.js` からは、最小の口だけ（§8）。 |
| `pantry/pantry.css`（新規） | §6 の見た目。 |
| `index.html` | §6.1・§6.2・§6.3 の要素、`<link>`、`<script>`（`./src/storage.js` の次に `./pantry/pantry-core.js`、`./pantry/pantry.js`。`./src/app.js` の前）。**CSP は変えない**（通信しない）。 |

## 8. `src/app.js` と `pantry.js` の口

`src/app.js` は、`showView` で `#pantry-view` も隠す・出す対象にし、検索画面の「食材を管理する」から `pantry.js` が出す。`pantry.js` は `window.PantryUI = { open(), isOpen(), getItems() }` を出し、`app.js` は（あれば）`openRecipe` の中で `getItems()` を使って §6.3 を出す。**`window.PantryUI` が無ければ、今までと完全に同じ動作**。`src/` に通信のコードを書かない。**変えてよい `src/app.js` の行は最小限**（上の口だけ）。

## 9. 受け入れ基準

- **PT-U01〜**（単体。`tests/unit/pantry-core.test.js`）: §1〜§5 の全規則。名前の実例表の全件、全別名の一意性、単位の別名、量の境界（0・負・`1e7`・`NaN`・`1/2`・全角・`1,000`・0.001）、§4 の検査の順番と全コードと文言、重複（同じ言語・別の言語・別名・大文字小文字・全角半角）、`update` が自分自身を重複としない、`limit` の 100/101、`sanitize`（壊れた JSON・版違い・不正な項目・重複・101 件以上・`nextId`）、`save` の失敗、`checkNeeds`（合計・換算・単位違い・量未設定・登録なし・順番）、入力を書き換えない。
- **PT-S01〜**（静的。`tests/unit/pantry-static.test.js`）: `pantry/*.js` に `innerHTML` `outerHTML` `insertAdjacentHTML` `eval` `new Function` `fetch(` `XMLHttpRequest` `sendBeacon` `WebSocket` `document.write` `sessionStorage` `indexedDB` が無い・`http(s)://` の URL が無い、`localStorage` を直接使うのは**キー `recipe-app:pantry:v1` の読み書きを通す 1 か所だけ**（`getLocalStorage` 経由）、`index.html` の CSP が**今までと 1 文字も違わない**、スクリプトの順番、`on*`・インラインの `style` が無い、`pantry/` の公開ファイルがちょうど 3 つ、`pantry.css` に `outline: none`・`@import`・外部 `url()` が無く `:focus` のスタイルと `[hidden]` がある、§4 の文言が `pantry-core.js` か `pantry.js` に一字一句ある。
- **PT-E01〜**（ブラウザ。`tests/e2e/pantry.e2e.mjs`。`npm run e2e:pantry`）:
  1. 空の状態: 入口のボタン → `pantry-view`、`pantry-empty`、`pantry-search` が出ない。
  2. 追加 → 一覧・件数・量の表示（`6` + `個`、`1.5` + `kg` → 「1.5 kg」、`500` + `g` → 「500 g」、量なし → 「量は未設定」）。
  3. **再読み込み**で残る（`location.reload()`、同じ内容・同じ順番）。
  4. 編集（名前・量・単位を変える）→ 再読み込みで残る。編集中の「やめる」・Escape で元に戻り、何も変わらない。
  5. 削除（確認 → 削除、やめる）。削除後のフォーカス。
  6. 重複: 「卵」のあとに「계란」「egg」「鸡蛋」→ すべて `duplicate` の文言、入力欄の文字は残る、フォーカスは既存の「編集」。
  7. 各エラー（§4 の全コード。`limit` は 100 件を `localStorage` に直接入れてから）。文言は一字一句。
  8. 調味料（「塩」「salt」「소금」）→ `seasoning`。
  9. 辞書に無い名前（ほうれん草・spinach・시금치）は登録できる。
  10. 注入: 名前に `<img src=x onerror=alert(1)>` → 文字のまま表示され、実行されない（`onerror` が呼ばれない）。
  11. `localStorage` が使えない（`setItem` が例外）→ `pantry-storage-warning`、操作は続けられる。壊れた JSON が入っていても、空で起動し、例外・コンソールエラーが出ない。
  12. 「この食材で料理を探す」: 検索欄に「卵、玉ねぎ、ほうれん草」のように入る（カタログの食材は日本語のラベル）、検索画面に戻る、**通信が 0 回**（自動の検索・AI 呼び出しなし）。
  13. レシピ詳細: 食材を登録していないとき `detail-pantry-status` は出ない。登録すると、「登録にない材料：…」。必要な材料がすべてそろう登録と設定の調味料では「すべて登録されています」。`detail-ingredient` の文字は、登録の有無で変わらない。
  14. 360px 幅: 横スクロールなし、ボタン・入力欄が 44px 以上、入力欄の文字が 16px 以上、キーボードだけで追加・編集・削除ができる。
  15. 既存: `npm run e2e`（52 件）・`npm run e2e:chat`（12 件）が、そのまま通る。**通信の横取りと、予期しない通信・コンソールエラー・HTTP 4xx/5xx で失敗する**作り（`tests/e2e/chat.e2e.mjs` と同じ）。

## 10. 既知の限界（PM が文書に残す。実装で「直した」ことにしない）

- レシピの分量は文字のため、詳細では**材料の有無だけ**を判定する（量の充足は `checkNeeds` で関数として提供。画面での利用は F06 で）。
- 名前の辞書は、カタログの 13 食材＋調味料だけ。それ以外の食材は自由な名前のまま（同じ食材の別名の重複は、辞書に無ければ防げない）。
- 賞味期限・鮮度は持たない。

## 11. 実装の状態と検証の記録（2027-01-02）

| 項目 | 状態 |
| --- | --- |
| F04 食材の登録・一覧・編集・削除 | DONE（ブラウザ試験 PT-E01〜E15） |
| 量・単位の正規化（g/kg・ml/L・個、自由な単位） | DONE（単体試験・変異検査） |
| 多言語の名前の重複防止（ja/ko/en/zh） | DONE（辞書の範囲。別名 208 語に衝突なし） |
| 再読み込み後もデータが残る | DONE（PT-E03、保存データは形だけ検査し、辞書・単位表の更新で消えない） |
| 足りない食材の確認 | PARTIAL（レシピ詳細で「登録にない材料」。**分量の充足は未対応**。`checkNeeds` は関数として提供済み。画面での利用は F06） |
| 賞味期限・鮮度 | 対象外（推測しない。PRD F09） |

**検証（PM が Codex のサンドボックスの外で実行）**: `npm test` 351/351、`npm run e2e` 52/52、`e2e:chat` 12/12、`e2e:pantry` 15/15、ハーネスの単体 66 成功・1 スキップ。360px の実画面を確認（`docs/pr-assets/pantry-360-*.png`）。PM の変異検査 9 種（単位違い・境界・丸め・100 件・調味料・合算・ID の検査・重複キー・指数表記）を、すべて試験が検出した。**実 AI は使わない機能**（通信 0 回）。

**Codex**: D1（ultra）154,476 + D2（high）110,918 = 265,394 実効トークン（CEO が承認した上限 約 210k を**超えた**。D1 が 154k で、D2 の修正が 111k かかったため。CEO に報告）。値は要求した設定で、Codex は応答したモデル・強度を報告しない。

**既知の限界**:
- レシピの分量は文字で、詳細では材料の**有無**だけを判定する（量の充足は F06）。
- 名前の辞書は、カタログの 13 食材＋調味料だけ。辞書に無い食材は自由な名前のまま持つため、別の言語で同じ食材を入れると二重になる（辞書に載せれば防げる）。
- 保存済みの旧単位（自由な単位）を、編集フォームから保存すると、そのとき単位表で換算し直される。通常の読み込み・再保存では変わらない。
- 複数のタブで別々に編集すると、最後に保存したものが残る。
- 実際の端末（iOS Safari・Android Chrome）では未確認。確認したのは Chromium の 360px 表示。
