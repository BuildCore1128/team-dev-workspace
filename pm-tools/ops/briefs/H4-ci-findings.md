# H4 — CI（Ubuntu）で見つかった「git の作者名・メールが無い環境で、ハーネスの統合試験が落ちる」問題を直す

あなたは「冷蔵庫にあるもので、何作る？」リポジトリの開発者です。**このタスクの納期は約 25 分です。** 下の 2 件だけを直してください。範囲を広げないでください。

## 状況（PM が確認した事実）

この作業ツリーには、直前までの作業（H1〜H3）の結果が入っています（コミット済み。`git log -3` で見られます）。GitHub Actions の Ubuntu で、手動実行用のジョブ `harness-integration`（`node pm-tools/harness/selftest/integration.mjs`）を初めて実行したところ、**38 件中 28 件が失敗**しました（成功 10 件）。Windows（この開発 PC）では 38 件すべて成功していました。

PM が原因を調べ、**git の作者名・メールが未設定の環境を手元で再現**したところ、**同じ 28 件が、同じ種類の失敗**になりました（残りの 10 件は成功）。原因は 1 つです。

- ハーネス本体の `lib/git.mjs` の `commitAll` は、設計どおり、**利用者の git の設定（`user.name`・`user.email`）で commit する**。新しい PC や CI のランナーのように、これらが未設定の環境では、`git commit` が `Author identity unknown` / `Please tell me who you are` で失敗し、タスクは `BLOCKED(git)` になる。
- selftest の `selftest/fixture.mjs` の `git()` は、**自分が直接実行する git だけ**に `-c user.name=Fixture -c user.email=fixture@example.invalid` を付けている。ハーネス本体（`tick` の中の commit）や `run.mjs` の子プロセスが実行する commit には付かない。つまり selftest は、**実行する人の PC に、グローバルの git の識別子が設定済みであること**に、暗黙に依存している。
- 失敗の連鎖: 最初の commit の失敗で、タスクが `BLOCKED` になり、あとの段階に進めない。そのため、多くの試験が `PR_PENDING` に届かず失敗する。assert の食い違い、`Cannot read properties of undefined`、「Codex の起動を待つ」タイムアウトは、いずれもこの連鎖の結果。

### 識別子が無い環境の再現方法（この手順で、PM が 28 件の失敗を再現した）

1. 一時ファイルに、次の 2 行だけの git 設定ファイルを作る（`useConfigOnly` により、git は識別子を推測せず、必ず失敗する）:

   ```text
   [user]
   	useConfigOnly = true
   ```

2. 次の環境で実行する: 環境変数 `GIT_CONFIG_GLOBAL` にそのファイルのパス、`GIT_CONFIG_NOSYSTEM` に `1`。`EMAIL`、`GIT_AUTHOR_NAME`、`GIT_AUTHOR_EMAIL`、`GIT_COMMITTER_NAME`、`GIT_COMMITTER_EMAIL` は**未設定**にする。
3. 確認: この環境では、普通のリポジトリでの `git commit` が `Author identity unknown` で失敗する。

PowerShell の例:

```powershell
$cfg = Join-Path $env:TEMP 'no-identity.gitconfig'
Set-Content -LiteralPath $cfg -Value "[user]`n`tuseConfigOnly = true`n" -Encoding ascii
$env:GIT_CONFIG_GLOBAL = $cfg; $env:GIT_CONFIG_NOSYSTEM = '1'
foreach ($n in 'EMAIL','GIT_AUTHOR_NAME','GIT_AUTHOR_EMAIL','GIT_COMMITTER_NAME','GIT_COMMITTER_EMAIL') { Remove-Item "Env:$n" -ErrorAction SilentlyContinue }
```

## 直すこと

### 修正 1（重要）— selftest が、グローバルの git の識別子に依存しないようにする

- 直し方: `selftest/fixture.mjs` が読み込まれたとき（`makeWorld` を使うすべての selftest より前）に、**そのプロセスの環境変数** `GIT_AUTHOR_NAME`・`GIT_AUTHOR_EMAIL`・`GIT_COMMITTER_NAME`・`GIT_COMMITTER_EMAIL` を、架空の固定値（例: `Fixture` と `fixture@example.invalid`。実在の人や会社を思わせる値は使わない）に設定する。実行する人がすでに持っている値は**上書きする**（selftest は、実行する人の PC の設定に左右されないこと）。`process.env` に代入すれば、`makeWorld` の `env`、ハーネス本体の `git()`、`run.mjs` の子プロセスに引き継がれる（それぞれ `{ ...process.env }` を使っている。念のため確認してよい）。
- **ハーネス本体（`lib/git.mjs` の `commitAll` など）は変えない。** 本番では、利用者の識別子で commit する設計を保つ。selftest のために、本体の挙動を変えない。
- 試験（`selftest/unit.mjs`）: 次を確かめる試験を 1 件足す。**実行する PC のグローバル設定に関係なく結果が決まる**ように、**子プロセスの Node** で行う。
  - 上の「識別子が無い環境」（`GIT_CONFIG_GLOBAL` に `useConfigOnly` の設定ファイル、`GIT_CONFIG_NOSYSTEM=1`、5 つの環境変数は未設定）で、子の Node が `selftest/fixture.mjs` を import し、一時リポジトリ（`git init` と、最初のファイルの書き込みだけ用意する。この commit に `-c user.name=...` などは付けない）に対して `lib/git.mjs` の `commitAll` を呼ぶと、**成功する**（commit が 1 件できる）。
  - 子の Node に渡す設定ファイルと一時リポジトリは、試験の中で作り、終わったら消す。ネットワークは使わない。
- 修正 1 を一時的に外す（fixture の環境変数の設定を消す）と、足した試験が失敗することを確かめる（確かめた方法と結果を報告）。

### 修正 2 — `doctor` が、git の作者の未設定を事前に教える

- 現状: 新しい PC で識別子が未設定のとき、`doctor` は `問題なし` のままで、最初の commit のときに初めて `BLOCKED(git)` になる。
- 直し方: `lib/doctor.mjs` に点検を 1 行足す。名前は「git の作者（user.name・user.email）」。判定は `git var GIT_AUTHOR_IDENT` と `git var GIT_COMMITTER_IDENT` の**終了コード**（どちらも 0 なら、識別子が理由で `git commit` が失敗することはない）。どちらかが 0 以外なら **NG**（`doctor` は終了コード 1）にし、detail に直し方を日本語 1 行で書く（例: `git config --global user.name "<名前>" と git config --global user.email "<メール>" を設定してください（ハーネスが commit に使います）`）。**識別子の値（名前・メール）は画面に出さない**（個人情報。OK のときの detail は `設定あり` だけ）。出力は、これまでどおり `redact(...)` を通す。既存の点検の並びと文言は変えない。
- 試験（`selftest/unit.mjs` の doctor の試験に足すか、新しい試験にする。既存の `spawnSync` のモックの方法を使ってよい）:
  - `git var ...` が終了コード 0 で、`Alice Example <alice@example.org> 1700000000 +0000` のような出力を返すとき: 画面に OK の行があり、**`Alice Example` も `alice@example.org` も出力に含まれない**。
  - どちらかが 128 を返すとき: NG の行と直し方が出て、`doctor` の戻り値が 1。
- 修正 2 を一時的に外す（点検の行を消す、または値を表示する）と、足した試験が失敗することを確かめる。

## 触ってよいファイル

- `pm-tools/harness/selftest/fixture.mjs`、`pm-tools/harness/selftest/unit.mjs`
- `pm-tools/harness/selftest/integration.mjs`（修正 1 に必要な場合だけ。試験を弱めない）
- `pm-tools/harness/lib/doctor.mjs`

**これ以外は変更禁止**です。特に `lib/git.mjs`、`lib/tick.mjs`、`.github/`、`package.json`、`src/`、`tests/`、`docs/`、`pm-tools/**/*.md` には触れないでください。

- `pm-tools/` の下に、`*.test.*`・`*-test.*`・`*_test.*`・`test-*`・`test.*` という名前のファイルと、`test` ディレクトリを作らない。
- 新しい依存ライブラリは使わない。`git commit` / `git push` / ブランチ操作はしない。ネットワークと外部 API は使わない。
- 既存の試験を弱めない（削除・緩和しない）。
- 鍵、実在の人や会社の名前・メール、個人の PC のパスを、ファイル・試験・報告に書かない（試験の値は `alice`、`example.org`、`example.invalid` のような架空のものにする）。

## 完了の条件

- `node --check` で、触ったすべての `.mjs` が構文エラーなし。
- サンドボックスで子プロセスが起動できる場合は `node pm-tools/harness/selftest/unit.mjs`、起動できない場合は `node --test --test-isolation=none pm-tools/harness/selftest/unit.mjs` で代用して、全件成功（件数を報告。現在は 38 件中 37 件成功・1 件スキップ。足した分が増える）。
- **`integration.mjs` を全部は実行しない**（Windows で約 19 分かかります。PM が別に実行します）。サンドボックスで子プロセスが起動できる場合だけ、識別子が無い環境で `--test-name-pattern "2 件のタスクを"` を付けて 1 件だけ実行し、結果を報告する。できない場合は `not_verified` に書く。
- 修正 1・2 は、修正を一時的に外したら足した試験が失敗することを確かめる（確かめた方法と結果を報告）。
- 実行したコマンドと結果を、実際の出力どおりに報告する。実行できなかったものは `not_verified` に書く。
- 最終メッセージは `docs/prompts/report.schema.json` に従う JSON 1 つ。
