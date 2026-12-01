日本語 | [English](README.en.md)

# xangi-context

[xangi](https://github.com/karaage0703/xangi)のトークン使用量・参考コスト・コンテキスト内訳を可視化する拡張です。

<p>
  <img src="docs/images/xangi-context-cover.png" width="640" alt="xangi-contextのカバー画像。書類アイコンとトークン使用量のグラフのイラスト">
</p>

## 主な機能

- 日別・モデル別・チャンネル別・担当別・ワークスペース別の使用量とcache込みの参考コスト（円換算）を比較
- 同じ日数の前期間比較と会話別の消費量ランキングから、確認する会話を選択
- usage記録の取得状況・更新時刻を確認。スキル・ツール利用からの絞り込みにも対応
- Codex記録の構成と保持量を分析し、根拠付きの削減候補を表示
- 未取得・推定値を区別。ローカルLLMの参考コストは0円

## 導入

Node.js 22.13以上と、Web Chatが有効なxangiが必要です。

```sh
npm ci
npm run build
```

登録・起動は[セットアップ](XANGI_SETUP.md)を参照してください。

## ドキュメント

- [使い方](docs/usage.md)
- [設計](docs/design.md)
- [開発・検証](docs/development.md)

[dsh-context](https://github.com/bowenliang123/dsh-context)から着想を得た独自実装です。

## License

MIT
