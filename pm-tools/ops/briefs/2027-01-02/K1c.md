# K1c — 条件の画面の `<legend>` の文言を、仕様に合わせる（1 行）

作業ツリー: `feature/profile-ui-v1`。**`git` の操作はしない**。変えてよいのは `index.html` と `tests/e2e/profile.e2e.mjs` だけ。

## 内容
`docs/PROFILE_UI.md` §2 の 1 は、アレルギーの欄の `<legend>` を「**アレルギー・食べられない食材**」と定めている（豚肉・鶏肉・魚介・だしは食物アレルギーの特定原材料ではないため、「アレルギー」と断定しない。`docs/PROFILE.md` §2.1）。現状は次の 2 か所が「アレルギー（避けたい）」のまま。
- `index.html` の 167 行目 `<legend>アレルギー（避けたい）</legend>`
- `tests/e2e/profile.e2e.mjs` の 186 行目の期待値 `['アレルギー（避けたい）', '避けたい食材', '健康の目標（4 つまで）']`

この 2 か所の「アレルギー（避けたい）」を「アレルギー・食べられない食材」に替える。**ほかは変えない**（`docs/`・`profile/`・`src/`・`recommend/` も触らない。ほかの `<legend>` の文言・`data-testid`・属性も、そのまま）。`index.html` の CSP は 1 バイトも変えない。

## 確認
`grep -rn "アレルギー（避けたい）" index.html tests profile src recommend` が 0 件。`node --check tests/e2e/profile.e2e.mjs`。`npm test -- --test-isolation=none` 失敗 0。ブラウザ試験はこのサンドボックスでは実行できない（PM が外で実行する）。最終メッセージは `docs/prompts/report.schema.json` に従う JSON 1 つ。
