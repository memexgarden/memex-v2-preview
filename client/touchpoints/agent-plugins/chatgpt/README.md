# Memex ChatGPT Plugin

This is the Memex ChatGPT plugin for [Memex.Garden](https://memex.garden), a bookmarking second brain for humans and agents.

You can save, transcribe, summarize and search anything you come across. Websites, notes, web highlights, YouTube, X, TikTok, Instagram, PDFs, Reddit or images. Here is our [Privacy Policy](https://memex.garden/privacy/) and our [docs](https://docs.memex.garden).

## How to install

1. [Download](https://github.com/memexgarden/memex-chatgpt/raw/main/memex-chatgpt.zip) the plugin
2. In ChatGPT, install Memex from the plugin directory. To use it from the command line, extract the zip or clone this repo and start the agent from the extracted directory or repo root.
3. Open the plugin directory.
4. Select the `Memex Plugins` marketplace.
5. Install `Memex`.
6. Connect Memex when your client prompts for authentication.
7. You're done. You can now use Memex from ChatGPT.

The plugin connects to Memex over HTTP and uses OAuth. The hosted endpoint requires no local companion process or Node.js installation.

## Example prompts

1. `Search my Memex library for pages about MCP authentication and summarize the top results.`
2. `Save https://docs.memex.garden/general/authentication into Memex, and tag it with #tutorials`

## Authentication

The package sets the Memex MCP endpoint in `.mcp.json`:

- `https://memex.garden/api/mcp`

Authentication is OAuth-first. When the plugin calls Memex for the first time,
your client should start the Memex sign-in flow. OAuth clients should register
as `Memex ChatGPT plugin` and, when custom registration metadata is supported,
include `memex_client_source: "memex_codex_plugin"` so Memex can show the
connection as this plugin rather than a generic cloud agent. From the
command line, use:

```bash
codex mcp login memex
```

After signing in, start a new thread so the refreshed MCP session and plugin
skills are available.

Auth docs:

- [Authentication](https://docs.memex.garden/general/authentication)

## Local development

Run `pnpm run package:chatgpt-plugin:local` and install the local package.
Run `pnpm run dev:mcp-proxy` to start its MCP endpoint at
`http://localhost:8788/mcp`.

## Docs

- [Available endpoints](https://docs.memex.garden/general/available-endpoints)
- [Response shape](https://docs.memex.garden/general/response-shape)
- [Buy credits](https://docs.memex.garden/general/buy-credits)
