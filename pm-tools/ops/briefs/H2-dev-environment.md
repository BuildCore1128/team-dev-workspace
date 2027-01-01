# H2 — チーム開発の土台（起動・確認の手順、環境変数の見本、CI）

あなたは「冷蔵庫にあるもので、何作る？」リポジトリの開発者です。**このタスクの納期は約 40 分です。** 下の「やること」だけをやってください。範囲を広げないでください。

## 状況（PM が確認した事実）

- このリポジトリは静的な Web アプリです（依存ライブラリなし。`index.html` をブラウザで開くだけで動く）。`npm test`（`node --test`）は 233 件で約 1 秒。`npm run e2e` は実ブラウザ（Chrome / Edge、DevTools Protocol）の画面試験で 52 件。
- 目的: チームの誰でも（Claude や Codex を使わない人も）、`git clone` のあと、最小のコマンドで「環境の確認」「起動」「テスト」ができるようにする。Windows が最優先。macOS / Linux でも使える形にする（この PC は Windows で、他の OS では実行できません）。
- 守る制約（既存の静的テスト `tests/static-src.test.js` が検査しています）:
  - `package.json` に `dependencies`・`devDependencies`・`"type"` を足さない。`scripts.test` は `"node --test"` のまま。`scripts.e2e` は存在すること。
  - リポジトリに `package-lock.json`・`yarn.lock`・`pnpm-lock.yaml`・`node_modules`・`dist`・`build`・`vendor` を置かない。`src/` のファイルを増やさない。
- `node --test` は、名前が `*.test.*`・`*-test.*`・`*_test.*`・`test-*`・`test.*` のファイルと、`test` ディレクトリを自動で拾います。`scripts/` のファイルには、これらに当たる名前を付けないでください。
- Node の `--env-file-if-exists` は 22.9 以上で使えます。
- `.gitignore` は PM が更新済みです（`.env`、`.env.*`、`!.env.example` など）。編集しないでください。
- `pm-tools/` は AI 開発ハーネスの置き場で、別のタスク（H1）が同時に直しています。**あなたは `pm-tools/` の中を一切変更しません。** ただし、`package.json` の scripts から、次のパスを呼び出します: `pm-tools/harness/run.mjs`、`pm-tools/harness/selftest/unit.mjs`、`pm-tools/harness/selftest/integration.mjs`。

## 例外の宣言（`AGENTS.md` との関係）

`AGENTS.md` は `package.json` を PM 所有として編集を禁じています。**このタスクに限り、PM は次のファイルの追加と、`package.json` の scripts / engines の変更だけを許可します。** それ以外の `AGENTS.md` の規則（`git commit` / `git push` をしない、外部ライブラリ・外部通信を使わない、実行していないことを「確認済み」と書かない）は、そのまま守ってください。

## やること

### 1. `scripts/serve.js` — 依存なしの開発用 HTTP サーバー（CommonJS）

- 使い方: `node scripts/serve.js [--port <n>] [--host <host>] [--open] [--root <dir>]`。環境変数 `PORT` も受け付ける（`--port` が優先）。
- 既定: ホストは `127.0.0.1`（自分の PC からだけ見える）、ポートは `8080`、ルートはリポジトリのルート（`scripts/` の親）。`--host` に `127.0.0.1` / `localhost` / `::1` 以外を指定したときは、「同じネットワークの他の端末から見えます」という警告を出す。
- ポートが使用中のときは、自動で別のポートに移らず、メッセージ（`--port` で変えられること）を出して終了コード 1 で終わる。`--port 0` は空きポートを選ぶ。
- 起動したら、`http://127.0.0.1:<port>/` を表示する。`Ctrl+C`（SIGINT）と SIGTERM で、接続を閉じて終了コード 0 で終わる。
- 配信するもの: GET と HEAD だけ（それ以外は 405 と `Allow: GET, HEAD`）。
  - URL は、クエリを捨て、パーセントデコードして正規化する。デコードできない・NUL を含むときは 400。
  - ルートの外に出る URL（`..`、シンボリックリンク経由を含む。`fs.realpath` で確かめる）は 403。
  - 名前が `.` で始まる要素を含むパス（`.git`、`.env`、`.github` など）と、先頭が `node_modules`・`pm-tools`・`scripts` のパスは 403。
  - ディレクトリは、中の `index.html` を返す。無ければ 404（一覧は出さない）。
  - 存在しないものは 404。
- ヘッダー: `Content-Type`（`html`・`css`・`js`・`mjs`・`json`・`png`・`jpg`・`svg`・`ico`・`txt`・`md`・`webmanifest` を扱う。テキスト系は `; charset=utf-8`。未知の拡張子は `application/octet-stream`）、`Content-Length`、`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`。
- `--open`: 起動後に、既定のブラウザで URL を開く。Windows は `cmd.exe /c start "" <url>`、macOS は `open`、Linux は `xdg-open`。`spawn` に引数の配列で渡す（シェルを使わない）。開けなくても失敗にしない（URL を表示するだけ）。
- 試験できるよう、`createServer(options)` と、リクエストのパスを検査する関数を `module.exports` で公開する。`require.main === module` のときだけ起動する。

### 2. `scripts/setup.js` — 環境の確認（CommonJS）

- 使い方: `node scripts/setup.js [--json]`。ネットワークを使わない。何もインストールしない。ファイルを書かない。
- 次を確認して、`OK` / `NG` / `INFO` を日本語で表示する。
  - Node.js のバージョン: `package.json` の `engines.node`（`>=22.9`）を読んで比べる。足りなければ **NG**（唯一の NG）。ヒント: Windows は `winget install OpenJS.NodeJS.LTS`、macOS は `brew install node`、Linux は各ディストリの手順か nvm。
  - `npm` の有無（INFO）。
  - `git` の有無（INFO）。
  - e2e 用のブラウザ（Chrome / Edge）。`tests/e2e/cdp.mjs` が公開している `findBrowser()` を、CommonJS から動的 `import()` で呼ぶ（`try/catch` で、見つからなければ INFO。`E2E_BROWSER` で指定できることを案内）。`tests/` は読むだけで、編集しない。
  - OS とアーキテクチャ（INFO）。
- 最後に「次にやること」を表示する: `npm test`、`npm run e2e`、`npm start`、アプリを `index.html` から直接開く方法。
- 終了コード: NG があれば 1。無ければ 0。`--json` のときは、同じ内容を JSON で出す。
- 試験できるよう、バージョン比較の関数（`22.8.0` は NG、`22.9.0` と `24.18.0` は OK）と、結果をまとめる関数を `module.exports` で公開する。

### 3. 一括起動ファイル（ダブルクリックで動く）

- `start.cmd`（Windows）: `cd /d "%~dp0"`、`where node` で Node.js の有無を確認（無ければ、英語の短いメッセージ「Node.js 22.9+ is required. Install: winget install OpenJS.NodeJS.LTS」を出して `pause`、終了コード 1）、`node scripts\setup.js`、`node scripts\serve.js --open`。エラーで終わったときは `pause`。**ASCII だけ**で書く（コマンドプロンプトの文字コードの問題を避けるため）。
- `start.sh`（macOS / Linux）: POSIX `sh`。`cd "$(dirname "$0")"`、`command -v node` で確認（無ければ英語の短いメッセージと、macOS は `brew install node`・Linux は nvm 等の案内、終了コード 1）、`node scripts/setup.js`、`node scripts/serve.js --open`。`set -eu` を使う。ASCII だけ。
- `.gitattributes` を新規作成: `*.cmd text eol=crlf` と `*.sh text eol=lf` の 2 行（と、説明のコメント）だけ。ほかの行（`* text=auto` など）は**書かない**（既存の人の環境の改行を変えないため）。

### 4. `.env.example`、`.npmrc`、`.nvmrc`

- `.env.example`（ルート）: 日本語のコメントで、「このアプリは環境変数を必要としません。ここは開発の補助の設定だけです」と書く。変数は `E2E_BROWSER`（e2e 用に Chrome / Edge の実行ファイルを指定する。自動で見つからないときだけ）と、`PORT`（開発サーバーのポート。既定 8080）の 2 つを、**コメントアウトした名前だけ**（値は書かない）。「AI の API キーは、ここではなく `pm-tools/.env` に書く（ルートの `.env` に入れない）」と注意書きを入れる。
- `.npmrc`: `package-lock=false` の 1 行（理由のコメント付き）。PM が実測: 依存が無くても `npm install` は `package-lock.json` を作り、それがあると静的テストが失敗する。
- `.nvmrc`: `24` の 1 行。

### 5. `package.json`（scripts と engines だけ）

`scripts` を次の内容にする（`test` は今のまま）。`engines.node` は `>=22.9` にする。`name`・`version`・`private`・`description` は変えない。

```json
"scripts": {
  "test": "node --test",
  "e2e": "node --env-file-if-exists=.env tests/e2e/ui.e2e.mjs",
  "start": "node --env-file-if-exists=.env scripts/serve.js",
  "setup": "node scripts/setup.js",
  "verify": "npm test && npm run e2e",
  "harness:doctor": "node pm-tools/harness/run.mjs doctor",
  "harness:test": "node pm-tools/harness/selftest/unit.mjs",
  "harness:test:full": "node pm-tools/harness/selftest/unit.mjs && node pm-tools/harness/selftest/integration.mjs"
}
```

### 6. 試験（`tests/unit/` の下にだけ置く。CommonJS、`node:test` と `node:assert/strict`）

- `tests/unit/serve.test.js`: `createServer` を、空きポート（`0`）で、ループバックでだけ起動して、実際に HTTP で確かめる。
  - `/` が 200 で `text/html; charset=utf-8`。
  - `/src/app.js` が 200 で JavaScript。
  - `/package.json` は 200 でよい（ルートの外ではない）。
  - `/../package.json`、`/%2e%2e/package.json`、`/.git/config`、`/.env`、`/pm-tools/harness/run.mjs`、`/scripts/serve.js`、`/node_modules/x` が 403 か 404（**200 にならない**）。
  - 存在しないパスが 404。
  - POST が 405 で `Allow` ヘッダーがある。
  - `HEAD /` が本文なしで `Content-Length` が付く。
  - `%` だけの壊れた URL が 400。
  - シンボリックリンクの試験は、作れない環境（Windows で権限が無い）ではスキップする。
  - 終了時にサーバーを必ず閉じる。
- `tests/unit/setup.test.js`: バージョン比較（`22.8.0` は NG、`22.9.0` と `24.18.0` は OK、`22.10.0` は OK）、結果をまとめる関数、`--json` の出力の形。実在のブラウザやネットワークに依存しない。
- 既存のテストを変更・削除しない。

### 7. `.github/workflows/ci.yml`

- 名前 `CI`。トリガー: `pull_request`（`main` 向け）、`push`（`main` のみ）、`workflow_dispatch`。`pull_request_target` は使わない。
- ワークフロー全体の `permissions` は `contents: read` だけ。シークレットを使わない。`concurrency` は、同じ参照のものを、PR の更新時に古い実行を止める形にする。
- 使うアクションは、**次の 2 つだけ。コミット SHA で固定**し、バージョンをコメントで残す（PM が GitHub の API で、タグから SHA を確かめた値です。**別の SHA やタグを使わない**）。
  - `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1` # v7.0.1
  - `actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` # v7.2.0
- ジョブ `test`: `fail-fast: false`、OS は `ubuntu-latest`・`windows-latest`・`macos-latest`、Node は `22` と `24` の組み合わせ全部。`timeout-minutes: 15`。手順: checkout、setup-node（`node-version: ${{ matrix.node }}`）、`node --version` と `npm --version` の表示、`npm test`、`node pm-tools/harness/selftest/unit.mjs`（ハーネスの部品の試験）。
- ジョブ `e2e`: `fail-fast: false`、OS は上の 3 つ、Node は `24`。`timeout-minutes: 20`。手順: checkout、setup-node、ブラウザの準備、`npm run e2e`。
  - Windows と macOS は、ランナーに入っている Chrome / Edge を、試験の自動検出に任せる。
  - Ubuntu は、(a) `sudo apt-get install -y --no-install-recommends fonts-noto-cjk || true`（日本語の描画に CJK フォントが要るため。失敗しても続ける）、(b) `google-chrome` を `--no-sandbox` 付きで起動するラッパースクリプトを `$RUNNER_TEMP` に作って実行権限を付け、`E2E_BROWSER` に設定する（`echo "E2E_BROWSER=..." >> "$GITHUB_ENV"`）。ラッパーは `exec google-chrome --no-sandbox "$@"` の形。
- ジョブ `harness-integration`: `workflow_dispatch` のときだけ（`if: github.event_name == 'workflow_dispatch'`）、`ubuntu-latest`、Node 24、`timeout-minutes: 60`。`node pm-tools/harness/selftest/integration.mjs`。
- 各 `run:` は、シェルを明示しなくても Windows と POSIX の両方で動く 1 行コマンドにする（`&&` の連結は避ける）。秘密情報を出力しない。
- YAML の構文を、可能な方法（Node で読める範囲）で確かめる。確かめられなければ `not_verified` に書く。**GitHub 上で実行できるのは、PM が push したあとだけです。**

## 触ってよいファイル

新規: `scripts/serve.js`、`scripts/setup.js`、`start.cmd`、`start.sh`、`.gitattributes`、`.env.example`、`.npmrc`、`.nvmrc`、`.github/workflows/ci.yml`、`tests/unit/serve.test.js`、`tests/unit/setup.test.js`。
変更: `package.json`（scripts と engines だけ）。

**これ以外は変更禁止**です。特に `src/`、`index.html`、`styles.css`、`tests/` の既存ファイル、`docs/`、`README.md`、`AGENTS.md`、`.gitignore`、`pm-tools/` には触れないでください。文書の直しが必要だと思った点は、編集せず `open_questions` に書いてください（PM が直します）。

- 新しい依存ライブラリは使わない。
- `git commit` / `git push` / ブランチ操作はしない。
- 外部への通信はしない（試験は `127.0.0.1` のループバックだけ）。

## 完了の条件

- `npm test` が全件成功（件数を報告。既存の 233 件が減っていないこと）。サンドボックスで子プロセスが起動できず（`spawn EPERM`）、既定の `npm test` が動かないときは、`node --test --test-isolation=none` で代用し、そのことを報告する。
- `node scripts/setup.js` と `node scripts/setup.js --json` が動く（出力を報告）。`node scripts/serve.js --port 0` を短時間起動して、`/` が 200 になることを確かめ、確実に停止する（**自分が起動したプロセスだけを止める**）。ソケットや子プロセスが使えず確かめられなければ、`not_verified` に書く。
- `npm run e2e` は実行しなくてよい（このサンドボックスではブラウザが起動できないことが分かっています。PM が別に実行します）。
- 実行したコマンドと結果を、実際の出力どおりに報告する。実行できなかったものは `not_verified` に書く。
- 最終メッセージは `docs/prompts/report.schema.json` に従う JSON 1 つ。
