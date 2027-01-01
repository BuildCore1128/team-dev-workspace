# 自律開発ハーネス（運用手順）

設計と技術意思決定は [`DESIGN.md`](DESIGN.md)。ここは **動かし方・止め方・困ったとき** だけを書く。

```text
企画(Claude) → 指示書+受け入れテスト(Claude) → 実装(Codex) → 決定的ゲート → 独立レビュー(Claude)
      ↑                                                  ↓ 差し戻し（最大 3 回。Claude が修正指示書を書いて Codex に再依頼）
  CEO が Merge ←── PR 作成 ←── APPROVED
```

## CEO 向け 3 コマンド（한국어)

```text
node pm-tools/harness/run.mjs report      # 오늘 보고서(한국어). --write 로 state/reports/ 에 저장
node pm-tools/harness/run.mjs status      # 작업 목록, 오늘 사용량, 막힌 작업과 이유
node pm-tools/harness/run.mjs stop        # 긴급 정지. 실행 중인 자식 프로세스까지 멈춤. 해제는 resume
```

## コマンド一覧

| コマンド | 内容 |
| --- | --- |
| `tick` | 1 回実行。ロック → 復旧 → 仕事がある限り（上限まで）段階を進める。**仕事が無ければ AI を呼ばずに終わる**。`--dry-run` は次の行動だけ表示 |
| `status [--json]` | タスク一覧・今日の利用量・上限 |
| `doctor` | 実行環境の点検（AI は呼ばない。push 権限は `--dry-run` で確認） |
| `add --file x.json` | 企画を手で追加（AI の提案と同じ検証を通る） |
| `plan` | 次の tick で企画するよう要求 |
| `unblock <id> [--to STAGE] [--note ..]` | BLOCKED を人の判断で解除 |
| `abandon <id> --note ..` | 取り下げ（BACKLOG / BLOCKED のみ） |
| `stop` / `resume` | 緊急停止ファイル（`state/STOP`）の作成 / 削除 |
| `report [--write]` | CEO への日次報告（韓国語）。数字は台帳から自動集計 |
| `schedule print` | 登録コマンドの表示だけ（何も変更しない） |
| `schedule install` / `uninstall` | タスクスケジューラへの登録 / 解除。**無人実行を始める操作なので、CEO の許可後にだけ実行** |

## 状態ファイル（`harness/state/`）

| ファイル | 内容 |
| --- | --- |
| `state.json`（+ `.bak`） | すべてのタスクの状態。唯一の真実。書き込みは tmp → rename |
| `ledger.jsonl` | AI 呼び出しの台帳（時刻・種類・費用・トークン・成否）。上限の判定に使う |
| `events.jsonl` | 出来事のログ（秘密情報は伏せ字） |
| `runs/<task>/` | 各呼び出しの入力・出力（`*.prompt.txt`、`*.events.jsonl`、ゲートの出力） |
| `prs/<task>.md` | PR の文章（PR を作れない間も、ここに保存される） |
| `reports/` | 日次報告 |
| `tick.lock` / `STOP` | 重複起動防止 / 緊急停止 |
| `config.json` | 人が書く上書き設定（上限の数値など。無ければ既定値） |

## 止まったとき（BLOCKED の種類と対処）

| 種類 | 意味 | 対処 |
| --- | --- | --- |
| `model-unavailable` | このキーでは使えないモデル（403）。再試行しても直らない | `config.json` の `models` を変える。`unblock` |
| `access` | 認証・権限・許可リスト外のリポジトリ | 権限を直してから `unblock` |
| `environment` | ブラウザが起動できない／Claude が作業ディレクトリの中のファイルを権限で拒否された（実機で見つかった事故。原因は 8.3 短縮名のパスと `--bare`。今は対策済み）。AI の出来ではないので、修正回数に数えない | 環境を直してから `unblock`（権限拒否の場合は、`status` に拒否されたファイルが出る） |
| `gate-failed` | 再試行の上限（3 回）でも、ゲート・レビューを通らない | `status` で最後の失敗を読む。指示書・テストの誤りなら `abandon` して企画し直す |
| `spec-invalid` | 指示書がスキーマ・見出し・赤確認を満たさない／レビューが「指示書の誤り」と判定 | 同上 |
| `secret` | 公開前の検査で機密・個人情報らしきものを検出 | 内容を確認 |
| `timeout` / `agent-output` / `git` / `unknown` | 一時的な失敗が続いた | **12 時間後に 1 回だけ自動で再開**する。それでも止まれば人が見る |

`PR_PENDING` は失敗ではなく「PR をまだ作れない」状態。理由は `status` と `report` に出る（`base-unmerged` / `approval-required` / `access` / `no-gh-auth` / `pr-create-failed` / `pr-verify-failed`）。直れば 60 分ごと（試行回数に応じて最大 8 倍まで）の再確認で、自動的に PR になる。

## 外部送信の承認（CEO だけが書く）

push と PR 作成は、**承認ファイルに有効な承認があるときだけ**実行される。無いときは `PR_PENDING`（理由 `approval-required`）で待つ（ブランチと PR 文は手元に残る）。ファイルは `<stateDir>/approvals.json`（既定 `pm-tools/harness/state/approvals.json`。`.gitignore` 済み。設定 `approvalsFile` で場所を変えられる）。**ハーネスにも AI にも、このファイルを書く関数は無い**。CEO（または CEO が指名した人）が手で書く。

```json
{
  "version": 1,
  "approvals": [
    { "id": "A-1", "operation": "push", "repo": "owner/name", "branch": "harness/*", "expiresAt": "2027-01-02T00:00:00Z", "count": 3 },
    { "id": "A-2", "operation": "pr-create", "repo": "owner/name", "branch": "harness/*", "expiresAt": "2027-01-02T00:00:00Z", "count": 3 }
  ]
}
```

- `operation` は `push` か `pr-create`。`branch` は完全一致か `*` を含むパターン（`*` は `/` をまたがない）。`sha`（40 桁の小文字 16 進）を書くと、その commit だけに有効。`expiresAt` は未来の日時、`count` は使える回数（使用は台帳に記録される）。
- ファイルが無い・壊れている・`version` が 1 でない・項目が足りない承認は、**無効**（安全側）。理由は `status` に出る。
- 既存の PR が見つかったとき、PR 作成の承認は使わない。

## 安全装置（コードで強制。AI への指示ではない）

- push できるのは `harness/*` ブランチを同名で送る 1 通りだけ（保護ブランチ・`+`・`--force*`・`--delete`・`--all`・別 remote はすべて例外）。
- **検収した内容だけが送られる**: APPROVED の時点の tree と基準を記録し、commit の直後に照合する（食い違えば BLOCKED(git)）。push は照合済みの commit だけを送り、push 後に `ls-remote` と PR の head が同じことを確認する。
- **UI を変えるタスクは、ブラウザでの e2e が必須**: e2e の無効設定・ファイルの欠落・集計なしの異常終了・0 件・下限（`gates.e2eMinScenarios`）割れ・必須シナリオ（`gates.e2eRequiredScenarios`）の欠落は、検収に進めない。
- `gh` で呼べるのは `auth status`・`pr create`・`pr list`・`pr view` だけ。承認・マージ・ブランチ保護の操作は、関数として存在しない。
- 開発者（Codex）が触ってよいのは `allowedFiles` と `tests/unit/**` だけ。PM 所有ファイル（`tests/`・`docs/`・`AGENTS.md`・`package.json`・`README.md` など）を触ると、ゲートが元に戻して差し戻す。commit・ブランチ切替も検出して戻す。
- 差分に外部通信・`innerHTML`・`eval`・外部 URL・秘密情報・個人パス・メールアドレスがあれば差し戻し。PR 作成の直前にも、全差分を再検査する。
- ゲートで実行するコードには、API キーなどの環境変数を渡さない。AI には、相手に不要な鍵を渡さない。
- GitHub の資格情報ストア（`git credential fill`）からトークンを取り出さない。PR 作成は、`gh` のログイン、または環境変数 `HARNESS_GITHUB_TOKEN`（CEO が明示的に渡したもの）だけ。

## 既定の上限（CEO の指定が無いため、小さめの仮置き。`state/config.json` で変更）

1 日の新規着手 3 件 / 未 Merge の PR 2 件 / 再試行 3 回 / Claude 5 USD・1 回 1 USD（指示書は 2 USD）/ Codex 8 回・400 万トークン（入力 − キャッシュ + 出力）/ 1 回の tick 最大 14 ステップ・120 分 / 1 回の差分 160KB・40 ファイル。

## テスト

```text
npm run harness:test                                  # 部品の試験（node pm-tools/harness/selftest/unit.mjs。約 10 秒）
node --test --test-concurrency=4 pm-tools/harness/selftest/integration.mjs   # 本物の git・ファイル・プロセス + 偽の AI（約 20 分）
```

AI だけを偽物（`selftest/fake-agent.mjs`）に差し替え、git・ファイル・プロセス・ロック・復旧・上限・緊急停止は本物を使う。

### 実機（本物の Claude と Codex）の小さなサイクル

```text
node pm-tools/harness/selftest/live-smoke.mjs --tasks 2 --keep   # 費用の目安: Claude 約 0.25 USD、Codex 約 3.7 万トークン、約 4 分
```

本物のプロダクトにも GitHub にも触れない（一時ディレクトリの小さなリポジトリ + ローカルの bare リポジトリ。`gh` だけ偽物）。
**2026-12-31 の実測**: 1 回目は失敗（`--bare` が Write・Glob・Grep を消すことと、8.3 短縮名の cwd で Read/Write が拒否されることが原因。対策してテストを足した）→ 2 回目は 1 件、3 回目は **2 件が人の入力なしで 1 回の tick（218 秒）で 企画 → 指示書 → 実装 → ゲート → 検収 → PR 文まで進んだ**（修正 0 回、失敗 0 回）。PR は `no-gh-auth` で `PR_PENDING`（本物の GitHub では未検証）。
