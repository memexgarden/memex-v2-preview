import { AI_CHAT_AUTO_MODEL_ID } from "@app/common/features/ai-chat/types";
import type { AIModelSelection } from "@app/common/features/entitlements/types";
import { isOpenRouterKeyStatusConnection } from "@app/common/features/core/utils/settings/open-router-key-status";
import { hasActiveAiChatSubscription } from "@app/common/features/core/utils/billing/ai-chat-access";
import type { AIChatViewSourceSnapshot } from "../ui/ai-chat-logic-types";
import {
  getSelectedChatModelIdFor,
  getSelectedModelIdFor,
  getSelectedModelSourceFor,
} from "./ai-chat-model-source";

const INSUFFICIENT_CREDITS_DISPLAY_MESSAGE =
  "Connect your own AI provider or start a Memex subscription to use AI chat.";
const SUBSCRIBER_PREMIUM_MODEL_PROVIDER_MESSAGE =
  "Add your AI provider to use premium models.";
const KEY_WITHOUT_CONNECTION_MESSAGE =
  "Your OpenRouter key is saved, but Memex could not load its connection. Close this list and open it again.";

export function getOpenRouterApiKeyStatusFor(src: AIChatViewSourceSnapshot) {
  return (
    src.state.openRouterKeyOptimisticStatus ??
    src.aiChatSettings.config.openRouterApiKeyStatus
  );
}

export function getHasValidOpenRouterApiKeyFor(
  src: AIChatViewSourceSnapshot,
): boolean {
  if (src.state.openRouterKeyOptimisticStatus != null) {
    return src.state.openRouterKeyOptimisticStatus.valid === true;
  }
  return src.aiChatSettings.config.aiProviderConnections.some(
    (connection) =>
      connection.provider === "openrouter" && connection.status === "connected",
  );
}

/**
 * The failed load that the model button shows. A saved key can miss its
 * connection, when only the list of connections could not be read.
 */
export function getModelListErrorFor(
  src: AIChatViewSourceSnapshot,
): string | null {
  const { availableModelsLoadError, providerRuntimeModelsLoadError } =
    src.state;
  if (!getHasValidOpenRouterApiKeyFor(src))
    return providerRuntimeModelsLoadError;
  if (availableModelsLoadError || getSelectedModelSourceFor(src))
    return availableModelsLoadError;
  const hasOpenRouterConnection =
    src.aiChatSettings.config.aiProviderConnections.some(
      (connection) =>
        connection.provider === "openrouter" &&
        !isOpenRouterKeyStatusConnection(connection),
    );
  return providerRuntimeModelsLoadError && !hasOpenRouterConnection
    ? KEY_WITHOUT_CONNECTION_MESSAGE
    : providerRuntimeModelsLoadError;
}

function getHasActiveAiChatSubscriptionFor(
  src: AIChatViewSourceSnapshot,
): boolean {
  return hasActiveAiChatSubscription(src.userEntitlements);
}

export function getInsufficientCreditsDisplayMessageFor(
  src: AIChatViewSourceSnapshot,
): string {
  return getHasActiveAiChatSubscriptionFor(src)
    ? SUBSCRIBER_PREMIUM_MODEL_PROVIDER_MESSAGE
    : INSUFFICIENT_CREDITS_DISPLAY_MESSAGE;
}

export function getShouldDisplayInsufficientCreditsMessageFor(
  src: AIChatViewSourceSnapshot,
): boolean {
  const hasConnectedProvider =
    getHasValidOpenRouterApiKeyFor(src) ||
    src.state.providerRuntimeConnections.length > 0 ||
    src.aiChatSettings.config.aiProviderConnections.some(
      (connection) => connection.status === "connected",
    );

  if (hasConnectedProvider) {
    return false;
  }
  if (!getHasActiveAiChatSubscriptionFor(src)) {
    return true;
  }
  return getSelectedModelSelectionFor(src).kind === "custom";
}

export function getShouldOfferUpgradeForInsufficientCreditsFor(
  src: AIChatViewSourceSnapshot,
): boolean {
  return !getHasActiveAiChatSubscriptionFor(src);
}

export function getSelectedModelSelectionFor(
  src: AIChatViewSourceSnapshot,
): AIModelSelection {
  if (
    getSelectedModelIdFor(src) == null ||
    getSelectedModelIdFor(src) === AI_CHAT_AUTO_MODEL_ID
  ) {
    return { kind: "auto" };
  }
  return {
    kind: "custom",
    modelId: getSelectedChatModelIdFor(src),
    fundingSource: "byok",
  };
}
