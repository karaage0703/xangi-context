[日本語](../usage.md) | English

# Usage

Open the **Overview** to compare periods, rank conversations by usage, and check collection coverage. Filter by date, model, channel, agent, workspace, tool, skill, or backend. Select **View matching sessions** to inspect the conversations behind the aggregate.

![Example overview with a bar chart of tokens by model, a reference-cost table, and a chart showing the composition of retained context.](../images/usage-visualization.png)

The screenshot shows the actual UI with fictional usage data.

In the session list, search or filter by backend and status. The list displays 100 sessions at a time and can load 100 more. On mobile, return to the list from the session details to keep your filters. When opened through xangi, the session and home buttons navigate back to the host.

## Read the usage figures

- **Current context** shows the latest usage, limit, and percentage reported by xangi for the model.
- **Input, cached input, and output** are reported session totals. Cached input can already be included in input.
- **Unavailable** indicates a missing report. A reported zero is displayed as zero.
- **80% or more** is a display threshold for spotting sessions to inspect.

Use the source and timestamp to interpret the figures. For costs, the overview uses published reference rates and a single exchange rate across the comparison. The figures represent reference estimates in Japanese yen, while the provider handles actual billing. Recorded local LLM runs show a reference cost of zero.

## Inspect trends and context

The extension records observations when reported usage or its timestamp changes. The UI refreshes stored values every 15 seconds or when you request a reload. Choose 24 hours, 7 days, or 30 days to see up to 500 observations in a chart and table. Gaps remain visible as gaps.

For a matching Codex session, the detail view also shows the recorded context composition, large items, and reduction candidates. The [analysis guide (Japanese)](../analysis.md) explains how these estimates are formed.

## Connection and appearance

The UI distinguishes initial loading, partial history, a live connection, reconnecting, and an unconfigured source. Collection failures preserve the last successful snapshot. The extension removes disappeared sessions only after it finishes reconciling the complete source list.

Select system, light, or dark mode. When opened on the same origin, the extension shares the host's `xangi-theme` preference.

## Further reading

- [Aggregation and comparison (Japanese)](../macro.md)
- [Reference pricing and exchange rates (Japanese)](../cost.md)
- [Channel costs and reduction candidates (Japanese)](../optimization.md)
