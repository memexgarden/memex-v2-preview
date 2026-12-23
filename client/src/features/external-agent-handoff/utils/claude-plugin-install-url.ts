import { memexGithubRepo } from "@app/common/features/core/utils/instance/memex-github";

export const MEMEX_CLAUDE_PLUGIN_INSTALL_PROMPT = `Install and configure the Memex Garden plugin for Claude Code. Add the Memex marketplace from GitHub with /plugin marketplace add ${memexGithubRepo("memex-claude")}, then install it with /plugin install memex-garden@memex-plugins and run /reload-plugins. Connect the hosted Memex MCP with OAuth via /mcp if Claude asks you to authenticate. Complete any required consent prompts; do not use the old ZIP download flow.`;
