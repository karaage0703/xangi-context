[日本語](../usage.md) | English

# Usage

[Date range](#select-a-date-range) · [Initial context](#read-the-initial-codex-context) · [Overview](#overview) · [Session analysis](#session-analysis) · [Costs](cost.md)

Open the **Overview** to compare periods, rank conversations by usage, and check collection coverage. Filter by date, model, channel, agent, workspace, tool, skill, or backend. Select **View matching sessions** to inspect the conversations behind the aggregate.

![Example overview with a bar chart of tokens by model, a reference-cost table, and a chart showing the composition of retained context.](../images/usage-visualization.png)

The screenshot shows the actual UI with fictional usage data.

## Select a date range

Choose today, 7, 30 or 90 days, all time, or a custom range. Enter both dates to include the first and last day in Japan Standard Time. For example, November 3–7 compares those five days with October 29–November 2. Leave the end date blank to see just the start date. For ranges longer than 90 days, the daily chart shows the last 90 days of the selection. Totals and the daily table cover the full selection.

## Read the initial Codex context

**Window usage** shows how much of the context window the first input occupies. The overview averages the first positive input count reported by Codex, including the prompt and cached tokens, by agent, workspace, model and window size. The percentage appears only when the window size is known.

**Composition** shows each category’s share of the estimated total. The estimate uses about four UTF-8 bytes per token across seven categories.

- Base model instructions
- AGENTS.md instructions, excluding environment metadata
- Initial skill list and instructions
- Content added by xangi
- User text
- Additional Codex instructions
- Tool definitions

Expand a row to inspect Codex instructions and xangi additions. The classifier uses tags to identify added content. Unrecognized xangi additions remain in user text. During reindexing, the breakdown uses only classified records.

### Why tool definitions can be missing

Tool calls can appear even when the recording lacks tool definitions. Only nonempty `dynamic_tools` entries provide a size estimate. Missing or partially recorded definitions are excluded from the percentages. For partial coverage, expand the row to see the count and average for recorded definitions.

## Overview

Select a ranking row to filter, or select a date in the daily table. Open **View matching sessions** to inspect the results. The Sessions tab opens the full list.

### Compare periods

The comparison uses the preceding equal number of calendar days in Japan. A single day compares with the previous day. Today may still be in progress. All time has no preceding period.

Both periods use the same filters. Check input and output totals, estimated cost in yen, absolute changes and percentage changes. Model, agent and channel tables rank up to 20 entries by token increase. Entries seen in only one period come last. Missing reports have no difference, a reported zero stays zero, and a zero baseline has no percentage change. Unknown prices prevent a cost comparison. Check coverage for both periods.

### Rank conversations

The top 50 conversations are ranked by input plus output in the filtered period. Each row shows the title, tokens, estimated cost including cache, agent, channel and last day of use. Backends sharing an app session ID count as one conversation. Unpriced usage stays unpriced. Select the title to inspect the session.

### Check coverage

The header shows the last update, indexing state, connection registries checked and missing records. Coverage counts registered non-secret conversations with and without any dated usage across all time, independently of the filters. Missing reports can include unused conversations. Counts are provisional during indexing.

### Daily and model totals

Switch between tokens and estimated cost in yen. The model chart shows the top 12 and the table includes all models, even those without prices. Input already includes cached input. The cache rate uses only input with reported cache data.

Codex uses dated `token_count` events in JST and the model recorded in `turn_context`. Cumulative counters contribute increments. Duplicate notifications are skipped. The first report and counter resets use the latest request where available. Without counters, duplicate events at the same record position count once.

Across backends, the worker reads registered session logs under `logs/sessions` for the parent and each connection. Runner and web usage for the same turn count once. Records need execution backend metadata. The model comes from the effective model or response at that time. Unknown models stay unknown. Native Codex records take precedence over shared usage. Claude modelUsage splits auxiliary models. Claude and OpenCode input includes cache reads, and Claude input includes cache creation. Report counts may represent requests, turns or per-model totals.

### Channels and agents

Channel, agent and workspace charts stack models by tokens or cost. The top 12 groups and a remainder cover the full table. Channels use the saved agentBindingKey before contextKey. Parent channel metadata comes from `/api/runtime-settings/channels`. An older thread without a known parent keeps its own key. Web traffic distinguishes dedicated mail sessions, automated runs and manual sessions. Automated runs can include feeds, where a batch can cover multiple articles.

Agents use catalog names with saved session names as a fallback. IDs keep identical names distinct. Missing names appear as unavailable.

### Workspaces and tools

Workspaces with the same final path component share a group. An unspecified agent uses the default group. Grouping needs no inference from titles or model calls.

Codex tool rows show call counts and output characters in descending output order. Commands extracted from arguments are candidates only. Nested execution and exit status may be unknown. Tool and skill filters select whole conversations, so their totals cannot be attributed to that tool or skill alone.

### Skills

Read candidates include explicit skill calls, marked blocks and reads of SKILL.md. Catalog entries and paths in patches do not count. The table shows how many reads could be matched to an isolated result. Mixed outputs may have no measurable size.

Retained tokens count matched text at each subsequent usage report, at about four UTF-8 bytes per token. Compaction resets the count unless replacement history restores the block. Compare the top 12 skills and remainder or use the full table. Switch between retained text cost, retained tokens and matching conversation cost. See [Skill costs](cost.md#skill-costs).

### Sources and updates

The index covers registered non-secret sessions with dated usage and native Codex records. Shared provider IDs map to the most recently updated registration. Check the status for missing IDs or files, records above 64 MiB and incomplete lines.

A background worker starts with recent sessions, checks for changes every five minutes and skips unchanged files. The UI refreshes stored results every 15 seconds. The aggregate database excludes message text, arguments and outputs. Missing or unreadable files leave prior totals available. Providers removed from all registries or marked secret lose their aggregates. All time covers available history only.

### Inspect a model

Select a model row to see its top 50 conversations in the selected period. Check the recorded model, title, agent, route, tokens and last day of use. Select a conversation to open its details.

### Retained context

The chart sums recorded text at Codex usage checkpoints, including instructions, skills, conversation, tool arguments and results, and compaction summaries. Repeatedly retained text counts at every checkpoint. Compare analyzed and eligible session counts. The chart accounts for instruction replacements and compaction. It cannot measure unrecorded content or reproduce billed usage.

## Select a session

In the session list, search or filter by backend and status. The list displays 100 sessions at a time and can load 100 more. On mobile, return to the list from the session details to keep your filters. When opened through xangi, the session and home buttons navigate back to the host.

### Read the usage figures

- **Current context** shows the latest usage, limit, and percentage reported by xangi for the model.
- **Input, cached input, and output** are reported session totals. Cached input can already be included in input.
- **Unavailable** indicates a missing report. A reported zero is displayed as zero.
- **80% or more** is a display threshold for spotting sessions to inspect.

Use the source and timestamp to interpret the figures. For costs, the overview uses published reference rates and a single exchange rate across the comparison. The figures represent reference estimates in Japanese yen, while the provider handles actual billing. Recorded local LLM runs show a reference cost of zero.

### Inspect trends

The extension records observations when reported usage or its timestamp changes. The UI refreshes stored values every 15 seconds or when you request a reload. Choose 24 hours, 7 days, or 30 days to see up to 500 observations in a chart and table. Gaps remain visible as gaps.

## Session analysis

Select a Codex session with a matching local record. Other backends and unavailable records show a reason.

### Find reduction candidates

1. Select a large category, such as tool output.
2. Search by tool or text and open an item to see its contents. Large items are ordered by character count.
3. Follow the evidence for long outputs, repeated text or large instructions. For example, request just the failed lines next time a build log repeats.
4. Select another checkpoint or a growth or compaction event to inspect the breakdown at that time.

Closing an item leaves previously submitted history unchanged. Recommendations never change instructions, conversations or tool settings automatically.

### Interpret measurements

Current usage comes from provider reports. Item shares use recorded characters. Approximate tokens use four UTF-8 bytes per token. Skill markers can occur in quotes, so inspect the text. Checkpoints only show what was recorded. Unrecorded instructions and definitions, image tokens and encrypted reasoning sizes remain unknown.

### Compaction

Replacement history becomes the new baseline. Without it, the view shows the visible summary and subsequent items and marks the result incomplete. Select an earlier checkpoint for the pre-compaction view.

### Data and limits

Analysis reads only the matching provider record. It does not open original instruction files or unrelated session bodies. One result stays in memory and returns through the authenticated host proxy. Analysis requires no model calls, external transmission or database storage of text.

Limits are 64 MiB, 20,000 items and the latest 200 checkpoints. Search covers the selected checkpoint and returns up to 200 items ranked by size. Text previews show up to 32,000 characters with truncation indicated. Oversized, ambiguous, mismatched or secret sessions show a reason.

## Connection status

The UI distinguishes initial loading, partial history, a live connection, reconnecting, and an unconfigured source. Collection failures preserve the last successful snapshot. The extension removes disappeared sessions only after it finishes reconciling the complete source list.

## Theme

Select system, light, or dark mode. When opened on the same origin, the extension shares the host's `xangi-theme` preference.

See [Design and development](design.md) for implementation and testing.
