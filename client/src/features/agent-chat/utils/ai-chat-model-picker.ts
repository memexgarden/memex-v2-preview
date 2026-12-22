import type {
  AIChatModelSpeed,
  AIChatSelectedModel,
  OpenRouterModelSummary,
} from "@app/common/features/ai-chat/types";
import { filterOpenRouterModelsBySearchQuery } from "./model-search";
import { getEffectiveAIChatSelectedModels } from "@app/common/features/ai-chat/utils/selected-models";
import type { AIThinkingLevel } from "@app/common/features/prompt-templates/storage/types";
import {
  AI_CHAT_AUTO_MODEL_ID,
  AI_CHAT_AUTO_MODEL_LABEL,
} from "@app/common/features/ai-chat/constants";
import {
  AI_RUNTIME_PROVIDERS,
  type AiRuntimeProvider,
} from "@app/common/features/ai-runtime";
import {
  DISCONNECTED_CONNECTION_STATUS_TEXT,
  DISCONNECTED_CONNECTION_STATUSES,
  PROVIDER_RUNTIME_MODEL_PROVIDERS,
  buildProviderRuntimeModelSections,
  createOpenRouterModelSelectionValue,
  mapOpenRouterCatalogModel,
  createProviderRuntimeModelSelectionValue,
  mapProviderRuntimeModel,
  PROVIDER_RUNTIME_LABELS,
} from "../ui/model-selection";
import type { AIChatModelPickerProvider } from "../types";
import type { AIChatViewSourceSnapshot } from "../ui/ai-chat-logic-types";
import {
  AI_CHAT_USES_PROVIDER_NATIVE_MODEL_SELECTOR,
  getConfiguredProviderRuntimeModelId,
  getHasExplicitChatModelSelectionFor,
  getProviderRuntimeConnectionModels,
  getSelectedModelIdFor,
  getSelectedModelSourceFor,
  getSelectedOpenRouterModelIdFor,
} from "./ai-chat-model-source";
import { getHasValidOpenRouterApiKeyFor } from "./ai-chat-model-access";

function getDefaultChatThinkingLevelFor(
  src: AIChatViewSourceSnapshot,
): AIThinkingLevel {
  return src.aiChatSettings.config.default_thinking_levels.chat;
}

export function getSelectedThinkingLevelFor(
  src: AIChatViewSourceSnapshot,
): AIThinkingLevel {
  return (
    src.aiChatSettings.config.selectedThinkingLevel ??
    getDefaultChatThinkingLevelFor(src)
  );
}

/**
 * No provider model is chosen yet and none failed to load: the model
 * picker shows "Loading model..." and Send waits.
 */
export function isChatModelLoadingFor(src: AIChatViewSourceSnapshot): boolean {
  if (!AI_CHAT_USES_PROVIDER_NATIVE_MODEL_SELECTOR) return false;
  const source = getSelectedModelSourceFor(src);
  if (source == null) {
    // A new chat with no model chosen uses the default chat model,
    // which is known only once the default selection and the provider
    // connections have loaded. A send right after the chat opens (an
    // instant summary) waits for them instead of failing.
    return (
      src.state.threadRuntime == null &&
      !getHasExplicitChatModelSelectionFor(src) &&
      src.state.providerRuntimeModelsLoadError == null &&
      (src.state.defaultChatSelection === undefined ||
        src.state.providerRuntimeConnectionState === "unknown")
    );
  }
  if (source.type !== "provider_runtime") return false;
  const modelsLoadError = getHasValidOpenRouterApiKeyFor(src)
    ? src.state.availableModelsLoadError
    : src.state.providerRuntimeModelsLoadError;
  return getSelectedModelPickerValueFor(src) === "" && modelsLoadError == null;
}

export function getSelectedModelPickerValueFor(
  src: AIChatViewSourceSnapshot,
): string {
  if (AI_CHAT_USES_PROVIDER_NATIVE_MODEL_SELECTOR) {
    const source = getSelectedModelSourceFor(src);
    if (source?.type === "openrouter") {
      const selectedOpenRouterModelId = getSelectedOpenRouterModelIdFor(src);
      return selectedOpenRouterModelId
        ? createOpenRouterModelSelectionValue(selectedOpenRouterModelId)
        : "";
    }
    if (source?.type === "provider_runtime") {
      const modelId =
        src.state.providerRuntimeConnectionId === source.connectionId
          ? (src.state.providerRuntimeModelId ??
            getConfiguredProviderRuntimeModelId(source.connectionId, src))
          : getConfiguredProviderRuntimeModelId(source.connectionId, src);
      const provider =
        src.state.providerRuntimeConnections.find(
          (connection) => connection.id === source.connectionId,
        )?.provider ??
        src.aiChatSettings.config.providerRuntime.connections[
          source.connectionId
        ]?.provider;
      return modelId && provider
        ? createProviderRuntimeModelSelectionValue(provider, modelId)
        : "";
    }
    return "";
  }
  return getSelectedModelIdFor(src) ?? AI_CHAT_AUTO_MODEL_ID;
}

export function getOpenRouterSelectedModelIdsFor(
  src: AIChatViewSourceSnapshot,
): string[] {
  return Array.from(
    new Set(
      getEffectiveAIChatSelectedModels(src.aiChatSettings.config)
        .map((model) => model.id.trim())
        .filter((modelId) => modelId.length > 0),
    ),
  );
}

export function getOpenRouterSelectedModelsFor(
  src: AIChatViewSourceSnapshot,
): AIChatSelectedModel[] {
  const availableModelsById = new Map(
    src.state.availableModels.map((model) => [model.id, model]),
  );
  return [
    { id: AI_CHAT_AUTO_MODEL_ID, name: AI_CHAT_AUTO_MODEL_LABEL },
    ...getOpenRouterSelectedModelIdsFor(src)
      .map((id) => availableModelsById.get(id))
      .filter((model): model is OpenRouterModelSummary => model != null),
  ];
}

export function getSelectedModelSectionsFor(
  src: AIChatViewSourceSnapshot,
): ReturnType<typeof buildProviderRuntimeModelSections> | undefined {
  if (!AI_CHAT_USES_PROVIDER_NATIVE_MODEL_SELECTOR) return undefined;

  return buildProviderRuntimeModelSections({
    connections: src.state.providerRuntimeConnections,
    modelsByConnectionId: Object.fromEntries(
      src.state.providerRuntimeConnections.map((connection) => [
        connection.id,
        getProviderRuntimeConnectionModels(connection, src),
      ]),
    ),
    activeConnectionId: src.state.providerRuntimeConnectionId,
  });
}

export function getSelectedModelsFor(
  src: AIChatViewSourceSnapshot,
): AIChatSelectedModel[] {
  return AI_CHAT_USES_PROVIDER_NATIVE_MODEL_SELECTOR
    ? (getSelectedModelSectionsFor(src) ?? []).flatMap(
        (section) => section.models,
      )
    : getOpenRouterSelectedModelsFor(src);
}

export function getFilteredAvailableModelsFor(
  src: AIChatViewSourceSnapshot,
): OpenRouterModelSummary[] {
  return filterOpenRouterModelsBySearchQuery(
    src.state.availableModels,
    src.state.modelSearchQuery,
  );
}

export function getFavoriteModelIdsFor(
  src: AIChatViewSourceSnapshot,
): string[] {
  return (
    src.state.favoriteModelIdsOverride ??
    src.aiChatSettings.config.favoriteModelIds
  );
}

/** The saved speed choice; the request sends it only for fast models. */
export function getSelectedSpeedFor(
  src: AIChatViewSourceSnapshot,
): AIChatModelSpeed {
  return (
    src.state.selectedSpeedOverride ??
    src.aiChatSettings.config.selectedSpeed ??
    "standard"
  );
}

/** The provider's own web search in replies; on by default. */
export function getIncludeWebResultsFor(
  src: AIChatViewSourceSnapshot,
): boolean {
  return (
    src.state.includeWebResultsOverride ??
    src.aiChatSettings.config.includeWebResults
  );
}

/**
 * The model picker's rail: each provider with a connected account or one
 * that needs reconnecting, then OpenRouter. A rail entry warns when one of
 * its accounts is disconnected.
 */
export function getModelPickerProvidersFor(
  src: AIChatViewSourceSnapshot,
): AIChatModelPickerProvider[] {
  const accounts = src.aiChatSettings.config.aiProviderConnections;
  const providers = new Set<AiRuntimeProvider>([
    ...src.state.providerRuntimeConnections.map(
      (connection) => connection.provider,
    ),
    ...accounts.map((connection) => connection.provider),
    "openrouter",
  ]);
  return AI_RUNTIME_PROVIDERS.filter((provider) => providers.has(provider)).map(
    (provider) => {
      const disconnected = accounts.find(
        (connection) =>
          connection.provider === provider &&
          DISCONNECTED_CONNECTION_STATUSES.has(connection.status),
      );
      return {
        id: provider,
        label: PROVIDER_RUNTIME_LABELS[provider],
        modelProvider: PROVIDER_RUNTIME_MODEL_PROVIDERS[provider],
        warning: disconnected
          ? `Your ${PROVIDER_RUNTIME_LABELS[provider]} ${
              disconnected.authMode === "subscription"
                ? "subscription"
                : "API key"
            } ${DISCONNECTED_CONNECTION_STATUS_TEXT[disconnected.status]}. Reconnect it to use its models.`
          : null,
      };
    },
  );
}

export function getModelPickerModelsFor(
  src: AIChatViewSourceSnapshot,
): Record<string, AIChatSelectedModel[]> {
  const modelsByProvider: Record<string, AIChatSelectedModel[]> =
    Object.fromEntries(
      (getSelectedModelSectionsFor(src) ?? []).map((section) => [
        section.provider,
        section.models,
      ]),
    );
  // OpenRouter is listed without a key too; picking a model then asks
  // for one. Its rows always come from the catalog with prices, also
  // when a connected key gives OpenRouter a provider section, whose
  // rows carry none.
  modelsByProvider.openrouter = src.state.availableModels.flatMap((model) =>
    model.supportsTools
      ? [
          {
            ...mapProviderRuntimeModel(
              "openrouter",
              mapOpenRouterCatalogModel(model),
            ),
            inputPricePerMillion: model.inputPricePerMillion,
            outputPricePerMillion: model.outputPricePerMillion,
          },
        ]
      : [],
  );
  return modelsByProvider;
}
