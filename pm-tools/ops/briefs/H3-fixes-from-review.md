# H3 — H1・H2 の検収で見つかった 4 件を直す

あなたは「冷蔵庫にあるもので、何作る？」リポジトリの開発者です。**このタスクの納期は約 25 分です。** 下の 4 件だけを直してください。範囲を広げないでください。

## 状況（PM が確認した事実）

この作業ツリーには、直前の 2 つの作業（H1: ハーネスの移植性、H2: 開発サーバーと CI）の結果がすでに入っています（コミット済み。`git show --stat HEAD` で見られます）。PM が実差分を読み、実行して、次の 4 件を見つけました。いずれも PM が自分で再現しています。

### 修正 1（H2、重要）— 開発サーバーが、Windows の 8.3 短縮名を含むパスで `/` を 403 にする

- 再現: ルートのパスに短縮名（例: `C:\Users\ALICE~1\...`）が含まれる環境で、`createServer({ root })` を作り、`GET /` を送ると 403 になる。Windows では、一時ディレクトリ（`os.tmpdir()`）がこの形で返る環境がある。
- 原因（PM が実測）: `scripts/serve.js` の `createServer` は、ルートを `fs.realpathSync(root)`（JS 実装。**短縮名を展開しない**）で求め、リクエストごとのパスは `fs/promises` の `realpath`（**短縮名を展開する**）で求めて比べている。そのため、ルートが短縮名のままで、対象が展開済みのパスになり、`path.relative` が `..` で始まって「ルートの外」と判定される。
- 直し方: ルートを求める関数と、対象を求める関数を、**同じ実装にそろえる**。`realpathSync.native`（同期）と `fs.promises.realpath`（非同期）はどちらも展開する。起動時のルートを `fs.realpathSync.native` にするのが最小。ほかの判定（`..` 検査、`.` で始まる要素、`node_modules`・`pm-tools`・`scripts` の遮断、ディレクトリのリンク）は**変えない**。
- 試験: `tests/unit/serve.test.js` に、**ルートを短縮名で渡しても `/` が 200** になる試験を足す。Windows 以外、または短縮名を作れない環境では、`t.skip` する（理由を書く）。短縮名は、実在のディレクトリから `cmd.exe /d /s /c "for %I in (\"<dir>\") do @echo %~sI"`（`windowsVerbatimArguments: true`）で得られる（既存の例が `pm-tools/harness/selftest/unit.mjs` の「short path」付近にあります。参考にしてよいが、書き換えない）。短縮名が得られないとき（8.3 が無効のボリューム）もスキップ。

### 修正 2（H1、重要）— `pm-tools/.env.example` をそのままコピーすると、ハーネスのすべてのコマンドが失敗する

- 再現: `pm-tools/.env.example` を `.env` にコピーして（中身は変えない）読み込ませると、`node pm-tools/harness/run.mjs status` も `doctor` も `harness: [unknown] 設定が不正です: allowedRepos は空でない owner/repo の一覧を指定してください` で終了コード 1 になる。原因は、見本の `HARNESS_ALLOWED_REPOS=`（空の値）が、`lib/config.mjs` の `loadConfig` で「環境変数が設定されている」と扱われ、空の一覧になるため。同じことが `HARNESS_REPO=` / `HARNESS_STATE_DIR=` / `HARNESS_WORKTREE_ROOT=`（空）でも起きうる（`HARNESS_REPO=` は `repo は絶対パス` で失敗する）。
- 直し方: `lib/config.mjs` の `loadConfig` で、`HARNESS_REPO` / `HARNESS_STATE_DIR` / `HARNESS_WORKTREE_ROOT` / `HARNESS_ALLOWED_REPOS` は、**空文字列（空白だけを含む）なら「未設定」として無視**する。値があるのに不正（相対パス、`owner/repo` の形でない、など）なときは、今までどおり明確なエラーにする。`run.mjs` などで直接 `process.env` を見ている同種の箇所があれば同様に。
- 試験: `selftest/unit.mjs` に、「空の値の 4 変数は無視されて既定値になる」「空白だけの値も無視」「`HARNESS_ALLOWED_REPOS=,` や不正な形は今までどおりエラー」を足す。さらに、`pm-tools/.env.example` を実際に読み込んで（`parseEnv` で）得た全変数を環境として `loadConfig` に渡し、**例外なく既定値で通る**ことを確かめる試験を足す（見本が壊れていないことを守る）。

### 修正 3（H1）— 次の変更が試験で守られていない（PM が 1 行ずつ壊して確かめた）

- (a) `lib/proc.mjs` の `runChild` の `detached: !IS_WIN`（POSIX で子をプロセスグループにする）。これを外しても、既存の試験は全件成功する。この PC は Windows で、POSIX の試験は実行できない。→ **Windows でも実行できる形で守る**: `spawn` の呼び出しをモックする（`node:test` の `mock` と、`syncBuiltinESMExports` を使う既存の方法が `selftest/unit.mjs` にある。参考にしてよい）か、`runChild` が `spawn` に渡すオプションを組み立てる小さな純粋関数（`spawnOptions(platform, cwd, env, stdio)` のようなもの）に切り出し、`platform` が `'linux'`・`'darwin'` のとき `detached: true`、`'win32'` のとき `detached` が真にならないことを試験する。後者のほうが簡単。切り出すときも、`windowsHide: true` などの既存のオプションは保つ。
- (b) `lib/doctor.mjs` の出力の `redact(...)`。外しても、試験は全件成功する。→ `selftest/unit.mjs` の doctor の試験に、**出力に、鍵の形をした文字列・個人のパス（`C:\Users\alice\...`）・メールアドレスを返すコマンド**（`--version` の出力に混ぜる）を使ったとき、画面の出力にそれらが含まれないことを確かめる行を足す。鍵の形は、実行時に組み立てる（ソースに鍵の形を書かない。`fixture.mjs` の `FAKE_SK` を使ってよい）。個人のパスの例は、既存の試験が使っている架空の `alice` のままでよい。

### 修正 4（H1・小）— 文書の誤りに近い、設定の矛盾

`pm-tools/.env.example` のコメント「既定の一覧を使う場合はこの行を削除してください」は、修正 2 が入ると不要になる。**空のままでよい**という説明に直す（日本語、1 行）。ほかの行は変えない。

## 触ってよいファイル

- `scripts/serve.js`、`tests/unit/serve.test.js`
- `pm-tools/harness/lib/config.mjs`、`pm-tools/harness/lib/proc.mjs`、`pm-tools/harness/lib/doctor.mjs`（修正 3(b) で、必要な場合だけ）
- `pm-tools/harness/selftest/unit.mjs`
- `pm-tools/.env.example`

**これ以外は変更禁止**です。`pm-tools/**/*.md`、`.github/`、`package.json`、`src/`、`tests/` の既存ファイル、`docs/` には触れないでください。

- `pm-tools/` の下に、`*.test.*`・`*-test.*`・`*_test.*`・`test-*`・`test.*` という名前のファイルと、`test` ディレクトリを作らない。
- 新しい依存ライブラリは使わない。`git commit` / `git push` / ブランチ操作はしない。ネットワークと外部 API は使わない。
- 既存の試験を弱めない（削除・緩和しない）。

## 完了の条件

- `node --check` で、触ったすべての `.js` / `.mjs` が構文エラーなし。
- サンドボックスで子プロセスが起動できる場合は `npm test` と `node pm-tools/harness/selftest/unit.mjs`、起動できない場合は `node --test --test-isolation=none` で代用して、全件成功（件数を報告。`npm test` は現在 256 件、ハーネスの unit は 33 件）。**`integration.mjs` は実行しない**（PM が別に実行します）。
- 修正 1 と 2 は、**修正を一時的に外したら、足した試験が失敗する**ことを確かめる（確かめた方法と結果を報告）。
- 実行したコマンドと結果を、実際の出力どおりに報告する。実行できなかったものは `not_verified` に書く。
- 最終メッセージは `docs/prompts/report.schema.json` に従う JSON 1 つ。
