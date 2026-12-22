import { isOpenRouterKeyStatusConnection } from "@app/common/features/users/utils/open-router-key-status";
import type { AIChatModelSource } from "@app/common/features/users/types";
import type { PromptTemplateModel } from "@app/common/features/prompt-templates/storage/types";
import { AI_CHAT_AUTO_MODEL_ID } from "@app/common/features/ai-chat/constants";
import { AGENT_CHAT_DEFAULT_MODEL_ID } from "@app/common/features/ai-chat/types";
import type {
  AiProviderConnectionSummary,
  AiRuntimeModel,
} from "@app/common/features/ai-runtime";
import {
  mapOpenRouterCatalogModel,
  parseModelSelectionValue,
  PROVIDER_RUNTIME_LABELS,
  type ProviderRuntimeConnectionSummary,
} from "../ui/model-selection";
import type { AIChatViewSourceSnapshot } from "../ui/ai-chat-logic-types";

export const AUTHENTICATION_REQUIRED_ERROR_CODE = "authentication_required";
export const AI_CHAT_USES_PROVIDER_NATIVE_MODEL_SELECTOR: boolean = true;
export const AI_CHAT_CAN_CHANGE_SELECTED_MODEL: boolean = true;
export const AI_CHAT_CAN_USE_CUSTOM_AI_MODELS: boolean = true;

export function getConnectedProviderRuntimeConnections(
  src: AIChatViewSourceSnapshot,
): ProviderRuntimeConnectionSummary[] {
  const connections: AiProviderConnectionSummary[] =
    src.aiChatSettings.config.aiProviderConnections;
  return connections.filter(
    (connection): connection is ProviderRuntimeConnectionSummary =>
      !isOpenRouterKeyStatusConnection(connection) &&
      connection.status === "connected",
  );
}

export function resolveConfiguredModelSource(
  connectionsArg: ProviderRuntimeConnectionSummary[] | undefined,
  src: AIChatViewSourceSnapshot,
): AIChatModelSource | null {
  const connections =
    connectionsArg ?? getConnectedProviderRuntimeConnections(src);
  const connectedConnectionIds = new Set([
    ...connections.map((connection) => connection.id),
    ...src.aiChatSettings.config.aiProviderConnections
      .filter(
        (connection) =>
          !isOpenRouterKeyStatusConnection(connection) &&
          connection.status === "connected",
      )
      .map((connection) => connection.id),
  ]);
  if (
    src.state.threadRuntime === "provider" &&
    src.state.providerRuntimeConnectionId &&
    connectedConnectionIds.has(src.state.providerRuntimeConnectionId)
  ) {
    return {
      type: "provider_runtime",
      connectionId: src.state.providerRuntimeConnectionId,
    };
  }

  const selectedModel = parseModelSelectionValue(
    src.aiChatSettings.config.selectedModelId ?? "",
  );
  if (selectedModel?.source.type === "provider_runtime") {
    const selectedSource = selectedModel.source;
    const selectedProvider =
      selectedSource.provider ??
      (selectedSource.connectionId
        ? src.aiChatSettings.config.providerRuntime.connections[
            selectedSource.connectionId
          ]?.provider
        : undefined);
    const selectedConnection = connections.find(
      (connection) =>
        (selectedProvider
          ? connection.provider === selectedProvider
          : connection.id === selectedSource.connectionId) &&
        connectedConnectionIds.has(connection.id),
    );
    return selectedConnection
      ? {
          type: "provider_runtime",
          connectionId: selectedConnection.id,
        }
      : null;
  }

  if (
    src.state.threadRuntime == null &&
    !getHasExplicitChatModelSelectionFor(src)
  ) {
    const defaultConnectionId = src.state.defaultChatSelection?.connectionId;
    return defaultConnectionId &&
      connectedConnectionIds.has(defaultConnectionId)
      ? {
          type: "provider_runtime",
          connectionId: defaultConnectionId,
        }
      : null;
  }

  const configured =
    src.state.selectedModelSource ??
    src.aiChatSettings.config.selectedModelSource;
  if (configured?.type === "openrouter") {
    // OpenRouter chats run through the provider runtime's OpenRouter
    // connection, never through another connected provider.
    const openRouterConnection = connections.find(
      (connection) =>
        connection.provider === "openrouter" &&
        connectedConnectionIds.has(connection.id),
    );
    return openRouterConnection
      ? {
          type: "provider_runtime",
          connectionId: openRouterConnection.id,
        }
      : null;
  }
  if (
    configured?.type === "provider_runtime" &&
    connectedConnectionIds.has(configured.connectionId)
  ) {
    return configured;
  }

  const configuredConnectionId =
    src.aiChatSettings.config.providerRuntime.connectionId;
  if (
    configuredConnectionId &&
    connectedConnectionIds.has(configuredConnectionId)
  ) {
    return {
      type: "provider_runtime",
      connectionId: configuredConnectionId,
    };
  }
  if (connections[0]) {
    return {
      type: "provider_runtime",
      connectionId: connections[0].id,
    };
  }
  return { type: "openrouter" };
}

export function getHasExplicitChatModelSelectionFor(
  src: AIChatViewSourceSnapshot,
): boolean {
  if (src.state.selectedModelSource?.type === "provider_runtime") {
    return true;
  }
  if (src.state.openRouterRuntimeModelId !== undefined) {
    return src.state.openRouterRuntimeModelId != null;
  }
  const selectedModelId = src.aiChatSettings.config.selectedModelId;
  return (
    !!selectedModelId &&
    selectedModelId !== AI_CHAT_AUTO_MODEL_ID &&
    parseModelSelectionValue(selectedModelId)?.modelId !== AI_CHAT_AUTO_MODEL_ID
  );
}

export function getUnavailableChatModelMessageFor(
  src: AIChatViewSourceSnapshot,
): string {
  if (getHasExplicitChatModelSelectionFor(src)) {
    return "The account for the selected model is no longer connected. Reconnect it or choose another model.";
  }
  return (
    src.state.defaultChatSelectionError ??
    "Connect an AI provider or OpenRouter before sending a message."
  );
}

export function getProviderRuntimeConnectionModels(
  connection: ProviderRuntimeConnectionSummary,
  src: AIChatViewSourceSnapshot,
): AiRuntimeModel[] {
  if (connection.provider !== "openrouter") {
    return src.state.providerRuntimeModelsByConnectionId[connection.id] ?? [];
  }
  // OpenRouter models come from the daily OpenRouter catalog: the whole
  // catalog once the picker loaded it, before that the favourite and
  // selected models. Models unable to call tools cannot run.
  return src.state.availableModels.flatMap((model) =>
    model.supportsTools ? [mapOpenRouterCatalogModel(model)] : [],
  );
}

export function getSelectedModelSourceFor(
  src: AIChatViewSourceSnapshot,
): AIChatModelSource | null {
  return resolveConfiguredModelSource(undefined, src);
}

export function getConfiguredProviderRuntimeModelId(
  connectionId: string,
  src: AIChatViewSourceSnapshot,
): string | null {
  const selected = parseModelSelectionValue(
    src.aiChatSettings.config.selectedModelId ?? "",
  );
  const provider =
    src.state.providerRuntimeConnections.find(
      (connection) => connection.id === connectionId,
    )?.provider ??
    src.aiChatSettings.config.providerRuntime.connections[connectionId]
      ?.provider;
  if (
    selected?.source.type === "provider_runtime" &&
    (selected.source.provider === provider ||
      selected.source.connectionId === connectionId)
  ) {
    return selected.modelId;
  }
  return (
    src.aiChatSettings.config.providerRuntime.connections[connectionId]
      ?.selectedModelId ?? null
  );
}

export function getSelectedOpenRouterModelIdFor(
  src: AIChatViewSourceSnapshot,
): string | null {
  if (!AI_CHAT_CAN_CHANGE_SELECTED_MODEL) {
    return null;
  }

  return src.state.openRouterRuntimeModelId !== undefined
    ? src.state.openRouterRuntimeModelId
    : src.aiChatSettings.config.selectedModelId;
}

export function getSelectedModelIdFor(
  src: AIChatViewSourceSnapshot,
): string | null {
  if (!AI_CHAT_CAN_CHANGE_SELECTED_MODEL) {
    return null;
  }

  if (!AI_CHAT_USES_PROVIDER_NATIVE_MODEL_SELECTOR) {
    return src.aiChatSettings.config.selectedModelId;
  }
  const source = getSelectedModelSourceFor(src);
  if (source?.type === "openrouter") {
    return getSelectedOpenRouterModelIdFor(src);
  }
  if (source?.type === "provider_runtime") {
    return src.state.providerRuntimeConnectionId === source.connectionId
      ? (src.state.providerRuntimeModelId ??
          getConfiguredProviderRuntimeModelId(source.connectionId, src))
      : getConfiguredProviderRuntimeModelId(source.connectionId, src);
  }
  return null;
}

export function getDefaultChatModelFor(
  src: AIChatViewSourceSnapshot,
): PromptTemplateModel | null {
  return src.aiChatSettings.config.default_models.chat;
}

export function getSelectedChatModelIdFor(
  src: AIChatViewSourceSnapshot,
): string {
  if (AI_CHAT_USES_PROVIDER_NATIVE_MODEL_SELECTOR) {
    const source = getSelectedModelSourceFor(src);
    if (source?.type === "openrouter") {
      return (
        getSelectedOpenRouterModelIdFor(src) ??
        getDefaultChatModelFor(src)?.id ??
        AGENT_CHAT_DEFAULT_MODEL_ID
      );
    }
    if (source?.type === "provider_runtime") {
      const providerModelId =
        src.state.providerRuntimeConnectionId === source.connectionId
          ? (src.state.providerRuntimeModelId ??
            getConfiguredProviderRuntimeModelId(source.connectionId, src))
          : getConfiguredProviderRuntimeModelId(source.connectionId, src);
      if (providerModelId) return providerModelId;
    }
    if (!source) {
      throw new Error(getUnavailableChatModelMessageFor(src));
    }
    throw new Error(
      "No model is selected for this AI provider. Choose a model in the model picker and send again.",
    );
  }
  return (
    getSelectedModelIdFor(src) ??
    getDefaultChatModelFor(src)?.id ??
    AGENT_CHAT_DEFAULT_MODEL_ID
  );
}

/**
 * Why a send cannot use the selected model, from the provider connections
 * the client holds; an unusable provider connection carries the
 * authentication error code, so the reply offers Reconnect.
 */
export function getSendModelErrorFor(
  src: AIChatViewSourceSnapshot,
): (Error & { errorCode?: string }) | null {
  try {
    getSelectedChatModelIdFor(src);
    return null;
  } catch (error) {
    const reauthConnection =
      src.aiChatSettings.config.aiProviderConnections.find(
        (connection) =>
          !isOpenRouterKeyStatusConnection(connection) &&
          connection.status === "reauthentication_required",
      );
    const isConnectionUnavailable =
      getSelectedModelSourceFor(src) == null &&
      (reauthConnection != null || getHasExplicitChatModelSelectionFor(src));
    const sendError: Error & { errorCode?: string } =
      isConnectionUnavailable && reauthConnection
        ? new Error(
            `Your ${PROVIDER_RUNTIME_LABELS[reauthConnection.provider]} connection needs to be reconnected. Reconnect it or choose another model.`,
          )
        : error instanceof Error
          ? error
          : new Error(String(error));
    if (isConnectionUnavailable) {
      sendError.errorCode = AUTHENTICATION_REQUIRED_ERROR_CODE;
    }
    return sendError;
  }
}
