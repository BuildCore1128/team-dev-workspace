# pm-tools — AI 開発ハーネスと PM の道具（任意）

**このフォルダーは、アプリの実行にも、`npm test` / `npm run e2e` にも関係しません。** Claude と Codex で開発を進める人だけが使います。使わない人は読まなくてかまいません（`CONTRIBUTING.md` だけで開発できます）。

体制: **CEO → Claude（PM / CTO）→ Codex（開発者）**。Claude は企画・指示書・検収・PR 文を書き、**コードは書かない**。コードはすべて Codex（`codex exec`、モデル `gpt-6.2-sol`）が書く。Merge は CEO だけ。詳しい経緯は `HANDOVER.md`。

## 中身

| 場所 | 内容 |
| --- | --- |
| `harness/` | 自律開発ハーネス。使い方は `harness/README.md`、設計は `harness/DESIGN.md`、改善の一覧は `harness/BACKLOG.md` |
| `tools/` | PM の検収ツール（受け入れ、参照実装との差分ファズ、変異テスト、正解表の生成）と、独立した参照実装 `tools/reference/` |
| `ops/briefs/` | Codex に渡した作業指示書（実際に渡した文）。書き方の見本 |
| `ops/records/` | Codex を呼んだ記録（`codex-calls.jsonl`）と、検収の実行結果 |
| `.env.example` | 環境変数の見本（名前だけ。値は書かない） |

## 1. 必要なもの

| もの | 用途 | 入れ方（公式の手順） |
| --- | --- | --- |
| Node.js 22.9 以上 | すべて | Windows: `winget install OpenJS.NodeJS.LTS`。macOS: `brew install node`。Linux: nvm（`.nvmrc`） |
| git、GitHub CLI（`gh`） | ブランチ・PR | Windows: `winget install Git.Git` / `winget install GitHub.cli`。macOS: `brew install git gh` |
| Claude Code | PM の役（企画・指示書・検収） | Windows（PowerShell）: `irm https://claude.ai/install.ps1 \| iex`。macOS / Linux: `curl -fsSL https://claude.ai/install.sh \| bash`。npm: `npm install -g @anthropic-ai/claude-code`。入れたら `claude --version` |
| Codex CLI | 開発者の役（実装） | `npm install -g @openai/codex`。入れたら `codex --version` |
| Chrome または Edge | 画面テスト（`npm run e2e`） | 通常の方法 |
| git の作者名とメール | ハーネスは、作業の結果を **あなたの git の作者** でコミットする（コミットできるのはハーネスだけ）。未設定だと `Author identity unknown` で止まる | `git config --global user.name "<名前>"` と `git config --global user.email "<メール>"`。`npm run harness:doctor` が `git の作者（user.name・user.email）` で確認する（値は表示しない） |

ツールの入れ方は変わることがあります。うまくいかないときは、それぞれの公式の案内を見てください。

## 2. 認証（各自の PC で、各自が設定する）

| ツール | 方法 |
| --- | --- |
| Claude Code | `claude` を起動してログイン。または環境変数 `ANTHROPIC_API_KEY`。確認: `claude auth status` |
| Codex CLI | `codex login`（ChatGPT でのサインイン）。または環境変数 `OPENAI_API_KEY`。確認: `codex login status` |
| GitHub | `gh auth login -h github.com`。書き込み権限は、リポジトリ管理者が共同編集者として招待する。確認: `gh auth status` |

**鍵はリポジトリに入れません。** 置き場所は次のどちらか（上のほうが強い）。

1. その PowerShell の窓だけ: `$env:ANTHROPIC_API_KEY = "..."`（窓を閉じると消える）。
2. 鍵置き場のファイル（リポジトリの外。自分だけが読めるようにする）。
   - Windows: `%LOCALAPPDATA%\recipe-harness\secrets\harness.env`
   - macOS / Linux: `~/.config/recipe-harness/secrets/harness.env`（`chmod 600`）
   - 形式は `pm-tools/.env.example` と同じ（`NAME=value` の行）。
3. （同じ PC で、リポジトリの `pm-tools/.env`。`.gitignore` で除外済み。コミットされないことを `doctor` が確認する）

> 鍵をチャットに貼ったり、コミットに入れたりしないでください。貼ってしまったら、**その鍵を発行元の画面で無効にして、再発行**します。

**Windows で、鍵置き場のフォルダーを自分だけに制限する**:

```powershell
$dir = Join-Path $env:LOCALAPPDATA 'recipe-harness\secrets'
New-Item -ItemType Directory -Force $dir | Out-Null
icacls $dir /inheritance:r /grant:r "*$([Security.Principal.WindowsIdentity]::GetCurrent().User.Value):(OI)(CI)F"
```

## 3. 動作確認（AI を呼ばない。費用はかからない）

```powershell
npm run harness:doctor                       # 環境の点検。鍵の値は表示しない
npm run harness:test                         # 部品の試験（数秒）
npm run harness:test:full                    # 部品 + 結合試験（偽の AI を使う。約 20 分）
node pm-tools/harness/run.mjs status         # 作業の一覧と、今日の使用量
```

AI を本当に呼ぶ確認（`harness/selftest/live-smoke.mjs`）は費用がかかるので、管理者の承認を得てから実行する。

## 4. Codex に 1 件の作業を頼む（手動の手順）

実際に使った手順は `ops/briefs/` の指示書と、`ops/records/codex-calls.jsonl` の記録が見本です。

1. **指示書を書く**（日本語）。状況、やること、触ってよいファイル、完了の条件、最終報告の形式（`docs/prompts/report.schema.json`）を書く。
2. **隔離した作業ツリーを作る**: `git worktree add --detach <別のフォルダー> <基準のコミット>`。
3. **呼ぶ**（鍵は、Codex に必要なものだけを環境に残す）:

```powershell
codex exec -C <作業ツリー> -m gpt-6.2-sol --effort xhigh -s workspace-write -c 'approval_policy="never"' --ephemeral --json --output-schema docs/prompts/report.schema.json -o <最終報告の出力先> - < <指示書>
```

   強度の目安: 小さい作業は `high`、中くらいは `xhigh`、核心のアルゴリズム・設計・難しい不具合は `ultra`。
4. **Codex の報告を信じず、実差分と実行結果で検収する**: 変更されたファイルの範囲、`npm test`、`npm run e2e`、差分ファズ、変異テスト（`tools/`）。
5. **記録する**: モデル・要求した強度・時刻・トークンを `ops/records/codex-calls.jsonl` に 1 行足す。
6. コミットと push は人（PM）が行う。`main` には送らない。PR を出して、Merge は CEO に任せる。

## 5. 運用の決まり（コードで強制しているものと、人が守るもの）

- AI は commit も push もしない（ハーネスの中でも、手動の呼び出しでも）。
- `main` への直接 push・自動 Merge・force push・自分の PR の承認は禁止。
- AI を呼ぶ前に、回数と強度を管理者に伝えて承認を得る（費用がかかるため）。
- **スケジューラ登録（`schedule install`）と 24 時間の無人運用は、CEO が承認するまで行わない。**
- 失敗や使用量の上限に達したときは、PM が代わりに実装せず、作業を待たせる。
- 実行していないことを「確認済み」と書かない。成功を、シミュレーション（偽の AI）と実機（本物）で分けて書く。

## 6. 別の PC で、これまでの続きをする

1. `git clone` して `HANDOVER.md` を読む。
2. 上の 1・2 を済ませる（インストール、認証）。
3. `npm run harness:doctor` が NG なしになることを確認する。
4. 新しい Claude セッションに、`HANDOVER.md` の「新しい Claude セッションの始め方」の文を貼る。
5. 実行時の状態（`pm-tools/harness/state/`）は PC ごとで、リポジトリには入っていない。新しい PC では、空の状態から始まる。これまでの決定と記録は、`docs/PROGRESS.md`、`pm-tools/ops/` にある。
