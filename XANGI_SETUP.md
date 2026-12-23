日本語 | [English](XANGI_SETUP.en.md)

# セットアップ

セッションと使用量は読み取り専用です。Web UI の料金表調査は、Web 検索を利用できる親 xangi の既定エージェントを使います。親が渡す `XANGI_EXTENSION_HOST_URL` と Web Chat の設定を確認してください。

## 前提

- Node.js 22.13以上（組込み `node:sqlite` を使用）
- Web Chatが有効なxangiと、schemaVersion 2のmanaged-http extension対応
- `/api/sessions` のcursorページングと `/api/sessions/stream` の `sessions` イベントが利用できること

## 管理起動

extensionのcheckout内で依存・画面を準備します。

```sh
npm ci
npm run check
npm test
npm run build
```

対象の親 xangi に接続した環境（`XANGI_TOOL_SERVER` が設定済み）で、登録から起動まで実行します。CLI と manifest の絶対パスは導入先に合わせてください。

```sh
XANGI_CLI=/absolute/path/to/xangi/bin/xangi
XANGI_CONTEXT_CHECKOUT=/path/to/xangi-context
"$XANGI_CLI" extension link "$XANGI_CONTEXT_CHECKOUT/xangi-extension.json"
"$XANGI_CLI" extension start xangi-context
"$XANGI_CLI" extension status xangi-context
"$XANGI_CLI" extension doctor xangi-context
```

xangiの「拡張」からxangi-contextを開きます。UIは `/api/extensions/xangi-context/ui`、読み取りAPIは `/api/extensions/xangi-context/service/api/overview` に接続します。

`XANGI_TOOL_SERVER` が設定済みなら、`link` も `start` もその親インスタンスを対象とします。オフラインで登録する場合は、`XANGI_TOOL_SERVER` の設定されていないシェルで、対象インスタンスの実際の registry を `XANGI_EXTENSIONS_FILE` に指定して `extension link` を実行します。起動・状態確認は対象の親に接続した環境へ戻って実行します。開発と試用には別の checkout を使います。

`serve --workspace <path>` で起動し、`127.0.0.1:0`へbindします。実際のポートはready JSONで親へ通知するため、固定ポートの予約・公開は不要です。`XANGI_EXTENSION_AUTH_TOKEN`、`XANGI_EXTENSION_INSTANCE_ID`、`XANGI_EXTENSION_HOST_URL` は親が渡します。health の `ready` はビルド済み UI の準備状態です。接続先の取得可否は、画面と health の `sourceState` で確認してください。

公開リポジトリから xangi に追加した場合は、拡張画面の「更新を確認」から更新できます。xangi は manifest の `update.prepare` を使って新しいソースを検証・ビルドします。ローカル manifest を link した場合は管理者がソースを更新し、`./scripts/prepare-update` を実行します。

保存領域はソースと別のディレクトリに置きます。ソースの更新や link の解除後も観測・集計データと料金表の変更は保存領域に残ります。バックアップ・復元時は拡張を停止し、設定に対応する保存ディレクトリ全体をコピーしてください。

xangi `736d9b52` の隔離環境で、登録・起動・doctor・旧版からの更新と失敗時の復旧を確認しました。公開 GitHub からの導入と実環境のエージェントによる料金調査は未検証です。

## ローカル試用

```sh
# 接続先は実際に対象にするxangiのURLを指定
XANGI_CONTEXT_HOST_URL=http://127.0.0.1:18888 npm start
```

表示されたloopback URLを開きます。未指定なら空きポートを使用し、`PORT` で任意の試用ポートを指定できます。接続先を指定しない場合は「未設定」と表示します。ブラウザに接続先の認証情報は渡しません。

## 環境変数

- `XANGI_CONTEXT_HOST_URL`: 接続先を明示する場合のHTTP(S) origin。未指定は親が渡した `XANGI_EXTENSION_HOST_URL`。推測によるfallbackはしません
- `XANGI_CONTEXT_HOST_TOKEN`: 接続先APIがBearer認証を要求する場合のみ設定。extension自身へのBearerとは別物です
- `XANGI_CONTEXT_DATA_DIR`: 保存先の明示指定。既定は `<workspace>/.xangi-context/<instance識別子のhash>/`
- `PORT`: ローカル試用のみ。既定0。管理起動では常に自動割り当て
- `XANGI_CONTEXT_SESSIONS_FILE`: 全体集計・詳細解析に使う親のsessions.jsonを明示する場合のみ。既定は親のDATA_DIR配下、なければworkspace/.xangi/sessions.json
- `CODEX_HOME`: 詳細解析で読むCodexの保存先。未指定はOSユーザーの~/.codex。対象セッションの記録が同じホストにある必要があります

全backendの使用量は、親と個別接続それぞれの DATA_DIR にある logs/sessions の登録IDと一致するファイルから日時・モデル・usageメタデータを読みます。登録名は親DATA_DIR/project-catalog.jsonの名称だけ、チャンネル名は親xangiの読み取りAPIから解決します。対象と欠測条件は[全体集計](docs/usage.md#全体集計)、公開単価と比較条件は[参考コスト](docs/cost.md)を参照してください。

全体集計は親の `sessions.json` と、同じデータディレクトリの `agent-connections/<接続ID>/sessions.json` を起動時に自動検出します。約5分ごとの照合で追加された台帳や使用量を取り込みます。接続ID・チャンネルID・Botトークンを拡張に登録する手順はありません。別ホストのxangiをURLで指定した場合、そのURLから取得できるのはセッション一覧とAPIが返すセッション観測値です。日別の全体集計には、対象インスタンスの台帳と使用量記録を拡張がローカルで読める環境が必要です。

秘密値は管理側の環境で渡し、README・会話・URLへ記載しないでください。通常の親xangiへの自動接続に手動設定は不要です。

## 接続できない場合

親のWeb Chat、対象CLIとinstance、APIの対応版を確認します。接続が切れた場合は再接続し、最終取得値を残します。healthがreadyでも取得元への接続成功を意味しません。異なるinstanceへ接続先を変更する場合は、データ混在を避けるため保存先も分けてください。

## 全体レビュー用の操作スキル

xangi の会話から利用状況を比較して削減案を出したい場合に導入します。拡張を登録した後、[同梱の SKILL.md](skills/xs-context-review/SKILL.md) を、会話が使う workspace の `skills/xs-context-review/SKILL.md` にコピーしてください。同名スキルがある場合は、上書き前に内容を比較します。

対象の親 xangi に接続した会話で「xs-context-review で直近7日の全体を分析して」と依頼します。スキルは管理起動中の拡張に `extension_request` で接続します。同梱のシェル例は `jq` で必要な集計だけを抽出します。
