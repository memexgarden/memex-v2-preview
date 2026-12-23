import { MEMEX_CLAUDE_PLUGIN_INSTALL_PROMPT } from "@/features/external-agent-handoff/utils/claude-plugin-install-url";
import { MEMEX_CHATGPT_PLUGIN_INSTALL_PROMPT } from "@/features/external-agent-handoff/utils/chatgpt-plugin-install-url";
import { MEMEX_GROK_PLUGIN_INSTALL_PROMPT } from "@/features/external-agent-handoff/utils/grok-plugin-install-url";
import type { AgentPluginId } from "../../types";

export function getAgentPluginProvider(
  selectedAgentPlugin: AgentPluginId,
): "codex" | "claude" | "grok" {
  if (selectedAgentPlugin === "chatgpt") return "codex";
  if (selectedAgentPlugin === "claude") return "claude";
  return "grok";
}

export function getAgentPluginInstallPrompt(
  selectedAgentPlugin: AgentPluginId | null,
): string | null {
  if (selectedAgentPlugin === "chatgpt") {
    return MEMEX_CHATGPT_PLUGIN_INSTALL_PROMPT;
  }
  if (selectedAgentPlugin === "claude") {
    return MEMEX_CLAUDE_PLUGIN_INSTALL_PROMPT;
  }
  if (selectedAgentPlugin === "grok") {
    return MEMEX_GROK_PLUGIN_INSTALL_PROMPT;
  }
  return null;
}
