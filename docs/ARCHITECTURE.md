# アーキテクチャ（構成と、各部品の役割）

最終更新: 2027-01-02。仕様の正は `docs/SPEC.md`、決定の理由は `docs/PROGRESS.md` の「決定事項」。ここは **全体を一枚で見るための地図** です。

## 1. 2 つの世界（混ぜない）

| 世界 | 場所 | 目的 | 実行に必要なもの |
| --- | --- | --- | --- |
| **アプリ** | `index.html` `styles.css` `src/` | 利用者が使う Web アプリ（料理の検索） | ブラウザだけ（サーバー・ビルド・依存なし） |
| **AI 機能** | `chat.html` `chat/`（相談の画面）、`recommend/`（検索ページの AI おすすめの画面）、`worker/`（中継） | Gemini への相談（公開サービス） | 画面はブラウザだけ。中継は Cloudflare Workers（無料プラン）と、Worker の Secret に置く Gemini の鍵 |
| **開発の道具** | `tests/` `scripts/` `.github/` | テスト・開発サーバー・CI | Node.js 22.9 以上（ブラウザの試験は Chrome / Edge） |
| **AI 開発ハーネス** | `pm-tools/` | Claude と Codex による開発の自動化 | Claude Code・Codex CLI・各自の鍵 |

**検索アプリ本体（`src/`）は、外部と通信しません。** 外部（Worker）と通信するのは、`chat.html` + `chat/`（§2.1）と、検索ページの AI おすすめ `recommend/`（§2.2）だけです。`src/` には通信のコードを書かない（静的テストが、`src/` の `fetch` と URL を禁止しています）。検索ページの CSP は、Worker の URL だけを `connect-src` に許します。アプリと道具は、AI を使わない人でも使えます。**ハーネスはアプリにも `npm test` にも関与しません**（`pm-tools/` の中のファイルは、Node の自動テスト探索に拾われない名前にしてあります）。

## 2. アプリの構造

```text
index.html ──読み込む順（defer、クラシックスクリプト。ES モジュールは使わない）──▶
  src/catalog.js   データ: GENRES / ITEMS（24 品目）/ RECIPES（10 品）
  src/segment.js   区切りなし入力の分割（all-or-nothing。品目キー数が最小の分割だけを候補にする）
  src/search.js    検索: 別名の完全一致 → 必須材料がそろうレシピ → 並び（好み → 調理時間 → id）
  src/planner.js   「あと少し」の料理 / 買い足しの提案（ビットマスクの厳密探索、予算 1〜4）/ 全数検証
  src/storage.js   設定の保存（localStorage、version 付き 1 キー）
  src/app.js       画面の組み立て（DOM）。入力 → 検索 → 表示。自動更新（300ms）、日本語入力の変換中は更新しない
```

- 各 `src/*.js`（`app.js` を除く）は **UMD**: ブラウザではグローバル `RecipeApp` に、Node では `module.exports` に公開する。だから同じコードを `node --test` でそのまま試験できる。
- 制約（静的テストが検査）: `innerHTML` / `eval` / `fetch` / 外部 URL / 外部ライブラリ / ES モジュール / Node 専用 API の禁止。`index.html` に Content-Security-Policy。パスはすべて相対（`file://` と GitHub Pages のサブパスの両方で動かすため）。
- データの流れ:

```text
ユーザー入力（食材欄・調味料・ジャンル）
   │  segment.analyzeWord ─ 別名辞書で語を品目に解決（exact / tiled / ambiguous / unresolved）
   ▼
search.search ─ 持っている品目 ⊇ レシピの必須材料 → 並べ替え ─▶ 結果一覧
planner.nearMisses / plan ─ 足りない材料が 1〜2 個の料理、買い足しの最善の組 ─▶ 提案
   ▼
app.js が DOM に textContent で描画 ／ 設定は storage.js が localStorage へ
```

### 2.1 AI チャット（`chat.html` ・ `chat/` ・ `worker/`）

```text
ブラウザ（chat.html + chat/*.js）
   │  POST https://shokulink-api.ehj8464.workers.dev/api/chat   （Cookie なし。CORS は許可した Origin だけ）
   ▼
Cloudflare Worker「shokulink-api」  worker/src/handler.mjs
   │  検査の順: パス → メソッド → Origin → 地域 → 止めるスイッチ → 鍵の有無 → 形式 → 大きさ → 入力
   │  → 利用回数の予約（Durable Object「UsageLimiter」、SQLite、端末×分/日・全体×分/日、同期的に数える）
   ▼
Gemini API（x-goog-api-key ヘッダに、Secret の鍵。リダイレクトは追跡しない）
```

- 鍵は **Worker の Secret だけ**。ページ・リポジトリ・ログ・応答には出ない。質問と答えは保存しない（`observability` 無効）。
- 契約・エラー表・利用制限・運用は `docs/AI_CHAT.md`（仕様の正）。画面: `chat.html`（CSP の `connect-src` は Worker の URL だけ）、`chat/chat-core.js`（DOM に触れない部品。UMD）、`chat/chat.js`（画面）、`chat/config.js`（Worker の URL）。
- 配信前の点検（ログイン不要）は `npm run worker:check`、本物の workerd で動かす検査（偽の Gemini を使う。本物の Gemini は呼ばない）は `npm run worker:e2e`。Worker のデプロイは `npm run worker:deploy`（Cloudflare にログインした人だけ）。

### 2.2 検索ページの AI おすすめ（`recommend/` ・ `worker/src/recommend/` ・ `worker/src/providers/`）

```text
ブラウザ（index.html + recommend/*.js）  検索ボタンを押したときだけ。1 回の送信で 1 リクエスト
   │  POST https://shokulink-api.ehj8464.workers.dev/api/recommend   （Cookie なし・リダイレクト追跡なし・30 秒で中断）
   ▼
Worker  handler.mjs  チャットと同じ検査の順・同じ限度器（同じカウンター）。失敗時は回数を戻す（ai_no_answer は戻さない）
   │  providers/index.mjs の createProvider() → providers/gemini.mjs（今の提供元は gemini だけ。差し替えはここだけ）
   ▼
Gemini API（構造化出力 responseJsonSchema。鍵は x-goog-api-key ヘッダ。1 回だけ呼ぶ・再試行なし）
   ▼
Worker  recommend/semantic.mjs  意味の検査 S1〜S9（AI の自己申告を信じない）→ 検査済みの提案だけ返す
   ▼
ブラウザ  recommend-core.js が応答を再検証（missing は自分で作り直す）→ recommend.js が textContent だけで描画
          失敗・上限・未対応のときは、従来の検索の結果と理由の 1 行に切り替える（自動の再試行なし）
```

- **AI と決定論の分離（PRD の R-ARC-02）**: AI は、依頼文の理解・言語・料理の生成だけ。「持っている／足りない」、除外条件、時間、人数、安全な表現は、Worker が決める（`docs/AI_RECOMMEND.md` §4）。
- **鍵**: Worker の Secret だけ（§2.1 と同じ）。ブラウザ・リポジトリ・ログ・応答には出ない。質問と答えは保存しない。
- **キャッシュ**: Worker には置かない。ブラウザのメモリの中だけ（10 分・20 件。ページを読み込み直すと消える）。
- 仕様の正は `docs/AI_RECOMMEND.md`。配信の順番は「Worker の再デプロイ（CEO）→ PR のマージ（CEO）」。**Worker が古いままでも、検索は壊れません**（PM が、古い Worker のコードを本物のブラウザの前で動かして確認した。`OPTIONS /api/recommend` が 404 になり、ブラウザは CORS で本文を読めないので、画面は「AI がうまく答えられなかったため、いつもの検索結果を表示しています。もう一度押すと、AI で探し直します。」と従来の結果を出す。Gemini は呼ばれず、利用回数も使わない。検索のたびに、この案内と、ブラウザのコンソールの CORS エラーが出る）。**だから、Worker の再デプロイを先にする。**

## 3. テストの構造（どの層が何を守るか）

| 層 | 場所 | 件数（2026-12-31） | 守るもの |
| --- | --- | --- | --- |
| 単体・契約・性質 | `tests/*.test.js` | `npm test` 全体で 257（このうち `tests/unit/` に開発サーバー 18・環境確認 6） | 仕様（SPEC）の各規則。正解表（`tests/fixtures/`）は、総当たりの oracle（`tests/helpers/oracle-t05.js`）から作る |
| 静的 | `tests/static-*.test.js` | 同上に含む | 禁止 API、ファイル構成、`package.json`、依存なし |
| 開発者の単体 | `tests/unit/` | 同上に含む | 開発者（Codex など）が足す補助テスト |
| 画面（e2e） | `tests/e2e/` | 52（26 シナリオ × http サブパス / `file://`） | 実ブラウザ（Chrome DevTools Protocol）で、入力・検索・詳細・自動更新・フォーカス・IME のイベント |
| AI チャットの画面（e2e） | `tests/e2e/chat.e2e.mjs`（`npm run e2e:chat`） | 12 シナリオ | 実ブラウザで、送信・二重送信の防止・失敗時の入力保持・履歴・新しい会話。Worker への通信は CDP で横取りし、本物の Gemini は呼ばない |
| 検索ページの AI の画面（e2e） | `tests/e2e/recommend.e2e.mjs`（`npm run e2e:recommend`） | 38 シナリオ | 実ブラウザで、AI のカード・足りない材料・失敗と上限の切り替え・キャッシュ・二重送信の防止・タグの無害化・360px 幅。Worker への通信は CDP で横取りし、本物の Gemini は呼ばない |
| Worker の実機検査 | `scripts/worker-e2e.mjs`（`npm run worker:e2e`） | 31 検査（チャット 18 + 検索の AI 13） | 本物の workerd（`wrangler dev`）と、偽の Gemini で、利用制限・Origin・地域・鍵の秘匿・リダイレクトの非追跡などを確かめる。地域の検査は、シナリオごとに国を固定した `cf.json` を使い、実行するマシンの国に依存しない |
| 変異・差分（PM の道具） | `pm-tools/tools/` | — | テストが「壊れたら落ちる」ことの検査（1 行ずつバグを入れる）、独立した参照実装との差分ファズ |

## 4. AI 開発ハーネス（`pm-tools/`）

```text
pm-tools/
  README.md                 使い方（導入・鍵・運用）
  .env.example              環境変数の見本（名前だけ。値は書かない）
  harness/                  自律開発ハーネス（Node、依存なし）
    run.mjs                 CLI: tick / status / doctor / add / plan / unblock / abandon / stop / resume / report / schedule
    lib/*.mjs               部品（状態機械、台帳、ゲート、git の安全ラッパー、PR、復旧、ロック）
    prompts/*.md            Claude に渡す指示の雛形
    selftest/               ハーネスの試験（unit / integration / live-smoke）
    DESIGN.md / BACKLOG.md  設計と技術意思決定 / 改善の一覧
  tools/                    PM の検収ツール（受け入れ・差分ファズ・変異テスト）と、独立した参照実装 tools/reference/
  ops/briefs/               Codex に渡した作業指示書（実際に渡した文）
  ops/records/              Codex を呼んだ記録（モデル・強度・時刻・トークン）、検収の結果
```

- 流れ: 企画（Claude）→ 指示書と受け入れテスト（Claude）→ 実装（Codex）→ **決定的ゲート**（差分の範囲、禁止パターン、テスト、e2e。AI の報告は使わない）→ 独立レビュー（Claude）→ 差し戻しは最大 3 回 → PR 文 → **Merge は CEO だけ**。
- 安全装置（コードで強制）: push は `harness/*` ブランチを同名で送る 1 通りだけ。`gh` は `auth status` と `pr create/list/view` だけ。AI は commit も push もしない。ゲートで実行するコードには鍵を渡さない。AI の子プロセスには、相手に不要な鍵を渡さない。
- 実行時の状態（`pm-tools/harness/state/`）は **git の管理外**（`.gitignore` 済み）。環境変数 `HARNESS_STATE_DIR` でリポジトリの外に置くこともできる。AI が作業する作業ツリー（worktree）は、リポジトリの外（`%LOCALAPPDATA%\recipe-harness\wt` など）に作られる。台帳（`ledger.jsonl`）が、AI 呼び出しの回数・費用・トークンの唯一の記録。

## 5. CI と公開（GitHub Actions）

Pull Request と `main` への push で、Ubuntu / Windows / macOS × Node 22 / 24 の `npm test` とハーネスの部品の試験、3 OS の画面テスト（`npm run e2e`）を実行する。権限は `contents: read` だけ、使うアクションはコミット SHA で固定。AI チャットの画面テスト（`npm run e2e:chat`）と、Worker の配信前点検と実機検査（ジョブ `worker-e2e`、Ubuntu）と、検索ページの AI の画面テスト（`npm run e2e:recommend`）も、同じ条件で実行する。ハーネスの結合試験（約 20 分）は、手動実行（`workflow_dispatch`）のときだけ。

**公開（`.github/workflows/pages.yml`）**: `main` への push（と手動実行）のときだけ動き、**アプリの実行に必要な 17 ファイル**（`index.html`・`styles.css`・`chat.html`・`src/` の 6・`chat/` の 4・`recommend/` の 4）だけを GitHub Pages に載せる。`docs/`・`pm-tools/`・`tests/`・`scripts/`・`worker/`・`*.md` などは、サイトに載せない（ただし、**リポジトリ自体は公開**なので、これらは GitHub 上では誰でも読める）。Pull Request からは公開されない。GitHub の環境 `github-pages` も、`main` からの配信だけを許している。権限は `contents: read`・`pages: write`・`id-token: write`、アクションは SHA で固定。**Worker の公開は、この流れには含めない**（Cloudflare の認証を GitHub に渡さないため。`npm run worker:deploy` を、ログインした人が手で行う）。

## 6. 設計の判断（なぜこの形か）

- **依存なし・ビルドなし**: `index.html` をダブルクリックで開ける。GitHub Pages にそのまま置ける。壊れる部品が少なく、レビューする量も少ない（`docs/PROGRESS.md` D7）。
- **検索は別名の完全一致**: 部分一致・あいまい一致は誤判定（「豚」で豚肉など）を生む。正解表で検証できる（D1）。
- **買い足しは厳密探索**: 貪欲法は、実カタログの無作為な 4 万通りで、予算 2 の 22.3%、予算 3 の 38.5% が最適解に負けた（D13、PM の測定）。
- **AI チャットは別ページ + Worker**: 鍵をブラウザに置くと公開リポジトリとページから誰でも盗める。中継（Worker）に Secret として置き、利用回数を Durable Object で同期的に数えて無料枠を守る（`docs/AI_CHAT.md` §9）。
- **ハーネスの実行記録は git に入れない**: 記録に個人の PC のパスや AI の出力が入りうるため、公開リポジトリに入れない（`.gitignore`）。公開してよい形に整えた記録だけを、`pm-tools/ops/records/` に置く。
