import type { ComponentProps } from "react";
import { connectProviderSubscription } from "@/features/ai-runtime/logic/connect-provider-subscription";
import type { AgentPluginSetupProps } from "@/features/external-agent-handoff/types";
import { AgentPluginSetup } from "@/features/external-agent-handoff/ui/agent-plugin-setup";
import { AISubscriptionSetupOverlay } from "@/features/external-agent-handoff/ui/ai-subscription-setup";

export const AppAgentPluginSetup = (props: AgentPluginSetupProps) => (
  <AgentPluginSetup
    {...props}
    connectProviderSubscription={connectProviderSubscription}
  />
);

export const AppAISubscriptionSetupOverlay = (
  props: Omit<
    ComponentProps<typeof AISubscriptionSetupOverlay>,
    "connectProviderSubscription"
  >,
) => (
  <AISubscriptionSetupOverlay
    {...props}
    connectProviderSubscription={connectProviderSubscription}
  />
);
