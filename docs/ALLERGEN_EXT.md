# 特定原材料 9 品目をすべて選べるようにする（ALLERGEN_EXT）仕様 — R-SEC-04・R-P0-02

> 正: ShokuLink PRD v2.1（R-SEC-04 アレルギーの別検証、R-P0-02）、`docs/PROFILE.md`（条件の核）、`docs/PROFILE_UI.md`（条件の画面）。実装（Codex）と検収（PM）が同じものを見るための仕様。食い違ったら実装を直す。

## 0. 目的と根拠

**目的**: 利用者が「アレルギー」として選べる品目を、日本の法令の**特定原材料 9 品目のすべて**にする。今は 3 品目（卵・乳・小麦）しか選べず、**えび・かに・そば・落花生・くるみ・カシューナッツは「まだ選べません」**としていた（`docs/PROFILE.md` §9。カタログに食材がなかったため）。AI のおすすめ（`recommend/`）は材料名が文字で来るため、これらの品目は**カタログになくても、AI の料理に出る**。選べないと、AI の料理を条件で外せない。

**根拠（PM が一次の文書で確認。2027-01-02）**: 食品表示基準（平成 27 年内閣府令第 10 号）**別表第十四**（e-Gov 法令検索の API、`law_revision_id` = `427M60000002010_20261001_508M60000002089`、施行 2026-10-01）: 特定原材料 = **えび・カシューナッツ・かに・くるみ・小麦・そば・卵・乳・落花生**（9 品目）。消費者庁の掲載: くるみ（2023 年通知で追加）、カシューナッツ（2026-04-01 に追加）。`docs/PROFILE.md` §2.1 の「8 品目＋20 品目」は古い数え方。**PM は、準ずるもの（推奨）の一覧を、原本（消費者庁の図の PDF は暗号化、ページは画像）から確認できていない。この作業では、準ずるものの品目を足さない**（足すのは、一覧を確認してからの別の作業）。

**入れないもの**: 準ずるもの（アーモンド・いか・牛肉ほか）の追加、Worker の変更、AI への条件の送信、カタログ・レシピ・代替の表の変更、**「安全」「アレルギーフリー」の断定**、価格・原価。

## 1. 追加する 6 品目（`ProfileCore.ALLERGENS` の末尾に、この順で）

既存の 8 つ（`egg` `milk` `wheat` `soy` `sesame` `pork` `chicken` `fish`）の**ID・順番・表示・別名は変えない**（保存された条件と互換）。

| ID | `label` | `ingredientIds`（カタログに該当なし） | `aliases`（NFKC・小文字にして、既存のどの別名とも重ならない。完全一致で使う） |
| --- | --- | --- | --- |
| `shrimp` | えび | `[]` | えび・エビ・海老・蝦・虾・새우・shrimp・shrimps・prawn・prawns・桜えび・車海老・芝えび |
| `crab` | かに | `[]` | かに・カニ・蟹・螃蟹・게・crab・crabs・ずわいがに・たらばがに・毛がに |
| `buckwheat` | そば | `[]` | そば・ソバ・蕎麦・荞麦・메밀・buckwheat・soba・そば粉・蕎麦粉 |
| `peanut` | 落花生 | `[]` | 落花生・ピーナッツ・ピーナツ・南京豆・花生・땅콩・peanut・peanuts・groundnut |
| `walnut` | くるみ | `[]` | くるみ・クルミ・胡桃・核桃・호두・walnut・walnuts |
| `cashew` | カシューナッツ | `[]` | カシューナッツ・カシュー・캐슈넛・腰果・cashew・cashews・cashew nut・cashew nuts |

PM が確認済み: 上の 56 個の別名（+ 既存 81 個）に**重複 0**（NFKC・小文字・空白 1 つに正規化して比較）。`substitute/` の表の `label`・`note` に、これらの別名が**部分文字列として 0 件**。カタログのレシピの名前・材料・手順に **0 件**。`resolveAllergen` は、今、これらすべてで `null`（= 今の「選べない」状態）。

`FOOD_RESTRICTIONS`（`profile-ui-core.js`。`pork` `chicken` `fish` だけ「食べられない食材」と言い換える）は**変えない**。新しい 6 つは、`{label}（アレルギー）` と表示される。

## 2. 変えるもの

| パス | 変更 |
| --- | --- |
| `profile/profile-core.js` | `ALLERGENS` に §1 の 6 つを足すだけ。**関数・検査の書き方は変えない**（`ingredientIds` が空でも動くことを、試験で確かめる）。既存の 8 つの行は 1 文字も変えない |
| `index.html` | `data-testid="profile-allergen-limit-note"` の `<p>` の文だけ（§3）。ほかは変えない。CSP は 1 バイトも変えない |
| `tests/unit/profile-core.test.js` | `ALIASES`（期待値の表）に 6 つを足す。`PF-U04` の `label` 一覧に 6 つを足す。**期待値は実装から作らず、この仕様の §1 から別に書き写す**。6 つが、**既存のどの試験の期待値も消さない** |
| `tests/unit/profile-ui-core.test.js` | `Object.keys(ALLERGENS).length` を 14 に。総当たりの対象に 6 つが入ること |
| `tests/unit/substitute-core.test.js` | `allergenIds.length` を 14 に（`SUB-U04` の「8 つのそれぞれ」を「全部」に）。`label`・`note` の別名走査が 14 品目の全別名で行われること |
| `tests/e2e/profile.e2e.mjs` | `limitNote` の文、`values`・`labelsOf` の 14 個、`Array(14)`。14 個のチェックボックスでも `auditMobile`（360px。横スクロールなし・44px 以上・16px 以上）が通ること |
| 新しい試験 | `tests/unit/allergen-ext.test.js`（§4） |

**触ってはいけない**: `profile/profile-ui-core.js`・`profile/profile.js`・`profile/profile.css`（14 個を、今の書き方でそのまま並べる。**画面のコードの変更が要るなら、報告の `open_questions` に**）、`substitute/`・`plan/`・`pantry/`・`photo/`・`recommend/`・`worker/`・`chat/`・`nutrition/`・`src/`・`styles.css`・`docs/`（この文書を含む。読むだけ）・`pm-tools/`・`scripts/`・`.github/`・`package.json`。

## 3. 画面の文（`profile-allergen-limit-note`。**一字一句**）

「この一覧にない食材（アーモンド・いか・牛肉など）は、まだ選べません。下の「避けたい食材」に名前を入れると、同じ名前の材料を避けます（言い換えは見つけられません）。」

`profile-allergen-note`（「チェックした食材の名前が使われている料理は、表示しません。…」）は**変えない**。

## 4. 受け入れ基準

**単体（`allergen-ext.test.js`）**:
- **AX-01** `Object.keys(ALLERGENS)` が、`['egg','milk','wheat','soy','sesame','pork','chicken','fish','shrimp','crab','buckwheat','peanut','walnut','cashew']`。`label` の 6 つが §1 のとおり。`Object.isFrozen` が行・`ingredientIds`・`aliases` まで。
- **AX-02** **法令の照合**: 試験の中に、別表第十四の 9 品目 `['えび','カシューナッツ','かに','くるみ','小麦','そば','卵','乳','落花生']` を**別に書き**、**9 品目のすべてが `ALLERGENS` の `label` のどれかに等しい**（`卵`=egg、`乳`=milk、`小麦`=wheat を含む）。
- **AX-03** §1 の 56 個の別名が、それぞれ正しい ID に `resolveAllergen` される。全 14 品目の全別名で、正規化後の**重複 0**（既存の試験と同じ方法）。`resolveAllergen` が、`'えびせんべい'`・`'かに玉'`・`'そば粉パン'`・`'ピーナッツバター'`・`'eggplant'` などの**複合語で `null`**（完全一致。既知の限界を、試験に明記）。
- **AX-04** 6 品目それぞれを選んだ条件で、`checkNames(profile, [別名])` が `allergen` の衝突を返し `safe: false`、`checkRecipe` が、その別名を材料に持つ**AI の形の料理**（`{ ingredients: [{ label: 'えび' }] }`）で `safe: false`。**選んでいないとき**は衝突しない。カタログの 10 レシピは、6 品目のどれを選んでも `safe: true`（PM が確認済み）。
- **AX-05** 既存の 8 品目の `ingredientIds`・別名が、この PR の前と**完全に同じ**（試験の中に、期待値を別に書く）。保存された条件（`allergens: ['egg','fish']`）が、そのまま読める。**14 個すべて**が `sanitizeProfile` で保たれ、未知の ID（`'peanuts'`・`'__proto__'`）は落ちる。順番は `ALLERGENS` の順。
- **AX-06** `suggestSubstitutes`: 6 品目のどれを選んでも、**12 行の結果が、条件が空のときと同じ**（6 品目は、表のどの行の `allergens` にも入っていないため。`withheld` も変わらない）。
- **AX-07** `profile-ui-core.js` の `reasonLabels` が、6 品目で `{label}（アレルギー）`、`screenRecipe` が AI の形の料理で `blocked: true`。`summaryText` に、6 品目の `label` が出る（`FILTER_NOTE` は品目名を持たない定型文なので、対象外。PM の仕様の誤りを、2027-01-02 に訂正）。
- **AX-08** 文字の検査: `profile/profile-core.js` の文字列リテラルに、`安全|アレルギーフリー|価格|原価|円|¥|price|cost` が無い（既存の検査が、これを含んでいるなら、足さなくてよい）。

**ブラウザ（`profile.e2e.mjs`）**: 14 個のチェックボックス（`values`・`labelsOf`・`type`）、`limitNote` の文、`auditMobile`（360px）、6 品目の 1 つ（例: `peanut`）を選んで保存 → 再読み込みで復元、AI の料理（`材料: ピーナッツ`）を条件で外す（既存の `profile-blocked-ai` の場面に、1 件足す）。

**変異検査（必須。報告に方法と結果）**: (a) `ALLERGENS` から `walnut` の行を消す、(b) `shrimp` の別名に `'crab'` を足して重複させる、(c) `cashew` の `label` を `'ナッツ'` にする、(d) 既存の `egg` の別名を 1 つ消す、(e) `ALLERGENS.peanut.aliases` から `'ピーナッツ'` を消す、(f) `limit-note` の文を 1 文字変える — それぞれ一時的に入れて、**試験が失敗する**ことを確かめ、元に戻す。

## 5. 既知の限界（PM が文書に残す）
- 名前の照合は**完全一致**（正規化したもの）。「えびせんべい」「かに玉」「ピーナッツバター」のような複合語・加工品名は見つけられない。画面の `profile-allergen-note` がそう告げる。
- **準ずるもの（アーモンド・いか・牛肉など）は、まだ選べない**。「避けたい食材」に名前を入れる方法だけ。一覧の確認後に、別の作業で足す。
- カタログに該当する食材がないので、**今の固定カタログの料理は、この 6 品目では絞り込まれない**（影響するのは、AI の料理と、利用者が入れる在庫の名前）。
- **「安全」とは言わない**。交差汚染・加工品の原材料は見ていない。
