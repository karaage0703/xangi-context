[日本語](../cost.md) | English

# Reference costs and reduction candidates

In the [overview](usage.md#overview), switch the daily or model chart to estimated cost in yen. Select a model to see matching sessions.

## Rates and calculation

The bundled `lib/pricing-catalog.json` records model IDs, sources and check dates for standard [OpenAI](https://developers.openai.com/api/docs/pricing) and [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing) rates. The OpenAI baseline uses short context up to 272K input. Known Claude Code Opus 4.7, 4.8, 5 and 5.5 modelUsage IDs with the [1m] suffix map to the standard 1M rate. Unknown names never inherit another model’s rate.

```text
USD = ((input - cached_input) × input_rate
       + cached_input × cached_rate
       + output × output_rate) / 1,000,000
JPY = USD × yen_per_dollar
```

Input already includes cached input. Unreported cache uses the regular input rate. Check the affected tokens and the number of priced reports against all reports. Missing prices remain unknown. Only confirmed local-llm execution counts as zero, excluding hardware and electricity.

All periods use the same catalog and Bank of Japan central USD/JPY rate. The cost panel shows its date and source. Estimates exclude subscriptions, long-context surcharges, speed and region adjustments, cache writes, tool fees, taxes and payment conversion fees.

## Update from the web UI

The panel lists missing prices and excluded reports for the current selection. Research considers all observed eligible `gpt-*` and `claude-*` IDs across Codex, Codex CLI and Claude Code regardless of filters. It prioritizes up to 25 missing IDs per run, rotating through the remainder while the extension stays running. Results identify unresolved IDs and the number deferred.

1. Start the AI pricing update in the overview. The parent’s default agent checks provider rates and the exchange rate in a dedicated web session.
2. Review the current values, proposed changes and sources. Apply or discard the proposal. Closing the dialog preserves pending research and proposals.
3. The overview recalculates with the same filters. Applied changes persist in the instance’s `pricing-overrides.json`. Newer bundled check or publication dates take precedence at startup.

Research starts only on request. Its prompt includes model IDs and public pricing and exchange data, excluding conversations, usage and credentials. The host handles session history and model usage. The timeout is three minutes. Completion, failure or shutdown triggers a request to close the session.

## Update the bundled catalog

1. Match the exact recorded model ID against official standard short-context rates.
2. In `lib/pricing-catalog.json`, set `model`, `provider`, all three USD rates per million tokens (`input`, `cached`, `output`), `checkedAt` and `source`. Only add verified rates for the same model and plan.
3. For exchange updates, use the central USD/JPY rate from the [Bank of Japan daily release](https://www.boj.or.jp/statistics/market/forex/fxdaily/). Set `exchangeRate.jpyPerUsd`, `date` and `source`.
4. Run `npm run check`, `npm test` and `npm run build`. Report changed IDs, rates, dates and sources, including the previous and new exchange rates when applicable.

## Measure context reductions

Compare reported input_tokens on the same task with normal settings, without AGENTS.md, without the skill list and without both. Measure cache effects separately. These runs can incur charges and never start automatically.

## Skill costs

For retained text and individual injections, the table ranges from fully cached to regular input prices for the recorded model. The chart uses regular prices. Missing text and unknown rates remain distinct. Confirmed local processing costs zero.

Matching conversation cost uses reported usage and cache for the filtered period, including model and backend changes that match the filters. Repeated skill reads count conversation usage once per skill. Multiple skills can share the full cost of a conversation. Adding their rows would count that conversation more than once. Retained text estimates can overlap too.

## Review channels

Switch between tokens and cost. Model colors show what ran. The chart groups channels beyond the top 12 into a remainder. The full table includes cost, tokens, cache rate, coverage and cost by model. Channel, model and overall estimates share a database snapshot and filters. High cache rates can change the cost ranking.

## Follow the evidence

Inspect expensive channel and model combinations with input and output rates and cache coverage.

- For expensive output, review response length and reasoning needs. Output can include hidden reasoning.
- For consistently high cache use, preserve stable prefixes and compare smaller models on repetitive tasks.
- For high uncached input, narrow JSON fields, search results and log excerpts. Keep stable instructions and tool definitions.

The amounts identify current spending under review. Test the same tasks for accuracy, omissions, retries, latency and usage before changing models. Summarizing or splitting conversations can reduce cache reuse. Selecting a candidate only filters the view. It triggers no model calls or automatic changes.
