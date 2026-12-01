[日本語](README.md) | English

# xangi-context

An extension for visualizing [xangi](https://github.com/karaage0703/xangi) token usage, reference costs and context composition.

<p>
  <img src="docs/images/xangi-context-cover.png" width="640" alt="xangi-context cover with a document icon and an illustrative token usage chart">
</p>

## Features

- Compare usage and cache-aware reference costs in Japanese yen by day, model, channel, agent and workspace
- Compare equal calendar periods and rank conversations by usage to open the relevant session
- Check usage coverage and update time, with skill and tool session filters
- Analyze recorded Codex context and retained output, with evidence-based reduction candidates
- Distinguish missing and estimated data; local LLM reference costs are zero

## Setup

Requires Node.js 22.13+ and xangi with Web Chat enabled.

```sh
npm ci
npm run build
```

See [setup](XANGI_SETUP.en.md) for registration and startup.

## Documentation

- [Usage](docs/en/usage.md)
- [Design](docs/en/design.md)
- [Development and verification (Japanese)](docs/development.md)

An independent implementation inspired by [dsh-context](https://github.com/bowenliang123/dsh-context).

## License

MIT
