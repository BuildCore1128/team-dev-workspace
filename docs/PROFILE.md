# 利用者の条件（PROFILE）仕様 — F05 / R-P0-02

> 正: ShokuLink PRD v2.1・v2.2（CEO 公式開発指示書 F05）。実装（Codex）と検収（PM）が同じものを見るための仕様。文書と実装が食い違ったら、実装を直す。**この PR は純粋な関数（`profile/profile-core.js`）と試験だけ。画面・Worker への接続は、統合の後の別の PR（PM が決める）。**

## 0. 目的と範囲

**目的**: 利用者の条件（アレルギー・避けたい食材・健康目標・好みのジャンル・人数・調理時間）を、端末の中に保存でき、**あとで食事計画（F06）と AI のおすすめ（R-P0-01）が同じ値を使える**ようにする。

**入れるもの**: データの形・保存・正規化（日本語・韓国語・英語・中国語）、アレルギー・避けたい食材の**機械的な検査**（`checkRecipe`）、人数・時間の検査。

**入れないもの**: 画面（別の PR）、Worker・AI への送信（別の PR。Worker の再デプロイが要る）、医療的な助言、健康「点数」、極端な食事制限（§6）。

**守ること**: データは**端末の `localStorage` だけ**。どこにも送らない。`src/`・`pantry/` の既存の動作を変えない。

## 1. データ

保存先: キー **`recipe-app:profile:v1`**（既存の `recipe-app:v1`・`recipe-app:pantry:v1` には触らない）。

```json
{ "version": 1,
  "allergens": ["egg", "soy"],
  "avoid": [ { "name": "ほうれん草", "ingredientId": null }, { "name": "豚肉", "ingredientId": "pork" } ],
  "goals": ["more_vegetables", "low_sodium"],
  "genres": ["japanese"],
  "servings": 2,
  "maxMinutes": 20 }
```

- `allergens`: **許可された ID の配列**（§2.1）。重複なし、許可リストの順。
- `avoid`: 0〜30 件。各要素は `{ name, ingredientId }`。`name` は NFKC・前後の空白除去・連続する空白を 1 つに。1〜40 文字（コードポイント）・制御文字なし。`ingredientId` は、**入れた時点の辞書（`pantry-core.js` の `resolveName`）の結果**（調味料の ID も許す。避けたい食材は調味料でもよい）か `null`。**保存データの読み込みでは、辞書で解き直さない**（PR #15 の教訓: 辞書が増えても保存したデータを消さない）。重複キー（`i:<ingredientId>` か `n:<NFKC・小文字・空白除去の名前>`）が同じ要素は、最初の 1 つだけ。
- `goals`: 許可された ID（§2.2。`docs/AI_RECOMMEND.md` の `GOALS` と**同じ 7 つ**）の配列。重複なし。**最大 4 つ**（AI の契約と同じ）。
- `genres`: `korean` `chinese` `japanese` `western` の配列（既存の設定のジャンルと同じ ID。**この値は、既存の設定（`recipe-app:v1`）とは別に持つ**。同期は別の PR）。
- `servings`: 1〜10 の整数、または `null`（指定なし）。
- `maxMinutes`: 5〜180 の整数、または `null`（指定なし）。
- 読み込み（`sanitizeProfile`）: JSON が壊れている・版が違う・形が違う → 空の条件（`emptyProfile()`）。項目ごとに**形だけ**を検査し、不正な値は**その項目だけ**を捨てる（ほかの項目は残す）。許可リストに無い `allergens`・`goals`・`genres` の値は捨てる。**`servings`・`maxMinutes` が範囲外なら `null`**。
- `emptyProfile()` = `{ version: 1, allergens: [], avoid: [], goals: [], genres: [], servings: null, maxMinutes: null }`。

## 2. 許可リスト

### 2.1 アレルギー（`allergens`）
日本の食品表示のアレルゲン 8 品目（特定原材料）＋ 20 品目（特定原材料に準ずるもの）のうち、**この版の食材カタログ・レシピに関係する 8 つだけ**から始める（追加は別の PR）:

| ID | 表示（日本語） | 解決する食材・語（`ingredientId`／別名） |
| --- | --- | --- |
| `egg` | 卵 | `egg`（カタログ）。別名: 卵・たまご・玉子・계란・달걀・egg・eggs・鸡蛋・蛋 |
| `milk` | 乳 | `cheese`（カタログ）。別名: 牛乳・乳・ミルク・バター・チーズ・粉チーズ・とろけるチーズ・ピザ用チーズ・우유・치즈・milk・butter・cheese・牛奶・奶酪・起司 |
| `wheat` | 小麦 | `spaghetti`（カタログ）。別名: 小麦・パン・うどん・パスタ・スパゲッティ・밀・spaghetti・pasta・wheat・意大利面・小麦粉 |
| `soy` | 大豆 | `tofu`・`soy-sauce`・`miso`（カタログ）。別名: 大豆・豆腐・しょうゆ・醤油・みそ・味噌・두부・간장・된장・tofu・soy・soybean・豆腐・酱油 |
| `sesame` | ごま | `sesame-oil`（カタログ）。別名: ごま・胡麻・ゴマ・白ごま・ごま油・참깨・참기름・sesame・芝麻・香油 |
| `pork` | 豚肉 | `pork`（カタログ）。別名: 豚肉・豚・돼지고기・pork・猪肉 |
| `chicken` | 鶏肉 | `chicken`・`chicken-stock`（カタログ）。別名: 鶏肉・鶏・닭고기・chicken・鸡肉 |
| `fish` | 魚介・だし | `dashi`・`wakame`（カタログ。だしは魚由来が多いため）。別名: 魚・さかな・だし・出汁・かつお・わかめ・생선・다시・fish・dashi・鱼 |

- 表は**方針の例**。実装は、`pantry/pantry-core.js` の辞書と同じ書き方（正規化した完全一致）で、`profile-core.js` に**別の表**として持つ。表の別名は、**ほかのアレルゲンの語と衝突しない**こと（試験で全別名の一意性を確かめる）。
- **注意**: 「豚肉」「鶏肉」「魚」は食物アレルギーの特定原材料ではないが、利用者が「食べられない」条件として選べるように含める（宗教・好み・体質。医療上の診断ではない）。画面の文言（別の PR）でも、これを**アレルギー**と断定しない。
- 「だし（魚由来が多い）」のように**原材料が分からない加工品は、安全と言えない**ため、`fish` では**含む側**に倒す（疑わしきは警告）。

### 2.2 健康目標（`goals`）
`balanced` `low_sodium` `high_protein` `more_vegetables` `low_calorie` `low_sugar` `low_fat`（7 つ。`recommend/recommend-core.js` の `GOALS` と**同じ ID**。表示は同じ日本語）。`profile-core.js` は、`recommend/` に**依存しない**（別ディレクトリ。ID の一覧を自分で持ち、試験で `recommend-core.js` の `GOALS` と**同じキー**であることを確かめる）。

## 3. 正規化と検査

- `normalizeAvoidName(text)` → `{ name, ingredientId }` または `{ error }`（§4 のコード）。
- `resolveAllergen(text)`（表の別名の完全一致）→ アレルゲン ID か `null`。
- `checkRecipe(profile, recipe)`（レシピは `catalog.js` の形: `{ ingredients: [{ id?, label?, amount, kind? }] }`）→ `{ safe, conflicts }`。`conflicts` は `{ type: 'allergen' | 'avoid', key, ingredient }` の配列。**`kind` が `optional` の材料も検査する**（「なくてもOK」でも、入っていれば危険）。判定:
  - `allergen`: 材料の `id`（カタログの食材 ID）が、選ばれたアレルゲンの「解決する食材」に含まれる、**または**材料の名前（`label`）が、選ばれたアレルゲンの別名に完全一致。
  - `avoid`: 材料の `ingredientId` が `avoid` の `ingredientId` と同じ、**または** 名前が NFKC・小文字・空白除去で `avoid` の名前と同じ。
  - **`safe` は「この機械的な検査で、衝突が見つからなかった」だけ**を意味する。**交差汚染・加工品の原材料・表示の漏れは見ていない**。関数名・返り値・文言で「安全」「アレルギーフリー」と断定しない（`safe` の名前は内部のみ。画面の文言は別の PR で「条件に合わない材料は見つかりませんでした」のように書く）。
- `checkNames(profile, names)`（AI のおすすめの材料名など、**カタログにない文字列**）: 各名前を `resolveName`（pantry）と `resolveAllergen` で解き、`allergen`・`avoid` の衝突を返す。辞書に載らない名前（例: 「ほうれん草」を `avoid` に文字で持つ場合）は、**名前の完全一致**で検査する。**部分一致はしない**（「鶏がらスープ」が「鶏肉」に当たる誤検出を避ける。`chicken-stock` は `chicken` のアレルゲンに解決する表で明示的に持つ）。

## 4. 入力の検査と、エラーのコードと文言

| コード | いつ | 画面の文言（別の PR で使う。一字一句） |
| --- | --- | --- |
| `empty_name` | 避けたい食材が空・空白だけ | 避けたい食材の名前を入力してください。 |
| `name_too_long` | 41 文字以上 | 名前は 40 文字までです。 |
| `invalid_name` | 制御文字を含む | この名前は使えません。 |
| `duplicate` | 同じ重複キーがある | 「{既存の名前}」はすでに登録されています。 |
| `limit` | 31 件目 | 登録できるのは 30 件までです。 |
| `invalid_servings` | 1〜10 の整数でない | 人数は 1〜10 の整数で入力してください。 |
| `invalid_minutes` | 5〜180 の整数でない | 調理時間は 5〜180 分の整数で入力してください。 |
| `too_many_goals` | 5 つ目の目標 | 健康の目標は 4 つまで選べます。 |

検査の順番（最初に当たった 1 つだけ）: `empty_name` → `invalid_name` → `name_too_long` → `duplicate` → `limit`。

## 5. 純粋な関数（`profile/profile-core.js`。UMD。DOM・ネットワークに触らない）

すべて**入力を書き換えず**、新しい値を返す。`pantry/pantry-core.js`・`src/catalog.js` に依存してよい（ブラウザでは `window.RecipeApp`。`pantry-core.js` の書き方に合わせる。**`recommend/` には依存しない**）。

- `emptyProfile()` / `sanitizeProfile(raw)` / `loadProfile(storage)` / `saveProfile(storage, profile)`（成功で `true`）。保存は `sanitizeProfile` を通す。
- `setAllergens(profile, ids)` / `setGoals(profile, ids)`（5 つ以上は `{ ok:false, code:'too_many_goals' }`）/ `setGenres(profile, ids)` / `setServings(profile, value)` / `setMaxMinutes(profile, value)`。文字（`"2"`）も受ける。`null`・空文字は「指定なし」。いずれも `{ ok: true, profile }` または `{ ok: false, code }`。
- `addAvoid(profile, name)` / `removeAvoid(profile, index)`。
- `resolveAllergen(text)` / `checkRecipe(profile, recipe)` / `checkNames(profile, names)`。
- `ALLERGENS`（ID・表示・解決する食材・別名の表。凍結）/ `GOAL_IDS` / `PROFILE_STORAGE_KEY`。

## 6. 健康・安全（PRD §10）

医療の助言・診断・治療をしない。健康の「点数」を作らない。極端な食事制限を勧めない（目標は 7 つの**穏やかな方向**だけ。カロリーや量の数値を、この関数は出さない）。`safe` は機械的な検査の結果で、**安全の保証ではない**。

## 7. ファイル

| パス | 内容 |
| --- | --- |
| `profile/profile-core.js`（新規） | §1〜§5。 |
| `tests/unit/profile-core.test.js`（新規） | §8 の単体試験。 |
| `tests/unit/profile-static.test.js`（新規） | 静的検査（`pantry-static.test.js` の書き方）: `profile/` に公開ファイルがちょうど 1 つ、`innerHTML` `eval` `fetch(` `XMLHttpRequest` `sendBeacon` `WebSocket` `document.write` `sessionStorage` `indexedDB` が無い、`http(s)://` の URL が無い、`localStorage` を直接使わない（`getLocalStorage` 経由）、`recommend/` を読み込まない。 |

**変更禁止**: `index.html`・`src/`・`pantry/`・`recommend/`・`worker/`・`.github/`・`package.json`・既存の試験。**この PR では、ページに読み込まない**（画面の統合は別の PR）。

## 8. 受け入れ基準（PF-U01〜）

- 保存・読み込み: 壊れた JSON・版違い・形違い → 空の条件。**項目ごとの救済**（`servings` だけ範囲外 → その項目だけ `null`、ほかは残る）。許可リスト外の値は捨てる。`avoid` の重複・31 件以上。`avoid` の `ingredientId` は**辞書で解き直さない**（辞書に載る名前を `ingredientId: null` で保存したデータが、読み込み後も残る）。再保存で内容が変わらない。
- 実例（**全件を試験に入れる**）: §2.1 の表のすべての別名が、そのアレルゲンに解決する。別名の一意性（どの別名も 1 つのアレルゲンにだけ解決）。日本語・韓国語・英語・中国語のそれぞれに、少なくとも 1 つ。
- `checkRecipe`: カタログの 10 レシピすべてで、アレルゲンごとの結果を、**次の手で確かめた期待値の表**（PM が各レシピの材料を読んで作った。実装の出力から作らない）と**完全に一致**させる。表にないアレルゲン（`egg` `milk` `wheat` `soy` `sesame` `pork` `chicken` `fish` のうち空欄）は、衝突**なし**。

| レシピ | 衝突するアレルゲン（根拠の材料） |
| --- | --- |
| `kr-pork-kimchi` | `pork`（豚肉）・`soy`（しょうゆ）・`sesame`（白ごま ← optional） |
| `kr-kimchi-chahan` | `egg`（卵）・`soy`（しょうゆ）・`sesame`（ごま油・白ごま ← optional） |
| `kr-egg-soup` | `egg`（卵）・`chicken`（鶏がらスープの素）・`sesame`（ごま油） |
| `cn-onion-egg-chahan` | `egg` |
| `cn-tomato-egg` | `egg` |
| `jp-oyakodon` | `chicken`（鶏肉）・`egg`（卵）・`soy`（しょうゆ） |
| `jp-tamagoyaki` | `egg` |
| `jp-tofu-miso-soup` | `soy`（豆腐・みそ）・`fish`（だし・わかめ） |
| `west-napolitan` | `wheat`（スパゲッティ）・`milk`（粉チーズ ← optional） |
| `west-cheese-omelet` | `egg`（卵）・`milk`（チーズ） |

- **この表が示すとおり、`optional` の材料（白ごま・粉チーズ）も衝突として数える**（試験で、`optional` を検査から外すと `kr-pork-kimchi` の `sesame` と `west-napolitan` の `milk` が消えて失敗することを確かめる）。
- **既知の限界（試験に明記し、`deviations` に書く）**: `west-napolitan` の**ソーセージ**（ウインナー）は、この版の表では、どのアレルゲンにも解決しない（原材料が製品ごとに違う。豚肉・小麦・大豆を含むことが多いが、**表は推測で決めない**）。`ketchup`・`mirin` も同様。**これは「安全」を意味しない**（画面の文言は別の PR で、「加工品の原材料は、パッケージで確認してください」を必ず添える）。
- `checkNames`: 完全一致のみ。「鶏がらスープ」が `chicken` アレルゲンで衝突する（表で明示）、「鶏」は当たる、「鶏肉団子」は**当たらない**（部分一致をしない。既知の限界）。
- 入力の検査: §4 の全コードと文言・検査の順番・40/41 文字・コードポイント単位・`servings` の 0/1/10/11/`"2"`/`2.5`/`NaN`/`null`、`maxMinutes` の 4/5/180/181。
- 入力を書き換えない（凍結した入力で例外が出ない）。
- 防御ごとの**変異検査**: アレルゲンの照合を外す・`optional` を検査から外す・`avoid` の重複検査を外す・保存時の `sanitize` を外す・`goals` の 4 つ制限を外す → それぞれ、足した試験が失敗する。

## 9. 既知の限界（PM が文書に残す）

- アレルゲンは 8 つだけ（カタログに関係するもの）。残りの特定原材料（えび・かに・そば・落花生・くるみ）は、カタログにないため、別の PR で足す。
- 名前の照合は**完全一致**。「鶏肉団子」「豚骨」のような複合語は見ない（誤検出を避けるため）。**AI のおすすめの材料名の検査（`checkNames`）は、Worker 側の検査（`docs/AI_RECOMMEND.md` の S5）とは別物**で、この PR は Worker を変えない。
- 交差汚染・加工品の原材料は見ていない。「安全」とは言わない。

## 10. 実装の状態と検証の記録（2027-01-02）

| 項目 | 状態 |
| --- | --- |
| F05 条件の保存（アレルギー・避けたい食材・目標・ジャンル・人数・時間）と端末内の保持 | DONE（純粋な関数。**画面は未実装**） |
| アレルギーの機械的な検査（カタログ 10 レシピ × 8 アレルゲン） | DONE（PM が手で確かめた期待値の表と完全に一致） |
| AI のおすすめへの反映（`profile` を `/api/recommend` に渡す） | TODO（別の PR。Worker の再デプロイが要る） |
| 画面（設定・条件の入力） | TODO（統合ブランチで実装） |

**検証（PM が Codex のサンドボックスの外で実行）**: `npm test` 380/380（profile 29 件を含む）。PM の探り 30 項目、PM の変異 5 種（ID 照合・重複・ID 形・人数の範囲）をすべて検出。Codex 報告: 変異 20 種すべて検出。

**PM の探りで分かった、利用者に必ず見せるべき限界（画面の PR の必須条件）**: `checkNames`（AI の材料名など、カタログにない文字列）は**完全一致**のため、次のような**一般的な言い換え・複合語を検出できない**。例: 卵黄・ゆで卵・パン粉・小麦（ラーメン・中華麺・flour・bread）・納豆・豆乳・すりごま・ベーコン・ハム・鮭・さば・ツナ・かつお節・煮干し・クリーム・ヨーグルト・パルメザンチーズ・`huevo`・`œuf`。**したがって、画面は「条件に合わない材料は見つかりませんでした」とだけ書き、「安全」「アレルギーフリー」と書かない。必ず「加工品や言い換えは見つけられないことがあります。原材料の表示を確認してください」を添える。** 辞書の拡張（複合語・語根の一致）は、誤検出との兼ね合いで、別の PR で設計する（部分一致は「鶏がらスープ」→「鶏肉」のような誤検出を生む）。

**既知の限界**: 8 アレルゲンだけ（えび・かに・そば・落花生・くるみ・いくら・牛肉・りんご等は未対応）。ソーセージ・ケチャップ・みりんは、アレルゲンに割り当てていない（原材料が製品ごとに違う）。`safe` は機械的な検査の結果で、安全の保証ではない。
