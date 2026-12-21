# Memex portable agent plugin

This is the provider-neutral Memex plugin and the fallback package for agent
hosts that do not have a dedicated adapter. It uses the open Agent Skills
layout plus a standard remote MCP configuration, with no provider-specific
runtime code.

## Install in any Agent Skills + MCP host

1. Download and unzip `memex-agent-plugin.zip`.
2. Import or copy `skills/memex-agent-skill` into the host's skills directory.
3. Merge the `memex` entry from `.mcp.json` into the host's MCP configuration,
   or add `https://memex.garden/api/mcp` as a remote HTTP MCP server.
4. Enable the skill and complete the Memex OAuth prompt the first time a tool
   is used.

If a host does not auto-discover Agent Skills, add
`skills/memex-agent-skill/SKILL.md` as project instructions. If it uses a UI
instead of `.mcp.json`, register the same URL there. Those two portable
building blocks keep the fallback usable without depending on a proprietary
plugin manifest.

Dedicated adapters provide native installation and provider-specific authentication
without forking the shared Memex behavior. They connect directly to the hosted
Memex MCP; no local companion process or Node.js installation is required.

## Maintainers

This directory is also the source of truth for Memex agent skills and hosted
MCP configuration. Platform packages in the sibling `claude`, `chatgpt`, `grok`,
and `grok-bot` folders of `client/touchpoints/agent-plugins/` are generated
adapters.

Run `pnpm run sync:agent-plugins` after changing the core or an adapter. Run
`pnpm run check:agent-plugins` to verify that generated packages are current.

To add another agent host, add an entry to `adapters.json`. An adapter declares
its output directory, distribution format, shared skills, optional host-specific
skill appendices, and MCP server overrides. Platform-specific runtime files can
remain in the output directory; synchronization only owns declared outputs.

Run `pnpm run package:agent-plugin` to build the provider-neutral fallback ZIP.
