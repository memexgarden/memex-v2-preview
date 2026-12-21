# Memex for Grok

This plugin connects Grok (Grok Build and Grok Bot) to the hosted,
OAuth-authenticated Memex MCP server. It gives Grok access to the user's saved
knowledge and to Memex actions for search, URL indexing and retrieval,
transcripts, HTML, and PDFs.

## Install in Grok Build

```sh
grok plugin install memexgarden/memex-grok --trust
grok plugin enable memex-grok
```

Start a new Grok session, open `/mcps`, select `memex`, and authenticate with
OAuth. Grok stores the MCP OAuth credentials in its normal credential store.

## Install in Grok Bot

Submit or connect the public GitHub repository
`https://github.com/memexgarden/memex-grok` through the Grok Bot Marketplace.
Then enable the Memex connector under **Settings → Plugins**, complete its
browser OAuth flow, and start a new conversation.

## Manifests and endpoints

The repository keeps `.grok-plugin/plugin.json` as the primary manifest and
mirrors it to `.claude-plugin/plugin.json` and `.cursor-plugin/plugin.json` for
xAI catalogue and client compatibility.

The plugin uses only the hosted Memex MCP at `https://memex.garden/api/mcp`
with native OAuth. No local companion process or Node.js installation is
required.
