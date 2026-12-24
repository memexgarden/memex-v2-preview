import type { FC } from "react";
import { AgentPluginSetup } from "./agent-plugin-setup";
import type { ConnectProviderSubscription } from "@/features/ai-runtime/logic/types";
import { useUIContext } from "@/features/core/live/ui/context-provider";

export const AISubscriptionSetupOverlay: FC<{
  /** Shown in the phone dashboard's bottom sheet. */
  isMobile?: boolean;
  connectProviderSubscription: ConnectProviderSubscription;
}> = ({ isMobile, connectProviderSubscription }) => {
  const { globalLogic } = useUIContext();
  const closeOverlay = () => globalLogic.hideFullScreenOverlay();
  const openOpenRouterSetup = () =>
    globalLogic.showFullScreenOverlay(
      "ai-provider-connection-required",
      {
        provider: "openrouter",
        subtitle: "Add an API key to use OpenRouter models in Memex's chat.",
      },
      "document-body",
      false,
      true,
      true,
    );

  return (
    <AgentPluginSetup
      source="dashboard-ask"
      initialTitle="Connect your AI to ask questions"
      initialSubtitle="Use your subscription or an OpenRouter key"
      isMobile={isMobile}
      connectProviderSubscription={connectProviderSubscription}
      subscriptionOnly
      onUseOpenRouter={openOpenRouterSetup}
      onConnected={closeOverlay}
      onClose={closeOverlay}
    />
  );
};
