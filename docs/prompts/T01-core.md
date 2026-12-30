# T01 — コア（データ・検索・保存）

あなたは「冷蔵庫にあるもので、何作る？」の開発者です。PM（Claude）から、このタスクの実装を依頼されています。

## 目的

画面を作る前に、画面から使う 3 つのモジュールを完成させてください。
**食材と調味料から、作れる料理を正しく選び、好みのジャンルを上に並べ、設定を壊れずに保存・復元できる**ことが目的です。画面（HTML/CSS/`app.js`）は T02 で作るので、このタスクでは作りません。

## 最初に読むもの（この順）

1. `AGENTS.md` — 守ること（PM 所有ファイルの編集禁止、commit 禁止、報告の形式）。
2. `docs/SPEC.md` — §2（ドメイン）、§3（検索）、§4（保存）、§5（構成・技術制約）。仕様の唯一の正です。
3. `tests/fixtures/recipe-contract.json` — カタログの正解（ジャンル、品目、レシピ 10 品）。
4. `tests/fixtures/golden-cases.json`、`tests/fixtures/alias-cases.json` — 検索と別名の正解表。
5. `tests/contract.test.js`、`tests/golden.test.js`、`tests/alias.test.js`、`tests/property.test.js`、`tests/storage.test.js`、`tests/static-src.test.js` — 受け入れテスト。**何を満たせば合格かはここに書いてあります。** 先に読んでください。

このリポジトリの外（親ディレクトリなど）のファイルは読まないでください。必要な情報はすべてリポジトリ内にあります。

## 作るもの

| ファイル | 内容 |
| --- | --- |
| `src/catalog.js` | `GENRES`, `ITEMS`, `RECIPES`（SPEC §2、§5 の UMD 形式。`require` を使わない） |
| `src/search.js` | `normalizeKey`, `splitInput`, `resolveItem`, `search`（SPEC §3、§5） |
| `src/storage.js` | `STORAGE_KEY`, `SCHEMA_VERSION`, `defaultSettings`, `sanitizeSettings`, `loadSettings`, `saveSettings`, `getLocalStorage`（SPEC §4） |

### あなたが書くもの（正解表には載っていないもの）

1. **`ITEMS[].aliases`**: 各品目の別名。`tests/fixtures/alias-cases.json` の `resolve` にある全ペアを含めたうえで、一般的な表記を足して構いません（例：「たまねぎ」「タマネギ」）。ただし `unresolved` の語や、他の品目の別名と衝突する語（正規化後に同じキーになるもの）を入れてはいけません。**部分一致やあいまい一致は実装しません。**
2. **`RECIPES[].steps`**: 作り方の手順文。SPEC §2.4 の規則に従います（3〜7 手順、各 8〜100 文字、「です・ます」の丁寧語、材料にないものを書かない、肉料理には「火が通る／火を通す」、火加減を明記、など）。料理初心者が迷わず作れる、具体的で安全な文にしてください。
3. 上記以外（`id`、`name`、`genre`、`minutes`、`required`、`ingredients`）は、`recipe-contract.json` と**完全に同じ**にします（`ingredients` の並び順だけ自由）。

### 実装で守ること

- `search()` は同期・純粋で、引数を変更せず、毎回新しい配列を返します。例外を投げません。
- 索引や検索のために `Object.prototype` のキー（`__proto__`、`constructor` など）が混ざっても壊れないようにします（`Map` や `Object.create(null)` を使うと安全です）。
- 並び順は 好みのジャンル → 調理時間 → id の文字列昇順（SPEC §3.4）。
- ES モジュール（`import`／`export`）、`innerHTML`、`eval`、`fetch`、外部 URL を書かない。`package.json` に依存を足さない。

## 完了条件（受け入れコマンド）

次のコマンドが **すべて成功**すること。

```text
node --test tests/contract.test.js tests/golden.test.js tests/alias.test.js tests/property.test.js tests/storage.test.js
```

加えて、次の確認を自分で行い、結果を報告してください。

- 上記のテストをもう一度流して、件数（tests / pass / fail）を報告に書く。
- `src/` に `catalog.js`、`search.js`、`storage.js` 以外のファイルを作っていないこと（`app.js` は T02）。
- `tests/fixtures/`、`tests/helpers/`、`tests/*.test.js`、`tests/e2e/`、`docs/`、`AGENTS.md`、`package.json`、`.gitignore` を変更していないこと（`git status` で確認）。

`npm test`（全テスト）はこの時点では失敗します（`index.html` と `src/app.js` が T02 の成果物のため）。これは正常で、直さないでください。

## やってはいけないこと

- テストや正解表を、合格するように書き換える。落ちるテストは**実装を直す**。テストが誤りだと考える場合は、編集せず、報告の `open_questions` に根拠付きで書く。
- `index.html`、`styles.css`、`src/app.js` を作る（T02 の範囲）。
- 仕様にない機能を足す（あいまい検索、代用食材、栄養計算など）。
- `git commit`、`git push`、ブランチ操作。
- 実行していないコマンドを「確認済み」と報告する。

## 報告

最終メッセージは、`docs/prompts/report.schema.json` に従う JSON 1 つにしてください。`commands_run` には、実際に実行したコマンドと、出力から読み取れた件数を書いてください。実行できなかったことは `not_verified` に正直に書きます。
