# 引き継ぎ書（HANDOVER v2）— 会社の PC から、個人の PC の Claude + Codex へ

作成: 2027-01-02（JST）／ PM: Claude ／ 基準のコミット: **`integration/p7` の `810c642`**（この文書を載せたブランチは §8）

> **この文書に書いてよいもの・書かないもの**: 手順、決定、事実、未確認の点。**鍵・トークン・パスワード・個人の PC のパス・メールアドレスは書かない。** このリポジトリは **公開（PUBLIC）** である（CEO の文面には「プライベート」とあったが、実際は公開。§11 の CEO 判断事項）。変数は **名前だけ** を書く。
>
> **読む順番**: ① この文書 → ② `docs/DEVELOPMENT_STATUS.md`（要件ごとの状態と、実測の数字）→ ③ `docs/DEVELOPMENT_BACKLOG.md`（残りの作業）→ ④ 触る機能の仕様書（`docs/*.md`）→ ⑤ 古い経緯が要るとき `docs/PROGRESS.md`・ルートの `HANDOVER.md`（2027-01-01 時点）。

**書いてあることの区別（全体を通して）**: **実装済み**（コードがある）／**試験済み**（自動試験が成功。手元の Worker・偽の Gemini を含む）／**実 API 確認済み**（本物の Gemini を、手元の Worker か直接の呼び出しで確認）／**運用配備済み**（公開サイトか本番の Worker で、今、動いている）。この 4 つは別物で、混ぜて書かない。

---

## 1. プロジェクトの目的と、製品の方向

- **作るもの**: **ShokuLink**（画面の名前「冷蔵庫にあるもので、何作る？」）。家にある食材・調味料から、今日作れる料理を探し、AI がレシピを提案する **日本語を基本とする多言語（日・英・韓・中）のモバイル Web アプリ**。
- **MVP の範囲（PRD v2.1、CEO 承認）**: AI による献立の推薦とレシピの生成／多言語／レシート・冷蔵庫の写真からの食材認識／食材の管理／1 日・7 日の食事計画と量の検証／栄養の推定／健康的な代替食材／買い物リスト／AI 提供元を差し替えられる構造／モバイル Web。
- **MVP のあと（CEO が別に指示するまで作らない）**: ログイン・会員登録、価格比較・最安値（PRD v2.2 の P2・P3。価格の欄も作らない）、デザインの全面刷新、アプリストア公開、PWA、決済、クラウド同期。
- **守る方針**: 医療ではない。「安全」「アレルギーフリー」と断定しない。栄養の数値は推定と明記し、AI の推測を栄養の数値として確定しない。量を推測しない（不明は「未確定」）。写真を保存しない。

## 2. 最新の PRD と、その置き場所

| 文書 | 状態 | 置き場所 |
| --- | --- | --- |
| **ShokuLink MVP PRD v2.1**（23 枚の PPTX） | **正式採用**（CEO、2027-01-01）。それ以前の個別の指示より優先 | 原本は **リポジトリに入れていない**（CEO の管理。Downloads にあった `ShokuLink_Health_MVP_PRD_v2.1.pptx`、69,709 バイト、SHA-256 `BE479A9569426D4F79F86F880F164B6F3BC616EDFE686C47E754177D2EEBA0B2`）。要件は `docs/PRODUCT_REQUIREMENTS.md` に、`R-…` の ID つきで文書化済み |
| **ShokuLink PRD v2.2**（6 ページの PDF） | v2.1 を置き換えない。**P2（食材の費用）・P3（最安値）は MVP のあと。今は作らない** | 原本は **リポジトリに入れていない**（`ShokuLink_PRD_v2.2_KR.pdf`、442,742 バイト、SHA-256 `96FF6CA32D7CB282BCC44659492F409187AFC15485D3EF9A5C8E3B06F860AE57`）。個人 PC には、CEO から原本をもらって照合する。各機能の仕様書の冒頭に、v2.2 で決めた禁止事項（価格の欄・関数・文言を作らない）が書いてある |
| CEO の「公式開発指示書」F01〜F12 | 有効（PRD v2.1 に従属） | 各機能の仕様書（`docs/PANTRY.md` = F04、`PROFILE.md` = F05、`PLAN.md` = F06、`AI_VISION.md` = F08・F09、`NUTRITION.md` = F10、`SUBSTITUTE.md` = F11 ほか） |
| 範囲・バックログ・受け入れ基準 | 有効 | `docs/MVP_SCOPE.md`、`docs/DEVELOPMENT_BACKLOG.md`、`docs/ACCEPTANCE_CRITERIA.md` |

**Codex の使用量の上限について**: MVP の範囲内では、Codex の呼び出し回数・トークンに上限を設けない（CEO の常設の承認、2027-01-01）。ただし **実際の契約・アカウントの上限には従う**。この PC の Codex は週ごとに枠が戻り、**次の更新は 2027-01-04**（CEO の連絡）。

## 3. 技術スタックとディレクトリ構成

| 層 | 内容 |
| --- | --- |
| 画面 | 静的な HTML / CSS / JavaScript（**ビルドなし・依存ライブラリなし**）。`<script defer>` の古典スクリプトで、各ファイルは UMD（`module.exports` と `window.RecipeApp` の両対応）。データは端末の `localStorage`（キー: `recipe-app:v1`、`:pantry:v1`、`:profile:v1`、`:plan:v1`、`:shopping:v1`、`:lang:v1`）。CSP は `<meta>`（`connect-src` は Worker の 1 か所だけ） |
| 公開 | **GitHub Pages**（`.github/workflows/pages.yml`。`main` からだけ。公開するファイルの一覧を、ワークフローが期待する 49 ファイルと突き合わせる） |
| API の中継 | **Cloudflare Worker** `shokulink-api`（無料プラン。`worker/`。Durable Object `USAGE_LIMITER` で利用回数を制限） |
| AI | **Gemini**（`gemini-3.5-flash-lite`、**無料枠**）。鍵は Worker の Secret `GEMINI_API_KEY` にだけある。提供元はアダプタ（`worker/src/providers/`）の後ろ |
| 試験 | Node 組み込みの `node --test`（単体）、Chrome/Edge を CDP で動かす画面テスト（`tests/e2e/`）、`workerd` で動かす Worker の実機検査（`scripts/worker-e2e.mjs`）、番人 `scripts/guard.mjs` + 一括 `scripts/verify-all.mjs` |
| 開発の運用 | `pm-tools/`（自律開発ハーネス、PM のツール、運用の記録 `pm-tools/ops/`）。CI は `.github/workflows/ci.yml`（**`main` への PR と push、手動実行でだけ動く。統合ブランチには CI が走らない**） |
| バージョン | Node v24.18.0（要件 `>=22.9`）、git 2.55、gh 2.102、codex-cli 0.180.0、wrangler は `scripts/worker-tool.mjs` で `4.176.0` に固定 |

```text
index.html / chat.html / styles.css     検索ページ（AI おすすめ + 従来の検索）と、AI チャットの別ページ
src/            従来の検索・カタログ（catalog.js = 料理 10 品・食材 24 品・ジャンル 4）・保存・app.js（画面の配線）
recommend/      検索ページの AI おすすめ（画面）      chat/      AI チャット（画面）
pantry/         食材管理（F04）                      photo/     写真から食材を読み取る（画面）
profile/        条件（アレルギー・避けたい食材・目標）  plan/      食事計画・買い足し・日ごとの栄養
shopping/       買い物リストの保存・編集              detail/    料理の詳細の「栄養の目安」「材料のくふう」
substitute/     代替食材の表と関数（画面なし）        nutrition/ 栄養の推定（食品成分表のデータと計算）
i18n/           画面の言語の切り替え（核 + 辞書 m-*.js）
worker/         Cloudflare Worker（src/recommend, src/vision, src/providers, wrangler.jsonc）
tests/          unit/・e2e/・fixtures/・helpers/      scripts/   serve・setup・guard・verify-all・worker-e2e・worker-tool
pm-tools/       harness/（自律開発）・tools/（検収の道具）・ops/（Codex の台帳 codex-calls.jsonl、briefs/）
docs/           仕様・状態・バックログ・この文書      .github/   ci.yml・pages.yml・PR の雛形
```

## 4. P0・P1 の機能の完成度（実装済み／試験済み／実 API／運用配備済みを別に）

**凡例**: ○ あり／△ 一部／× なし。「運用配備済み」は、**公開サイトと本番の Worker で、今、利用者が使えるか**。

**運用配備済みの現実**: GitHub Pages は `main`（`5e93bfb`）だけを公開している。`main` にあるのは **AI チャット（`chat.html`）と従来の検索だけ**。本番の Worker は **古い**（`/api/chat` と `/api/health` だけ。`/api/recommend`・`/api/vision` は無い）。**したがって、下の表の「運用配備済み」は、AI チャットと従来の検索を除いて、すべて ×。**

| 機能（要件 ID） | 実装済み | 試験済み | 実 API 確認済み | 運用配備済み | 主な限界 |
| --- | --- | --- | --- | --- | --- |
| 従来の検索・買い足し提案（既存） | ○ | ○ | — | ○（`main`） | 別名は日本語だけ |
| AI チャット（`chat.html`） | ○ | ○ | ○（本番の Worker + 本物の Gemini、2027-01-01） | ○ | アダプタ未移行（§6）。トークンの集計なし |
| AI おすすめ（R-P0-01・R-P0-03・R-P0-09。PR #14） | ○ | ○ | ○（手元の Worker + 本物の Gemini。22 件 + ブラウザ 8 記録） | × | **条件（アレルギー・目標・人数）を AI に送っていない**。画面側で、応答に対して絞り込むだけ。AI のレシピは材料が文字で、食材 ID がない（栄養・代替に使えない） |
| 食材管理（R-P0-04・R-P0-08。PR #15） | ○ | ○ | — | × | 賞味期限・鮮度は作らない（PRD F09） |
| 写真の認識（レシート・冷蔵庫）（R-P1-01〜03。G1 Worker + G2 画面） | ○ | ○ | △（**合成の画像だけ**で、手元の Worker + 本物の Gemini。**本物のレシート・冷蔵庫の写真は未検証**） | × | 本番の Worker に `/api/vision` が無い。写真が Google に送られる旨の文言は CEO の確認待ち（BL-11） |
| 利用者の条件（アレルギー・避けたい食材・目標・人数・時間）（R-P0-02・R-SEC-04。F05） | ○ | ○ | — | × | 特定原材料 9 品目 + 5 つ（豚・鶏・魚・大豆・ごま）を選べる（14 項目）。**準ずるもの（アーモンド・いか・牛肉など）は未追加**（出典つきの確定リストが要る）。一致は、正規化したあとの完全一致（複合語は拾わない。画面に明記） |
| 食事計画・量の検証・買い足し（R-P0-05・R-P0-06。F06・F12） | ○ | ○ | — | × | 固定カタログの料理 10 品が対象。AI のレシピを計画に入れる機能は未実装 |
| 買い物リストの保存・編集（R-P1-06。S1） | ○ | ○ | — | × | 100 件まで。計画の「買う」行だけを取り込む（「確認」行は入れない） |
| 栄養の推定（R-P1-04・R-ARC-04。F10） | ○ | ○ | — | × | 食品成分表（八訂）の **13 食材** + USDA の 1 個の重さ 3 つだけ。調味料・油は未対応。不明は 0 でなく「未確定」 |
| 詳細画面の栄養と材料のくふう（R-P1-04・R-P1-05） | ○ | ○ | — | × | 固定カタログの料理だけ |
| 日ごとの栄養の目安（計画画面） | ○ | ○ | — | × | 数えなかった料理・材料は名前つきで告げる |
| 健康的な代替食材（R-P1-05。F11） | ○ | ○ | — | × | PM 固定の 12 行の表。数字は入れない |
| 画面の言語の切り替え（R-LNG-01。BL-04） | △ | ○ | — | × | **土台 + `index.html`・`chat.html` の静的な文言 + `src/app.js` の文言だけ**（§5 の末尾）。ほかの画面は日本語のまま。辞書 4 言語は下訳で、**ネイティブの確認が要る** |
| 日本語の表記統一（J1） | ○ | ○ | — | × | 規則 `docs/JA_COPY.md`。対象は画面の文言 32 ファイル |
| AI 提供元のアダプタ（R-ARC-01） | △ | ○ | ○ | × | 推薦・写真は `createProvider` 経由。**チャットは旧 `askGemini` のまま** |
| 費用・呼び出しの記録と月の予算（R-ARC-03） | △ | ○ | — | × | 回数の制限はある（稼働中）。トークンの常設集計と月の予算は未実装（予算の数字は CEO） |

**MVP の完成度の算定**（`docs/DEVELOPMENT_STATUS.md` §3 の式: DONE = 1、PARTIAL = 0.5、TODO = 0。機能要件 16 個 = P0 の 10 + P1 の 6。R-LNG-01 を P0 に数える）→ **実装・試験ベース（`integration/p7`）= 11.5 / 16 ≒ 72%**、**運用配備ベース（本番で、今、使えるもの）= 3.0 / 16 ≒ 19%**（`main` と同じ値。今回の作業は、何も配備していない）。実 API で確かめ終えているのは、そのうち AI チャットと、手元の Worker での AI おすすめだけ。内訳と根拠は `docs/DEVELOPMENT_STATUS.md` §3。**「72%」は着手と実装の大きさの目安で、品質の合格率でも、公開できる度合いでもない。**

## 5. 実 API での確認の状態（模擬と実物を分ける）

| 確認 | 状態 | 事実 |
| --- | --- | --- |
| 本番の Worker + 本物の Gemini（チャット） | **済み**（2027-01-01） | 答えが返る。鍵は Secret だけ |
| 手元の Worker（`wrangler dev`）+ 本物の Gemini（`/api/recommend`） | **済み**（2027-01-02） | 22 件（韓・日・英・中・混在・誤字・数量・時間・人数・アレルギー・誘導・注入）。上流の失敗 1 件（503）、S6 の誤検出 1 件（B3 で修正）。ブラウザ + 手元の Worker で 8 記録、失敗 0 |
| 手元の Worker + 本物の Gemini（`/api/vision`） | **合成の画像だけ** | **本物のレシート・冷蔵庫の写真は、まだ 1 枚も試していない**。実写真での検証は、個人 PC で CEO の写真を使って行う（個人情報に注意: レシートの氏名・カード番号を写さない） |
| 本番の Worker の `/api/recommend`・`/api/vision` | **未確認（本番に無い）** | CEO が Worker を再デプロイするまで、本番では使えない（画面は従来の検索に切り替わる。壊れはしない） |
| スマートフォン実機・Safari・Firefox・Windows の日本語入力での実操作 | **未確認** | 自動試験は Edge/Chrome のみ |
| macOS・Linux の実機での `start.sh` | **未確認** | CI（3 OS）は `main` の範囲で成功済み |
| 統合ブランチ（`integration/p7`）の CI | **走っていない** | CI のトリガーは `main` への PR/push だけ。手元の `verify-all` は 15/15 成功（§9） |

**i18n の実態（誤解しやすい）**: 画面の言語を切り替えると、`index.html`・`chat.html` の静的な文言と `src/app.js` が作る文言（検索結果・買い足し提案など）は 4 言語に変わる。**`recommend/`・`chat/`・`pantry/`・`photo/`・`profile/`・`plan/`・`shopping/`・`detail/` の JS が出す文言は、まだ辞書を使っておらず日本語のまま**（これらのディレクトリの `tr()`/`I18n` の使用は 0）。辞書の `i18n/m-data.js`（カタログ・アレルゲン・目標・単位の 174 キー × 4 言語）は、**画面がまだ呼んでいない**（`I18n.label/recipe` を使う製品コードは 0）。`m-ai.js`・`m-pantry.js`・`m-plan.js`・`m-health.js` は空。`docs/I18N.md` §8 の段階（I2・I3・I4 の接続・I5）が残り。

## 6. 残りの作業と、おすすめの優先順位

詳細な一覧・依存・見積もりは `docs/DEVELOPMENT_BACKLOG.md`。**GitHub の Issue に、作業ごとに登録した**（下の「Issue の一覧」）。

| 順 | 作業 | 要件 | 依存 | Codex の目安（推定） |
| --- | --- | --- | --- | --- |
| 1 | **CEO: 本番 Worker の再デプロイ → PR #14 のマージ**（先に Worker） | 全体 | CEO | — |
| 2 | **i18n の残り**: I2（`recommend/`・`chat/`・`photo/` + Worker のエラーコード `error.<code>` の対応）／I3（`profile/`・`plan/`・`shopping/`・`pantry/`・`detail/`）／I4 の接続（`I18n.label/recipe` を画面で使う）／I5（`i18n.e2e.mjs` の残りのシナリオ S2・S4〜S6 と、辞書の網羅・使用の試験）。**I2 と I3 は別ファイルで並行できる。辞書 `m-*.js` は担当ごとに別ファイル** | R-LNG-01 | I1 ✔ | 4〜6 回 |
| 3 | **条件の AI への送信**（アレルギー・目標・人数を `/api/recommend` に送り、Worker も検査する）。Worker の再デプロイが要る | R-P0-02・R-SEC-04 | #1 | 2 回（`xhigh`） |
| 4 | **AI のレシピ ↔ 食材 ID の対応**（栄養・代替・計画・買い物リストで AI のレシピを使えるように） | R-P0-05・R-P1-04 | 3 | 2〜3 回（`ultra`） |
| 5 | **チャットのアダプタ移行 + トークンの記録**（BL-05）。月の予算（BL-06）は CEO が数字を決める | R-ARC-01・03 | — | 1〜2 回 |
| 6 | **実写真での認識の検証**（レシート・冷蔵庫）と、画像の文言（BL-11）。CEO の写真・確認が要る | R-P1-01〜03 | #1 | PM の作業 |
| 7 | 準ずるもの（アーモンド・いか・牛肉ほか）のアレルゲン追加（**出典つきの確定リストが要る**） | R-SEC-04 | — | 1 回 |
| 8 | 受け入れの仕組み（BL-18）・公開の安全（BL-19。濫用対策・EEA の扱い・公開範囲は CEO の決定） | — | — | 1〜2 回 |
| 9 | ネイティブによる 4 言語の翻訳の確認（特にアレルゲン名と 75℃ の加熱の手順。確認の要る鍵: `data.allergen.fish`、`data.goal.low_sugar`、`data.item.chicken-stock`、`data.recipe.jp-oyakodon.ing.8.label`、`data.recipe.west-napolitan.name`、`…ing.7.label`、`data.unit.本`、`data.unit.パック`） | R-LNG-01 | — | 人の作業 |

**Issue の一覧**（2027-01-02 に作成。担当のラベル: `owner:company-env` = 会社の環境、`owner:personal-env` = 個人の環境、`owner:unassigned` = 未割り当て。`needs-ceo` = CEO の判断・操作が要る）。**着手する環境は、Issue に担当・開始日時・作業ブランチ・基準のコミットをコメントし、ラベルを付け替えてから始める。** 個人の環境の担当は、**まだ誰も決めていない**（作っていない。CEO が個人の環境で着手するときに、付ける）。

| # | 作業 | 担当（作成時） | 並行 | 依存 |
| --- | --- | --- | --- | --- |
| #17 | 統合ブランチ `integration/p7` の担当者（常に 1 人） | `owner:company-env`（CEO が指名を替えるまで） | — | — |
| #18 | CEO: 本番 Worker の再デプロイ、PR #14/#15 のマージの順番、鍵の入れ替え、公開範囲 | CEO | — | — |
| #19 | i18n I2: AI 画面（recommend・chat・photo）と Worker のエラー | 未割り当て | #20 と並行できる | I1（済み） |
| #20 | i18n I3: profile・plan・shopping・pantry・detail | 未割り当て | #19 と並行できる | I1（済み） |
| #21 | i18n 接続: 辞書 `m-data.js` を画面で使う | 未割り当て | #19・#20 のあと | #19・#20 |
| #22 | i18n I5: e2e の残りと、辞書の網羅・使用の試験 | 未割り当て | #19・#20・#21 のあと | #19・#20・#21 |
| #23 | 翻訳のネイティブ確認 | CEO が手配 | 並行できる | — |
| #24 | 条件の AI 送信（+ Worker の検査） | 未割り当て | #26 と**順番に** | Worker の再デプロイ（#18） |
| #25 | AI のレシピ ↔ 食材 ID の対応（BL-08） | 未割り当て | — | #24 のあと |
| #26 | チャットのアダプタ移行 + トークンの記録（BL-05） | 未割り当て | #24 と**順番に** | — |
| #27 | 準ずるアレルゲン | 未割り当て（出典の確認が先） | 並行できる | CEO の確認 |
| #28 | 実写真での認識の検証と、画像機能の文言 | 未割り当て（CEO の材料が要る） | 並行できる | Worker の再デプロイ（#18） |
| #29 | 受け入れの仕組み（BL-18） | 未割り当て | 並行できる | — |
| #30 | 公開の安全（BL-19） | CEO の決定が先 | 並行できる | — |

**会社の環境（2027-01-04 に Codex の枠が戻る）と個人の環境で、同時に着手できる組**: #19 と #20（別ファイル）、#29（`scripts/`・`tests/`）、#27（調査）。**同時に着手してはいけない組**: #24 と #26（`worker/src/` が重なる）、#21 と #19・#20。

**残り時間の見積もり（推定。実績から）**: Codex の 1 回は、実効トークン 約 2〜17 万、実行 1〜9 分。残りは Codex 約 15〜22 回、PM の作業 約 25〜40 時間。**並行を使えば、実時間でおよそ 1.5〜2.5 週間**（CEO の承認待ち・Worker の再デプロイ・本物の写真の検証を除く）。過去の実績: 2027-01-02 の S1・J1・T1・I1・I1b・I4・I1c の 7 呼び出しで、実効トークン 約 65 万。

## 7. ブランチ・PR の一覧（実物。2027-01-02 に `git ls-remote` 相当で確認）

**基準: `main` = `5e93bfb`**（PR #11・#12・#13 を、CEO がマージ済み）。**PR #10〜#13 は MERGED**。**PR #14・#15 は OPEN**（CEO のマージ待ち）。

| ブランチ | 先頭 | 内容 | PR |
| --- | --- | --- | --- |
| `feature/ai-recommend-v1` | `12d2c7f` | 検索ページの AI おすすめ（Worker `/api/recommend` + 画面） | **#14 OPEN** |
| `feature/pantry-v1` | `58d26d7` | 食材管理（F04） | **#15 OPEN**（#14 と 4 ファイルで衝突。2 番目をリベース） |
| `integration/p0` | `896e1db` | #14 + #15 の統合（8 ファイルの衝突を解消） | — |
| `feature/vision-worker-v1` / `feature/vision-ui-v1` | `6541e82` / `6415928` | 写真の認識（Worker G1 / 画面 G2） | — → `integration/p1` `ec14de2` |
| `feature/profile-v1` / `feature/plan-v1` | `12ae7f0` / `9ba4498` | 条件の核 F05 / 食事計画の核 F06 | — → `integration/p2` `a34a1ec` |
| `feature/profile-ui-v1` / `feature/substitute-v1` | `de78959` / `088e02c` | 条件の画面 / 代替の表 | — → `integration/p3` `e585a64` |
| `feature/plan-ui-v1` / `chore/test-guard-v1` / `feature/nutrition-v1` | `1800f87` / `16b365f` / `082fa32` | 計画の画面 / 試験の番人 / 栄養の核 | — → `integration/p4` `e0acfc4` |
| `feature/detail-health-v1` / `feature/allergen-ext-v1` / `fix/p5-allergen-count` / `feature/plan-nutrition-v1` | `77d3de7` / `be8e0bb` / `8575fec` / `9aa9f12` | 詳細の栄養とくふう / 9 品目 / 件数の試験の修正 / 日ごとの栄養 | — → `integration/p5` `ead6ac6` |
| `feature/shopping-list-v1` | `9313fb3` | 買い物リスト（S1） | — → `integration/p6` `6039865` |
| `feature/ja-copy-v1` / `chore/guard-process-ci-v1` | `d328dac` / `24ed9d6` | 日本語の表記統一（J1）/ スキップ 6 件の実行（T1） | — （p6 の作業ツリーの上で統合。**p7 に入っている**） |
| `feature/i18n-base-v1` / `…-base-v1b` / `feature/i18n-data-v1` / `fix/i18n-unit-key-v1` | `266f832` / `e84796c` / `1d6d018` / `9603e1a` | i18n の土台 / chat.e2e の期待 / 辞書 / 辞書キーの形の試験 | — |
| **`integration/p7`** | **`810c642`** | **上のすべて（`main` より 61 コミット、166 ファイル、+21,187/−155 行）** | — |
| `chore/handover-v2` | §8 を見る（先頭の SHA は PR #16 に書いてある） | この引き継ぎの文書。`integration/p7` + 文書だけ | **#16 OPEN**（base = `integration/p7`。CEO のマージ待ち） |
| `develop` | `e73fb4d` | 古い。使わない | — |

**`integration/p6` について**: リモートの `integration/p6`（`6039865`）は S1 までで、**J1・T1 を含まない**。`integration/p7` は、J1・T1・I1・I1b・I4・I1c を含む。**p6 は統合の先頭ではない**（force push は禁止。p6 は放置してよい。p7 だけを使う）。

**PR #14・#15 の現状**: どちらも CI は成功、`main` に対してマージ可能。ただし **`integration/p7` は #14・#15 の内容をすべて含む**ので、CEO がマージの順番を決める（下の §11 の選択肢）。

## 8. 次の開発者が使う基準

- **製品のコードの基準**: ブランチ `integration/p7`、コミット **`810c642ed76912f1bef9ebbdc55d45b834948857`**（`810c642`）。
- **個人の PC でチェックアウトするブランチ**: **`chore/handover-v2`**（= `integration/p7` + この引き継ぎの文書だけの 1 コミット以上。**この文書は `integration/p7` には入っていない**ので、`integration/p7` をチェックアウトしても、この文書は見えない）。`chore/handover-v2` の先頭のコミットの SHA は、**文書の中には書けない**（自分自身の SHA を、自分の中に書けないため）。**PR #16 の先頭のコミットと、CEO への最終報告に書いてある**。
- **製品のコードが `810c642` から変わっていないことの確認**: `git diff --name-only 810c642..origin/chore/handover-v2` が、`docs/`・`README.md`・`HANDOVER.md`・`pm-tools/ops/briefs/2027-01-02/` だけであること。
- **引き継ぎの PR**: **PR #16**（base = `integration/p7`、head = `chore/handover-v2`。**CEO のマージ待ち。自分でマージしない**）。マージされると、`integration/p7` がこの文書を含むようになる。
- 新しい作業は、**`origin/chore/handover-v2`（PR #16 がマージされたあとは `origin/integration/p7`）から、作業ごとに新しいブランチ**（例 `feature/i18n-ai-v1`）と**専用の作業ツリー**を作る。**同じブランチを、会社の環境と個人の環境の両方で直さない。**

## 9. インストール・実行・試験のコマンド（Windows PowerShell / Git Bash）

```powershell
git clone https://github.com/BuildCore1128/team-dev-workspace.git
cd team-dev-workspace
git fetch --all --prune
git switch --detach origin/chore/handover-v2       # 引き継ぎの文書を含むブランチ。作業用は: git switch -c <新しいブランチ> origin/chore/handover-v2
git merge-base --is-ancestor 810c642ed76912f1bef9ebbdc55d45b834948857 HEAD && echo "基準の 810c642 を含む"
git diff --name-only 810c642..HEAD                  # docs/ README.md HANDOVER.md pm-tools/ops/briefs/2027-01-02/ だけであること（製品のコードが同じ）
npm run setup          # 環境の確認だけ（何もインストールしない）
npm test               # 単体。期待: 834 件（828 成功・0 失敗・6 スキップ）。スキップ 6 件は、下の npm run test:guard-process が実行する
npm run test:guard-process   # 番人の子プロセスの試験 6 件（GUARD_PROCESS_TESTS=1 を内部で付ける）。期待: 6/6 成功、スキップ 0
npm run e2e            # 画面（検索。期待 52）。Chrome か Edge が要る（見つからなければ E2E_BROWSER にパスを指定）
node scripts/verify-all.mjs          # 一括（15 の試験を、時間切れ・無出力の監視つきで順に実行。終了コードとログを保存）
node scripts/verify-all.mjs --list   # 一覧だけ
node scripts/verify-all.mjs --only test,e2e:i18n     # 一部だけ
npm start              # http://127.0.0.1:8080/ で開発サーバー（止めるのは Ctrl+C）
```

**`verify-all` の期待（製品のコードは `810c642` と同じ。`integration/p7` の `810c642` で、2027-01-02 に会社の PC の Windows 11 + Node 24 + Edge で、サンドボックスの外で実行し、15/15 が終了コード 0）**: `test` 834（828 成功・0 失敗・6 スキップ）／`test:guard-process` 6/6／`e2e` 52／`e2e:chat` 12／`e2e:recommend` 38／`e2e:pantry` 16／`e2e:photo` 32／`e2e:profile` 11／`e2e:plan` 17／`e2e:detail` 8／`e2e:shopping` 8／`e2e:i18n` 3／`worker:check` 成功／`worker:e2e` 36/36（約 170 秒）／`harness:test` 67（66 成功・1 スキップ = POSIX 専用の `killTree`）。全体で約 10 分。**結果は、各試験の終了コードと `.tmp/guard/*.log` の全文で確かめる。`| tail` で切らない。時間切れ・失敗を成功とみなさない。**

**番人の規則**: 終了コード 0 = 成功、子プロセスの終了コード、**124 = 全体の時間切れ**、**125 = 無出力の時間切れ**。ログは `.tmp/guard/<試験名>.log` と `.result.json`（`:` は `%3A`）。

**スキップ 6 件の理由**（T1 で解決）: `tests/unit/guard-process.test.mjs` は、環境変数 `GUARD_PROCESS_TESTS=1` がないとスキップする。子プロセスを起こすため、Codex のサンドボックス内では動かない。**`npm run test:guard-process` がそれを付けて実行する**（`ci.yml` と `verify-all` に配線済み）。そのほかのスキップ: `serve.test.js` の Windows の 8.3 短縮パス（プラットフォーム条件。サンドボックスの外では成功）、ハーネスの `killTree`（POSIX 専用）。

**Codex のサンドボックスの制約**: Codex のサンドボックスは、ブラウザ・子プロセスを起動できない（`EPERM`）。Codex には `npm test -- --test-isolation=none` までを任せ、**`e2e`・`worker:e2e` は、PM（Claude）がサンドボックスの外で `node scripts/verify-all.mjs` を実行する**。**Codex が書いている作業ツリーでは、同時に試験を動かさない。**

**Codex の呼び出し（手動の手順）**: `pm-tools/README.md` §4。1 回の呼び出しで、作業ツリー（`git worktree add`）・指示書・`codex exec -C <作業ツリー> -m gpt-6.2-sol --effort <強度> --no-subagents -s workspace-write -c 'approval_policy="never"' --ephemeral --json --output-schema docs/prompts/report.schema.json -o <出力> - < <指示書>`。実行の前に、基準のコミットと「作業ツリーが空」を確認する。実行のあと、**Codex の報告を信じず**、差分と試験の結果で検収する。台帳は `pm-tools/ops/records/codex-calls.jsonl`（1 行 1 呼び出し、51 行、`call` の重複 0）。過去の指示書は `pm-tools/ops/briefs/`（C1〜H4）と、`pm-tools/ops/briefs/2027-01-02/`（B1〜X1 ほか、会社の PC にあったもの。**見本に使う**）。**CEO の常設の承認の範囲は §2。推論強度の目安: 小さい作業 `high`、中くらい `xhigh`、核心・設計 `ultra`。要求した値を記録する（実際に応答したモデル・強度は Codex の出力に含まれない）。**

## 10. 環境変数と、鍵の設定（名前だけ。値は書かない）

| 名前 | 用途 | 設定する場所（**Git に入れない**） |
| --- | --- | --- |
| `GEMINI_API_KEY` | Gemini の鍵 | **本番**: Worker の Secret（`wrangler secret put GEMINI_API_KEY`。CEO のログインが要る）。**手元の Worker**: `worker/.env`（`worker/.env.example` をコピー。`.gitignore` 済み） |
| `ANTHROPIC_API_KEY` | Claude Code（ハーネス） | `claude` のログイン、またはその PC の環境変数。`pm-tools/.env`（無視対象） |
| `OPENAI_API_KEY` | Codex CLI | `codex login`、またはその PC の環境変数 |
| `HARNESS_GITHUB_TOKEN` | ハーネスの GitHub 操作 | `gh auth login` を使うなら不要。使うなら `pm-tools/.env` |
| `HARNESS_REPO`・`HARNESS_STATE_DIR` | ハーネスの既定値の上書き | `pm-tools/.env` |
| `E2E_BROWSER` | 画面テストのブラウザの実行ファイル | 見つからないときだけ。シェルの環境変数 |
| `PORT` | 開発サーバーのポート（既定 8080） | 同上 |
| `WORKER_E2E_DEADLINE_MS` | `worker:e2e` の期限 | 同上 |
| `GUARD_PROCESS_TESTS` | `1` で、番人の子プロセスの試験を実行（`npm run test:guard-process` が付ける） | 自分で付けない |
| `WRANGLER_JS` | wrangler の実行ファイルを固定（Windows の `npx` が見つからないとき） | シェル |
| `CLOUDFLARE_CF_FETCH_ENABLED`・`CLOUDFLARE_CF_FETCH_PATH` | `worker:e2e` の内部（地域の検査を、マシンの国に依存させない） | 自分で設定しない |

**Worker の設定値**（`worker/wrangler.jsonc` の `vars`。**値を変える・上限を上げるのは CEO の承認**）: `PER_IP_MINUTE_LIMIT` 5／`PER_IP_DAILY_LIMIT` 20／`GLOBAL_MINUTE_LIMIT` 10／`GLOBAL_DAILY_LIMIT` 200／`MAX_MESSAGE_CHARS` 200／`AI_ENABLED`／`ALLOWED_ORIGINS`／`BLOCKED_COUNTRIES`（EEA・英国・スイス）／`GEMINI_MODEL`（`gemini-3.5-flash-lite`）。必須の Secret 名は `GEMINI_API_KEY` だけ。

**認証（各 PC で各自）**: `claude`（ログイン）、`codex login`、`gh auth login -h github.com`（書き込み権限は CEO が招待）、`git config --global user.name/user.email`。**鍵をチャット・コミット・PR に貼らない。貼ってしまったら、その鍵を無効にして再発行する。**

## 11. Gemini と Cloudflare Worker の状態、実 API の検証と配備に要る操作

**状態**（2027-01-02 の実測）:
- 本番の Worker `shokulink-api`（Cloudflare 無料プラン、CEO のアカウント）: 稼働。`GET /api/health` → `{"ok":true,"aiEnabled":true}`。**本番のコードは 2027-01-01 のもの（`main` の Worker）**。`/api/recommend`・`/api/vision` は無い。
- Gemini: 無料枠。**無料枠では、入力が Google の製品の改善に使われうる**（画面に案内あり）。上流の 429（無料枠の毎分の上限）が出た実測がある。有料プランへの切り替えは **CEO の承認なしには行わない**。
- 今回（2027-01-02）の本番の Worker の呼び出し: **0 回**。本番へのデプロイ: **しなかった**。

**CEO だけができる操作（この順）**:
1. **Gemini の鍵の入れ替え**（開発中に鍵が画面に出たため、入れ替えを推奨）: Google AI Studio で新しい鍵 → `wrangler secret put GEMINI_API_KEY` → 古い鍵を削除（`docs/AI_CHAT.md` §7）。
2. **本番の Worker の再デプロイ**: `npm run worker:deploy`（CEO が Cloudflare にログインして実行）。**PR #14 のマージより先。**
3. **PR のマージの順番を決める**: (a) #14 → #15（#15 は #14 を取り込んでから）／(b) `integration/p7` を 1 つの PR にして `main` へ。**どちらでも、`main` へのマージは CEO だけ。** 統合ブランチに CI は走らないので、(b) の場合は PR を作って CI を実行する。
4. `wrangler logout`（作業が済んだら）。

**実 API での検証に要る操作（個人 PC）**: `worker/.env.example` → `worker/.env` に `GEMINI_API_KEY` を入れる → `npm run worker:check`（初回に wrangler を取得）→ `npm run worker:dev`（127.0.0.1:8787）→ 検索ページの `recommend/config.js` の `apiBase` が本番を指している点に注意（手元で確かめるときは、検証用の手順 `docs/AI_RECOMMEND.md` に従い、**本番の Worker を呼ばない**）。**呼び出しの回数は無料枠の範囲に抑え、回数を数える。**

## 12. 並行してできる作業

**別の作業ツリー・別のブランチで、同時に進められる**（共有ファイルの重なりが小さい順）:

| 塊 | 作業 | 主に触るファイル | 重なり |
| --- | --- | --- | --- |
| P | I2（AI 画面の i18n） | `recommend/`・`chat/`・`photo/`・`i18n/m-ai.js`、Worker のエラーの対応 | I3 と重ならない |
| Q | I3（そのほかの画面の i18n） | `profile/`・`plan/`・`shopping/`・`pantry/`・`detail/`・`i18n/m-pantry.js`・`m-plan.js`・`m-health.js` | P と重ならない |
| R | 受け入れの仕組み（BL-18）・ハーネス（BL-20） | `scripts/`・`pm-tools/`・`docs/` | 製品のコードと重ならない |
| S | 準ずるアレルゲンの調査（出典の確認。PM） | `docs/`（調査だけ） | なし |
| T | チャットのアダプタ移行・トークンの記録（BL-05） | `worker/src/` | 条件の AI への送信（Worker の `recommend/`）と近い。**順番に** |

**同時にやってはいけない**: 同じブランチの、2 つの環境での変更・マージ。`integration/*` の先頭を、2 人で更新すること（**統合ブランチの担当者は、常に 1 人**）。

## 13. 作業の依存と、衝突しやすい共有ファイル

**依存**: i18n の I2・I3・I4 の接続・I5 は I1（済み）に依存。I5 は I2・I3 のあと。条件の AI への送信 → AI のレシピ ↔ 食材 ID の対応 → AI のレシピを計画・栄養・代替に使う。実写真の検証とウェブの公開は、Worker の再デプロイのあと。BL-06 は CEO の予算の数字のあと。

**衝突しやすい共有ファイル**（複数のブランチが必ず触る。**統合の担当者が、順番に取り込み、そのたびに `verify-all` を実行する**）:

| ファイル | 理由 | 対処 |
| --- | --- | --- |
| `pm-tools/ops/records/codex-calls.jsonl` | どの作業も 1 行足す。**毎回**衝突する | 両方の行を残す（`call` で重複排除）。過去はこれだけが唯一の通常の衝突 |
| `index.html` | 画面の入口・`<script>`・`<link>`・`data-testid` | 追加を両方残す |
| `src/app.js` | 配線（`shopping-open` などのイベント）と `tr()` の文言 | 順番に統合 |
| `plan/plan.js` | 計画画面が、栄養・買い物リスト・条件を呼ぶ | 順番に統合 |
| `package.json`・`scripts/verify-all.mjs`・`.github/workflows/ci.yml`・`pages.yml` | 新しい試験・公開ファイルの一覧 | 追加を両方残す。**pages.yml の期待ファイル一覧（49）と、静的な試験（`pages-workflow.test.js`）が固定している** |
| `tests/e2e/*.e2e.mjs` の `assets` 配列 | 新しいスクリプトを追加するたびに、**全部**の画面テストに足す | 抜けると、画面が動かず失敗する |
| 静的な試験（`*-static.test.js`、`ja-copy.test.js`、`i18n-*.test.js`） | スクリプトの順序・文言の数を固定している | 統合のたびに期待値を**正確に**更新する（緩めない） |
| `i18n/m-*.js` | 辞書。担当ごとに別ファイル（I2 = `m-ai.js`、I3 = `m-pantry/m-plan/m-health.js`） | 担当の外を直さない |
| `docs/DEVELOPMENT_STATUS.md`・`docs/PROGRESS.md` | 状態の記録 | **PM（統合の担当者）だけが更新する** |

**過去の統合で見つかった、ブランチ間の試験の崩れ**（教訓）: ① I1 が言語の `<select>` を足し、`chat.html` の「最初の Tab」の期待が崩れた（I1b で直した）。② I4 の `data.unit.個` のキーが、I1 の辞書キーの形の試験に引っかかった（I1c）。③ U1・V1 の統合で、アレルゲンの件数の固定値が合わなくなった（X1）。**統合のたびに、全部の試験を動かすこと。個別のブランチの成功は、統合の成功を意味しない。**

## 14. 既知の不具合・限界と、その対応

| 項目 | 内容 | 対応 |
| --- | --- | --- |
| **本番に、新しい機能がない** | 本番の Worker と公開サイトは古い。PR #14・#15・統合ブランチは未配備 | §11（CEO の操作） |
| **i18n の適用が一部だけ** | §5 の末尾 | §6 の 2 番 |
| **条件が AI に送られない** | アレルギー・目標・人数は、応答を受けたあとの画面側の絞り込みにだけ使う。AI が条件を知らずに提案する | §6 の 3 番。画面に注意書きあり |
| **アレルゲンの一致は完全一致** | 正規化のあとの完全一致。複合語（「卵黄」など）は、別名が表にあるものだけ。**準ずるものは未追加**。「安全」と断定しない | §6 の 7 番 |
| **AI のレシピの量は文字** | 決定論の量の検証は、固定カタログの料理だけ。AI のレシピの `amount` は検証していない | §6 の 4 番（BL-08） |
| **Gemini の上流の一時的な失敗・429** | 1 回の失敗で「もう一度押すと…」が出る（自動の再試行なし）。無料枠の毎分の上限 | 設計どおり（従来の検索に切り替わる）。有料プランは CEO の承認 |
| **辞書の下訳** | 4 言語の辞書は AI の下訳。アレルゲン名・加熱の手順は、人の確認が要る | §6 の 9 番 |
| **画面テストは Edge/Chrome のみ** | Safari・Firefox・実機は未検証 | 個人 PC でも実機を確認する |
| **古い `main` の CI の範囲** | 統合ブランチで CI が走らない | `main` への PR を作って CI を実行する |
| **`redirect: 'error'` を固定する試験がない** | 変異の生き残り 1 件（画面の `fetch`） | BL-18 |
| **会社の PC に、未コミットの古い作業ツリーがある** | A1〜A4、B1〜B3、H1〜H10（1〜19 ファイルが未コミット。いずれも古いハーネス・Worker の試作で、多くは `main` に別の形で取り込み済み。**削除していない**）。**それらの、どのブランチにもない 44 ファイルは、会社の PC の `handover-backup/` に退避した（リポジトリの外）**。個人 PC には引き継がれない | 必要が生じたら会社の PC で確認する。**個人 PC の作業には不要**（`integration/p7` がすべての製品のコードを含む） |

## 15. 運用の決まり（個人 PC でも守る）

- **`main` への直接のコミット・push、force push、自動マージ、自分の PR の承認は禁止。`main` のマージは CEO だけ。**
- **本番の Worker のデプロイ、有料プランへの切り替え、利用上限の変更は、CEO の承認が要る。** 本番の Worker を、開発・試験で呼ばない。
- **鍵・トークン・認証情報を、チャット・リポジトリ・コマンド・PR・文書に書かない。**
- **Codex だけがコードを書く**（製品・試験・ハーネス）。Claude は、仕様・指示書・検収・PR の文・運用の記録・引き継ぎの文書を書く。検収は、Codex の報告でなく、差分と試験の結果で行う。
- **失敗・時間切れを成功とみなさない。各試験の終了コードとログ全文を確認する。** 既存の試験を弱めない（緩める・スキップする・消すのは禁止）。
- **「安全」「アレルギーフリー」と書かない。量を推測しない。価格の欄・関数・文言を作らない（P2・P3）。**
- **環境をまたぐ運用（CEO の方針、2027-01-02）**: GitHub を、共通の正とする。**環境ごとに、ブランチと作業ツリーを分ける。** 担当・範囲・基準のコミットは **GitHub の Issue** に書く（§6 の Issue）。**他の環境に割り当て済みの作業を、重複して進めない。** 環境を替えるときは、**必ず最新のリモートと PR を確認する**（`git fetch --all --prune`、`gh pr list`、`gh issue list`）。**統合ブランチの担当者は、常に 1 人**（下）。作業が済んだら、試験 → コミット → push → 進捗の更新。**同じブランチを、両方の環境で同時に直さない・マージしない。** 会社の環境は、個人の開発・コードの持ち出しが許される範囲でだけ使う。
- **統合ブランチの担当者**: **CEO が指名するまで、`integration/p7` の担当は「会社の PC の Claude（この文書の作成者）」**。個人 PC が担当を引き継ぐときは、**CEO が指名し、Issue に記録し、会社の PC は `integration/p7` を更新しない**。

## 16. 最初にやること（個人 PC）

1. `git clone` → `git fetch --all --prune` → `gh pr list` と `gh issue list` で最新を確認（§9）。
2. `git switch --detach origin/chore/handover-v2` → `810c642` を含み、製品のコードが同じであること（§9 の 2 つの確認のコマンド）を確認。`integration/p7` をチェックアウトすると、この文書が見えない。
3. `npm run setup` → `npm test` → `node scripts/verify-all.mjs`。**期待は §9。会社の PC と数が違えば、その差を調べる**（OS・ブラウザ・Node の違いが原因のことがある。無視して進めない）。
4. `claude` と `codex login`、`gh auth login` を済ませる。**CEO から、PRD の原本（§2）をもらって置く**（リポジトリには入れない）。
5. この文書 → `docs/DEVELOPMENT_STATUS.md` → 触る作業の Issue と仕様書を読む。
6. **新しい作業は、Issue を 1 つ選び（自分が担当と書き）、`integration/p7` から新しいブランチ + 作業ツリーを作る。** 担当が「未割り当て」のものだけ。会社の環境が担当のものは触らない。
7. Claude への最初の指示（コピーして使える）:

```text
このリポジトリの docs/HANDOVER.md と docs/DEVELOPMENT_STATUS.md を読み、現状を 5 行で要約してください。
あなたは PM/CTO です。コード（製品・テスト・ハーネス）は書かず、Codex（codex exec、gpt-6.2-sol）に指示してください。
main への直接 push・自動 Merge・force push、本番 Worker のデプロイ、有料プランへの切り替えは禁止です。
GitHub の Issue で、私が割り当てた作業だけを進め、統合ブランチ integration/p7 は更新しないでください。
```

## 17. 記録と根拠の場所

| 知りたいこと | 場所 |
| --- | --- |
| 要件と受け入れ基準 | `docs/PRODUCT_REQUIREMENTS.md`、`docs/ACCEPTANCE_CRITERIA.md`、`docs/MVP_SCOPE.md` |
| 要件ごとの状態・完成度の計算 | `docs/DEVELOPMENT_STATUS.md` |
| 残りの作業・依存・見積もり | `docs/DEVELOPMENT_BACKLOG.md`、GitHub の Issue #17〜#30 |
| 機能の仕様 | `docs/AI_RECOMMEND.md`・`AI_CHAT.md`・`AI_VISION.md`・`PANTRY.md`・`PROFILE.md`・`PROFILE_UI.md`・`PLAN.md`・`PLAN_UI.md`・`PLAN_NUTRITION.md`・`NUTRITION.md`・`SUBSTITUTE.md`・`DETAIL_HEALTH.md`・`ALLERGEN_EXT.md`・`SHOPPING_LIST.md`・`I18N.md`・`JA_COPY.md`・`AI_PROVIDER_STRATEGY.md` |
| 経緯・決定事項・受け入れの記録 | `docs/PROGRESS.md`（§「決定事項」D1〜、§「受け入れの記録」） |
| Codex を呼んだ記録 | `pm-tools/ops/records/codex-calls.jsonl`（51 行。実効トークンの合計 **4,889,752**（2027-01-02 の時点、`call` の重複 0）。**台帳の一部の行（F5・F6・F6b・F6c・E2）は、トークンが 0**: その呼び出しのイベントの記録が残っていない。推測で埋めていない） |
| ハーネスの設計・バックログ | `pm-tools/harness/DESIGN.md`・`BACKLOG.md` |
| トラブル対応 | `docs/TROUBLESHOOTING.md` |
