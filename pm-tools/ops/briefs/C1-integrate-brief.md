# C1 — T05 の画面を、main（PR #9 の自動更新）に統合する

あなたは「冷蔵庫にあるもので、何作る？」の開発者です。**このタスクの納期は約 25 分です。** 範囲を広げず、下の「やること」だけをやってください。

## 状況（PM が確認した事実）

- この作業ツリーは `origin/main`（64cb689）から作ったブランチ `release/ceo-review-v1` です。main には PR #9（他の開発者 KWONHO04 の「入力のたびに検索結果を自動更新」）が取り込まれています。
- T05（`src/segment.js`、`src/planner.js`、`src/search.js` の改修、`index.html`、`styles.css`、関連テスト、docs）は **すでにこの作業ツリーに入れてあります**（PM が検収済み。触らないでください）。
- ただし `src/app.js` だけは main のままで、T05 の画面変更（「あと少しで作れる料理」と「買い足すなら」）がまだ入っていません。T05 の `src/app.js` をそのまま上書きすると PR #9 の機能が消えます。
- 参考資料（読むだけ。`.tmp/` は git の対象外です）:
  - `.tmp/pr9-app.js.patch` — PR #9 が `src/app.js` に入れた変更（基準 3f6ad7a → main）。
  - `.tmp/t05-app.js.patch` — T05 が `src/app.js` に入れた変更（基準 3f6ad7a → T05）。
  - `.tmp/t05-app.js.full` — T05 側の `src/app.js` 全体。PR #9 を含まないので、丸ごとコピーしてはいけません。
- 2 つの差分は同じ関数 `renderResults` の末尾で衝突します（T05 は `renderSuggestions(recognized)` を足して `results.focus()` を残し、PR #9 は `results.focus()` を検索フォームの submit 側へ移しました）。

## やること

1. `src/app.js` を、PR #9 の挙動を全部残したまま T05 の画面変更を取り込んだ形にする。
   - T05 の `renderSuggestions(recognized)`（`nearMisses` / `plan` を使う）と、`window.RecipeApp` からの `nearMisses`・`plan` の取り出しを入れる。
   - `renderResults` の引数に `recognized` を加え、`status` が `ok` か `no-match` のときだけ `renderSuggestions(recognized)` を呼ぶ。
   - `results.focus()` は PR #9 のとおり、検索フォームの submit のときだけにする（`renderResults` の中では呼ばない）。
   - `runSearch`、`scheduleSearchRefresh`、IME（compositionstart / compositionend / input の `isComposing`）、設定保存時の `lastSearchedInput = undefined`、自動更新時のフォーカス復元は **変更しない**。
2. 回帰テストを足す。**既存のテストやシナリオは変更も削除もしない（追加だけ）。**
   - `tests/e2e/ui.e2e.mjs` に scenario を追加してよい（このファイルは通常 PM 所有ですが、このタスクに限り「追加のみ」を許可します）。既存の helper（`search`、`saveSetup`、`resultState` など）と `tests/e2e/cdp.mjs` を使う。
   - 守るべき挙動ごとに、壊れたら落ちるテストにする:
     - (a) 検索したあとで食材欄を書き換えると、ボタンを押さなくても約 300ms 後に結果が更新される。
     - (b) 更新後は「あと少しで作れる料理」と「買い足すなら」も、新しい入力から作り直される（古い表示が残らない）。
     - (c) IME 変換中（`isComposing`）は更新されず、確定すると更新される。
     - (d) 設定を保存すると結果が消え、再び検索するまで自動更新されない。
     - (e) 検索ボタン（または Enter）のときだけ結果領域にフォーカスが移り、自動更新では移らない。
     - (f) 結果カードにフォーカスがある状態で自動更新されても、同じ料理のカードにフォーカスが戻る（カードが無くなれば結果領域）。
   - IME は CDP の `Input.imeSetComposition` などで再現できるか調べる。再現できないものは無理に書かず、`not_verified` に理由を書く。
3. `README.md` を更新する（日本語・です/ます調）。事実だけを書き、実装していないことは書かない。
   - 冒頭の「開発状況」を現状に合わせる。
   - 「使い方」に、区切りなしの入力（例：「卵ご飯玉ねぎ」）も読み取ること、「あと少しで作れる料理」、「買い足すなら」、入力を変えると自動で結果が更新されること、を短く足す。
   - 「動かし方・確認方法」に、Windows PowerShell でそのまま実行できる手順を足す：`git clone https://github.com/BuildCore1128/team-dev-workspace.git` → `cd team-dev-workspace` → `Start-Process .\index.html`（ブラウザで開く）。テストは `npm test`、画面のテストは `npm run e2e`（Node.js 22 以上、Chrome か Edge が必要）。
   - 既存の説明のうち、まだ正しいものは削らない。

## 触ってよいファイル

`src/app.js`、`styles.css`（必要な場合だけ最小限）、`tests/e2e/ui.e2e.mjs`（scenario の追加のみ）、`tests/unit/` の下の新規ファイル、`README.md`。

**これ以外は変更禁止**です（特に `src/search.js`、`src/segment.js`、`src/planner.js`、`src/catalog.js`、`src/storage.js`、`index.html`、`package.json`、`docs/`、`AGENTS.md`、既存のテストとフィクスチャ）。`git add` / `commit` / `push` / ブランチ操作、外部通信、外部ライブラリ、`innerHTML` も禁止です。

## 完了の条件

- `npm test` が全件成功（件数を報告）。
- `npm run e2e` が全件成功（http-subpath と file:// の両方。件数を報告）。
- PR #9 の挙動 (a)〜(f) が、あなたの追加テストで守られている。
- 実行したコマンドと結果を、実際の出力どおりに報告する。実行できなかったものは `not_verified` に理由を書く。`npm test` が EPERM で動かないときは `npm test -- --test-isolation=none` で実行し、どちらで実行したかを `commands_run` に書く。ブラウザを起動できないときも同様に正直に書く。
- 最終メッセージは `docs/prompts/report.schema.json` に従う JSON 1 つ。
