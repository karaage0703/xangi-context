---
name: xs-context-review
description: xangi-context の全体集計から、期間別のトークン使用量や参考費用を比較し、チャンネル・モデル・担当・ツール・スキルの根拠を使って削減案を提案する。全体の利用状況や定期的なコンテキスト削減レビューを頼まれたときに使う。
---

# xangi-context の全体レビュー

現在の xangi インスタンスで管理起動中の xangi-context を読み取り、全体に効く改善案を根拠付きで返す。利用先から案内された CLI の絶対パスを `XANGI_CLI` として使う。`extension_request` の help を確認し、capability `xangi-context.read` の `GET /api/macro` を呼ぶ。

期間指定がなければ `{"period":"7"}` で、当日を含む JST の7日間とその前の7日間を比較する。当日は途中集計で、前期間は完了した暦日。日単位なら `day` に `YYYY-MM-DD` を渡す。比較が目的なら `period=all` は使わない。

## 必要な集計だけ読む

全体レスポンスには会話名や ID も含まれる。シェルを使えるなら、次のようにパイプで集計フィールドと上位行だけを出力し、レスポンス全文を会話へ入れない。

```bash
set -o pipefail
"$XANGI_CLI" tool extension_request --id xangi-context --capability xangi-context.read \
  --method GET --path /api/macro --query-json '{"period":"7"}' |
  jq -ce '
    def amount: {total, requests, usd};
    def rows: map({label, tokens: .delta.tokens, usd: .delta.usd});
    def increases($key):
      map(select(.[$key] != null and .[$key] > 0)) | sort_by(-.[$key]) | .[:3];
    {
      from, to, timeZone, connection: .connection.state, usageCoverage,
      status: (.status | {phase, indexed, total, updatedAt, missing, failed, oversized}),
      totals, cost: (.cost | {usd, unknownRequests, unknownCacheInput, exchangeRate}),
      comparison: (.comparison | {
        available, reason, from, to, current: (.current | amount),
        previous: (.previous | amount), delta,
        changes: ((.changes // {}) | map_values(rows | {
          tokens: increases("tokens"), cost: increases("usd"),
          oneSided: map(select(.tokens == null)) | length
        }))
      }),
      models: (.models[:5] | map({label, input, output, requests})),
      channels: (.channels[:5] | map({label, total, usd: .cost.usd, cacheRate, cacheCoverage})),
      agents: (.agents[:5] | map({label, total, usd: .cost.usd, cacheRate, cacheCoverage})),
      tools: (.tools[:5] | map({name, outputChars, calls})),
      skills: (.skills[:5] | map({name, contextTokens, loads, measuredLoads})),
      optimization: (.optimization.recommendations[:3] | map({subject, title, evidence}))
    }'
```

必要に応じて同じ期間のまま `model`、`channel`、`agent`、`workspace`、`tool`、`skill`、`backend` で絞る。表示名の重複がある場合は API の識別子で区別する。データが欠けている、集計途中、または API の応答上限で JSON が途中までしか取れない場合は、その範囲を明記する。期間や条件を変えて再取得した場合は、変更後の範囲を明示する。

## 提案を組み立てる

- 期間・集計状態・取得範囲を示し、総量が大きい箇所と前期間から増えた箇所を区別する。モデル・チャンネル・担当は同じ使用量の別の切り口なので、寄与を足し合わせない。
- トークン差とキャッシュ込み参考費用の差を別々に比較する。片側の usage が未取得なら差を出さない。単価不明をゼロ円扱いせず、入力に含まれるキャッシュを二重に足さない。円換算が必要なら応答の為替を使う。
- ツール出力の文字数とスキル本文の持越し参考トークンは Codex 記録に限られる。ツール・スキルで絞った使用量は、それを使った会話の全体値として扱う。保持量は推定で、費用の因果配賦や削減額を出す根拠には使わない。
- 最大3件を優先順に出す。各案には対象、根拠の数値、次に試す小さな変更、効果と品質の測り方を添える。例えば同種の課題を同じモデルで実行し、入力・出力・キャッシュと回答品質を比較する。根拠のある件数だけ出す。

レビューは読み取り専用。会話本文や認証値へのアクセス、設定やファイルの変更、出力先への送信は行わない。
