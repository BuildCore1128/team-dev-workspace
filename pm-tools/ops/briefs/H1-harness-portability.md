# H1 — ハーネスを「別の PC・別の人」でも動く形に直す（移植性と鍵の取り扱い）

あなたは「冷蔵庫にあるもので、何作る？」リポジトリの開発者です。**このタスクの納期は約 40 分です。** 下の「やること」だけをやってください。範囲を広げないでください。

## 状況（PM が確認した事実）

- この作業ツリーはリポジトリ全体です。`pm-tools/` は、これまで本体リポジトリの外にあった PM の道具を、リポジトリの中に取り込んだものです。
  - `pm-tools/harness/` — 自律開発ハーネス（Node 22 以上、依存ライブラリなし、ESM の `.mjs`）。`run.mjs` が CLI、`lib/*.mjs` が部品、`selftest/` が試験です。`selftest/unit.mjs` は部品の試験、`selftest/integration.mjs` は偽の AI を使った結合試験、`selftest/live-smoke.mjs` は本物の AI を呼ぶ手動の確認です（**あなたは実行しない**）。
  - `pm-tools/tools/` — 受け入れ・差分ファズ・変異テストの道具と、独立した参照実装 `tools/reference/`。
- PM が取り込み時に機械的な改名を済ませてあります。**元に戻さないこと。新しいファイルにも同じ規則を守ること。** ルートの `npm test`（`node --test`）が `pm-tools` の試験を拾って誤動作しないよう、`harness/test/` を `harness/selftest/` に、`unit.test.mjs` を `unit.mjs` に、`integration.test.mjs` を `integration.mjs` に、`reference/` を `tools/reference/` に改名しました。`pm-tools/` の下に、`*.test.*`・`*-test.*`・`*_test.*`・`test-*`・`test.*` という名前のファイルと、`test` という名前のディレクトリを作らないでください。
- 目的: CEO の別の PC や、チームの他の人が `git clone` だけでハーネスを使えるようにする。Windows が最優先。macOS / Linux は「コードの上で動く形」にする（この PC は Windows で、他の OS では実行できません）。個人のパス・個人名・鍵を、コードにも試験にも残さない。
- PM が実測した問題:
  1. `lib/config.mjs` の `repo` の既定値は、リポジトリの**隣**の `team-dev-workspace` を指す。今はハーネスがリポジトリの**中**（`<repo>/pm-tools/harness`）にある。
  2. `baseBranch` の既定値が古い（`feature/recipe-app-v1`）。
  3. `lib/agents.mjs` の `agentEnv` が除くのは、GitHub・AWS・Azure と、相手に不要な Anthropic / OpenAI 系だけ。`GEMINI_API_KEY` や `GOOGLE_API_KEY` のような別会社の鍵は、Claude / Codex の子プロセスにそのまま渡る。
  4. `lib/util.mjs` の `SECRET_PATTERNS` に Google 系の鍵の形が無い。
  5. `selftest/unit.mjs` と `selftest/integration.mjs` に、鍵の形をした偽の文字列がそのまま書いてあり、秘密情報スキャナ（GitHub の push 保護など）が誤検出しうる。
  6. Windows で `where.exe claude` の先頭が、起動できない拡張子なしのシム（npm のグローバルインストール）になりうる。
  7. `lib/proc.mjs` の子プロセスは POSIX で `detached` ではなく、`killTree` の `process.kill(-pid)` が効かない。

## やること

### 1. 既定値と、場所に依存しない設定（`lib/config.mjs` と、それを使う箇所）

- `repo` の既定値は、このハーネスを含むリポジトリのルート（`path.resolve(HARNESS_DIR, '..', '..')`）。環境変数 `HARNESS_REPO`（絶対パス）で上書きできる。
- `baseBranch` の既定値は `origin/main`。`doctor.mjs` の基準ブランチの確認は、`refs/heads/` 固定ではなく `git rev-parse --verify --quiet <ref>` にして、ローカルブランチでもリモート追跡ブランチでも判定できるようにする。`origin/main` を基準にしたとき、`baseRef`（`lib/git.mjs`）・`baseIsMerged`（`lib/pr.mjs`）・doctor の push の dry-run・PR 本文の「依存関係」の文が、矛盾なく動くようにする。基準にローカルブランチを明示した場合（既存の結合試験は `baseBranch: 'main'` と `'feature/v1'` を使う）の挙動は変えない。
- `worktreeRoot` の既定値: Windows は `%LOCALAPPDATA%\recipe-harness\wt`（今のまま）。それ以外は `$XDG_DATA_HOME/recipe-harness/wt`（未設定なら `~/.local/share/recipe-harness/wt`）。環境変数 `HARNESS_WORKTREE_ROOT` で上書きできる。
- `allowedRepos`: 既定値は今のまま。環境変数 `HARNESS_ALLOWED_REPOS`（カンマ区切り）で上書きできる（フォークで使う人のため）。空や不正な形は `validateConfig` が拒否する。
- 環境変数による上書きの優先順位は、`state/config.json` と `loadConfig(overrides)` の引数より**弱い**（試験が環境に左右されないように）。優先順位の試験を足す。
- `lib/util.mjs` の `longPath` のコメントにある、実在の個人名を含む Windows のパスの例を、架空の例（`C:\Users\ALICE~1\...`）に直す。コードの中に、実在の個人名や PC のパスを残さない。

### 2. 鍵・秘密情報の取り扱い

- `SECRET_PATTERNS`（`lib/util.mjs`）に Google 系を足す。
  - `AIza` に続く英数字・`_`・`-` が 35 文字。
  - 新形式の `AQ.` に続く英数字・`_`・`-` が 30 文字以上（語頭は `\b`）。
  - OAuth のアクセストークン `ya29.` に続く 20 文字以上。
  - クライアントシークレット `GOCSPX-` に続く 20 文字以上。
  - `findLeaks` が検出し、`redact` が伏せ字にすること。
- `agentEnv`（`lib/agents.mjs`）: 名前に `KEY`・`TOKEN`・`SECRET`・`PASSWORD`・`CREDENTIAL` を含む環境変数は、**そのツールの許可リストにあるものだけ**を子プロセスに渡す。
  - claude の許可リスト: `ANTHROPIC_API_KEY`、`ANTHROPIC_AUTH_TOKEN`、`CLAUDE_CODE_OAUTH_TOKEN`。
  - codex の許可リスト: `OPENAI_API_KEY`、`CODEX_API_KEY`。
  - それ以外（`GEMINI_API_KEY`、`GOOGLE_API_KEY`、`NPM_TOKEN`、`HF_TOKEN`、任意の `*_SECRET` など）は渡さない。
  - 加えて、`GEMINI_`・`GOOGLE_`・`VERTEX_` で始まる変数は、名前に上の語を含まなくても渡さない。
  - 今ある除外（GitHub・AWS・Azure・相手に不要な Anthropic / OpenAI / Claude セッション系）と、既存の試験の期待（`selftest/unit.mjs` の「agentEnv / cleanEnv」）は保つ。`cleanEnv`（`lib/gates.mjs`、ゲート用）は変更しない。
- `selftest/unit.mjs` と `selftest/integration.mjs` にある、鍵・トークン・秘密鍵の形をした文字列リテラルを、**実行時に組み立てる**形に直す。接頭辞と本体を別々の文字列にして `join` でつなぐ。ヘルパー関数を 1 つ作ってよい。ソースファイルに鍵の形が 1 つも残らないこと（受け入れの検索は後述）。`C:\Users\alice\Desktop\x` のような**架空の**ユーザーパスは、個人情報検出の試験なので、そのままでよい。
- 上の Google の形について、「`findLeaks` が検出する」「`redact` が伏せる」「正常な文字列は誤検出しない」を確かめる試験を足す（試験用の偽の鍵も実行時に組み立てる）。`agentEnv` の許可リストの試験も足す。

### 3. 環境変数ファイルの読み込み（`run.mjs`）と見本（`pm-tools/.env.example`）

- `run.mjs` の先頭（`loadConfig` の前）で、次の順に環境変数ファイルを読む（上が強い）。**すでに設定されている環境変数は上書きしない**。`process.loadEnvFile` が使えればそれを、無ければ `node:util` の `parseEnv` で代用する。
  1. 実際の環境変数。
  2. 環境変数 `HARNESS_ENV_FILE` が指すファイル。
  3. 鍵置き場の `harness.env`。Windows は `%LOCALAPPDATA%\recipe-harness\secrets\harness.env`、それ以外は `$XDG_CONFIG_HOME/recipe-harness/secrets/harness.env`（未設定なら `~/.config/recipe-harness/secrets/harness.env`）。
  4. `pm-tools/.env`。
- ファイルが無いのは正常。読んだ値は、**画面にもログにも出さない**。環境変数 `HARNESS_NO_ENV_FILE=1` のときは何も読まない。
- `selftest/fixture.mjs` が起動する `run.mjs` と、`unit.mjs`・`integration.mjs` の試験が、人の `.env` や鍵置き場に左右されないよう、試験側で `HARNESS_NO_ENV_FILE=1` を設定する。
- `pm-tools/.env.example` を新規作成する。日本語のコメントを付け、**変数名だけ書き、値は空**にする。
  - 変数: `ANTHROPIC_API_KEY`、`OPENAI_API_KEY`、`HARNESS_GITHUB_TOKEN`（`gh auth login` を使うなら不要）、`HARNESS_REPO`、`HARNESS_STATE_DIR`、`HARNESS_WORKTREE_ROOT`、`HARNESS_ALLOWED_REPOS`、`HARNESS_ENV_FILE`、`E2E_BROWSER`、`CODEX_JS`。
  - `ANTHROPIC_BASE_URL` と `OPENAI_BASE_URL` は、ゲートウェイを使う人だけが自分の `.env` に書くものなので、コメントアウトした名前だけを書く（例の URL を書かない）。
  - 冒頭に「アプリ本体・`npm test`・`npm run e2e` には不要」と書く。

### 4. 外部ツールの見つけ方（`lib/agents.mjs`、`lib/proc.mjs`、`lib/browser.mjs`、`lib/doctor.mjs`）

- `resolveClaude`: Windows では、`where.exe claude` の結果から `.exe` を優先する。無ければ npm のグローバルインストールの配置（シムと同じ場所の `node_modules/@anthropic-ai/claude-code/bin/claude.exe`）を探す。それも無ければ、原因が分かるメッセージで失敗する。拡張子なしのシムや `.cmd` を、そのまま `spawn` しない。POSIX では `which claude`。候補の選び方は、`where` の結果の一覧と `exists` 関数を引数に取る**純粋な関数**にして、試験できるようにする。偽のディレクトリ構成で、「`.exe` がある」「npm の配置だけある」「何も無い」の 3 通りを試験する。
- `resolveCodex`: 今の挙動（`CODEX_JS`、Windows の `codex.cmd` から `codex.js` を探す）を保つ。`codex.exe`（ネイティブ版）と POSIX（npm のシンボリックリンク配置は、シム自体を実行できる）も、同じ形の純粋な関数と試験で確かめる。
- `proc.mjs`: POSIX では子プロセスを `detached: true` で起動し、`killTree` が `process.kill(-pid, 'SIGKILL')` で**プロセスグループごと**止められるようにする（Windows の挙動は変えない）。POSIX だけで走る試験を足す（`process.platform === 'win32'` ならスキップ）。孫プロセスを起こす子を起動し、`killTree` したあとに、親も孫も死んでいることを確かめる。**この PC は Windows なので、この試験は実行できません。`not_verified` に書いてください。**
- `browser.mjs`: `tests/e2e/cdp.mjs` の `findBrowser` と同じ候補にそろえる（macOS の Edge・Chromium、Linux で `which` を使って探す 5 種）。`tests/` は読むだけで、編集しない。
- `doctor.mjs`: 次を加える。AI や外部サービスは呼ばない。
  - Node のバージョン（22 以上）。
  - `git` と `gh` の有無とバージョン。
  - `claude --version` と `codex --version`（ローカルで完結するもの）。
  - 環境変数ファイルの探索場所と、見つかったかどうか。見つかった変数は**名前だけ**を表示し、値は出さない。
  - `pm-tools/.env` が `git check-ignore` で無視されているか（無視されていなければ NG）。
  - `GEMINI_*` / `GOOGLE_*` が環境にあれば、「ハーネスは AI の子プロセスに渡しません」と INFO で知らせる。
  - `--check-login` を付けたときだけ、`claude auth status` と `codex login status` を実行し、**終了コードだけ**を表示する（出力の本文は捨てる）。
  - 出力に、鍵の値・個人のパス・メールアドレスを出さない。
- `schedule.mjs`: **変更しない**（スケジューラは CEO が承認するまで登録しない。`schedule install` を実行しない）。

### 5. 文言の整合

- `run.mjs` と `selftest/*.mjs` の先頭のコメントや、使い方の文字列にある旧パス（`harness/test/unit.test.mjs` など）を、新しいパス（`pm-tools/harness/selftest/unit.mjs` など）に直す。

## 触ってよいファイル

`pm-tools/harness/**` のうち `*.md` 以外（コードと試験）。新規ファイルは `pm-tools/.env.example` だけ。

**これ以外は変更禁止**です。特に `pm-tools/**/*.md`、`pm-tools/tools/**`、`src/`、`tests/`、`docs/`、ルートの `package.json`・`README.md`・`AGENTS.md`・`.gitignore` には触れないでください。文書の直しが必要だと思った点は、編集せず `open_questions` に書いてください（PM が直します）。

- 新しい依存ライブラリは使わない。
- `git commit` / `git push` / ブランチ操作はしない。
- ネットワークと外部 API は使わない。

## 完了の条件

- `node --check` で、`pm-tools/harness/**/*.mjs` のすべてが構文エラーなし。
- 可能なら `node pm-tools/harness/selftest/unit.mjs` が全件成功する（件数を報告）。サンドボックスで子プロセスが起動できず（`spawn EPERM` など）実行できないときは、無理をせず `not_verified` に理由を書く。**`integration.mjs` と `live-smoke.mjs` は実行しない**（長く、PM が別に実行します）。
- 次の検索が `pm-tools/` 全体で 0 件。ただし、パターンの定義そのもの（`lib/util.mjs` の `SECRET_PATTERNS`）は除く。
  - この PC の個人情報: OS のユーザー名（`node -e "console.log(require('os').userInfo().username)"` で得られる値）、その Windows 8.3 短縮名（`~1` を含む形）、ホームディレクトリの下にある日本語名の個人用フォルダー名。検索にだけ使い、**実際の値をソース・コメント・報告に書かない**（報告には件数だけを書く）。
  - 鍵の形: `sk-` に 16 文字以上が続くもの、`gh[pousr]_` に 20 文字以上が続くもの、`github_pat_`、`AKIA` に 16 文字が続くもの、`BEGIN ... PRIVATE KEY`、`AIza`、`AQ.`、`ya29.`、`GOCSPX-`。
- 実行したコマンドと結果を、実際の出力どおりに報告する。実行できなかったものは `not_verified` に書く。
- 最終メッセージは `docs/prompts/report.schema.json` に従う JSON 1 つ。
