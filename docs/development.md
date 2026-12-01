# 開発・検証

Node.js 22.13以上とnpm lockfileを使用します。外部npm依存・bundler・AI SDKはありません。

```sh
npm ci
npm run check
npm test
npm run build
```

`check`はJavaScript構文、`test`は収集・保存・集計・解析・APIを検証します。usageの重複防止、日時・モデル・backend切替、cacheと欠測、スキル読込、圧縮、期間比較、会話ランキングを含みます。`build`はmanifest、起動・更新準備スクリプト、セットアップ文書と版番号の整合性を確認し、CSS・JS込みの `public/index.html` を生成します。

## ブラウザ検証

PlaywrightとChromiumがある環境で、build後に実行します。依存の自動インストールは行いません。

```sh
npm run test:browser
```

架空のデータでPC・モバイルの絞り込み→会話選択→解析→戻る操作、期間・テーマ、空・欠測・切断、proxy/CSPを確認します。実際の会話を読みません。fixtureは終了時に停止します。

Chromiumの既定は `/snap/bin/chromium`、変更は `CHROMIUM_EXECUTABLE` で指定します。画像と結果は `artifacts/browser/`、変更は `XANGI_CONTEXT_ARTIFACT_DIR` で指定します。
