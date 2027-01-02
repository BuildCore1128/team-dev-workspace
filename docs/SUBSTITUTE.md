# 健康的な代替食材の提案（SUBSTITUTE）仕様 — F11 / R-P1

> 正: ShokuLink PRD v2.1・v2.2（CEO 公式開発指示書 F11）。PRD: 「과도한 나트륨·첨가당·포화지방을 줄이는 조리법 및 대체 재료 제안」「AI의 추측을 영양 수치로 확정하지 않는다」「추천 이유와 건강한 조리법을 표시; 영양값은 추정치임을 명시」。実装（Codex）と検収（PM）が同じものを見るための仕様。食い違ったら実装を直す。**この PR は純粋な関数（`substitute/substitute-core.js`）と試験だけ。画面への接続は、別の PR。**

## 0. 目的と範囲

**目的**: レシピの材料のうち、利用者の健康の目標（塩分控えめ・糖質控えめ・脂質控えめ・低カロリー）に合わせて、**より穏やかな代わりの案**を、**決まった表から**出す。**AI は使わない**（AI に代替を作らせると、アレルゲンを紛れ込ませる・数字を作る危険があるため）。**アレルギー・避けたい食材の条件を、絶対に破らない**。

**入れるもの**: 代替の表（§2。PM が書いた。**この表がすべて**）、提案の関数（§3）、表の整合を守る試験（§5）。

**入れないもの**: 画面、Worker・AI、**栄養の数値（塩分 ○g、○kcal、○% 減る）**、健康の点数、医療の助言、価格・原価（PRD v2.2）。表に**数字を入れない**（§5 の試験で禁止する）。

**守ること**: `profile/profile-core.js`・`pantry/`・`src/`・`index.html`・`.github/`・`package.json`・既存の試験は**変更しない**（この PR では、どのページにも読み込まない）。データは持たない（保存しない）。

## 1. 用語
- **代替の案（rule）**: 「このレシピの材料 X を、Y にすると、目標 G に近づく」という 1 件。
- **宣言するアレルゲン（`allergens`）**: その案を**採用したとき、料理に含まれうる**アレルゲンの ID（`ProfileCore.ALLERGENS` のキー）。**名前から推測せず、表に宣言する**（`checkNames` の完全一致は、言い換えを見落とすため）。**迷ったら、多めに宣言する**（提案が減るだけで、安全側）。

## 2. 表（`SUBSTITUTE_RULES`。凍結した配列。順番がそのまま優先順）

各行: `id` / `from`（カタログの食材 ID。`src/catalog.js` の `ITEMS` にあるもの）/ `goals`（`ProfileCore.GOAL_IDS` の部分集合）/ `label`（代わりの案の名前。画面にそのまま出す）/ `itemId`（代わりが**カタログの食材**のとき、その ID。そうでなければ `null`）/ `allergens`（§1）/ `note`（理由と使い方。**数字を含まない**。画面にそのまま出す）。

| id | from | goals | label | itemId | allergens | note |
| --- | --- | --- | --- | --- | --- | --- |
| `sub-soy-sauce-low-sodium` | `soy-sauce` | `low_sodium` | 減塩タイプのしょうゆ | `null` | `soy`, `wheat` | 塩分が少ないタイプです。味を見ながら、少しずつ足してください。 |
| `sub-miso-low-sodium` | `miso` | `low_sodium` | 減塩タイプのみそ | `null` | `soy` | 塩分が少ないタイプです。味を見ながら、少しずつ溶いてください。 |
| `sub-salt-less` | `salt` | `low_sodium` | 塩を少なめにして、こしょうで香りを足す | `pepper` | （なし） | 塩の量を、レシピより少なめにします。こしょうの香りで、物足りなさをおぎないます。 |
| `sub-chicken-stock-dashi` | `chicken-stock` | `low_sodium` | だし | `dashi` | `fish` | スープの素をだしにすると、塩分を足さずに、うまみを出せます。だしの表示で、塩分を確認してください。 |
| `sub-ketchup-tomato` | `ketchup` | `low_sodium`, `low_sugar` | 刻んだトマトを煮詰めたもの | `tomato` | （なし） | ケチャップの代わりに、トマトを煮詰めて使うと、塩分や砂糖を足さずにすみます。 |
| `sub-sugar-less` | `sugar` | `low_sugar`, `low_calorie` | 砂糖を少なめにする | `null` | （なし） | 砂糖の量を、レシピより少なめにします。煮物や炒め物は、少なくても味がまとまります。 |
| `sub-rice-less` | `rice` | `low_sugar`, `low_calorie` | ご飯を少なめにして、野菜のおかずを足す | `null` | （なし） | ご飯の量を少し減らし、野菜のおかずを添えると、満足感を保てます。 |
| `sub-spaghetti-less` | `spaghetti` | `low_sugar`, `low_calorie` | めんを少なめにして、野菜を多めにする | `null` | `wheat` | めんの量を少し減らし、野菜を多めに足します。 |
| `sub-oil-less` | `oil` | `low_fat`, `low_calorie` | 油を少なめにする | `null` | （なし） | 焦げつきにくい加工の調理器具なら、油を減らしても、炒めやすくなります。 |
| `sub-pork-chicken` | `pork` | `low_fat`, `low_calorie` | 鶏肉（皮をとったもの） | `chicken` | `chicken` | 皮をとった鶏肉にすると、脂質が少なくなります。 |
| `sub-sausage-chicken` | `sausage` | `low_sodium`, `low_fat` | 鶏肉（皮をとったもの） | `chicken` | `chicken` | 加工品のソーセージの代わりに、鶏肉を使うと、塩分や脂質をおさえやすくなります。 |
| `sub-cheese-less` | `cheese` | `low_fat`, `low_calorie` | チーズを少なめにする | `null` | `milk` | チーズの量を、レシピより少なめにします。 |

**表の決まり**（§5 の試験が守る）:
- `id` は一意。`from` と（`null` でない）`itemId` は、カタログに存在する。`goals` は 1 つ以上で、`GOAL_IDS` の要素。`label`・`note` は 1〜80 文字・制御文字なし。**`label`・`note` に、数字（全角も）・`%`・`％` が無い**。
- **宣言の整合**: 各行の `label`・`note` を NFKC・小文字にして、`ProfileCore.ALLERGENS` の**すべての別名（1 文字のもの、「卵」「乳」「蛋」などを含む）**（同じく NFKC・小文字）が**部分文字列として**含まれるなら、その別名のアレルゲン ID は、その行の `allergens` に**入っていなければならない**。`itemId` がカタログの食材なら、`ALLERGENS[*].ingredientIds` に含まれるアレルゲンも、`allergens` に入っていなければならない。（上の表は、この決まりを満たす。満たさない行を見つけたら、**表を直さず**、報告の `open_questions` に書く。）
- 健康の「点数」・「○○ にいい」「治る」「効く」のような効能の言葉を使わない（試験: `治|効く|効果|予防|改善|デトックス|ダイエット` が `label`・`note` に無い）。

## 3. 関数（`substitute/substitute-core.js`。UMD。DOM・ネットワーク・保存に触らない）

依存は `../src/catalog.js`・`../pantry/pantry-core.js`・`../profile/profile-core.js` だけ（ブラウザでは `window.RecipeApp`。`profile-core.js` の書き方に合わせる）。**入力を書き換えず**、新しい値を返す。

- `SUBSTITUTE_RULES`（§2。`Object.freeze` を行にも）、`MAX_SUGGESTIONS = 6`。
- `suggestSubstitutes({ recipe, profile, goals })` → `{ suggestions: [...], withheld: n }`。
  - `recipe`: `{ ingredients: [{ id?, label?, name?, kind? }] }`（カタログのレシピの形、または AI のレシピ `{ name, kind }` の形）。各材料の食材 ID は、`id` があればそれ、なければ `pantry.resolveName(label ?? name).ingredientId`（解けなければ提案の対象にしない）。`kind` が `optional` の材料は、**対象にしない**。
  - `profile`: `ProfileCore` の条件（`sanitizeProfile` を通す。`null`・壊れた値は空の条件）。
  - `goals`: 健康の目標 ID の配列。**省略・空なら、`profile.goals`**。それも空なら、**すべての目標**（表のすべての行が対象）。`GOAL_IDS` にない値は捨てる。
  - 各行を、表の順に、次で判定する（最初に当たった 1 つだけで外す）:
    1. `from` が、レシピの材料の食材 ID に**ない** → 対象外（数えない）。
    2. `goals` の共通部分が空 → 対象外（数えない）。
    3. `itemId` が**すでにレシピの材料にある** → 対象外（数えない）。
    4. **`allergens` のどれかが `profile.allergens` に入っている** → **`withheld` に数える**（出さない）。
    5. **`label` か `itemId` のカタログ名が、`profile.avoid` に当たる**（`ProfileCore.checkNames(profile, [label, カタログ名])` の `conflicts` に `avoid` か `allergen` がある、または `avoid` の `ingredientId` が `itemId` と同じ）→ **`withheld` に数える**。
    6. 残ったもの → `suggestions` に追加。
  - 各 `suggestion`: `{ ruleId, from: { ingredientId, name }, label, note, goals（行の goals のうち、対象の goals と共通するもの）, itemId, allergens }`。`from.name` はカタログの表示名。**同じ `ruleId` は 1 回**（同じ材料が 2 回あっても）。順番は、表の順。**最大 `MAX_SUGGESTIONS` 件**（超えた分は、`withheld` に**数えない**。画面は、件数の上限を告げなくてよい）。
  - 例外を出さない（`recipe`・`profile`・`goals` が何であっても。変な値は「空」として扱う）。
- `describeAllergenRisk()` のような関数は作らない。**「安全」と断定する関数名・戻り値・文言を作らない**。

## 4. 安全の決まり（絶対）
1. **アレルギー・避けたい食材の条件で外したものは、黙って捨てず、`withheld` に数える**（画面が「条件に合わない提案 N 件は表示していません」と言えるように）。
2. 表にない提案を、**作らない**。AI の文字を、提案に入れない。
3. 数字（量・栄養・割合）を出さない。
4. 提案は「案」。**この関数は、提案が安全だとは言わない**。

## 5. 受け入れ基準（`tests/unit/substitute-core.test.js`、`tests/unit/substitute-static.test.js`）

**表の整合（§2 の決まりを、試験で守る）**: 上の「表の決まり」のすべて。**宣言の整合の試験は、別名の走査を実際に行う**（この試験を、表の 1 行の `allergens` から `wheat` を消す・`note` に「卵」を足す、という変異で失敗させられること）。

**関数**:
- 行ごとに、`from` を持つ最小のレシピ 1 つで、条件が空のとき、その行が提案される（12 行）。
- **アレルギーの網羅**: 8 アレルゲンのそれぞれを選んだ条件で、**どの提案にも、その ID が `allergens` に入っている行が 1 つも出ない**（全行 × 8 で総当たり）。出さなかった行は `withheld` に数える（件数が期待どおり）。
- 避けたい食材: `avoid` に「鶏肉」「とり肉」「chicken」を入れると、`sub-pork-chicken`・`sub-sausage-chicken` が出ない（`withheld` に数える）。`avoid` に「トマト」→ `sub-ketchup-tomato` が出ない。
- 目標: `goals: ['low_sodium']` → `low_sodium` を持つ行だけ。`profile.goals` が使われる順番（引数 > profile > すべて）。`GOAL_IDS` にない値は捨てる。
- `optional` の材料は対象外。`itemId` がすでにレシピにあるとき出ない（`withheld` に数えない）。同じ材料が 2 回でも、提案は 1 回。最大 6 件。順番は表の順。
- AI のレシピの形（`{ name, kind }`、`id` なし）: `name` が「醤油」「간장」「soy sauce」で、`sub-soy-sauce-low-sodium` が提案される。解けない名前は対象外。
- **入力を書き換えない**（凍結した入力を渡して、例外が出ない）。`null`・`undefined`・`5`・`'x'`・`[]`・壊れた `profile` でも、例外を出さず、`{ suggestions: [], withheld: 0 }`（または、空の条件として処理した結果）を返す。
- カタログの 10 レシピ × 8 アレルゲン × 4 つの目標で、**出た提案のどれも、選んだアレルゲンを含まない**（`allergens` との照合）。

**静的（`substitute-static.test.js`）**: `substitute/` の公開ファイルがちょうど 1 つ（`substitute-core.js`）で、どの `.html` も読み込まない。`innerHTML` `eval` `XMLHttpRequest` `sendBeacon` `WebSocket` `document` `localStorage` `sessionStorage` `indexedDB` `fetch(` `http(s)://` が無い。依存は `../pantry/pantry-core.js`・`../profile/profile-core.js`・`../src/catalog.js` だけ（`recommend/` を読み込まない）。ブラウザの UMD の枝が、`RecipeApp` に `SUBSTITUTE_RULES`・`suggestSubstitutes` を足し、**既存のキーを上書きしない**。

## 6. 既知の限界（PM が文書に残す）
- 表は 12 行だけ。カタログ（24 食材）の一部。表にない材料は、提案されない。
- 「だし」の塩分・「減塩タイプ」の塩分は、商品による。画面は「表示を確認してください」を添える（別の PR）。
- 宣言したアレルゲンは、表のとおり。**加工品の原材料や交差汚染は見ていない**。
- `profile` は `sanitizeProfile` を通す（版が違う・形が違う値は**空の条件**になる）。**呼ぶ側は、`ProfileUI.getProfile()`（すでに検査済み）を渡すこと**。検査を通らない値を直接渡すと、条件は「なし」として扱われる（この関数は、壊れた条件を「安全側に倒す」ことはしない。画面の側で、必ず検査済みの条件を渡す）。
