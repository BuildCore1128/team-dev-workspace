# F6b — PLAN の検収での修正 1 件（材料を黙って捨てない）

あなたは「冷蔵庫にあるもので、何作る？」リポジトリの開発者です。作業ツリーには F6 の成果（`plan/plan-core.js` など）が未コミットで残っています。**この 1 件だけ**を直してください。

## 欠陥（PM が再現した）
`plan/plan-core.js` の `evaluatePlan` は、一般の形のレシピの材料で、`pantry` が重複キーを作れない名前（41 文字以上・制御文字を含む）を、`keys.get(identity) === undefined` で **`continue` して黙って捨てる**（`if (key === undefined) continue;`）。3 つの材料のうち 2 つが、行にも `summary` にも `shoppingList` にも出ず、**「不足なし」に見える**。買い物の一覧から材料が消えるのは安全上の欠陥。

## 直し方
`docs/PLAN.md` の **§4 の 3b と E9**（更新済み。最新の文書を読む）のとおり: キーを作れない材料は、**1 件ずつ別の行**にして `status: 'unknown'`（`key: null`、`name` は入れた名前そのまま、読み取れた `need`・`unit`、`have`/`shortBy` は `null`、`uses` 付き）。統合しない。`summary.unknown` に数える。`shoppingList` は `reason: 'check'`（`quantity` は `need`）。行の順番は、最初に使われた枠の順（ほかの行と同じ規則）。**ほかの動作は変えない**（E1〜E8・既存の試験がそのまま通る）。

## 触ってよいファイル
`plan/plan-core.js`、`tests/unit/plan-core.test.js`（試験を**足す**。既存を弱めない）。**これ以外は変更禁止**（`docs/` を含む）。`git` の操作はしない。

## 試験（足す）
1. **E9 をそのまま**（3 行・`summary`・`shoppingList` 3 件）。
2. 同じ長い名前が 2 回出る → 2 行（統合しない）。
3. 制御文字だけの名前・空の名前（`name: ''` は、材料として数えない仕様のまま。**空は数えない**）。
4. 既存の E1〜E8 が変わらない。
5. **この修正を一時的に外す（`continue` に戻す）と、足した試験が失敗する**ことを確かめ、元に戻す。報告に方法と結果を書く。

完了: `node --check` 成功、`npm test` 失敗 0（`--test-isolation=none` でよい）。最終メッセージは `docs/prompts/report.schema.json` に従う JSON 1 つ。
