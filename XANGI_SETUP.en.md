[日本語](XANGI_SETUP.md) | English

# Setup

## Requirements

- Node.js 22.13 or later, with built-in SQLite support.
- xangi with Web Chat and schema version 2 managed HTTP extensions enabled.
- A host with cursor pagination on `/api/sessions` and `sessions` events on `/api/sessions/stream`.
- A parent xangi default agent with web search access if you use the optional price research feature.

## Run as a managed extension

Prepare the checkout with `./scripts/prepare-update`. This installs locked dependencies, checks the JavaScript, runs the tests, and builds the UI.

Run the following from an environment connected to the intended xangi host, with `XANGI_TOOL_SERVER` set. Substitute the absolute paths for that host and checkout.

```sh
XANGI_CLI=/absolute/path/to/xangi/bin/xangi
XANGI_CONTEXT_CHECKOUT=/path/to/xangi-context
"$XANGI_CLI" extension link "$XANGI_CONTEXT_CHECKOUT/xangi-extension.json"
"$XANGI_CLI" extension start xangi-context
"$XANGI_CLI" extension status xangi-context
"$XANGI_CLI" extension doctor xangi-context
```

With `XANGI_TOOL_SERVER` set, registration and startup both target that host. To register offline, run `extension link` in a shell without `XANGI_TOOL_SERVER` and set `XANGI_EXTENSIONS_FILE` to the intended instance's registry. Then return to an environment connected to that instance to start the extension and check its status. Use separate checkouts for development and trial use.

Open xangi-context from **Extensions**. The host serves the UI at `/api/extensions/xangi-context/ui` and the read-only overview at `/api/extensions/xangi-context/service/api/overview`. Health reports whether the built UI is ready. The page and the health response's `sourceState` show the separate status of usage collection.

For an extension installed from its public repository, **Check for updates** uses the manifest's `update.prepare` command to verify and build the new source. For a local manifest, update the checkout and run `./scripts/prepare-update` there.

Keep persistent data outside the source checkout. Source updates and unlinking retain observations, aggregates, and pricing overrides. Stop the extension before copying the full data directory for a backup or restoring it. Use a separate data directory when changing to a different source instance.

Registration, startup, doctor, upgrade, and rollback were verified in an isolated xangi `736d9b52` environment. Live installation from GitHub and price research with a live agent remain unverified.

## Local trial

```sh
XANGI_CONTEXT_HOST_URL=http://127.0.0.1:18888 npm start
```

Use the intended host's URL and open the loopback address printed at startup. For standalone trials, `PORT` overrides the automatically chosen port. Without a host URL, the UI shows that collection is unconfigured.

## Settings

| Variable | Purpose |
| --- | --- |
| `XANGI_CONTEXT_HOST_URL` | Explicit HTTP(S) origin for the usage API. Defaults to the managed host's `XANGI_EXTENSION_HOST_URL`. |
| `XANGI_CONTEXT_HOST_TOKEN` | Bearer for the usage API when required. The managed extension itself has a separate bearer. |
| `XANGI_CONTEXT_DATA_DIR` | Storage override. Defaults to `<workspace>/.xangi-context/<instance-id-hash>/`. |
| `XANGI_CONTEXT_SESSIONS_FILE` | Parent session registry override. Defaults to `sessions.json` under the host's `DATA_DIR`, or under the workspace's `.xangi` directory. |
| `CODEX_HOME` | Local Codex record directory for session analysis. Defaults to the execution user's `~/.codex`. |

Set credentials through the host environment. A remote host URL provides session listings and the observations returned by its API. Daily aggregates also require local access to the target instance's registries and usage records.

## Troubleshooting

Check Web Chat, the selected instance, and the supported API version. On a collection failure, the extension reconnects and keeps the latest successful snapshot. See [Usage](docs/en/usage.md), [Reference costs](docs/en/cost.md) and [Design](docs/en/design.md) for coverage, pricing and storage behavior.

## Aggregate review skill

Install this skill if you want a xangi conversation to review overall usage and propose reductions. After registering the extension, copy the [bundled SKILL.md](skills/xs-context-review/SKILL.md) to `skills/xs-context-review/SKILL.md` in the workspace used by the conversation. Compare any existing skill with that name before replacing it.

In a conversation connected to the intended xangi host, ask it to use xs-context-review to review overall usage for the last seven days. The skill uses `extension_request` to read from the running managed extension. The shell example uses `jq` to select the required aggregate fields.
