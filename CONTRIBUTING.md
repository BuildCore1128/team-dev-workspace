# CONTRIBUTING — チームで開発するための決まり

このリポジトリは公開で、複数人で開発しています。**Claude や Codex を使わなくても、ここに書いてあることだけで開発・レビューできます。**

## 1. 最初にやること

```powershell
git clone https://github.com/BuildCore1128/team-dev-workspace.git
cd team-dev-workspace
npm run setup     # Node.js のバージョンなどの確認（何もインストールしない）
npm test          # 257 件。数秒で終わります
npm run e2e       # 画面テスト。Chrome か Edge が必要です
npm start         # 開発サーバー http://127.0.0.1:8080/ （止めるのは Ctrl+C）
```

- 必要なもの: **Node.js 22.9 以上**（`.nvmrc` は 24）、`git`。画面テストには Chrome か Edge。
- `npm install` は不要です（依存ライブラリがありません）。実行しても害はありませんが、`package-lock.json` が作られたら **コミットしないでください**（静的テストが失敗します。`.npmrc` で作られないようにしてあります）。
- アプリは `index.html` を直接開いても動きます（サーバー不要）。

## 2. ディレクトリの構成と役割

| 場所 | 役割 |
| --- | --- |
| `index.html` / `styles.css` | 画面（1 ページ） |
| `src/catalog.js` | ジャンル・品目・レシピのデータ |
| `src/segment.js` | 区切りなし入力の分割（辞書キーだけで隙間なく分ける） |
| `src/search.js` | 検索（別名の完全一致、並び順） |
| `src/planner.js` | 「あと少し」の料理と買い足しの提案（厳密探索） |
| `src/storage.js` | 設定の保存（`localStorage`） |
| `src/app.js` | 画面の組み立て（DOM）。ブラウザ専用 |
| `tests/` | 自動テスト。`tests/e2e/` は実ブラウザの画面テスト、`tests/unit/` は開発者が足す単体テスト |
| `scripts/` | 開発用スクリプト（`serve.js`: 開発サーバー、`setup.js`: 環境の確認） |
| `docs/` | 仕様（`SPEC.md`）、進捗と決定事項（`PROGRESS.md`）、タスク指示書（`prompts/`） |
| `pm-tools/` | AI 開発ハーネスと PM の検収ツール。**アプリには含まれない**（`pm-tools/README.md`） |
| `.github/workflows/ci.yml` | CI（Pull Request ごとに自動でテスト） |

**守る制約（静的テストが機械で検査します）**: ビルドなし・依存なし。ES モジュールは使わない（`file://` で動かすため）。`innerHTML`・`eval`・`fetch`・外部 URL・外部ライブラリを使わない。ユーザー入力は `textContent` / `value` で扱う。詳しくは `docs/SPEC.md` §5。

## 3. ブランチ

- **`main` は保護されています。直接 push できません。** Merge できるのはリポジトリ管理者（CEO）だけです。
- 1 つの作業 = 1 つのブランチ = 1 つの PR。名前は次のどれか:
  - `feature/<短い名前>` — 機能（例: `feature/live-ingredient-search`）
  - `fix/<短い名前>` — 不具合の修正
  - `docs/<短い名前>` — 文書だけ
  - `chore/<短い名前>` — 設定・整理
  - `harness/<id>-<名前>` — AI 開発ハーネスが作るブランチ（人は使わない）
- **作業は必ず最新の `main` から始める**: `git fetch origin` → `git switch -c feature/xxx origin/main`。
- 他の人のブランチ・コミットを、**force push で上書きしない。勝手に削除しない。** 他の人のブランチに push するときは、先に相談する。
- Merge 済みのブランチは、GitHub の設定で自動的に削除されます（手で消す必要はありません）。
- 衝突を減らすコツ: PR は小さく（目安: 変更 300 行以内、1 つの目的）。同じファイル（特に `src/app.js`）を広く直すときは、先に Issue かチャットで知らせる。こまめに `git fetch` して `origin/main` を取り込む（`git merge origin/main`。履歴を書き換える `rebase` は、**自分だけが使っているブランチ**に限る）。

## 4. コミット

- 1 コミット = 1 つの意味のある変更。**動く状態**でコミットする（テストが通ること）。
- メッセージは **Conventional Commits** の形: `種類: 要約（命令形・50 文字程度）`。本文には「なぜ」を書く。日本語でも英語でもよい。

| 種類 | 使う場面 |
| --- | --- |
| `feat` | 利用者に見える機能の追加 |
| `fix` | 不具合の修正 |
| `docs` | 文書だけの変更 |
| `test` | テストだけの変更 |
| `refactor` | 振る舞いを変えない整理 |
| `chore` | ビルド・設定・補助ツール |
| `ci` | CI の設定 |

- 例: `feat: parse glued ingredient input`、`fix: keep focus on the same recipe card after refresh`
- **コミットに入れないもの**: 鍵・トークン・パスワード、`.env`、個人の PC のパスやメールアドレス、会社や顧客の情報、`node_modules`、`package-lock.json`、実行時の記録（`state/` 以下）。迷ったら、入れずに相談する。
- AI（Claude など）が手伝ったコミットには、`Co-Authored-By:` の行を付ける。

## 5. Pull Request

1. 最新の `main` を取り込み、`npm test` と `npm run e2e` が通ることを **自分の PC で実行して** 確認する（UI を変えたときは `npm run e2e` が必須）。
2. PR は **日本語** で、次の見出しで書く（`.github/pull_request_template.md` に雛形があります）。

   `概要` / `背景・目的` / `課題` / `変更内容` / `技術選定の理由` / `テスト結果` / `既存機能への影響` / `リスク及び注意事項` / `動作確認方法`（UI の変更は画面のスクリーンショットも）

3. テスト結果は **実行したものだけ** を、件数つきで書く。実行していないものは「未実施」と書く。
4. CI（GitHub Actions）が成功すること。失敗したら、原因を直してから再レビューを依頼する。
5. 自分で Merge しない。**Merge はリポジトリ管理者（CEO）だけ。** 自分の PR を自分で承認しない。

## 6. レビュー

- 見る点: ①`docs/SPEC.md` と合っているか ②テストが仕様を縛っているか（壊れたら落ちるか） ③既存機能に影響がないか ④日本語の文言（丁寧語、料理に詳しくない人にも分かる） ⑤鍵・個人情報・外部通信が混ざっていないか ⑥アクセシビリティ（フォーカス枠、文字サイズ）。
- 指摘は、具体的に・変更案つきで。直したら、同じスレッドで返す。
- 1 つの PR に 1 人以上のレビューを付ける。仕様の判断が要るときは CEO に聞く。

## 7. テストの書き方

- Node 標準の `node:test` と `node:assert/strict` だけを使う（外部のテストライブラリは使わない）。
- 開発者が足すテストは `tests/unit/` に置く。**`tests/` 直下のテスト、`tests/fixtures/`、`tests/e2e/`、`docs/SPEC.md` は PM が管理する**ので、変えたいときは理由を PR に書き、管理者に相談する。
- バグを直すときは、**先にそのバグで落ちるテスト**を書く。

## 8. AI 開発ハーネス（任意）

Claude と Codex で開発を進める仕組みは、`pm-tools/` に分けてあります。**使わない人は無視してかまいません。** アプリの実行にも、`npm test`・`npm run e2e` にも関係しません。使う場合は `pm-tools/README.md`。

- AI の呼び出しには費用がかかります。回数と強度を決めて、管理者の承認を得てから実行します。
- **鍵は各自の PC の鍵置き場に置き、リポジトリに入れません。**

## 9. セキュリティ

- 公開リポジトリです。**書いたものはすべて世界中から読めます。**
- 鍵やパスワードを誤ってコミット・push したら、すぐに管理者に知らせ、その鍵を無効にして再発行してください（履歴からの削除は、管理者の判断で行います。**勝手に履歴を書き換えない**）。
- 脆弱性を見つけたら、公開の Issue に詳細を書かず、管理者に直接連絡してください。

## 10. 困ったとき

`docs/TROUBLESHOOTING.md`（セットアップ時の失敗と対処）を見てください。
