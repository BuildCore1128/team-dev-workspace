# K1b — 利用者の条件の画面（K1）の是正 3 点

作業ツリー: `feature/profile-ui-v1`。**`git` の操作はしない**。変えてよいのは、`profile/profile-ui-core.js`・`profile/profile.js`・`src/app.js`・`tests/e2e/profile.e2e.mjs`・`tests/unit/profile-ui-core.test.js`・`tests/unit/profile-display.test.js`・`tests/unit/profile-ui-static.test.js` だけ（`index.html`・`recommend/`・`profile/profile-core.js` は、この作業では触らない）。**仕様は `docs/PROFILE_UI.md`（PM が更新済み。読むだけ。直さない）**。

## 1. 目的（なぜ）
PM の検収（`npm test` 686/686、`e2e`・`e2e:chat`・`e2e:recommend`・`e2e:pantry`・`e2e:photo` 全通過、`e2e:profile` 9/10）で、次の 3 点が見つかった。

### 是正 1 — 安全の欠陥（最重要）: 「買い足すなら」が、アレルギーの食材を買うよう勧める
PM の実測: 卵のアレルギーを設定し、在庫が「玉ねぎ・ご飯」のとき、`renderSuggestions` は「買い足すなら：**卵**、豚肉、キムチ。作れるようになる料理：豚キムチ炒め」と出す。原因: `plan({ have, budget: 3, only: 'any' })`（`src/planner.js`）は条件を知らないので、卵を使う料理も含めて「最も多くの料理が作れるようになる買い足し」を選び、**`unlocks` の名前だけ**を外しても、`add`（買い足す食材）には卵が残る。
**直し方（`docs/PROFILE_UI.md` §3.2 のとおり）**: 条件（`allergens` か `avoid`）があるとき、**`window.RecipeApp.createPlanner(ITEMS, 条件に合う料理だけ)`**（`src/planner.js` が公開している。`createPlanner(items, recipes)` は `{ plan, nearMisses, candidates, verifyUniverse }` を返す）で作った `plan` を使う。`ITEMS`・`RECIPES` は `window.RecipeApp` にある。条件に合う料理 = `RECIPES` のうち `screenRecipe(profile, recipe).blocked` が偽のもの。条件に合う料理が 0 なら、「買い足すなら」の 1 文ごと出さない。**二重の守り**: 計算の結果の `add` のどれかの食材のラベルが、`screenNames(profile, [ラベル]).blocked` なら、1 文ごと出さない。条件が空のときは、**今までどおり**（既存の `plan`。`createPlanner` を作り直さない。既存の試験がそのまま通る）。`createPlanner` は、条件が変わるたびに作り直してよい（軽い。`RECIPES` は 10 品）。`nearMisses` は、すでに `screen` で外しているので、そのままでよいが、**`createPlanner` で作った `nearMisses` に替えても同じ結果になる**ことを確かめる（どちらでもよい。試験で「あと少しで作れる料理」に卵の料理・「あと卵」が出ないことを確かめる）。
**試験（必須）**: (a) 卵のアレルギー・在庫「玉ねぎ、ご飯」の検索で、`shopping-plan` の文（`data-testid="shopping-plan"` があれば）にも、`near-miss-list` にも、`卵` が**含まれない**。(b) 豚肉を `avoid` に入れ、在庫「キムチ、ご飯」→ 文に「豚肉」が含まれない。(c) 条件が空のとき、文が今までと同じ（既存の試験の期待値そのまま）。(d) 全 8 アレルゲン × カタログの食材 13 個の 1 個・2 個の組み合わせを総当たりして、**「買い足すなら」の文に、選んだアレルゲンの食材の名前が現れない**ことを、**純粋な関数の単体試験**で確かめる（`app.js` の中の処理を、`profile-ui-core.js` に **`safeShoppingPlan({ profile, have, items, recipes, createPlanner })` → `{ add: string[], unlocks: string[] } | null`** として取り出して、単体試験できるようにしてよい。`null` = 文を出さない）。**変異検査**: `createPlanner` を使わず従来の `plan` に戻すと、この試験が**失敗**することを確かめて、元に戻す。

### 是正 2 — 試験の誤り（製品は正しい）
`tests/e2e/profile.e2e.mjs` の 243 行目 `assert.equal(await call(page, 'attr', 'profile-avoid-error', 'role'), 'alert');` が失敗する。`__e2e.attr` は**表示されている要素しか**取れず、`profile-avoid-error` は `hidden` のため。**製品（`index.html` の `role="alert"`）は正しい**。PM が、この 1 行を外した複製で 10/10 通ることを確かめた。**直し方**: その検査を、`document.getElementById('profile-avoid-error').getAttribute('role')` を `page.eval` で直接読む形に替える（表示されていなくても読める）。`profile-goal-error`・`profile-servings-error`・`profile-minutes-error` も同じ形で `role="alert"` を確かめてよい。

### 是正 3 — 文言（仕様を PM が更新した）: 「アレルギー」と断定しない
`docs/PROFILE.md` §2.1: 豚肉・鶏肉・魚介・だしは、食物アレルギーの特定原材料ではない（宗教・好み・体質）。画面で「アレルギー」と断定しない。`docs/PROFILE_UI.md` を更新した（§1 の `reasonLabels`、§2 の 1、§4）。
- `reasonLabels`: `allergen` で `key` が `egg` `milk` `wheat` `soy` `sesame` → `{label}（アレルギー）`、**`pork` `chicken` `fish` → `{label}（食べられない食材）`**。`avoid` は今までどおり。
- 条件の画面の `<legend>`: 「アレルギー・食べられない食材」。`index.html` の `<legend>` は**触らない**（この作業の範囲外）。**代わりに**、`profile.js` が `legend` のテキストを読み込み時に設定してよいか**ではなく**、`index.html` の現在の文言と、仕様の文言が食い違う点を、報告の `open_questions` に書く（PM が `index.html` を直す別の作業で対応する）。
- `summaryText`: `アレルギー・食べられない食材：{label}、{label}`（仕様 §4）。`tests` の期待値を合わせる。`docs/PROFILE_UI.md` との食い違いがあれば `open_questions` に。

## 2. 確認（実行して報告）
- `node --check`（変えた JavaScript すべて）。`npm test -- --test-isolation=none` 失敗 0。
- 既存の試験は、**足すだけ・期待値を文言の仕様どおりに直すだけ**。弱めない。
- ブラウザ試験は、このサンドボックスでは実行できない（Edge が起動しない）。**実行できなかったと、そのまま報告**（PM が外で実行する）。
- 変異検査（是正 1 の `plan` に戻す変異）の方法と結果。

## 3. 完了の条件
最終メッセージは `docs/prompts/report.schema.json` に従う JSON 1 つ。
