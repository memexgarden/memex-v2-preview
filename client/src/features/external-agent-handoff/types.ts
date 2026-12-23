import type { ReactNode } from "@/features/core/logic/react-types";
import type { ExternalAgentLaunchPreference } from "@app/common/features/users/types";

export type ExternalAgentLaunchTarget = ExternalAgentLaunchPreference;

export type AgentPluginId = "chatgpt" | "claude" | "grok";
export interface AgentPluginLaunchContext {
  target: ExternalAgentLaunchTarget;
  window: Window | null;
}

type ExternalAgentLaunchProvider =
  ExternalAgentLaunchPreference["provider"] | "grok";

export interface AgentPluginSetupProps {
  source: "onboarding" | "dashboard-ask";
  entryAnimationDelayMs?: number;
  allowSkipPluginSetup?: boolean;
  initialTitle?: ReactNode;
  initialSubtitle?: ReactNode;
  initialAgentPlugin?: AgentPluginId;
  initialAgentConnectionEstablished?: boolean;
  useExternalAppSetupForGrok?: boolean;
  /** The host shows the setup in a phone bottom sheet; nested overlays open as sheets too. */
  isMobile?: boolean;
  /** Only the AI subscription sign-in, without the agent plugin (MCP) steps. */
  subscriptionOnly?: boolean;
  /** Offers OpenRouter, which has no app of its own and runs in Memex's AI chat. */
  onUseOpenRouter?: () => void;
  onConnected?: (
    agentPlugin: AgentPluginId,
    launchContext?: AgentPluginLaunchContext,
  ) => void;
  onClose?: () => void;
}

export type ExternalAgentOpenTarget = {
  provider: ExternalAgentLaunchProvider;
  destination: ExternalAgentLaunchPreference["destination"];
};

export function buildExternalAgentLaunchUrl(params: {
  target: ExternalAgentOpenTarget;
  prompt: string;
}): string {
  const encodedPrompt = encodeURIComponent(params.prompt);

  if (params.target.provider === "codex") {
    return params.target.destination === "web"
      ? `https://chatgpt.com/?q=${encodedPrompt}`
      : `codex://threads/new?prompt=${encodedPrompt}`;
  }

  if (params.target.provider === "claude") {
    return params.target.destination === "web"
      ? `https://claude.ai/new?q=${encodedPrompt}`
      : `claude://code/new?q=${encodedPrompt}`;
  }

  return params.target.destination === "web"
    ? `https://grok.com/?q=${encodedPrompt}`
    : `grok://new?q=${encodedPrompt}`;
}

export function buildMemexContentHandoffPrompt(
  contentIds: string[],
): string | null {
  const uniqueContentIds = Array.from(
    new Set(contentIds.map((contentId) => contentId.trim()).filter(Boolean)),
  );
  if (uniqueContentIds.length === 0) {
    return null;
  }

  return [
    "Use the Memex MCP to fetch the following content and my associated annotations.",
    "",
    "Always cite the original content in your responses with urls, and link to the most relevant section, quote, or timestamp whenever possible.",
    "```json",
    JSON.stringify({ contentIds: uniqueContentIds }, null, 2),
    "```",
    "",
    "",
    "",
    "Here is my question:",
    "",
  ].join("\n");
}

export function buildMemexAskHandoffPrompt(
  searchScope: Readonly<Record<string, unknown>>,
): string {
  return [
    "Use the Memex MCP to fetch the following content and my associated annotations.",
    "",
    "Always cite the original content in your responses with urls, and link to the most relevant section, quote, or timestamp whenever possible.",
    "```json",
    JSON.stringify(searchScope, null, 2),
    "```",
    "",
    "Here is my question:",
    "",
  ].join("\n");
}
