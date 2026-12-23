日本語 | [English](README.en.md)

# xangi-context

[xangi](https://github.com/karaage0703/xangi)のトークン使用量・参考コスト・コンテキスト内訳を可視化する拡張です。

<p>
  <img src="docs/images/xangi-context-cover.png" width="640" alt="xangi-contextのカバー画像。書類アイコンとトークン使用量のグラフのイラスト">
</p>

## 主な機能

- 期間やモデルごとにトークン使用量と参考コストを比較
- Codexの初期コンテキストの内訳と使用率を確認
- 使用量の多い会話を探し、トークンを減らせる箇所を確認

## 導入

Node.js 22.13以上と、Web Chatが有効なxangiが必要です。

```sh
npm ci
npm run build
```

登録・起動は[セットアップ](XANGI_SETUP.md)を参照してください。

## ドキュメント

- [使い方とコンテキスト分析](docs/usage.md)
- [参考コストと削減候補](docs/cost.md)
- [設計・開発](docs/design.md)

[dsh-context](https://github.com/bowenliang123/dsh-context)から着想を得た独自実装です。

## License

MIT
