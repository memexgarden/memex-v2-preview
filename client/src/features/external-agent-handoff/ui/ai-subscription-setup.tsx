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

  return (
    <AgentPluginSetup
      source="dashboard-ask"
      initialTitle="Connect your AI to ask questions"
      initialSubtitle="Use your existing subscription"
      isMobile={isMobile}
      connectProviderSubscription={connectProviderSubscription}
      subscriptionOnly
      onConnected={closeOverlay}
      onClose={closeOverlay}
    />
  );
};
