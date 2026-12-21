# Memex

**A research second brain for you and your AI.** Curate everything. Create everywhere.

Memex saves what you read, watch and listen to online, and makes it useful
again: for you, and for the AI agents you work with. Use it hosted at
[memex.garden](https://memex.garden), or run your own server.

> [!WARNING]
> **Alpha software.** Self-hosting is in alpha. Please follow our
> [security reporting instructions](SECURITY.md) if you find a problem.

## What Memex does

- **Save with one click.** Web pages, PDFs, YouTube videos, posts and reels
  from X, TikTok and Instagram. Memex transcribes and indexes them, so you
  and your agents can search them when it matters.
- **Add your thoughts to everything.** Highlight and take notes right in the
  tab while your insight is fresh, on desktop and on mobile.
- **Summarize and ask questions** with references to the exact sentence,
  image or timestamp.
- **Create, write and automate with your own taste.** Connect any AI agent
  (ChatGPT, Claude, Grok, OpenClaw, Hermes and others) to search, save and
  cite your research. See the [agent docs](https://docs.memex.garden/for-agents/mcp).
- **Custom auto-tagging.** Describe what you want, and Memex sorts the
  matching items for you.

Memex runs as a
[Chrome extension](https://chromewebstore.google.com/detail/memex/jafcdndekgfbdajgmkiogbjackacckdp),
a web app, and mobile apps for
[iOS](https://apps.apple.com/us/app/memex-go/id6759632078) and
[Android](https://play.google.com/store/apps/details?id=garden.memex.mobile).

## Get started

- **Hosted:** [sign up at memex.garden](https://memex.garden/auth). No
  subscription: you pay only for what you use.
- **Self-hosted:** run Memex on your own server, free. See
  [Self-hosting](#self-hosting).

### Used the first version of Memex?

We can move your data from the first version of Memex to the new one. Reach
out to us on our [help page](https://help.memex.garden/) and we will migrate
it for you.

## Self-hosting

Self-hosted Memex runs the same programs as the hosted version: PostgreSQL,
Qdrant search, object storage, auth, background workers and the web app,
behind one HTTPS address. It needs no Docker and no Cloudflare account.

### Performance: runs on a VPS with less than 500 MB of RAM

Memex is built to run on a small server. Choose a performance preset in
Settings (Eco, Normal or Poweruser). On the Eco preset the whole stack uses
about 120 MB of RAM while idle and stays below 350 MB while you use it, so a
cheap VPS with 512 MB of RAM is enough. Some services sleep while unused and
wake again on the next request.

### Requirements

- A Debian or Ubuntu Linux server (`amd64` or `arm64`) with `systemd`: a VPS
  or a computer at home.
- A domain name that points to the server, with ports 80 and 443 open. Or a
  tunnel of your own that forwards one HTTPS address to those ports.

### Install

For local development from a checkout, follow the
[local setup instructions](CONTRIBUTING.md#local-development). To build
your own installation, follow the [source installation guide](.agents/core/deployment/install-memex.md#select-the-source).

#### Install an official release

Check the [latest release](https://github.com/memexgarden/memex/releases)
for an `install.sh` asset first. The command below works only after the
first self-hosted release with that asset is published.

##### Via terminal

```bash
curl -fsSL https://github.com/memexgarden/memex/releases/latest/download/install.sh | sh -s -- --url https://memex.example.com
```

##### Via agent

```text
Install Memex on my server you@your-server at https://memex.example.com, following https://github.com/memexgarden/memex#self-hosting
```

To install your own fork, include its Git URL in your request to the
[installation guide](.agents/core/deployment/install-memex.md). The terminal
command above downloads the official release.

### After the install

1. Complete setup at `https://memex.example.com/get-started`.
2. Install the
   [Memex extension](https://chromewebstore.google.com/detail/memex/jafcdndekgfbdajgmkiogbjackacckdp)
   and open `https://memex.example.com/auth`.

## Vibe extend Memex by yourself

Change your own Memex with any coding agent, and keep getting our updates.
Your agent follows the rules in [`AGENTS.md`](AGENTS.md), records the intent
of each change, and keeps your changes when it updates your copy from
Memex.

Describe a change to see it in a local preview. Say **“Publish this change”**
to have the agent review it and deploy to your configured server. Ask
**“Update Memex”** to bring in upstream changes. [See how it works](EXTENDING.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to suggest features and set
up Memex for development.

## Help

- [Help page and chat](https://help.memex.garden/)
- [Feature requests and bug reports](https://feedback.memex.garden/)
- [Documentation](https://docs.memex.garden/)

## License

Memex is available under the [MIT License](LICENSE). Third-party code,
fonts and assets retain their own licenses and copyright notices.
