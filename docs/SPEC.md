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

※ 上の「サーバー」「外部 API」は **検索アプリ本体（`index.html`・`src/`）の決まり**で、今も変わらない。AI チャットと検索ページの AI おすすめだけは、CEO の指示（2027-01-01・02）で、**別ページ・別ディレクトリ**として §9 に定める（`docs/AI_CHAT.md`・`docs/AI_RECOMMEND.md`）。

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
4. 各語を **§8.1 の規則（`analyzeWord`）** で解決する。
   - 部分一致・あいまい一致・推測は **しない**。解決できなければ `unrecognized`。
   - `aliases` の正規化キーは品目間で衝突してはならない（`buildLexicon` が例外で止める）。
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
src/segment.js       区切りなし入力の分割（§8.1）
src/planner.js       買い足しプランナーと全数検証（§8.2）
src/storage.js       設定の保存
src/app.js           画面の組み立て（DOM）
recommend/           検索ページの AI おすすめ（Worker への通信と表示。§9。`src/` には通信を置かない）
tests/               自動テスト（単体・契約・静的は `npm test`、画面は `npm run e2e`）
docs/                仕様・進捗・タスクプロンプト・アーキテクチャ・トラブルシュート
scripts/             開発用（サーバー serve.js、環境確認 setup.js）。配信物ではない
start.cmd, start.sh  開発用の起動ファイル。配信物ではない
.github/             CI（GitHub Actions）と PR テンプレート
pm-tools/            AI 開発ハーネスと PM の道具（任意）。製品の動作には使われない
```

アプリとして動くのは `index.html`・`styles.css`・`src/`・`recommend/`（§9）だけ。それ以外は開発と運用のためのファイルで、アプリは読み込まない。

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
  `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src https://shokulink-api.ehj8464.workers.dev; base-uri 'none'; form-action 'none'`
  （`connect-src` は、§9 の AI おすすめが Worker に送るためだけ。2027-01-02 に足した。ほかは初版のまま）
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
- 検索は「作れる料理を探す」の送信（ボタン・Enter）で実行する。
- 一度検索したあとは、食材欄の入力を変えると、最後の入力から約 300ms 後に結果と提案（`near-miss-list`・`shopping-plan`）を自動で作り直す。日本語入力の変換中は更新せず、確定したあとに更新する。
- ジャンルか調味料を変えて設定を保存したときは、結果を消し、もう一度送信するまで自動更新しない。
- 各画面の切替後に `hidden` でない画面だけが DOM から見える。

### 6.3 フォーカスと読み上げ

| 操作 | フォーカス先 |
| --- | --- |
| 検索を送信（ボタン・Enter） | `results`（自動更新ではフォーカスを動かさない。結果の料理カードにあるときは、更新後も同じ `data-recipe-id` のカードへ。カードが無くなったときは `results`） |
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

---

## 8. v1.1 追加仕様（T05）

### 8.1 区切りなし入力の解決（`src/segment.js`）

「卵ご飯玉ねぎ」「たまごとごはんとたまねぎ」のように、区切りなしで書かれた語を、辞書（品目の別名）だけを根拠に分解する。
推測はしない。**分解の全体が辞書で説明できる場合だけ**解決する（all-or-nothing）。

`analyzeWord(word, lexicon, items)` → `{ kind, items }`。同期・純粋。非文字列は `unresolved`。

1. `key = normalizeKey(word)`。`lexicon.has(key)` なら `exact`（`items` は 1 品目）。**他の規則より先に判定する**（`トマトケチャップ` は 1 品目 `ketchup`）。
2. `key` が空、または `key.length > MAX_KEY_LENGTH`（= 100、UTF-16 コードユニット）なら `unresolved`。
3. それ以外は、`key` を **辞書キー** と **つなぎ語（`CONNECTIVES` = `と`・`や`。正規化後の表記）** だけで隙間なく分割（tiling）する。
   - つなぎ語は、品目キーの **直後にだけ** 置ける（先頭・連続・末尾は不可）。つなぎ語は品目を作らない。
   - 分割は複数あり得る。**品目キーの個数が最小**の分割だけを候補にする（つなぎ語は個数に数えない）。
   - 候補が 0 件 → `unresolved`。候補の品目集合（重複除去）がすべて同じ → `tiled`。異なる集合が 2 つ以上 → `ambiguous`。
4. `items` は、カタログ順（`items` 引数の並び順）に並べ、カタログにない id は後ろに id の文字列昇順で並べる。`unresolved`／`ambiguous` では `[]`。
5. 計算量は多項式でなければならない。分割の数は指数的に増える（例：`a`×100 を `a`・`aa`・`aaa` で割る方法は天文学的）ので、**分割を列挙してはならない**。
   `ambiguous` の判定も、分割を列挙せず、最短経路の計算だけで厳密に行う。

`search()` は §3.3 の分割後の各語に `analyzeWord` を使い、`exact` と `tiled` を `recognized`、`unresolved` と `ambiguous` を `unrecognized`（語そのまま）に入れる。
`resolveItem(text)` は、`exact` のときだけ品目 id、それ以外は `null`（従来どおり）。

`src/segment.js` の公開物: `MAX_KEY_LENGTH`、`CONNECTIVES`、`normalizeKey`、`buildLexicon(items)`、`analyzeWord`。
`search.js` の `normalizeKey` は、`segment.js` のものをそのまま再公開する。

### 8.2 買い足しプランナーと検証（`src/planner.js`）

`createPlanner(items, recipes)` が、次の関数を持つオブジェクトを返す。`items.length <= 30` でなければ `RangeError`。
レシピの `required` に未知の id があれば `Error`。`src/planner.js` はこれを既定のカタログで作り、`plan`・`nearMisses`・`verifyUniverse` もトップレベルで公開する（`createPlanner` も公開）。

- `plan({ have, budget, only })` → `{ add, unlocks, gain }`
  - 「家にあるもの」に **最大 `budget` 個の品目を足したとき、新たに作れるようになる料理の数が最大**になる足し方を **厳密に**求める（貪欲法は不可。1 個ずつでは 0 件なのに、2 個の組で 5 件増える例が正解表にある）。
  - `budget` は 1〜4 の整数。それ以外・非整数は空の結果 `{ add: [], unlocks: [], gain: 0 }`。
  - `only`: `'any'` | `'ingredient'` | `'seasoning'`（足してよい品目の type。それ以外の値は `'any'`）。
  - 最大の増加が 0 なら空の結果。
  - 最大が複数あるときの決め方（順に）: ① 足す品目が **少ない** もの ② 足す品目の id を **カタログ順に並べた列** の辞書順で最小のもの。
  - `add`: カタログ順。`unlocks`: 新たに作れるようになる料理の id を、`minutes` 昇順→id 昇順。`gain` = `unlocks.length`。
  - `have` は配列以外なら `[]`。未知の id・文字列以外は無視。重複は無視。**入力を変更しない。**
- `nearMisses({ have, genres, maxMissing })` → `[{ recipeId, missing }]`
  - 不足する必須品目が **1 個以上 `maxMissing` 個以下** の料理。`maxMissing` は 1〜3 の整数、それ以外は `[]`。
  - 並び順: 不足数の少ない順 → `genres` に含まれるジャンルが先 → `minutes` 昇順 → id 昇順。`missing` はカタログ順。
- `candidates(have)` → 作れる料理の id（レシピ定義順）。
- `verifyUniverse()` → `{ states, recipes, monotonicityViolations, zeroStates, maxCandidates, histogram }`
  - **品目のすべての所持パターン（2^n 通り）** について、作れる料理を計算し、「品目を 1 つ足して作れる料理が減るパターンの数」（`monotonicityViolations`、正しいなら 0）、
    作れる料理が 0 件のパターンの数（`zeroStates`）、最大の候補数（`maxCandidates`）、候補数ごとのパターン数（`histogram[k]` = 作れる料理がちょうど k 品のパターンの数）を返す。
  - `n > 26` なら `RangeError`、レシピが 31 品を超えるなら `RangeError`。
  - 実カタログ（n = 24）で数秒以内に終わること（1678 万通り × 24 回の遷移）。検索（`search()`）を 1678 万回呼ぶ作りは不可。

アルゴリズムの方針（指示書の補足）: 品目を **ビットマスク**、レシピの必須品目を **ビットマスク** にして、`(必須 & ~所持) === 0` で判定する。

### 8.3 画面の追加

検索の結果欄（`results`）に、`status` が `ok` または `no-match` のときだけ、次を **カードや案内の後ろ**に出す。`empty-input` のときは出さない。
`have` = `recognized`（検索結果）∪ 設定の調味料。

| testid | 内容 |
| --- | --- |
| `near-miss-list` | 見出し「あと少しで作れる料理」を含むまとまり。`nearMisses({ have, genres: 設定のジャンル, maxMissing: 2 })` の先頭 5 件が 1 件以上あるときだけ表示 |
| `near-miss-item` | `li`。1 件につき 1 つ。`data-recipe-id`。文言は `{料理名}：あと{不足品目の表示名を「、」区切り}`（例：`卵焼き：あと砂糖`） |
| `shopping-plan` | `plan({ have, budget: 3, only: 'any' })` の `gain > 0` のときだけ表示。文言は `買い足すなら：{add の表示名を「、」区切り}。作れるようになる料理：{unlocks の料理名を「、」区切り}` |

- 料理カード（`recipe-card`）ではないので、`data-testid="recipe-card"` を付けない。ボタンにしない（表示のみ）。
- 文字は 16px 以上、コントラスト 4.5:1 以上（§6.4）。
- 詳細は `tests/e2e/ui.e2e.mjs` の「assist panels」を参照。

---

## 9. AI 機能（検索アプリ本体とは別のファイル）

- **AI チャット**（`chat.html`・`chat/`）: `docs/AI_CHAT.md`。
- **検索ページの AI おすすめ**（`recommend/`）: `docs/AI_RECOMMEND.md`。検索ボタンを押したときだけ、Worker（`worker/`）の `POST /api/recommend` を 1 回呼び、Gemini の提案をカードで表示する。失敗したときは、この SPEC の従来の検索（§3）にそのまま切り替える。
  - `index.html` は、CSP に `connect-src https://shokulink-api.ehj8464.workers.dev` を足し、`recommend/` の 4 ファイル（`config.js`・`recommend-core.js`・`recommend.js`・`recommend.css`）を読む。スクリプトの順は catalog → segment → search → planner → storage → `recommend/config.js` → `recommend/recommend-core.js` → `recommend/recommend.js` → app。
  - `src/` には通信のコードを書かない（§5 のまま）。`src/app.js` は、送信のときに `window.RecommendAI`（`recommend.js` が作る）があれば、それを呼ぶだけ。
  - §3 の検索の結果（`#results`）と、§6.2 の `data-testid` と文言は変えない。AI の表示は、別の領域（`#ai-region`）に出す。
  - 画面側の停止スイッチ: ページの読み込み前に `window.__RECOMMEND_AI_DISABLED__ = true` があれば、`window.RecommendAI` を作らず、画面と動作は §1〜§8 のまま。既存のブラウザ試験（`tests/e2e/ui.e2e.mjs`）は、これを設定して従来の検索だけを確かめる。
- どちらの機能も、Gemini を使うのは Worker だけ。鍵はブラウザにもリポジトリにもない。
