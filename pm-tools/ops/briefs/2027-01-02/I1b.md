# I1b — chat.html の「最初の Tab」の期待を、言語の select を入れた設計に合わせる（試験の修正だけ）

作業ツリー: `feature/i18n-base-v1`（I1 のコミットの上）。**`git` の操作はしない**。

## 1. 目的
I1 で、`chat.html` のヘッダーに言語の `<select id="ui-lang" data-testid="ui-lang">` を置いた（仕様 `docs/I18N.md` §3）。その結果、`chat.html` で最初に Tab を押したときにフォーカスが止まる場所が、`back-to-search`（「料理の検索に戻る」のリンク）から `ui-lang` に変わった。これは**設計どおり**（ヘッダーの先頭に言語の切り替えがある）で、製品の不具合ではない。`tests/e2e/chat.e2e.mjs` の 1 つの場面（`360px layout has readable type, contrast, labels, live roles and keyboard focus`、約 356〜357 行）だけが、古い期待（最初の Tab = `back-to-search`）で失敗している。

## 2. 直し方（試験を強くする方向だけ。緩めない）
その場面の冒頭を、次のようにする。**`chat.html`・製品のコードは変えない**。
1. 最初の `Tab` の後、`active().testid` が `'ui-lang'`。そのフォーカスの輪郭が、今の `back-to-search` と**同じ検査**（`outlineWidth > 0`・`outlineStyle !== 'none'`・`outlineColor !== 'rgba(0, 0, 0, 0)'`）を通る。さらに、`ui-lang` の文字が 16px 以上・高さが 44px 以上。
2. もう 1 回 `Tab` を押した後、`active().testid` が `'back-to-search'`。**そのフォーカスの輪郭の検査・文字サイズと色の検査（今の 357〜365 行にあるもの）は、そのまま、この 2 回目の Tab の後に**置く（内容を変えない・削らない）。
3. 場面の残りは変えない。

## 3. 触ってよい範囲
`tests/e2e/chat.e2e.mjs` の、その 1 つの場面の冒頭だけ。

## 4. 触ってはいけない範囲
それ以外すべて（製品のコード・ほかの試験・`docs/`）。

## 5. 受け入れ
`node --check tests/e2e/chat.e2e.mjs`。`npm test -- --test-isolation=none` 失敗 0。ブラウザの試験（`e2e:chat`）はサンドボックスで実行できない。**そのまま報告**（PM が外で実行する）。変えた行（旧→新）を `commands_run` の `result` に列挙。

## 6. 努力の水準
low。変異検査は不要（試験の期待の更新だけ）。

## 7. 完了の報告
最終メッセージは `docs/prompts/report.schema.json` に従う JSON 1 つ。
