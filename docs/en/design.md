[日本語](../design.md) | English

# Design

## Collection and storage

The collector reads session metadata through the host's read-only API and receives updates through SSE. It reconciles the full list at startup and daily, with incremental checks roughly every five minutes. On failure, it retains the last successful data. It removes missing sessions after a complete reconciliation.

SQLite stores the latest snapshots and observed usage history in instance-scoped storage. History is capped at 30 days and 100,000 observations. The detail view displays up to 500 observations for the selected range. Stored data consists of usage and metadata. Session text, tool argument text, raw tool output, and credentials are kept out of the database.

## Aggregation and context analysis

A worker reads usage metadata for registered, non-secret conversations. It checks file size, modification time, and parser version before reprocessing, with size limits for registries and records. Native Codex usage takes precedence when available. Model and backend attribution use execution records.

The worker stores daily usage, activity, and recorded context composition in `macro-v3.sqlite`. It replaces the aggregates for each conversation in a transaction. `GET /api/macro` computes the selected totals, cost, comparison, rankings, and coverage from the same read snapshot. Tool and skill filters select conversations. They represent the usage of those conversations.

Individual analysis selects a matching local Codex record by session information and working directory. It keeps record text in memory and serves selected items through the authenticated proxy. Context estimates describe the recorded text and event history.

## Host integration

The schema version 2 managed HTTP entrypoint accepts `serve --workspace PATH`. It binds to an ephemeral loopback port, sends the host a readiness record, and exits on parent standard input EOF, SIGTERM, or SIGINT. Authenticated health reports UI readiness and source collection status separately.

The UI builds into a self-contained HTML file and uses relative API requests through the host proxy. The browser receives no extension bearer. The usage API is read-only. Managed price research, apply, and discard use authenticated POST requests.

## Optional price research

Pressing the research button starts a dedicated Web session with the parent xangi default agent. The prompt supplies model IDs and public rates and asks for a JSON response based on official sources. The extension validates model IDs, rates, dates, and source URLs. Research has a three-minute timeout, and the extension requests session closure on completion, failure, or shutdown. Applying the reviewed proposal is a separate action and writes an instance-local override.

See [Usage](usage.md), the [Japanese UI design guide](../ui-design.md), and the [Japanese pricing guide](../cost.md).
