# HANDOVER — 新しい PC・新しい Claude セッションで、ここから続けるための引き継ぎ

> **最新の引き継ぎは [`docs/HANDOVER.md`](docs/HANDOVER.md)（2027-01-02、基準 `integration/p7` の `810c642`）。まず、そちらを読む。** この文書（ルートの `HANDOVER.md`）は、`main` の `5e93bfb` の時点の記録で、**§1・§5〜§8（体制・セットアップ・Claude セッションの始め方・鍵と認証・決定の記録）は今も有効**。**§2〜§4 の「今の状態」「直前の経緯」「優先順位」は古い**（PR #14・#15 のあとに、写真認識・条件・食事計画・栄養・買い物リスト・言語切り替えなどが `integration/p7` に入っている）。食い違うときは、`docs/HANDOVER.md` と `docs/DEVELOPMENT_STATUS.md` を正とする。

最終更新: 2027-01-02（JST）／ 基準: `main` の `5e93bfb`（PR #11・#12・#13 はすべて CEO が Merge 済み）。検索ページの AI おすすめ（ブランチ `feature/ai-recommend-v1`）は、CEO の Merge 待ち

この文書は **まず読む 1 枚** です。新しい Claude / Codex のセッションは、先にこれを読み、次に `docs/PROGRESS.md`（決定事項・受け入れの記録）、`docs/SPEC.md`（仕様）の順に読んでください。AI を使わない人は、`README.md` と `CONTRIBUTING.md` だけで開発できます。

> **この文書に書いてよいもの・書かないもの**: 手順、決定、事実、未確認の点。**鍵・トークン・パスワード・個人の PC のパス・メールアドレス・会社や顧客の情報は書かない**（公開リポジトリ）。鍵は各自の PC の鍵置き場に置く（後述）。

---

## 1. プロジェクトの目的と体制

- **作るもの**: 「冷蔵庫にあるもので、何作る？」— 家にある食材と調味料から、今日作れる料理を探す静的な Web アプリ（HTML / CSS / JavaScript、`localStorage`、サーバー不要、GitHub Pages 向け）。
- **体制**（2026-12-31 に CEO が確定）

| 役割 | 担当 | 仕事 |
| --- | --- | --- |
| CEO | 人 | 方針・優先順位の判断。**`main` への Merge は CEO だけ** |
| PM / CTO | Claude（Claude Code） | 企画、仕様、開発指示書、検収、PR 文、運用記録、最終報告。**製品・テスト・ハーネスのコードは書かない** |
| 開発者 | Codex（`codex exec`、モデル `gpt-6.2-sol`） | 実装、修正、テストコード、自動化スクリプト |
| チームの人 | KWONHO04 ほか | 通常どおり開発・レビュー（AI は必須ではない） |

- CEO は Claude にだけ指示する。Claude が `codex exec` を直接呼ぶ（CEO の対話中の Codex 端末は外から操作できない）。
- 推論強度の方針: 小さい作業は `high`、中くらいは `xhigh` 以上、核心のアルゴリズム・設計・難しい不具合は `ultra`。**実際に要求したモデルと強度を、呼び出しごとに記録する**（Codex の出力イベントには、応答したモデル名と強度が含まれないため、「要求した値」を記録する。実測は `pm-tools/ops/records/` を参照）。 **CEO は 2027-01-01 に、「今後も、核心の機能開発と複雑な不具合の修正には `ultra` の使用を許可する」とした。ただし、Codex を呼ぶ回数の承認は、これまでどおり CEO から取る。**
- **AI チャットの Codex の呼び出しは 4 回**（A1・A2 = `xhigh`、A3 = `high`、A4 = `ultra`。いずれも `gpt-6.2-sol`。有効トークンの合計は 412,612）。A1〜A3 は、CEO の包括的な指示（Worker の連携から PR の提出まで）の範囲内と PM が解釈して呼んだ（回数を明示した承認の文面はない）。A4 は、CEO が回数・モデル・強度を明示して承認した。**5 回目以降は、新しい承認を取ってから呼ぶ。** 記録（要求したモデルと強度。応答したモデルと強度は Codex の出力に無い）: `pm-tools/ops/records/codex-calls.jsonl`。
- 禁止（CEO の方針）: `main` への直接 push、自動 Merge、自分の PR の承認、ブランチ保護の変更、force push、承認の偽装、ブランチの勝手な削除。**Claude の内部レビューは GitHub 上の承認ではない。**
- **スケジューラ登録と 24 時間の無人運用は、まだ承認されていない。** 手動で一通り実証し、CEO が別に承認するまで、`schedule install` を実行しない。

## 2. 現在の状態（事実と、確かめていないこと）

### できていること（`main` に取り込み済み）

| 区分 | 内容 | 根拠 |
| --- | --- | --- |
| 製品 | 食材・調味料・ジャンルから作れる料理を探す。10 品のレシピ。設定は `localStorage` | PR #8 |
| 製品 | 入力のたびに結果を自動更新（日本語入力の変換中は更新しない） | PR #9（KWONHO04） |
| 製品 | 区切りなしの入力（「卵ご飯玉ねぎ」）の読み取り、「あと少しで作れる料理」、「買い足すなら」の提案（厳密探索） | PR #10（T05 + C1） |
| 品質 | `main` の `6e76608` で `npm test` 233 件、`npm run e2e` 52 件（Edge、http サブパスと file:// の両方）が成功。この引き継ぎ PR で開発サーバー（18 件）と環境確認（6 件）の試験を足し、`npm test` は 257 件（Windows 11・Node 24・手元で成功）。最新の実測と、3 OS の CI の結果は PR に書く | 2026-12-31 に実行 |
| 品質 | 参照実装との差分ファズ（差分 0）、変異テスト（想定外の生き残り 0） | `pm-tools/tools/`、`docs/PROGRESS.md` |
| 運用 | 自律開発ハーネス（`pm-tools/harness/`）。偽の AI での試験は、引き継ぎ前の配置で unit 24 件・integration 38 件が成功。この PR（移植性の修正後。H4 のあと）は、Windows で unit 39 件中 38 件成功・1 件スキップ（POSIX 専用の試験）、integration 38 件中 38 件成功（通常の環境と、git の作者が無い環境の両方）。Ubuntu の CI（手動実行）の 1 回目は 38 件中 28 件が失敗し、原因（CI に git の作者が無い）を H4 で修正した。**修正後は、Ubuntu の CI（手動実行、実行 52984803856）で 38 件中 38 件成功**（macOS は未実行）。実機（本物の AI）の小さなサイクルは 2026-12-31 に成功済み | `pm-tools/harness/README.md` |

### 未完了・未確認（正直に）

- **検索ページの AI おすすめ（`recommend/` + Worker の `POST /api/recommend`）**: 2027-01-02 に実装し、PM が検収。ブランチ `feature/ai-recommend-v1`（PR は CEO の Merge 待ち。**Merge しても、本番の Worker は古いまま**で、画面は従来の検索に切り替わる。新しい経路を有効にするには、CEO が Worker を再デプロイする）。仕様は `docs/AI_RECOMMEND.md`、製品の要件・範囲・状態・バックログは `docs/PRODUCT_REQUIREMENTS.md`・`docs/MVP_SCOPE.md`・`docs/DEVELOPMENT_STATUS.md`・`docs/DEVELOPMENT_BACKLOG.md`・`docs/ACCEPTANCE_CRITERIA.md`・`docs/AI_PROVIDER_STRATEGY.md`。
- **AI チャット（`chat.html` + Cloudflare Worker + Gemini）**: 2027-01-01 に実装し、PM が検収。**`main` に Merge 済み**（PR #13）。仕様・利用制限・運用は `docs/AI_CHAT.md`。Worker `shokulink-api`（Cloudflare 無料プラン）は CEO のアカウントで、**本番へデプロイ済み**（バージョン `7a0e8709-ef72-4c07-a905-c8dc39abed87`、2027-01-01。`worker/` はその後変えていない）。本物の Gemini（`gemini-3.5-flash-lite`）で答えが返ること、本番の Worker への外部検査、実ブラウザ（Edge）の検査は、PM が実行して成功した（記録は `docs/PROGRESS.md`）。鍵（Gemini）は Worker の Secret だけにあり、リポジトリにもページにもない。鍵の入れ替えの手順は `docs/AI_CHAT.md` §7（開発中に鍵が画面に表示されたため、入れ替えを推奨）。EEA・スイス・英国の扱い、18 歳未満の扱い、無料枠のデータ利用は CEO の判断事項（`docs/AI_CHAT.md` §5）。**有料プランへの切り替えは、CEO の承認なしには行わない。**
- GitHub Pages: CEO が、配信元を **GitHub Actions** に設定済み（2027-01-01）。配信の流れ `.github/workflows/pages.yml` は `main` に入っており、公開は稼働中（環境 `github-pages` が `main` からの配信だけを許している）。公開するファイルは、アプリの実行に必要なファイルだけ（13 ファイル。検索ページの AI おすすめの PR では 17 ファイル）。PR #13 の CI で `worker-e2e` が失敗した（地域の検査が、実行するマシンの国に依存していた。GitHub のランナーで 16 件中 15 件）。テストだけを直した（Codex 4 回目 = A4。`docs/AI_CHAT.md` §8）。
- Windows の日本語入力での実操作、Safari、Firefox、スマートフォン実機は **未確認**。
- macOS / Linux: **CI（GitHub Actions）では確認済み**（PR #11 の初回実行、2026-12-31）。Ubuntu・macOS・Windows × Node 22・24 の `npm test`（257 件。Windows 専用の 1 件はスキップ）とハーネスの部品の試験（その時点で 38 件、POSIX・Windows 専用の 1 件ずつをスキップ）、3 OS の画面テスト（52 件）が成功。**人が macOS・Linux の PC で `start.sh` を実行したことはまだない**（CI は `start.sh` を実行しない）。ハーネスの統合試験（手動の CI ジョブ）は、Ubuntu の 1 回目が **38 件中 28 件失敗**（CI に git の作者が無かったため。H4 で修正）。**修正後（`bd59f06`）の再実行は、38 件中 38 件成功**（Ubuntu、実行 52984803856）。macOS の統合試験は未実行。
- ハーネスの **本物の push と `gh pr create` の経路** は、まだ一度も本物の GitHub に対して実行していない（PR #10 は人の手順で出した）。
- 無人運用、スリープ・再起動からの復旧は **未実証**。
- `docs/HOW_IT_WORKS.md` は出どころ不明のため、リポジトリに入れていない（作成者の確認待ち）。

### 技術的負債・既知の問題

`pm-tools/harness/BACKLOG.md` に 18 項目。P0 は 6 件で、#14（子プロセスへの鍵の持ち込み）と #15（Google 系の鍵の検出）はこの PR で対応済み。**2027-01-01 に、#4（検収した内容と push 対象の一致）・#5（外部送信の承認ファイル）・#1（UI タスクの必須 e2e）・#17 の一部（CI の統合試験に macOS を追加）・#18（doctor の直し方の表示）を実装した（別の PR）。** 残りの P0 は #8 `pm-tools` の版管理だけ（`pm-tools/` をリポジトリに入れたので、土台はできた）。**注意**: #5 により、`approvals.json` が無いと、ハーネスは push も PR 作成もしない（`pm-tools/harness/README.md` の「外部送信の承認」）。

## 3. 直前の経緯（時系列の要約、JST、2026-12-31 〜 2027-01-01）

1. 午前: 初版（PR #8）と、他のメンバーによる自動更新（PR #9）が `main` に入る。
2. 午後: CEO が運用方針を確定（役割の分離、Codex の強度方針、GitHub の禁止事項）。T05（区切りなし入力・買い足し提案）を、Codex が別の端末で実装。PM が差分ファズと変異テストで検収。
3. 17:12〜17:29: PM が Codex を 2 回呼ぶ（C1: 統合、C2: 変異テスト用スクリプト）。
4. 17:56〜17:58: CEO 承認のもと、ブランチ `release/ceo-review-v1` を push し、PR #10 を作成。
5. 18:31: CEO が PR #10 を Merge（`main` = `6e76608`。リモートのブランチは自動削除）。
6. 夜: この引き継ぎ作業（移植性、チーム開発の土台、CI、文書）。
7. 2027-01-01: PR #11 が Merge（`main` = `4e6cfc2`）。ハーネスの P0 改善（PR #12）と、AI チャット（PR #13）を作成。Worker `shokulink-api` を本番へデプロイし、本物の Gemini での答えを確認。PR #13 の CI で `worker-e2e` が失敗し、Codex の 4 回目（A4、`ultra`）でテストを直した。
8. 2027-01-02（未明）: CEO の指示で、検索ページを Gemini のおすすめに変える作業（ブランチ `feature/ai-recommend-v1`）。仕様と本物の Gemini での実測 → Codex 3 回（B1 Worker `ultra`、B2 画面 `xhigh`、B3 S6 の修正 `high`）→ PM の検収（全試験、本物のブラウザ + 手元の Worker + 本物の Gemini）。本番の Worker・公開ページには触れていない。

## 4. これから（優先順位）

| 順 | 内容 | 担当 | メモ |
| --- | --- | --- | --- |
| 1 | **検索ページの AI おすすめの PR のレビューと Merge。先に、Worker の再デプロイ（`npm run worker:deploy`、CEO のログインが要る）。PR #11・#12・#13 は Merge 済み** | CEO | 衝突は台帳 `pm-tools/ops/records/codex-calls.jsonl` の 1 か所だけ（両方の行を残す。H5〜H10 のあとに A1〜A4）。PR #12 の Merge 後に、PM が `main` を PR #13 のブランチへ取り込む。PR #13 の Merge で `pages.yml` が動き、サイトが公開される。PR #11（引き継ぎ）は Merge 済み |
| 2 | GitHub Pages の公開 | CEO（管理者操作） | `README.md` の手順どおり。Source = `main` / root |
| 3 | ハーネスの P0（#4・#5・#1）と #18 は実装済み（2027-01-01、別の PR）。残り: #17（追加した macOS の統合試験を、GitHub の手動実行で確かめて記録する）、P1 の項目 | Codex（Claude が指示・検収） | 実装は 1 項目ずつ。台帳に残す |
| 4 | 使用量の上限の確認 | CEO | 目標値（1 日 20 タスク、PR 5 件、修正 5 回、Codex 50 回）と、実際の契約・予算の確認 |
| 5 | 手動で一通りのサイクルを実証 → 無人運用の可否を報告 | Claude | その後に、スケジューラの承認を CEO に求める |
| 6 | 製品の改善（検索の精度、レシピの追加、栄養表示など）、AI チャットの改善（`docs/AI_CHAT.md` §8 の次の一手） | 全員 | 小さな PR で。`docs/PROGRESS.md` の決定事項を確認してから |

## 5. 新しい PC でのセットアップ（最短）

**Windows（PowerShell）**

```powershell
git clone https://github.com/BuildCore1128/team-dev-workspace.git
cd team-dev-workspace
npm run setup     # 環境の確認だけ（何もインストールしない）
npm test          # 自動テスト
npm run e2e       # 画面テスト（Chrome または Edge が必要）
npm start         # http://127.0.0.1:8080/ で開発サーバーを起動（止めるのは Ctrl+C）
```

アプリだけを見るなら、`index.html` をブラウザで開くだけでも動きます（サーバー不要）。詳細・トラブル対応は `README.md` と `docs/TROUBLESHOOTING.md`。

**AI 開発ハーネス（Claude + Codex）を使う人だけ**: `pm-tools/README.md` の手順。鍵は各自が自分の PC に置く（リポジトリには入れない）。

## 6. 新しい Claude セッションの始め方（コピーして使える）

1. リポジトリを clone し、`HANDOVER.md`（この文書）、`docs/PROGRESS.md`、`docs/SPEC.md`、`AGENTS.md`、`pm-tools/harness/BACKLOG.md` を読む。
2. 次を貼って、指示する:

```text
このリポジトリの HANDOVER.md を読み、現状を要約してください。あなたは PM/CTO です。
コード（製品・テスト・ハーネス）は書かず、Codex（codex exec、gpt-6.2-sol）に指示してください。
main への直接 push・自動 Merge・force push は禁止です。API を使う作業（Codex の呼び出し）は、回数と強度を私に伝えて承認を取ってから実行してください。
```

3. Claude の「記憶」（`~/.claude/projects/.../memory/`）は **PC ごと** です。別の PC には引き継がれません。必要な決定は、この文書と `docs/PROGRESS.md` に書いてあります。迷ったら、ここを正としてください。

## 7. 鍵と認証（各自の PC で、各自が設定する）

- **リポジトリに鍵を入れない**（公開リポジトリ）。`.env`、`.env.*`、`secrets/`、`*.key`、`*.pem` は `.gitignore` で除外済み（`.env.example` だけ追跡する）。
- Claude Code: `claude` を起動してログイン、または環境変数 `ANTHROPIC_API_KEY`。
- Codex CLI: `codex login`、または環境変数 `OPENAI_API_KEY`。
- GitHub: `gh auth login -h github.com`。書き込み権限は、リポジトリの管理者（CEO）が招待する。
- git の作者（ハーネスを使う人）: `git config --global user.name "<名前>"` と `git config --global user.email "<メール>"`。ハーネスは、作業の結果をその人の作者でコミットする。未設定だと止まる。`npm run harness:doctor` が確認する（値は表示しない）。
- 置き場所と読み込み方は `pm-tools/README.md`。**チャットやコミットに鍵を貼らない。** 貼ってしまったら、その鍵を無効にして再発行する。
- API のゲートウェイやプロキシを経由する PC では、`ANTHROPIC_BASE_URL` / `OPENAI_BASE_URL` を **その PC の環境変数だけに** 置く（リポジトリには書かない）。

## 8. 意思決定の記録（どこを見るか）

- 製品の決定: `docs/PROGRESS.md` の「決定事項」D1〜D14。
- 仕様: `docs/SPEC.md`（唯一の正）。
- ハーネスの設計と、7 項目の技術意思決定: `pm-tools/harness/DESIGN.md`。
- 受け入れの記録（実際に実行した結果）: `docs/PROGRESS.md` の「受け入れの記録」。
- Codex を呼んだ記録（モデル・強度・時刻・トークン）: `pm-tools/ops/records/codex-calls.jsonl`。
- 作業指示書（Codex に渡した文）: `pm-tools/ops/briefs/`、`docs/prompts/`。

## 9. CEO が自分で行うこと

1. 引き継ぎ PR のレビューと Merge（Merge は CEO だけ）。
2. GitHub Pages の公開（管理者の操作）。
3. ハーネスの使用量の上限（回数・金額）の確認。
4. スケジューラ登録（24 時間運用）を承認するかの判断（手動実証の報告後）。
5. AI チャット（Gemini の無料枠）: **使うことは決定済み**（2027-01-01）。残りの判断: ① 鍵の入れ替え（推奨。古い鍵を無効にして、新しい鍵を CEO 自身が Worker の Secret に入れる） ② EEA・スイス・英国を断る扱いを続けるか（有料枠に切り替えれば外せる） ③ 18 歳以上向けの表示だけで足りるか ④ 利用回数の上限（1 人 1 日 20 回・全体 1 日 200 回）の見直し（AI Studio の数字を見て） ⑤ 攻撃対策（Cloudflare Turnstile・レート制限ルール）を入れるか。ハーネス（`pm-tools/`）には Gemini を接続していない。
6. 作業が済んだら、`wrangler logout`（CEO の PC に Cloudflare のログインが残るため）。
