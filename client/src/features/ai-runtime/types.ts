import type { AiProviderConnectionSummary } from "@app/common/features/ai-runtime/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";

export function hasConnectedAIProvider(
  connections: AiProviderConnectionSummary[] | undefined,
): boolean {
  return (
    connections?.some((connection) => connection.status === "connected") ===
    true
  );
}

/**
 * Whether the provider connections the client already holds include a
 * connected one. Live connection events keep them current, so a send can go
 * ahead without waiting for the settings refresh.
 */
export function hasCachedConnectedAIProvider(
  globalLogic: Pick<ExtUIContextType["globalLogic"], "plugins">,
): boolean {
  const settingsState = globalLogic.plugins.settings.state;
  return (
    settingsState.settingsLoadState === "success" &&
    hasConnectedAIProvider(
      settingsState.settings?.aiChat.config.aiProviderConnections,
    )
  );
}

export type AISubscriptionSetupCheckResult =
  | { status: "connected" }
  | { status: "setup-shown" }
  | {
      status: "error";
      message: string;
      error: Error;
      alreadyCaptured: boolean;
    };
