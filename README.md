# Team Dev Workspace

A small collaborative project bringing together a data science developer in South Korea, an IT consultant at an international firm in Japan, and a private university in the Kansai region.
# 冷蔵庫にあるもので、何作る？

家にある食材と調味料から、今日作れる料理を探すWebアプリです。
好きなジャンルを登録しておくと、作れる料理の中から好みに合うものを優先して表示します。

**開発状況：検索の自動更新と買い足しの提案を実装しました（公開前）**

## 使い方

1. **好きな料理のジャンルを選ぶ**  
   韓国料理・中華料理・和食・洋食から、好きなものを複数選べます。

2. **家にある調味料を登録する**  
   塩、油、しょうゆ、みそ、ケチャップなど、普段使えるものにチェックを入れます。

3. **冷蔵庫にある食材を入力する**  
   「卵、ご飯、玉ねぎ」のように、食材名を区切って入力します。
   「卵ご飯玉ねぎ」のように区切りなしで入力しても、登録されている食材名で区切れるときは読み取ります。

4. **作れる料理を確認する**  
   「作れる料理を探す」を押すと結果が表示されます。一度検索すると、食材欄の入力を変えるたびに結果が自動で更新されます。
   おすすめの一覧から料理を選ぶと、1人分の材料、調理時間の目安、作り方が見られます。
   「あと少しで作れる料理」には料理ごとに足りない材料が、「買い足すなら」には買い足す候補と、それで作れるようになる料理が表示されます。

好きなジャンルと調味料の設定はブラウザに保存します。
次回からは食材の入力画面を開き、設定はいつでも変更できます。

## おすすめの仕組み

- 入力した食材と登録した調味料で、必須材料がすべてそろうレシピを表示します。
- 選んだジャンルの料理を一覧の上に表示します。
- 判定には材料の有無を使い、必要な分量はレシピ詳細に表示します。
- 該当する料理がない場合は、食材や調味料の入力を見直せるようにします。

たとえば、塩・油を登録して「卵、ご飯、玉ねぎ」を入力すると、
「玉ねぎと卵のチャーハン」が表示されます。

## 初版の構成

- レシピは4ジャンル合わせて10品あります。
- 画面とレシピ検索はHTML・CSS・JavaScriptで動きます。
- 初回設定は `localStorage` に保存します。
- デモはGitHub Pagesで公開する予定です。

## AIに相談する（別ページ）

検索ページの見出しの下にある「AIに相談する」から、`chat.html` を開けます。食材や料理の相談を、Google の Gemini に送って答えてもらいます。

- 検索ページの本体（`src/`）は、外部と通信しません。AIが止まっても、利用回数の上限に達しても、料理の検索は使えます。
- Gemini の鍵は、ページにもリポジトリにも置きません。Cloudflare Workers の中継（`worker/`）だけが持ちます。
- 1 人 1 日 20 回までなど、無料枠を守る利用制限があります。EEA・スイス・英国からは、Google の無料枠の規約により、既定で使えません。
- 入力した内容は Google に送られ、サービスの改善に使われることがあります。個人情報は入力しないでください。18 歳以上の方向けです。
- ファイルをダブルクリックして開く方法（`file://`）では、AIチャットは使えません。`npm start` で開いてください。
- 仕様・利用制限・運用（止め方・鍵の入れ替え）は [`docs/AI_CHAT.md`](docs/AI_CHAT.md)。

## AIで料理を探す（検索ページ）

検索ページの「作れる料理を探す」を押すと、入力した文章を Gemini に送り、料理の提案を表示します（日本語・한국어・English・中文に対応）。「豆腐と卵で、15分、塩分控えめ」のような文章でも探せます。

- 提案のカードには、料理名・材料（**「ある」と「足りない」を分けて表示**）・足りない材料・時間・難しさ・作り方が出ます。持っていない食材を「ある」とは表示しません（Worker が依頼文と照らして決めます）。
- AI が使えないとき（失敗・上限・この環境では未対応）は、今までの検索の結果に切り替えて、理由を 1 行で表示します。
- AI 検索とチャットは、同じ利用回数の上限（1 人 1 日 20 回など）を共有します。検索ボタンを押したときだけ AI を呼びます。同じ条件の結果は、10 分間、ブラウザの中に覚えます。
- 病気が治る・寿命が延びるといった表現や、AI が作った栄養の数値は表示しません。アレルギーについて「安全」とは言いません。
- 仕様・検査・運用は [`docs/AI_RECOMMEND.md`](docs/AI_RECOMMEND.md)。製品の要件と進み具合は [`docs/PRODUCT_REQUIREMENTS.md`](docs/PRODUCT_REQUIREMENTS.md)・[`docs/DEVELOPMENT_STATUS.md`](docs/DEVELOPMENT_STATUS.md)。

## 動かし方・確認方法

**アプリを見るだけなら**、`index.html` をブラウザで開くだけです（サーバーもインストールも不要です）。Windows PowerShell でリポジトリを取得してブラウザで開くには、以下を実行します。

```powershell
git clone https://github.com/BuildCore1128/team-dev-workspace.git
cd team-dev-workspace
Start-Process .\index.html
```

**開発する人は** Node.js 22.9 以上と git を用意してください（`npm install` は不要です。依存ライブラリはありません）。

```powershell
npm run setup    # 環境の確認だけ（何もインストールせず、何も書き込みません）
npm test         # 自動テスト（数秒）
npm run e2e      # 画面のテスト（Chrome または Edge が必要）
npm run e2e:recommend   # 検索ページの AI の画面のテスト（Chrome または Edge が必要）
npm start        # 開発サーバーを http://127.0.0.1:8080/ で起動（止めるのは Ctrl+C）
```

- Windows では `start.cmd`、macOS / Linux では `start.sh` で、環境の確認から開発サーバーの起動までを一度に行えます。
- **画面のテスト**は、`http` のサブパス（GitHub Pages と同じ形）と `file://` の両方で画面操作を確かめます。ブラウザが見つからないときは、環境変数 `E2E_BROWSER` に実行ファイルのパスを指定してください。
- うまくいかないときは [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md) を見てください。
- 仕様は `docs/SPEC.md`、進捗と決定事項は `docs/PROGRESS.md`、構成は [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) にあります。

## チームで開発するには

- 開発の決まり（ブランチ、コミット、Pull Request、レビュー）は [`CONTRIBUTING.md`](CONTRIBUTING.md)。
- 新しい PC や新しい Claude セッションで、これまでの経緯と続きの作業を知るには、まず [`docs/HANDOVER.md`](docs/HANDOVER.md)（最新の引き継ぎ。基準 `integration/p7`）、次に [`HANDOVER.md`](HANDOVER.md)（体制・セットアップ・鍵と認証）。実装の状態は [`docs/DEVELOPMENT_STATUS.md`](docs/DEVELOPMENT_STATUS.md)。
- Claude と Codex による開発の仕組み（任意）は [`pm-tools/README.md`](pm-tools/README.md)。**アプリの実行にも、上のテストにも必要ありません。**
- `main` は保護されています。Pull Request を出し、Merge はリポジトリ管理者が行います。

## GitHub Pages で公開する手順

公開は GitHub Actions（`.github/workflows/pages.yml`）が行います。**アプリの実行に必要なファイル（`index.html`・`styles.css`・`chat.html`・`src/`・`chat/`）だけ**をサイトに載せ、`docs/`・`pm-tools/`・`tests/` などの内部資料は載せません。

1. リポジトリの **Settings → Pages** で、Source を **GitHub Actions** にします（一度だけ）。
2. 内容を GitHub の `main` に取り込むと（Merge は管理者だけ）、自動で公開されます。手動でやり直すときは、**Actions → Deploy site → Run workflow**。
3. 数分後に `https://<ユーザー名>.github.io/team-dev-workspace/` で開けることを確認します。AIチャットは `.../chat.html`。

AIチャットの中継（Worker）の公開は別の手順です（[`docs/AI_CHAT.md`](docs/AI_CHAT.md) §7。`npm run worker:deploy`、Cloudflare にログインした人が行います）。

## 今後の追加候補

レシピの分量を基に、1人分のエネルギー、たんぱく質、炭水化物、脂質の目安を表示する。
