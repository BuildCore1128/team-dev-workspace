# セットアップで困ったとき

最終更新: 2026-12-31。**この文書の「確認済み」は、2026-12-31 に Windows 11（Node 24、Edge 159）で実際に再現・実行した項目だけ**です。それ以外は「未確認」と書いてあります。

## 1. 先にやること

```powershell
node --version     # v22.9.0 以上
npm run setup      # 環境の確認だけ（何もインストールしない・何も書かない）
```

## 2. よくある失敗

| 症状 | 原因 | 対処 | 確認 |
| --- | --- | --- | --- |
| `node` が見つからない | Node.js が無い／PATH に無い | Windows: `winget install OpenJS.NodeJS.LTS`（入れたら、PowerShell を開き直す）。macOS: `brew install node`。Linux: nvm（`.nvmrc` あり） | 未確認（手順は各ツールの公式の方法） |
| `npm test` が 1 件も動かず終わる | Node が古い | `node --version` が 22.9 未満なら入れ替える | 未確認 |
| `npm test` の 1 件が `package-lock.json must not exist` で失敗 | 誰かが `npm install` を実行して `package-lock.json` ができた | そのファイルを削除する（`Remove-Item package-lock.json`）。`.npmrc` があれば、通常は作られない | 確認済み（依存ゼロでも `npm install` はロックファイルを作る。`.npmrc` の `package-lock=false` で作られなくなる） |
| `npm run e2e` が `No Chrome/Edge found` | ブラウザが無い／標準の場所に無い | Chrome か Edge を入れる。または環境変数 `E2E_BROWSER` に実行ファイルのパスを入れる（PowerShell: `$env:E2E_BROWSER = "C:\Program Files\Google\Chrome\Application\chrome.exe"`） | 未確認（メッセージはコードの文言） |
| `npm run e2e` で、ブラウザが起動直後に終了する | 会社の端末のセキュリティ、サンドボックス内での実行、権限 | 通常の PowerShell から実行する。Linux の CI やコンテナでは `--no-sandbox` が要る場合がある（CI は専用の設定済み） | Codex のサンドボックス内で再現。通常の PowerShell では成功 |
| `npm start` が「ポートは使用中」で終わる | 8080 を別のプログラムが使っている | `npm start -- --port 8090`、または環境変数 `PORT` | 未確認（`scripts/serve.js` の仕様） |
| `npm start` で開いたページが `403 Forbidden` | リポジトリのパスに、Windows の短い名前（`ABCDEF~1` のような 8.3 形式）が含まれると、以前の版のサーバーは配信先を「リポジトリの外」と誤判定した | 最新の版にする（修正済み）。直らないときは `npm start -- --root <リポジトリの絶対パス>` | 確認済み（短い名前のパスで再現し、修正後に 200 になることを実測。`tests/unit/serve.test.js` に回帰テスト） |
| `npm start` で `pm-tools/…` や `scripts/…` や `.env` を開こうとすると 403 | 設計どおり。開発用サーバーは、隠しファイル（`.` で始まる名前）、`node_modules`、`pm-tools`、`scripts`、リポジトリの外を指す `..`・シンボリックリンク・ジャンクションを配信しない（鍵や AI の設定が、ブラウザから見えないようにするため）。それ以外のファイル（`docs/` など）は配信する | これは **開発用で、公開用ではない**。`127.0.0.1` だけで待ち受ける。外に公開しない | 確認済み（`tests/unit/serve.test.js`） |
| 日本語がコマンドプロンプトで文字化けする | `cmd.exe` の文字コード | PowerShell か Windows Terminal を使う。`start.cmd` は ASCII だけで書いてある | 未確認（`start.cmd` は本物の `cmd.exe` で実行して起動を確認した。文字化けの再現はしていない） |
| `git clone` した直後に、ファイルが「変更済み」と出る | 改行コード（Windows の `core.autocrlf=true`）。リポジトリの中身は LF | 見かけだけの差。`git status` が空なら問題なし。`git diff` に差が出るなら `git add --renormalize .` は **しない**（相談する） | 確認済み（リポジトリは LF、`autocrlf=true` の PC では作業ツリーが CRLF になる） |
| `gh` の操作で 403 | 書き込み権限が無い | リポジトリ管理者（CEO）に、共同編集者として招待してもらう。**権限を回避しない** | 確認済み（過去に 403 を実際に確認） |
| `git push` が `main` で拒否される | `main` は保護されている | ブランチを作って push し、PR を出す。Merge は管理者だけ | 確認済み |
| PowerShell で `.ps1` が実行できない | 実行ポリシー | このリポジトリの手順は `.ps1` を使いません（`npm run …`、`node …`、`start.cmd`）。 | — |

## 3. AI 開発ハーネス（`pm-tools/`）で困ったとき

| 症状 | 原因 | 対処 |
| --- | --- | --- |
| `claude コマンドが見つかりません` / `codex コマンドが見つかりません` | CLI が入っていない／PATH に無い | `pm-tools/README.md` の「導入」を見る。入れたら、PowerShell を開き直す |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` が「未設定」 | 鍵が無い | `claude` と `codex login` でログインするか、`pm-tools/.env` に書く（`pm-tools/.env.example` を参照）。**鍵をチャットやコミットに貼らない** |
| `gh が github.com にログイン済み` が NG | `gh auth login` が未実施 | `gh auth login -h github.com` |
| doctor の「push 権限（dry-run）」が NG | 書き込み権限が無い | 管理者に招待してもらう |
| doctor が `NG git の作者（user.name・user.email）` を出す。または、ハーネスの試験・実行が `Author identity unknown` / `Please tell me who you are` で止まる | この PC・この実行環境に git の作者（`user.name`・`user.email`）が無い。ハーネスは、作業の結果を **あなたの作者で** コミットする設計（コミットできるのはハーネスだけ）。GitHub Actions のランナーも、既定では作者が無い | `git config --global user.name "<名前>"` と `git config --global user.email "<メール>"`。確認は `npm run harness:doctor`（値は表示しない）。試験は作者が無くても動く（`selftest/fixture.mjs` が試験用の作者を入れる） |
| doctor が `NG 基準ブランチ` を出して終了コード 1 | `git clone --single-branch` や `--depth 1 --branch <ブランチ>` で取得したため、`origin/main` がない（通常の `git clone` では起きない） | doctor の行に出る `git fetch origin main:refs/remotes/origin/main` を実行してから、もう一度 doctor（2027-01-01 から、doctor が直し方を表示する。`BACKLOG.md` #18） |
| 作業が `PR_PENDING`（理由 `approval-required`）で止まる | 外部への送信（push・PR 作成）の承認が無い。承認ファイル `pm-tools/harness/state/approvals.json`（`HARNESS_STATE_DIR` を変えていれば、その下）に、有効な承認（操作・リポジトリ・ブランチ・期限・回数）が無い。`status` の理由に、どの条件で落ちたかが出る | **CEO が承認ファイルを書く**（ハーネスと AI は書けない）。書式は `pm-tools/harness/README.md` の「外部送信の承認」。書けば、次の再確認（最大 8 時間）で自動的に進む |
| 作業が `BLOCKED`（`git`）で、理由が「検収した内容と、push しようとしている内容が一致しません」または「PR の head と、検収した commit が一致しません」 | 検収のあとに作業ツリーが変わった、基準が動いた、または push された commit と PR の head が違う（`BACKLOG.md` #4） | 原因を確認し、`unblock` でゲートと検収からやり直す。何が変わったかを確認せずに戻さない |
| 作業が `BLOCKED`（`environment`）で、理由が「UI を変更するタスクですが、e2e を実行しない設定です」「e2e のファイルがありません」「シナリオ数が下限を下回っています」 | UI を変えるタスクでは、ブラウザでの e2e が必須（`BACKLOG.md` #1）。e2e の設定・ファイル・シナリオ数が足りない | `gates.e2e` の設定と `tests/e2e/ui.e2e.mjs` を確認する。下限は `gates.e2eMinScenarios`（既定 52） |
| 作業が `BLOCKED` で止まる | 種類は `node pm-tools/harness/run.mjs status` に出る | `pm-tools/harness/README.md` の「止まったとき」 |
| 実行中に止めたい | — | `node pm-tools/harness/run.mjs stop`（解除は `resume`） |
| 鍵を誤ってチャットやコミットに出した | — | **その鍵を、発行元の画面で無効にして再発行する**。コミットしてしまったら、push する前なら、そのコミットを作り直す（まだ誰にも渡っていないので、自分のブランチなら可）。push してしまったら、管理者に知らせる。履歴の書き換えは勝手にしない |

## 4. 動作を確認した環境

| 環境 | 結果 |
| --- | --- |
| Windows 11、Node 24.18、Edge 159 | 手元の作業ツリーと、GitHub から `git clone` した空のディレクトリの両方で、`npm test` 257 件、`npm run e2e` 52 件、ハーネスの部品の試験 38 件（1 件スキップ。H4 のあとは 39 件、1 件スキップ）、ハーネスの統合試験 38 件が成功。詳細は `pm-tools/ops/records/2026-12-31-handover-pr11-verification.txt` |
| Ubuntu、macOS（GitHub Actions のランナー）、Node 22・24 | `npm test` 257 件（Windows 専用の 1 件をスキップ）、ハーネスの部品の試験 38 件（1 件スキップ）、画面テスト 52 件（Ubuntu は Chrome、macOS は Chrome）が成功（PR #11 の CI、2026-12-31）。ハーネスの統合試験（手動の CI ジョブ）は、Ubuntu の 1 回目が 38 件中 28 件失敗（git の作者が無い環境のため。H4 で修正。修正後の再実行は 38 件中 38 件成功）。macOS の統合試験は未実行 |
| 人が操作する macOS・Linux の PC | **未確認**（`start.sh` の実行、`--open` によるブラウザの自動起動は、まだ誰も試していない。CI は実行しない） |
| Safari、Firefox、スマートフォン実機、Windows の日本語入力での実操作 | **未確認** |

## 5. 試験が止まったとき

`npm run verify:all` で、各試験を順番に実行します。番人は試験の出力をそのまま表示し、出力がない間も 10 秒ごとに経過時間と最後の出力からの時間を表示します。`npm run verify:all -- --list` で対象と時間の上限を確認できます。`npm run verify:all -- --only test,worker:e2e` で対象を絞れます。

- `.tmp/guard/*.log` に標準出力と標準エラーの全文が入ります。最後に出力された行を確認すると、どこまで進んだかを調べられます。
- `.tmp/guard/*.result.json` の `outcome`、`exitCode`、`lastOutputAgoMs` で、終了理由、終了コード、最後の出力から終了までの時間（ミリ秒）を確認できます。試験名に含まれる `:` はファイル名では `%3A` になります。同じ試験を再実行すると、その試験のログと結果が上書きされます。
- 個別の番人の終了コードは、`0` が成功、`124` が全体の時間切れ、`125` が無出力の時間切れ、`2` が使い方の誤りです。試験自身の非 0 の終了コードもそのまま記録されるため、`outcome` と併せて確認してください。`verify:all` は全件成功で `0`、失敗や時間切れが 1 件でもあれば `1` を返します。

番人を通さずに `| tail` で出力を隠すと、試験が止まった箇所を追えなくなります。手動で止める必要があるときは、自分が起動したプロセスの PID を確認して、その PID を指定してください。名前やポートでまとめて止めると、別の作業で使っているプロセスも止まることがあります。
