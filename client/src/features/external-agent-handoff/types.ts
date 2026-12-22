import type { ExternalAgentLaunchPreference } from "@app/common/features/users/types";

export type ExternalAgentLaunchTarget = ExternalAgentLaunchPreference;

export type AgentPluginId = "chatgpt" | "claude" | "grok";
export interface AgentPluginLaunchContext {
  target: ExternalAgentLaunchTarget;
  window: Window | null;
}
