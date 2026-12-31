# T04 — 磨き込み（完成度を上げる）

あなたは「冷蔵庫にあるもので、何作る？」の開発者です。T01（検索・データ・保存）と T02（画面）は、PM（Claude）が自分で実行して受け入れ済みです（`npm test` 123 件成功、`npm run e2e` 40 シナリオ成功）。
このタスクでは、**機能を足さずに**、使い心地とアクセシビリティを上げます。前回までの経緯を知らなくても読めるように書いてあります。

## 目的

初版を「そのまま公開できる品質」に近づけること。下の A〜E の 5 項目だけを行い、それ以外は触らない。

## 最初に読むもの（この順）

1. `AGENTS.md` — 守ること（PM 所有ファイルの編集禁止、commit 禁止、報告の形式）。
2. `docs/SPEC.md` — §5（構成・技術制約）と §6（画面）。
3. `tests/static-html.test.js`、`tests/static-src.test.js`、`tests/contract.test.js`、`tests/fixtures/alias-cases.json`。変更してはいけない条件が書いてあります。
4. 既存の `index.html`、`styles.css`、`src/app.js`、`src/catalog.js`。

このリポジトリの外のファイルは読まないでください。

## 作業前の準備（必須）

変更が `git diff` では見えない状態（全ファイルが未追跡）なので、作業前に自分でコピーを取ります。

```text
.tmp/baseline/ に index.html、styles.css、src/*.js をコピーする（.tmp は .gitignore 済み）
```

作業後は、このコピーと比べて「意図した差分だけか」を確認してください。

## やること

### A. フォーカスの枠を、キーボード操作のときだけ出す（styles.css）

現状は `:focus { outline: 3px solid ... }` がすべてのフォーカスに効きます。そのため、マウスやタップで「作れる料理を探す」を押すと、プログラムがフォーカスを移した結果欄（`results`）や、詳細画面の見出しに、太い茶色の枠が出てしまいます（PM がスクリーンショットで確認済み）。

- キーボード操作（Tab、Enter）では、フォーカス位置が必ず見える。ボタン・入力欄・チェックボックス・料理カードすべて。
- マウス・タップ操作では、プログラムがフォーカスを移した結果欄と詳細の見出しに、枠を出さない。
- `:focus-visible` に未対応のブラウザでも、枠が消えないこと。
- **`outline: none`、`outline: 0`、`outline-style: none` は書かない。** `tests/static-html.test.js` が落ちます。
  - ヒント: `:focus { outline: ... }` は残し、`:focus:not(:focus-visible) { outline-color: transparent; }` で上書きする方法なら、このテストを通り、強制カラーモードでも枠が残ります。

### B. 文字サイズをブラウザの設定に追従させる（styles.css）

`body { font-size: 16px }` は、利用者がブラウザの文字サイズを大きくしても効きません。`rem`（または `%`）にします。

- 既定の設定では見た目が変わらない（本文は 16px のまま。e2e の文字サイズ検査が通る）。
- ほかに `font-size` を `px` で指定している箇所があれば、同様に `rem` へ。
- 文字を大きくしても（`html { font-size: 200% }` を一時的に当てて確認）、360px 幅で横スクロールが出ず、文字が切れない。切れる箇所があれば、`px` 固定の幅・高さを直す。ブラウザで確認できなければ `not_verified` に書く。

### C. 入力欄とページ情報の整え（index.html）

- `ingredient-input` に `enterkeyhint="search"`、`autocapitalize="off"`、`spellcheck="false"` を付ける（スマホのキーボードで「検索」キーが出る）。
- `<head>` に `<meta name="description" content="家にある食材と調味料から、今日作れる料理を探すWebアプリです。">` と、`<meta name="theme-color" content="#254d3c">` を追加する。
- 既存の CSP の `<meta>`、`<link rel="icon" href="data:,">`、`<script>` の順序と相対パスは変えない。

### D. 食材名の別名を増やす（`src/catalog.js` の `aliases` だけ）

「作れるのに出ない」を減らします。**追加のみ**で、既存の別名の削除・変更はしません。`aliases` 以外の項目（`id`、`type`、`label`、レシピ、手順文など）は 1 文字も変えません。

追加してよい別名:
- 同じ品目の別の表記（漢字・ひらがな・送り仮名・一般的な呼び名）。例：卵 → 「鶏卵」。
- 検索ではカタカナがひらがなに寄せられるので、カタカナ違いは足しても意味がありません（ひらがな表記だけ足す）。

追加してはいけない別名:
- 大きな分類の語（肉、魚、野菜、豚、鶏、牛乳など）。`alias-cases.json` の `unresolved` の語は、解決されてはいけません。
- 別の品目と衝突する語（`ねぎ` と `玉ねぎ` のように、部分一致で取り違えられるもの）。
- 部位・形状が違うもので、レシピの代わりにならないもの（例：薄切り豚肉のレシピに、ひき肉の呼び名を足す）。迷ったら足さない。

条件:
- 1 品目あたり 12 個以内、全体で 40 個以内。
- 追加した別名ごとに、`tests/unit/aliases-extra.test.js` で「その表記が意図した品目 id に解決される」ことを確認する（`resolveItem` を使う）。
- 追加の一覧（品目ごとに、追加した語と理由を 1 行）を `.tmp/alias-additions.md` に書き、報告の `summary` にそのパスを書く。

### E. 画面を見て、はっきりした崩れだけ直す（styles.css、src/app.js）

`npm run e2e` を実行すると、`.tmp/e2e/` にスクリーンショットが出ます（360px 幅とデスクトップ幅）。それを自分の目で見て、**次のようなはっきりした欠陥だけ**を、最大 3 件まで直します。

- 要素の重なり、はみ出し、文字の切れ。
- 同じ行の項目の高さや揃えが不ぞろい。
- タップしにくい（44px 未満）、読みにくい（コントラスト不足）。

直した内容は、報告の `summary` に「どの画面の何を、どう直したか」を書きます。好みの問題（色、余白の微調整）は直しません。
ブラウザが起動できずスクリーンショットが出せない場合は、この項目は行わず、`not_verified` に書いてください。推測で直さないこと。

## やってはいけないこと

次は PM が決めた範囲外です。やりたい場合は、実装せず `open_questions` に理由を書いてください。

- レシピの追加・変更・削除（正解表 `tests/fixtures/recipe-contract.json` が固定されています）。
- 新機能（料理名検索、お気に入り、栄養表示、ダークモード、PWA、印刷用表示、保存の拡張など）。
- `src/` に新しいファイルを足す（`tests/static-src.test.js` が 4 ファイルに固定しています）。
- 編集してよいのは `styles.css`、`index.html`、`src/app.js`、`src/catalog.js`（`aliases` のみ）、`tests/unit/` の下だけ。`README.md`、`docs/`、`tests/` 直下、`tests/fixtures/`、`tests/e2e/`、`package.json` は PM 所有です。
- テストを合格するように書き換える。落ちるテストは**実装を直す**。誤りだと思うときは `open_questions` に根拠付きで書く。
- `git commit`、`git push`、ブランチ操作。
- 実行していないコマンドを「確認済み」と報告する。

## 完了条件

次が **すべて**成功すること。

```text
npm test
npm run e2e
```

- `npm test` は、既存 123 件に、あなたが `tests/unit/` に足した分を加えて全件成功。`spawn EPERM` で動かないときは `npm test -- --test-isolation=none` を使い、どちらで実行したかを `commands_run` に書く。
- `npm run e2e` は 40 シナリオ全件成功。Chrome か Edge を自動検出します（見つからなければ `E2E_BROWSER` にパスを渡す）。起動できないときは、成功と書かずに `not_verified` に書く。
- 作業前のコピー（`.tmp/baseline/`）と比べて、次を確認して報告する。
  - `src/catalog.js` の差分が `aliases` の追加行だけであること。
  - `src/search.js`、`src/storage.js` に差分がないこと。
  - `index.html` の差分が C の内容だけであること。

PM は、受け取ったあと、自分で次を実行して判定します（あなたの報告は鵜呑みにしません）。

- `npm test`、`npm run e2e`、PM 所有ファイルのハッシュ照合。
- 実ブラウザで、マウス操作とキーボード操作のそれぞれで枠が出るかどうか（A）。
- 追加した別名の目視レビュー（D）。

## 報告

最終メッセージは、`docs/prompts/report.schema.json` に従う JSON 1 つにしてください。`commands_run` には、実際に実行したコマンドと、出力から読み取れた件数を書きます。
