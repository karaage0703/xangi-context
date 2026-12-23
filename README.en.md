[日本語](README.md) | English

# xangi-context

An extension for visualizing [xangi](https://github.com/karaage0703/xangi) token usage, reference costs and context composition.

<p>
  <img src="docs/images/xangi-context-cover.png" width="640" alt="xangi-context cover with a document icon and an illustrative token usage chart">
</p>

## Features

- Compare token usage and estimated costs across periods and models.
- See what fills the initial Codex context and how much of the window it uses.
- Find high-usage conversations and identify ways to reduce token usage.

## Setup

Requires Node.js 22.13+ and xangi with Web Chat enabled.

```sh
npm ci
npm run build
```

See [setup](XANGI_SETUP.en.md) for registration and startup.

## Documentation

- [Usage and context analysis](docs/en/usage.md)
- [Reference costs and reduction candidates](docs/en/cost.md)
- [Design and development](docs/en/design.md)

An independent implementation inspired by [dsh-context](https://github.com/bowenliang123/dsh-context).

## License

MIT
