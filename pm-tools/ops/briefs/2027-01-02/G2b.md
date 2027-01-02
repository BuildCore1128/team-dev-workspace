# G2b — 写真 UI（G2）の是正 2 点：試験の誤り 1 件と、`capture` 属性の削除

作業ツリーは `feature/vision-ui-v1` の `G2`。**`git` の操作はしない**（コミットは PM が行う）。Worker（`worker/`）・`docs/`・`pm-tools/`・`.github/` は**触らない**。

## 目的（なぜ）
PM の検収（`npm test` 576/576・`e2e` 52/52・`e2e:chat`・`e2e:recommend`・`e2e:pantry` は通過、`e2e:photo` は 31/32）で、次の 2 点が見つかった。

1. **試験の誤り（製品は正しい）**: `tests/e2e/photo.e2e.mjs` の 460 行目 `assert.equal(await visible(page, 'photo-result'), false);` が失敗する。`#photo-result` は中身が空の `<p>` で、`__e2e.vis`（`getClientRects().length > 0`）は、**空でもブロック要素なら true** を返すため。PM が、この 1 行を `assert.equal(await raw(page, 'photo-result'), '');` に替えた複製で 32/32 通ることを確認した。**製品コード（`photo/photo.js`・`index.html`）は、この件では変えない。**
2. **製品の欠陥**: `index.html` の `#photo-file` に `capture="environment"` が付いている。付けると、Android の多くのブラウザは**カメラしか開かず、撮ってあった写真（ギャラリー）を選べない**。レシートは、買い物の後で、撮ってあった写真から読み取る使い方が主になる。**`capture` 属性を外す**（付けなければ、スマホの OS が「写真を撮る／写真を選ぶ」を出す）。仕様（`docs/AI_VISION.md` §4.1 の 2）は PM が直した。

## 作業（これだけ）
- `tests/e2e/photo.e2e.mjs`:
  - 460 行目の検査を、上記のとおり、**テキストが空であること**の検査に替える（`raw` は表示中の要素の `textContent` を返す。このシナリオでは、この時点で `photo-result` は表示されている）。
  - 275 行目 `assert.equal(await call(page, 'attr', 'photo-file', 'capture'), 'environment');` を、**`capture` 属性が無いこと**の検査に替える（`attr` の戻りが `null` であること。`attr` の実装は `tests/e2e/cdp.mjs` を読んで合わせる。**`cdp.mjs` は変えない**）。
- `index.html`: `#photo-file` から `capture="environment"` だけを外す（ほかの属性・`aria-describedby` は残す）。
- 静的試験（`tests/unit/photo-static.test.js`）に、**`#photo-file` に `capture` 属性が無い**ことの検査を足す。`accept` が `image/jpeg,image/png,image/webp` のままであることの検査が既にあるなら、その隣に足す。
- ほかのファイルは変えない。試験を弱めない（期待値を消さない・緩めない）。

## 確認（実行して報告）
- `node --check` を、変えた JavaScript ファイルに。
- `npm test -- --test-isolation=none` 失敗 0。
- **変異検査**: (a) `index.html` に `capture="environment"` を一時的に戻すと、新しい静的試験が**失敗**することを確かめて、元に戻す。(b) 製品コードは変えていないので、ブラウザ試験はこのサンドボックスでは実行できない（Edge が起動しない）。**実行できなかったと、そのまま報告する**（PM がサンドボックスの外で実行する）。

## 完了の条件
上記の変更だけがあり、`git diff --stat` が `index.html`・`tests/e2e/photo.e2e.mjs`・`tests/unit/photo-static.test.js` の 3 ファイルだけであること。最終メッセージは `docs/prompts/report.schema.json` に従う JSON 1 つ。
