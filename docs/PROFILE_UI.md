# 利用者の条件の画面（PROFILE_UI）仕様 — F05 の画面 / R-P0-02

> 正: ShokuLink PRD v2.1・v2.2（CEO 公式開発指示書 F05）、`docs/PROFILE.md`（データと関数。変えない）。実装（Codex）と検収（PM）が同じものを見るための仕様。食い違ったら実装を直す。

## 0. 目的と範囲

**目的**: 利用者が、アレルギー・避けたい食材・健康の目標・人数・調理時間を**端末の中に**設定でき、**検索の結果と AI のおすすめが、その条件を破る料理を出さない**ようにする（PRD: 「알레르기·기피 재료 위반 시 추천 차단 또는 확인 요청」）。

**入れるもの**: 条件の画面（§2）、検索結果・AI のおすすめの**絞り込み**（§3）、要約の表示（§4）。

**入れないもの**: Worker・AI への条件の送信（**送らない**。`/api/recommend` の本文は今と同じ。別の PR。Worker の再デプロイは CEO の承認事項）、食事計画（別の PR）、好みのジャンルの画面（既存の「設定を変える」にある。`profile.genres` は画面に出さず、触らない）、医療の助言、健康の点数。

**守ること**: データは端末の `localStorage`（`recipe-app:profile:v1`）だけ。`profile/profile-core.js`・`pantry/`・`photo/`・`worker/`・`plan/` は**変更しない**。`innerHTML` を使わず、ユーザー・AI の文字は**すべてテキストとして**入れる。

## 1. ファイル

| パス | 内容 |
| --- | --- |
| `profile/profile-ui-core.js`（新規・UMD・DOM に触らない） | §4・§3 の**純粋な関数**（下の表）。単体試験の対象。 |
| `profile/profile.js`（新規） | 画面（DOM）と、`window.ProfileUI`。 |
| `profile/profile.css`（新規） | 画面の見た目（`styles.css` の色・余白の変数に合わせる。`styles.css` は変えない）。 |
| `index.html` | `#profile-view`、入口のボタン、要約の 1 行、`<link>`・`<script>`（順番は §5）。**CSP は 1 バイトも変えない**。 |
| `src/app.js` | 画面の切り替えの一覧に `profileView` を足す、要約の更新、検索結果・「あと少し」・「買い足すなら」の絞り込みの呼び出し（§3）。最小限。 |
| `recommend/recommend.js` | `showResponse` に、AI のおすすめの絞り込み（§3.3）。**送信の本文・キャッシュの鍵は変えない**。 |
| `package.json`（`e2e:profile`）、`.github/workflows/ci.yml`（`npm run e2e:profile`）、`.github/workflows/pages.yml`（`profile` ディレクトリの公開と、公開ファイルの一覧） | 既存の書き方に合わせる。 |
| 試験 | §6。 |

`profile-ui-core.js` の関数（すべて入力を書き換えない）:

| 関数 | 戻り値 |
| --- | --- |
| `summaryText(profile)` | §4 の 1 行 |
| `reasonLabels(conflicts)` | `conflicts`（`checkRecipe`・`checkNames` の `conflicts`）→ 文字列の配列。`allergen` → **`{ALLERGENS[key].label}（アレルギー）`**（`key` が `egg` `milk` `wheat` `soy` `sesame` のとき。例: `卵（アレルギー）`）、**`key` が `pork` `chicken` `fish` のときは `{label}（食べられない食材）`**（食物アレルギーの特定原材料ではないため、「アレルギー」と断定しない。`docs/PROFILE.md` §2.1）、`avoid` → **`{ingredient があればそれ、なければ key}（避けたい食材）`**。同じ文字列は 1 度だけ。 |
| `screenRecipe(profile, recipe)` | `{ blocked: boolean, reasons: string[] }`（`checkRecipe` を使う） |
| `screenNames(profile, names)` | `{ blocked, reasons }`（`checkNames` を使う） |
| `exceedsTime(profile, minutes)` | `maxMinutes` が `null` でなく、`minutes` が数で、`minutes > maxMinutes` なら `true` |
| `blockedNote(items)` | `items` = `[{ name, reasons }]` → §3.1 の文（5 件まで名前を出し、残りは「ほか N 品」）。空なら `''` |

## 2. 条件の画面（`#profile-view`）

`<section class="panel" id="profile-view" data-testid="profile-view" aria-labelledby="profile-title" hidden>`。見出し `<h2 id="profile-title" tabindex="-1">食事の条件</h2>`（開いたとき、ここにフォーカス）。入口: 検索ページの設定のまとまり（`.settings`）の、「食材を管理する」の隣に `<button type="button" id="open-profile" data-testid="open-profile">食事の条件を設定する</button>`。**`pantry/pantry.js` と同じく、`profile.js` が自分でボタンを結び、`profile-open` イベントを出し、`app.js` が画面を切り替える**（`pantry-open`・`photo-open` と同じ作り）。

**最初の表示**: 保存されている条件（なければ空）を、フォームに入れる。**フォームの値は下書き**で、「保存する」を押すまで保存しない。

入力（`<form id="profile-form" autocomplete="off">`）。すべてのラベルは `<label>`／`<legend>` でつなぐ。タップできるものは**高さ 44px 以上**、文字は **16px 以上**。

1. **アレルギー・食べられない食材**（`<fieldset>`、`<legend>`「アレルギー・食べられない食材」）: `ProfileCore.ALLERGENS` の 8 つを、チェックボックス（`data-testid="profile-allergen"`、`value` = ID、ラベル = `ALLERGENS[id].label`）で。続けて、注意書き（`<p class="notice" data-testid="profile-allergen-note">`）を**一字一句**:
   「チェックした食材の名前が使われている料理は、表示しません。加工品の原材料や、言い換えの名前は、見つけられないことがあります。必ず、食品の原材料の表示を確認してください。」
   続けて、もう 1 つ（`data-testid="profile-allergen-limit-note"`）を**一字一句**:
   「えび・かに・そば・落花生・くるみなどは、まだ選べません。下の「避けたい食材」に名前を入れると、同じ名前の材料を避けます（言い換えは見つけられません）。」
2. **避けたい食材**（`<fieldset>`、`<legend>`「避けたい食材」）: 入力欄（`<input type="text" id="profile-avoid-input" data-testid="profile-avoid-input">`、ラベル「避けたい食材の名前」、`maxlength` は付けない。検査は `addAvoid` に任せる）、ボタン「追加」（`type="button"`、`data-testid="profile-avoid-add"`）。**入力欄で Enter を押したら、「追加」と同じ**（フォームは送信しない。日本語入力の変換中の Enter は無視する: `event.isComposing`）。一覧（`<ul data-testid="profile-avoid-list">`）の各項目（`<li data-testid="profile-avoid-item">`）に、名前と、ボタン「削除」（`data-testid="profile-avoid-remove"`、`aria-label`=`「{名前}」を削除`）。件数の表示「{n} / 30」（`data-testid="profile-avoid-count"`）。エラーは `<p class="notice" role="alert" data-testid="profile-avoid-error">` に、**`ProfileCore.PROFILE_ERRORS`（`duplicate` は関数）の文言そのまま**。成功したら入力欄を空にして、フォーカスを入力欄へ。削除したら、フォーカスを入力欄へ（一覧が空になっても迷子にならない）。
3. **健康の目標**（`<fieldset>`、`<legend>`「健康の目標（4 つまで）」）: `ProfileCore.PROFILE_GOALS` の 7 つを、チェックボックス（`data-testid="profile-goal"`）で。**5 つ目を入れようとしたら、チェックを付けず**、`<p role="alert" data-testid="profile-goal-error">` に `PROFILE_ERRORS.too_many_goals`。注意書き（`data-testid="profile-goal-note"`）を**一字一句**:「穏やかな方向の目安です。医療上の助言ではありません。」
4. **人数**: `<input type="text" inputmode="numeric" id="profile-servings" data-testid="profile-servings">`、ラベル「人数（1〜10。空なら指定なし）」。エラーは `data-testid="profile-servings-error"`（`invalid_servings`）。
5. **調理時間**: `<input type="text" inputmode="numeric" id="profile-minutes" data-testid="profile-minutes">`、ラベル「調理時間の上限（分。5〜180。空なら指定なし）」。エラーは `data-testid="profile-minutes-error"`（`invalid_minutes`）。
6. **ボタン**: 「保存する」（`type="submit"`、`class="primary"`、`data-testid="profile-save"`）、「保存せずにもどる」（`data-testid="profile-back"`）、「入力をすべて空にする」（`data-testid="profile-clear"`。**下書きを空にするだけ。「保存する」を押すまで、保存された条件は変わらない**）。
7. **保存の失敗の案内**: `<p class="notice" data-testid="profile-storage-warning" role="status" hidden>`、`saveProfile` が `false` のとき、**一字一句**「この端末では保存できません。ページを閉じると消えます。」（`pantry.js` と同じ文言）。

**「保存する」**: 下書きから、`setAllergens`・`setGoals`・`setServings`・`setMaxMinutes`（避けたい食材は、追加・削除のたびに下書きへ反映済み）を順に呼ぶ。**1 つでも `ok:false` なら、保存しない**。そのエラーを、それぞれの欄の横に出し、**最初のエラーの欄にフォーカス**。全部成功したら `saveProfile(storage, profile)`。**失敗（`false`）でも、画面の中の条件は新しいものにする**（ページを閉じると消える旨を `profile-storage-warning` に出す）。成功したら、検索ページにもどり、フォーカスは `open-profile`、要約を更新（§4）。**保存は、`sanitizeProfile` を通った値を使う**（画面が値を二重に検査しない）。

**「保存せずにもどる」**: 下書きを捨てて、検索ページにもどる（確認の対話は出さない）。Esc キーは、何もしない。

## 3. 絞り込み（**表示しない。黙って捨てない**）

**条件は `window.ProfileUI.getProfile()`（保存された条件のコピー。読み込み時に `loadProfile`）。**  `allergens` か `avoid` が空でないときだけ、§3.1〜3.3 の絞り込みと、§3.4 の注意を出す。`maxMinutes` は §3.5。

### 3.1 検索の結果（カタログの料理）
`renderResults` の `status === 'ok'` のとき、`matches` を `screenRecipe` で分ける。**表示する料理だけ**を並べ、「作れる料理：N品」の N は**表示する数**。表示しなかった料理があるとき、結果の一番上に注意（`<p class="notice" data-testid="profile-blocked-note">`）:
`条件に合わないため表示しなかった料理：{名前}（{理由}）、{名前}（{理由}）…`（`blockedNote`。名前は 5 件まで、残りは `ほか {N} 品`。理由は `reasonLabels` を「・」でつなぐ）。
**全部が条件に合わなかったとき**: 「作れる料理：0品」ではなく、`<div class="notice" data-testid="profile-no-match"><p>条件に合う料理が見つかりませんでした。</p></div>` と、上の注意。

### 3.2 「あと少しで作れる料理」と「買い足すなら」
- `nearMisses` の各行は、`screenRecipe` で条件に合わないものを**外す**（注意は出さない。提案の一覧なので）。
- **「買い足すなら」は、条件に合う料理だけで計算し直す（安全のための決まり）**。`plan()` は、条件を知らないため、そのままでは、**アレルギーの食材を「買い足す」と勧めてしまう**（実測: 卵のアレルギーで、在庫が玉ねぎ・ご飯のとき「買い足すなら：卵、豚肉、キムチ」）。だから、条件（`allergens`・`avoid`）があるときは、**`createPlanner(ITEMS, 条件に合う料理だけ)`**（`window.RecipeApp.createPlanner`。`src/planner.js` にある）で作ったものの `plan` を呼ぶ。条件に合う料理が 0 なら、1 文ごと出さない。**さらに、計算の結果の `add` のどれかが、`screenNames(profile, [食材のラベル])` で条件に当たるなら、1 文ごと出さない**（二重の守り。出すより、出さないほうが安全）。条件が空のときは、今までどおり（`createPlanner` を作り直さず、既存の `plan` を使う）。
- `nearMisses` の各行の「あと○○」も、**条件に合う料理だけ**が残るので、アレルギーの食材は出ない（上の外す規則で足りる。試験で確かめる）。

### 3.3 AI のおすすめ（`recommend/recommend.js` の `showResponse`）
`data.status === 'ok'` のとき、`recipes` の各レシピを、**`screenNames(profile, recipe.ingredients.map(({ name }) => name))`**（**`kind` が `optional` の材料も含む**）で検査する。
- 条件に合わないレシピは、カードの代わりに、`<p class="notice" data-testid="profile-blocked-ai">`「「{recipe.name}」は、あなたの条件（{理由}）に合わない材料を使うため、表示しませんでした。」（名前・理由は `textContent`）。**元の位置に出す**。
- **全部が合わなかったとき**は、さらに `<p class="notice" data-testid="profile-no-ai">`「条件に合うおすすめがありませんでした。別の言い方でお試しください。」を足す。
- 絞り込みは**表示のときに行う**（キャッシュには、Worker の応答をそのまま入れる。条件を変えたあと、同じ入力でキャッシュから表示しても、新しい条件で絞り込まれる）。
- **送信の本文（`buildRequest`）・キャッシュの鍵・Worker への通信は変えない**。条件を AI に送らない。

### 3.4 注意（絞り込みの限界。**「安全」とは言わない**）
絞り込みの対象があるとき（`allergens` か `avoid` が空でなく、検索の結果か AI のおすすめを表示しているとき）、結果の上に 1 回（`<p class="notice" data-testid="profile-filter-note">`）、**一字一句**:
「アレルギー・避けたい食材の条件で絞り込んでいます。加工品の原材料や、言い換えの名前までは確認できません。必ず、食品の原材料の表示を確認してください。」
画面のどこにも、「安全」「アレルギーフリー」「問題ありません」のような、**断定する言葉を出さない**。

### 3.5 時間（やわらかい条件。**隠さない**）
`maxMinutes` があるとき、`exceedsTime` が真の料理のカード（カタログ・AI）に、バッジ `<span class="badge" data-testid="profile-time-badge">時間の条件（{n} 分）を超えます</span>` を付ける（`n` = `maxMinutes`）。料理は消さない。

## 4. 要約の 1 行
検索ページの設定のまとまり（`[data-testid="settings-summary"]`）に、`<p id="profile-summary" data-testid="profile-summary">` を足す（既存の 2 行の下）。`summaryText(profile)`:
`食事の条件：` + 次の部分を `／` でつなぐ（空の部分は出さない）:
`アレルギー・食べられない食材：{label}、{label}`／`避けたい食材：{n} 品`／`目標：{label}、{label}`／`人数：{n} 人`／`時間：{n} 分まで`。**どれも無ければ** `食事の条件：未設定`。条件を保存したら、すぐ更新する。

## 5. `index.html` の読み込みの順番
スタイル: `styles.css`、`recommend/recommend.css`、`pantry/pantry.css`、`photo/photo.css`、**`profile/profile.css`**。スクリプト（`defer`）: …`photo/photo-core.js`、`photo/photo.js`、**`profile/profile-core.js`、`profile/profile-ui-core.js`、`profile/profile.js`**、`src/app.js`。`chat.html` 等の**ほかのページは、これらを読み込まない**。

## 6. 受け入れ基準

**単体（`tests/unit/profile-ui-core.test.js`）**: §1 の関数。`reasonLabels` の重複の除去、`screenRecipe` ＝ 10 レシピ × 8 アレルゲンの表（`docs/PROFILE.md` の手作りの表と同じ結果）、`screenNames` の言い換え（`계란`・`egg`・`たまご`）、`blockedNote` の 5 件・ほか N 品、`summaryText` の全組み合わせ（空・全部）、`exceedsTime` の境界（`minutes === maxMinutes` は偽）。入力を書き換えない。
**静的（`tests/unit/profile-ui-static.test.js` ほか）**: `profile/` の公開ファイルがちょうど 4 つ（`profile-core.js`・`profile-ui-core.js`・`profile.js`・`profile.css`）。`profile-static.test.js` の PF-S01 は、この新しい一覧に合わせて**更新してよい**（「`index.html` 以外のページは読み込まない」は**残す**）。新しい 3 ファイルに `innerHTML` `outerHTML` `insertAdjacentHTML` `eval` `new Function` `XMLHttpRequest` `sendBeacon` `WebSocket` `document.write` `sessionStorage` `indexedDB` `fetch(` が無い。`profile-ui-core.js` に `document`・`window`・`localStorage` が無い。`http(s)://` が無い。`localStorage` を直接使わない（`getLocalStorage` 経由）。CSP が変わっていない。`pages.yml` が `profile` を公開する。
**ブラウザ（`tests/e2e/profile.e2e.mjs`。`photo.e2e.mjs` の CDP の作りに合わせる。`npm run e2e:profile`）** — 少なくとも:
1. 入口・画面・見出しへのフォーカス・ラベル・**§2 の 3 つの注意書きが一字一句**。
2. 8 アレルギー・目標 4 つまで（5 つ目はチェックされず、文言が出る）・人数と時間の不正な値（`0`・`11`・`1.5`・`1e1`・`abc`・`4`〔時間〕・`181`）の文言と、最初のエラーへのフォーカス。
3. 避けたい食材: 追加・Enter で追加・変換中の Enter は追加しない・削除・重複・30 件の上限・空・41 文字・制御文字の文言。`<img src=x onerror=...>` のような名前が**テキストとして**出て、実行されない。
4. 保存 → 再読み込み → 復元（キー `recipe-app:profile:v1` の中身の形）、要約の 1 行、「保存せずにもどる」は保存しない、「入力をすべて空にする」は保存するまで保存済みを変えない。
5. **絞り込み（検索）**: 卵のアレルギー → 卵を使う料理が出ない・N が表示数・`profile-blocked-note` に名前と理由・`profile-filter-note` が一字一句。全部が合わないとき `profile-no-match`。「あと少し」と「買い足すなら」にも、卵の料理が出ない。条件が空のとき、**何も変わらない**（既存の試験の結果と同じ）。
6. **絞り込み（AI）**: Worker の応答を偽物に差し替え（`recommend.e2e.mjs` の作り）、`계란`・`egg`・`卵` を材料に持つレシピが `profile-blocked-ai` になる。残りは普通のカード。全部が合わないとき `profile-no-ai`。**条件を変えて、同じ入力をもう一度送ると（キャッシュから）、新しい条件で絞り込まれる**。`/api/recommend` の本文に、条件（アレルギー・避けたい食材・目標・人数・時間）が**入っていない**。
7. 時間のバッジ（境界: ちょうど `maxMinutes` の料理には付かない）。
8. 壊れた `recipe-app:profile:v1`（壊れた JSON・版違い・形違い・項目だけ不正）でも、画面は動き、正しい項目は残る。
9. **360px 幅**で、キーボードだけで、入力 → 保存 → 検索で絞り込みまで。横スクロールなし、タップできるものは 44px 以上、文字は 16px 以上（`photo.e2e.mjs` の `auditMobile` と同じ検査）、フォーカスの輪郭が見える。
10. 画面のどこにも「安全」「アレルギーフリー」が出ない（結果の領域と条件の画面）。
**既存の試験は、すべて通る**（`npm test`・`e2e`・`e2e:chat`・`e2e:recommend`・`e2e:pantry`・`e2e:photo`・`worker:e2e`・`harness:test`）。既存の試験は、**一覧（読み込むスクリプト・スタイルの配列）の更新以外で、変えない・弱めない**。

## 7. 既知の限界（PM が文書に残す）
- アレルゲンは 8 つだけ。名前の照合は完全一致（`docs/PROFILE.md` §9）。だから §3.4 の注意と、§2 の注意書きがある。
- 健康の目標・人数は、この PR では**保存するだけ**で、AI・食事計画には使われない（別の PR）。
- 条件は端末の中だけ。端末を替えると引き継がれない。
