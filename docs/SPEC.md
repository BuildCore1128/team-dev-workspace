# 仕様書 — 冷蔵庫にあるもので、何作る？（初版 v1）

この文書が仕様の唯一の正です。README は紹介文、本書は実装の拠り所です。
迷ったら本書、本書とテストが食い違ったら **テストが正** （PM に報告）。

- 所有者: PM（Claude）。開発者（Codex）は編集しない。
- 版: 1.0（2026-12-30）

---

## 1. 目的と範囲

家にある食材と調味料から、今日作れる料理を探す静的 Web アプリ（サーバーなし）。

### 1.1 初版でやること

1. 初回に「好きなジャンル」（複数可）と「家にある調味料」を登録する。ブラウザに保存する。
2. 食材を日本語で自由入力する。
3. **必須材料がすべてそろう料理だけ**を表示する。好きなジャンルの料理を上に表示する。
4. 料理を選ぶと、1人分の材料と分量、調理時間の目安、作り方を表示する。
5. 該当がなければ、入力の見直しを促す。
6. 10 品（4ジャンル）を収録する。GitHub Pages で公開できる構成にする。

### 1.2 初版でやらないこと（実装しない）

栄養表示、ユーザー登録、サーバー、外部 API、料理名での検索、お気に入り、写真、多言語化、PWA/オフライン対応、
分量にもとづく判定、代用食材の提案、あいまい検索・部分一致検索、URL ハッシュによる画面遷移、食材入力欄の内容の保存。

---

## 2. ドメイン

### 2.1 ジャンル（4 つ、この順）

| id | 表示名 |
| --- | --- |
| `korean` | 韓国料理 |
| `chinese` | 中華料理 |
| `japanese` | 和食 |
| `western` | 洋食 |

### 2.2 品目（Item）

食材と調味料をまとめて「品目」と呼ぶ。各品目は `id`・`type`（`ingredient` | `seasoning`）・`label`（画面表示名）・`aliases`（入力として認める表記）を持つ。
品目一覧・順序・表示名・type は `tests/fixtures/recipe-contract.json` の `items`。 **aliases は開発者が書く** が、
`tests/fixtures/alias-cases.json` の `resolve` の全ペアを必ず含めること。

- 食材 13 種、調味料 11 種。調味料チェックボックスは `items` の順（塩、油、しょうゆ、みそ、ケチャップ、砂糖、こしょう、みりん、ごま油、鶏がらスープの素、だし）で並べる。
- 水は品目ではない（§2.3 の `assumed`）。

### 2.3 レシピ（Recipe）

```text
{
  id, name, genre, minutes,
  required:    [品目id...]               // ingredients のうち id を持つものの id（昇順）
  ingredients: [ {id, amount}            // 必須。画面には品目の label と amount を出す
              | {label, amount, kind} ]  // kind: 'optional'(なくてもよい) | 'assumed'(水など。必須にしない)
  steps:       [string...]               // 作り方。開発者が書く
}
```

- `id`・`name`・`genre`・`minutes`・`required`・`ingredients` は `tests/fixtures/recipe-contract.json` と **完全一致** させる（ingredients の並び順だけ自由）。
- `required` の品目がすべてそろうことだけが「作れる」の条件。`optional` と `assumed` は判定に使わない。
- 分量は **1人分**。判定に使わず、詳細画面にだけ出す。

### 2.4 作り方（steps）の書き方

- 1レシピ 3〜7 手順。各手順は 8〜100 文字、文末は「。」。丁寧語（です・ます、または体言止めでなく「〜します。」）。
- そのレシピの材料一覧にない食材・調味料を登場させない（水は可）。例：塩のないレシピで「塩を振る」は不可。
- 豚肉・鶏肉を使うレシピには「火が通る」「火を通す」のいずれかを含む手順を必ず入れる（生焼け防止）。
- 数値（火加減＝強火/中火/弱火、時間、サイズ）を入れて、料理初心者が迷わない書き方にする。
- 危険な指示（空焚き、水気が多いまま油に入れる等）を書かない。
- `<` `>` を含めない。

---

## 3. 検索（`src/search.js`）

### 3.1 関数

`search({ input, seasonings, genres })` → 結果オブジェクト。同期・純粋（引数を変更しない、グローバル状態を持たない）。

- `input`: 文字列（ユーザーが書いた食材）。文字列以外・省略は空文字として扱う。
- `seasonings`: 品目 id の配列。 **type が `seasoning` の id のみ有効**。未知 id・食材の id は無視。省略・配列以外（文字列など）は `[]` 扱い。
- `genres`: ジャンル id の配列。未知 id は無視。省略・配列以外は `[]` 扱い。
- 引数が `undefined`／`{}` でも例外を投げない（`empty-input` を返す）。

### 3.2 結果

```text
{
  status:       'empty-input' | 'no-match' | 'ok',
  matches:      [レシピid...],   // 表示順
  preferred:    [レシピid...],   // matches のうち genres に含まれるジャンルのもの（matches の先頭からの部分列）
  recognized:   [品目id...],     // 入力から解決できた品目（初出順・重複なし）
  unrecognized: [文字列...]      // 解決できなかった語。§3.3 の分割後の語（NFKC 適用後の表記）を、初出順・正規化キーで重複排除（最初の語を残す）で並べる
}
```

- `status`: 入力語が 1 つもなければ `empty-input`（このとき他は全て空配列）。語があって `matches` が空なら `no-match`。それ以外は `ok`。
- 常に新しい配列・オブジェクトを返す（内部データを共有しない）。

### 3.3 入力の分解と解決

1. `String.prototype.normalize('NFKC')` を適用する。
2. 正規表現 `/[、,;\/・。\s]+/` で分割し、前後の空白を除いて空語を捨てる。（NFKC により `，`→`,`、`；`→`;`、`／`→`/`、全角空白→空白 になる）
3. 各語の **正規化キー** = NFKC → 小文字化 → 前後 trim → カタカナ（U+30A1〜U+30F6）をひらがなへ。
4. 品目の `aliases`（それぞれを同じ方法で正規化したキー）との **完全一致** で品目に解決する。
   - 部分一致・あいまい一致・推測は **しない**。解決できなければ `unrecognized`。
   - `aliases` の正規化キーは品目間で衝突してはならない。
5. 食材欄に調味料名を書いても、その調味料を持っているものとして扱う（品目の type は問わない）。

### 3.4 判定と並び順

- 持っている品目 = 入力から解決した品目 ∪ 有効な `seasonings`。
- 候補 = `required` の全品目を持っているレシピ。
- 並び順（この優先順位）: ① `genres` に含まれるジャンルの料理が先 ② `minutes` の昇順 ③ `id` の文字列昇順（コードポイント順）。
- 4 ジャンルすべてを選んだ場合は、全候補が「好み」扱い（並びは ②③ だけで決まる）。

正解の入出力は `tests/fixtures/golden-cases.json`（全ケース。`npm test` と `npm run e2e` の両方で使う）。

---

## 4. 設定の保存（`src/storage.js`）

- キー: `recipe-app:v1`。値は JSON `{ "version": 1, "configured": boolean, "genres": [ジャンルid], "seasonings": [調味料id] }`。
- 食材入力欄の内容は保存しない（毎日変わるため）。
- `configured` は「初回設定を保存したか」。 `true`（真偽値の true だけ）のときのみ、起動時に設定画面を飛ばして検索画面を出す。
- 保存・読込とも **例外を外へ出さない**。`localStorage` の取得自体が例外になる環境（プライベートモード等）でもアプリは動く（保存だけ諦める）。
- 読み込み時の整形: 不正 JSON／オブジェクトでない（null・配列・数値・文字列を含む）／`version !== 1`（欠落を含む） → 既定値。配列でない項目 → `[]`。未知 id・型違い除去、重複除去、 **カタログの順序** に並べ替え。`configured` は `=== true` のみ true。
- 書き込み時も同じ整形をしてから保存する。
- 公開 API: `STORAGE_KEY`, `SCHEMA_VERSION`, `defaultSettings()`, `sanitizeSettings(raw)`, `loadSettings(storage)`, `saveSettings(storage, settings)`（成功 true／失敗 false）, `getLocalStorage(root)`（取得失敗や非対応なら `null`）。`storage` は `getItem` / `setItem` を持つオブジェクトで、`null` なら保存できない扱い。
- `defaultSettings()` は `{ version: 1, configured: false, genres: [], seasonings: [] }`（毎回新しいオブジェクト）。

---

## 5. 構成・技術制約

```text
index.html           画面（1 ページ）
styles.css           見た目
src/catalog.js       ジャンル・品目・レシピ（データ）
src/search.js        検索
src/storage.js       設定の保存
src/app.js           画面の組み立て（DOM）
tests/               自動テスト
docs/                仕様・進捗・タスクプロンプト
```

- **ビルドなし・依存なし。** `index.html` をダブルクリックで開いても（file://）、GitHub Pages のサブパス（`/team-dev-workspace/`）でも動く。
- **クラシックスクリプト**（`<script src="./src/xxx.js">` を `defer` で順に読む）。ES モジュール（`import`/`export`）は使わない（file:// で動かなくなるため）。
- 各 `src/*.js` は、ブラウザではグローバル `RecipeApp` に、Node では `module.exports` に公開する UMD 形式にする（`app.js` を除く）。

```js
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./catalog.js'));   // catalog.js 自身は require なし
  } else {
    root.RecipeApp = Object.assign(root.RecipeApp || {}, factory(root.RecipeApp));
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (catalog) {
  'use strict';
  // ...
  return { search /* ... */ };
}));
```

- 公開物: `catalog.js` → `{ GENRES, ITEMS, RECIPES }`。`search.js` → `{ normalizeKey, splitInput, resolveItem, search }`。`storage.js` → §4。
  - `normalizeKey(text)`: §3.3 の正規化キー。文字列以外は `''`。
  - `splitInput(text)`: §3.3 の 1〜2（NFKC 済みの語の配列）。文字列以外は `[]`。
  - `resolveItem(text)`: 品目 id または `null`。文字列以外は `null`。
- `innerHTML` / `outerHTML` / `insertAdjacentHTML` / `document.write` / `eval` / `new Function` / `fetch` / `XMLHttpRequest` / 外部 URL（`http://` `https://`）を `src/` に書かない。
- 外部ライブラリ・CDN・外部フォント・外部画像・アナリティクスを使わない。
- `index.html` に Content-Security-Policy を `<meta>` で付ける:
  `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'`
  → インライン `<script>`、`onclick=` 等の属性、`style=` 属性を使わない。
- パスはすべて相対（`./src/app.js`）。先頭スラッシュ禁止。
- ユーザー入力は `textContent`／`value` でだけ DOM に入れる。
- ファビコンの 404 を避けるため `<link rel="icon" href="data:,">` を入れる。

---

## 6. 画面

1 ページ。表示切替は `hidden` 属性。ルーターなし。

### 6.1 画面と状態

| 画面 | 要素 | 表示条件 |
| --- | --- | --- |
| 設定 | `setup-view` | 起動時 `configured=false`、または「設定を変える」を押したとき |
| 検索 | `search-view` | 起動時 `configured=true`、設定の保存／キャンセル後、詳細から戻ったとき |
| 詳細 | `recipe-detail` | 料理カードを選んだとき（このとき `search-view` と `setup-view` は隠す） |

同時に見える画面は常に 1 つ。

### 6.2 `data-testid` 一覧（テストが参照する。すべて必須）

| testid | 要素 | 内容 |
| --- | --- | --- |
| `setup-view` | section | 設定画面。見出し・説明（「最初に、好きなジャンルと家にある調味料を教えてください。」）を含む |
| `genre-checkbox` | input[type=checkbox] ×4 | `value` = ジャンル id。`<label>` で表示名を紐付ける |
| `seasoning-checkbox` | input[type=checkbox] ×11 | `value` = 調味料 id。`<label>` で表示名を紐付ける |
| `setup-save` | button | 「設定を保存する」。押すと保存（`configured=true`）して検索画面へ。保存失敗（storage 不可）でも検索画面へ進む |
| `setup-cancel` | button | 「キャンセル」。 `configured=true` で設定を開いたときだけ表示。保存せず検索画面へ |
| `search-view` | section | 検索画面 |
| `settings-summary` | p/div | 現在の設定の要約。ジャンル名と調味料名を「、」区切りで。未選択は「好きなジャンル：指定なし」「調味料：未登録」 |
| `open-settings` | button | 「設定を変える」。設定画面を開き、現在の設定をチェックに反映する |
| `ingredient-input` | input[type=text]（textarea は不可。Enter で送信できる必要がある） | `<label>`「冷蔵庫にある食材」、placeholder「例：卵、ご飯、玉ねぎ」 |
| `search-button` | button[type=submit] | 「作れる料理を探す」。`<form>` 内。Enter キーでも送信される |
| `results` | div（`tabindex="-1"`, `aria-live="polite"`） | 検索結果の領域。検索実行後に中身を差し替え、フォーカスを移す |
| `result-count` | p/h2 | 「作れる料理：N品」（`status=ok` のとき） |
| `recipe-card` | button | 1 料理につき 1 つ。`data-recipe-id`。料理名・ジャンル名・「約N分」を含む。表示順は `matches` 順 |
| `preferred-badge` | span | 好きなジャンルの料理のカード内にだけ表示。文言「好みのジャンル」。`preferred` の料理だけが対象 |
| `unrecognized-notice` | p/div | `unrecognized` が空でないときだけ表示。「次の言葉は登録されていないため、使っていません：」＋各語を「、」区切り |
| `no-match` | div | `status=no-match` のとき。「今ある材料では、作れる料理が見つかりませんでした。」＋ 食材や調味料を足す提案 ＋ 調味料の設定を見直すボタン（`open-settings` と同じ動作でよい） |
| `empty-input` | div | `status=empty-input` のとき。「食材を入力してください。例：卵、ご飯、玉ねぎ」 |
| `recipe-detail` | section | 詳細画面 |
| `detail-title` | h2（`tabindex="-1"`） | 料理名 |
| `detail-minutes` | p | 「調理時間の目安：約N分」 |
| `detail-ingredient` | li ×材料数 | 品目の `label`＋全角空白＋`amount`。`optional` は末尾に「（なくてもOK）」。`assumed` は label・amount のみ。見出し「材料（1人分）」 |
| `detail-step` | li ×手順数 | `<ol>` の項目。見出し「作り方」 |
| `detail-back` | button | 「一覧にもどる」。検索画面へ戻る（入力欄・結果は保持。再検索しない）。フォーカスは押した料理カードへ |

- 結果領域に `status` に応じた要素のうち該当するものだけを出す（`recipe-card` と `no-match` と `empty-input` が同時に出ない）。
- `unrecognized-notice` は `ok` と `no-match` のときに出る（`empty-input` では出ない）。
- 検索は「作れる料理を探す」の送信時だけ実行する（入力中の自動検索はしない）。
- 各画面の切替後に `hidden` でない画面だけが DOM から見える。

### 6.3 フォーカスと読み上げ

| 操作 | フォーカス先 |
| --- | --- |
| 検索を実行 | `results` |
| 設定を保存／キャンセル | `ingredient-input` |
| 設定を変える | 設定画面の見出し（`tabindex="-1"`） |
| 料理カードを開く | `detail-title` |
| 一覧にもどる | 押した `recipe-card`（`data-recipe-id` が同じもの） |

### 6.4 見た目・アクセシビリティ

- 文字 16px 以上、行間 1.5 以上。本文とボタンのコントラスト比 4.5:1 以上。色だけで情報を伝えない。
- キーボードだけで全操作ができる。フォーカスの輪郭を消さない。
- 360px 幅で横スクロールが出ない。ボタン・カードの高さは 44px 以上。最大幅は 720px 程度で中央寄せ。
- `<html lang="ja">`、`<meta name="viewport" content="width=device-width, initial-scale=1">`、`<title>冷蔵庫にあるもので、何作る？</title>`。
- `<noscript>` に「このアプリを使うには JavaScript を有効にしてください。」を入れる。
- 見た目の方針は家庭的で見やすいこと。装飾より可読性。派手なアニメーションは付けない。

---

## 7. 受け入れの方法

| 層 | ファイル | 実行 |
| --- | --- | --- |
| 契約 | `tests/contract.test.js` | `npm test` |
| 正解表 | `tests/golden.test.js`, `tests/alias.test.js` | `npm test` |
| 性質 | `tests/property.test.js`（乱数 600 回） | `npm test` |
| 保存 | `tests/storage.test.js` | `npm test` |
| 静的検査 | `tests/static-src.test.js`, `tests/static-html.test.js` | `npm test` |
| 画面 | `tests/e2e/ui.e2e.mjs`（Edge/Chrome のヘッドレス。http のサブパスと file:// の両方） | `npm run e2e` |

最終判定は PM が自分で実行して行う（開発者の報告は鵜呑みにしない）。
