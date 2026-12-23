[日本語](../design.md) | English

# Design and development

[Usage](usage.md) · [Reference costs](cost.md) · [Development and verification](#development-and-verification)

## Collection and storage

`collector.mjs` reads session metadata through the host’s read-only API and receives updates over SSE. It reconciles the full list on startup and daily, with incremental checks every five minutes. Failures preserve the last successful snapshot. Missing sessions are removed after complete reconciliation.

Instance-specific SQLite storage uses directory mode 0700 and database mode 0600. History is capped at 30 days and 100,000 observations. The detail view shows up to 500 observations for the selected range. The database excludes message text, tool arguments, raw output and credentials.

## Aggregation

`macro-service.mjs` manages the worker. `macro-worker.mjs` checks registered non-secret conversations, limiting registries to 128 MiB and records to 64 MiB. Modification time, size and parser version determine whether to reread each file.

`macro-events.mjs` extracts dated Codex usage and activity. `transcript-events.mjs` reads shared backend usage. Native Codex reports take precedence to avoid duplicates. Execution records supply the backend and model.

`macro-store.mjs` replaces daily usage, activity and context composition per conversation in a transaction in `macro-v3.sqlite`. Worker and HTTP server use WAL connections.

`GET /api/macro` accepts period, day, endDay, model, workspace, agent, channel, backend, tool and skill. Cost, comparisons, rankings and coverage share one read snapshot. Tool and skill filters select conversations. See [Reference costs](cost.md) for catalog rates, cache handling and how `skill-costs.mjs` distinguishes text cost from conversation cost.

## Composition and session analysis

`composition.mjs` tracks text sizes and fixed instruction digests at usage checkpoints. After compaction it uses replacement history or the available summary and subsequent items.

`analysis-source.mjs` matches a local Codex record using provider ID and working directory. Secret, ambiguous and oversized records are excluded. `analysis.mjs` returns categories, items, reduction candidates and checkpoints. Text stays in memory and selected items return through the authenticated API.

## Host integration

The schema version 2 managed HTTP entrypoint accepts `serve --workspace PATH`. It binds to an ephemeral loopback port, emits a readiness record and exits on parent stdin EOF, SIGTERM or SIGINT. Authenticated health reports UI readiness in `ready` and collection status in `sourceState`.

The self-contained HTML uses relative requests through the host proxy and works with its content security policy. The browser receives no extension bearer. The usage API is read-only. Managed pricing research, apply and discard use authenticated POST requests.

On request the host’s default agent researches official sources in a dedicated web session. The extension validates the returned JSON model IDs, rates, dates and source URLs. It requests session closure on completion, failure or shutdown, with a three-minute timeout. Applying a proposal requires a separate action.

## UI design

Keep overview filters and rankings connected to the relevant conversations. Preserve search state on mobile when returning from details. Pair charts with tables, keep model colors consistent and include a remainder for groups outside the chart limit. Label mobile bars with values and scroll wide tables inside their containers.

Place denominators, time ranges and coverage beside metrics. Distinguish missing data from zero, current context from cumulative usage and reported usage from estimates. Preserve expanded candidates across refreshes. Show item text on demand and keep paths and arguments out of lists.

Use labeled native inputs and visible keyboard focus. Follow the host’s navigation patterns and [DADS button guidance](https://design.digital.go.jp/dads/components/button/).

## Recommended typography and spacing

Use the host file browser as a baseline. Preserve existing extension IDs. The following defaults can be adjusted for the task.

- Lists, buttons and navigation use 13px. Captions use 12px and short badges 11px.
- Page and section titles use 18px and 16px. Primary metrics use 24px.
- Reading text uses 16px with 1.6–1.75 line height and 24/18/16px headings. Code uses 13px monospace.
- Use Inter, system sans-serif and Japanese fallbacks such as Noto Sans JP. Keep browser zoom available. Define shared CSS variables locally and preserve external preview typography.
- Use 4px spacing increments, subtle borders, neutral surfaces, blue actions and 6–8px corners. Aim for 16px mobile inputs and 44px touch targets.

Check computed styles, long labels, scrolling, focus, input and back navigation on desktop and mobile in light and dark modes. Test embedded and standalone views and document untested devices.

## Development and verification

Use Node.js 22.13 or later and the npm lockfile. The application has no external npm dependencies, bundler or AI SDK.

```sh
npm ci
npm run check
npm test
npm run build
```

The checks cover JavaScript syntax, collection, storage, aggregation, analysis and API behavior. Tests exercise duplicate reports, dates, backend and model changes, cache, missing data, skills, compaction, comparisons and rankings. The build checks the manifest, launch and update scripts, setup documents and version consistency, then embeds CSS and JavaScript in `public/index.html`.

### Browser checks

With Playwright and Chromium already installed, run the following after building.

```sh
npm run test:browser
```

The fixture uses fictional data and shuts down at the end. It checks desktop and mobile filtering, opening a session, analysis, back navigation, periods, themes, empty and disconnected states, missing data, the proxy and content security policy.

Set `CHROMIUM_EXECUTABLE` to override `/snap/bin/chromium` and `XANGI_CONTEXT_ARTIFACT_DIR` to override `artifacts/browser/`.
