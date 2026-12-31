# アーキテクチャ（構成と、各部品の役割）

最終更新: 2026-12-31。仕様の正は `docs/SPEC.md`、決定の理由は `docs/PROGRESS.md` の「決定事項」。ここは **全体を一枚で見るための地図** です。

## 1. 2 つの世界（混ぜない）

| 世界 | 場所 | 目的 | 実行に必要なもの |
| --- | --- | --- | --- |
| **アプリ** | `index.html` `styles.css` `src/` | 利用者が使う Web アプリ | ブラウザだけ（サーバー・ビルド・依存なし） |
| **開発の道具** | `tests/` `scripts/` `.github/` | テスト・開発サーバー・CI | Node.js 22.9 以上（ブラウザの試験は Chrome / Edge） |
| **AI 開発ハーネス** | `pm-tools/` | Claude と Codex による開発の自動化 | Claude Code・Codex CLI・各自の鍵 |

アプリと道具は、AI を使わない人でも使えます。**ハーネスはアプリにも `npm test` にも関与しません**（`pm-tools/` の中のファイルは、Node の自動テスト探索に拾われない名前にしてあります）。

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

## 3. テストの構造（どの層が何を守るか）

| 層 | 場所 | 件数（2026-12-31） | 守るもの |
| --- | --- | --- | --- |
| 単体・契約・性質 | `tests/*.test.js` | `npm test` 全体で 257（このうち `tests/unit/` に開発サーバー 18・環境確認 6） | 仕様（SPEC）の各規則。正解表（`tests/fixtures/`）は、総当たりの oracle（`tests/helpers/oracle-t05.js`）から作る |
| 静的 | `tests/static-*.test.js` | 同上に含む | 禁止 API、ファイル構成、`package.json`、依存なし |
| 開発者の単体 | `tests/unit/` | 同上に含む | 開発者（Codex など）が足す補助テスト |
| 画面（e2e） | `tests/e2e/` | 52（26 シナリオ × http サブパス / `file://`） | 実ブラウザ（Chrome DevTools Protocol）で、入力・検索・詳細・自動更新・フォーカス・IME のイベント |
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

## 5. CI（`.github/workflows/ci.yml`）

Pull Request と `main` への push で、Ubuntu / Windows / macOS × Node 22 / 24 の `npm test` とハーネスの部品の試験、3 OS の画面テスト（`npm run e2e`）を実行する。権限は `contents: read` だけ、使うアクションはコミット SHA で固定。ハーネスの結合試験（約 20 分）は、手動実行（`workflow_dispatch`）のときだけ。

## 6. 設計の判断（なぜこの形か）

- **依存なし・ビルドなし**: `index.html` をダブルクリックで開ける。GitHub Pages にそのまま置ける。壊れる部品が少なく、レビューする量も少ない（`docs/PROGRESS.md` D7）。
- **検索は別名の完全一致**: 部分一致・あいまい一致は誤判定（「豚」で豚肉など）を生む。正解表で検証できる（D1）。
- **買い足しは厳密探索**: 貪欲法は、実カタログの無作為な 4 万通りで、予算 2 の 22.3%、予算 3 の 38.5% が最適解に負けた（D13、PM の測定）。
- **ハーネスの実行記録は git に入れない**: 記録に個人の PC のパスや AI の出力が入りうるため、公開リポジトリに入れない（`.gitignore`）。公開してよい形に整えた記録だけを、`pm-tools/ops/records/` に置く。
