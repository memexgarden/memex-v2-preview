import {
  normalizeAIChatFavoriteModelIds,
  normalizeAIChatModelSpeed,
  normalizeAIChatSelectedModelsMode,
  type AIChatSelectedModel,
  type OpenRouterModelSummary,
} from "@app/common/features/ai-chat/types";
import {
  createProviderRuntimeModelSelectionValue,
  parseProviderRuntimeModelSelectionValue,
  type AiRuntimeModel,
} from "@app/common/features/ai-runtime/types";
import { normalizeAIThinkingLevel } from "@app/common/features/prompt-templates/types";
import {
  getStoredSettingsRecord,
  type StoredSettingsRecord,
} from "../settings/stored-settings-record";
import {
  SETTINGS_CONFIG,
  type AIChatConfig,
  type AIChatModelSource,
  type ExternalAgentLaunchPreference,
  type UserSettings,
} from "@app/common/features/users/types";
import {
  normalizeAiProviderConnectionSummaries,
  normalizeAiRuntimeModel,
  normalizeAiRuntimeProvider,
} from "./ai-provider-connection-summaries";
import {
  buildOpenRouterKeyStatusConnection,
  isOpenRouterKeyStatusConnection,
  normalizeOpenRouterApiKeyStatus,
} from "../settings/open-router-key-status";

type StoredPromptTemplateModel = { id: string; name: string };

/**
 * The shortlist is stored as model IDs only. Released builds may still write
 * catalog details into it, which are dropped here.
 */
function normalizeSelectedModelIds(models: unknown[]): AIChatSelectedModel[] {
  return models.flatMap((model) => {
    const id = getStoredSettingsRecord(model)?.id;
    return typeof id === "string" && id.trim() ? [{ id }] : [];
  });
}

function normalizeStoredPromptTemplateModel(
  value: unknown,
): StoredPromptTemplateModel | null {
  const record = getStoredSettingsRecord(value);
  if (
    typeof record?.id !== "string" ||
    record.id.trim().length === 0 ||
    typeof record.name !== "string" ||
    record.name.trim().length === 0
  ) {
    return null;
  }

  return {
    id: record.id,
    name: record.name,
  };
}

function normalizeAIChatModelSource(value: unknown): AIChatModelSource | null {
  const record = getStoredSettingsRecord(value);
  if (record?.type === "openrouter") {
    return { type: "openrouter" };
  }
  if (
    record?.type === "provider_runtime" &&
    typeof record.connectionId === "string" &&
    record.connectionId.trim().length > 0
  ) {
    return {
      type: "provider_runtime",
      connectionId: record.connectionId,
    };
  }
  return null;
}

export function normalizeExternalAgentLaunchPreference(
  value: unknown,
): ExternalAgentLaunchPreference | null {
  const record = getStoredSettingsRecord(value);
  if (
    (record?.provider === "codex" ||
      record?.provider === "claude" ||
      record?.provider === "grok" ||
      record?.provider === "openrouter") &&
    (record.destination === "web" || record.destination === "desktop")
  ) {
    return {
      provider: record.provider,
      destination: record.destination,
    };
  }
  return null;
}

/** The AI chat values to store, from the AI chat entry of the user settings. */
export function serializeAIChatSettingsConfig(
  storedAiChat: StoredSettingsRecord,
): Record<string, unknown> {
  const persistedAiChatConfig = {
    ...(getStoredSettingsRecord(storedAiChat.config) ??
      SETTINGS_CONFIG.aiChat.config),
  };
  const providerRuntime = getStoredSettingsRecord(
    persistedAiChatConfig.providerRuntime,
  );
  const runtimeConnections = getStoredSettingsRecord(
    providerRuntime?.connections,
  );
  const source = getStoredSettingsRecord(
    persistedAiChatConfig.selectedModelSource,
  );
  const existingChoice =
    typeof persistedAiChatConfig.selectedModelId === "string"
      ? parseProviderRuntimeModelSelectionValue(
          persistedAiChatConfig.selectedModelId,
        )
      : null;
  const selectedConnectionId =
    typeof source?.connectionId === "string"
      ? source.connectionId
      : existingChoice?.connectionId
        ? existingChoice.connectionId
        : typeof providerRuntime?.connectionId === "string"
          ? providerRuntime.connectionId
          : null;
  const selectedConnection = selectedConnectionId
    ? getStoredSettingsRecord(runtimeConnections?.[selectedConnectionId])
    : undefined;
  const selectedProvider = normalizeAiRuntimeProvider(
    selectedConnection?.provider,
  );
  const selectedModelId =
    typeof selectedConnection?.selectedModelId === "string"
      ? selectedConnection.selectedModelId
      : null;
  const chosenModelId = existingChoice?.modelId ?? selectedModelId;
  if (source?.type === "provider_runtime" || existingChoice) {
    if (existingChoice?.provider) {
      persistedAiChatConfig.selectedModelId =
        createProviderRuntimeModelSelectionValue(
          existingChoice.provider,
          existingChoice.modelId,
        );
    } else if (selectedProvider && chosenModelId) {
      persistedAiChatConfig.selectedModelId =
        createProviderRuntimeModelSelectionValue(
          selectedProvider,
          chosenModelId,
        );
    }
    persistedAiChatConfig.selectedModelSource = null;
  }
  if (providerRuntime) {
    persistedAiChatConfig.providerRuntime = {
      ...providerRuntime,
      connectionId: null,
      connections: Object.fromEntries(
        Object.entries(runtimeConnections ?? {}).map(
          ([connectionId, value]) => [
            connectionId,
            {
              ...getStoredSettingsRecord(value),
              selectedModelId: null,
            },
          ],
        ),
      ),
    };
  }
  delete persistedAiChatConfig.aiProviderConnections;
  delete persistedAiChatConfig.selectedModelDetails;
  if (Array.isArray(persistedAiChatConfig.selectedModels)) {
    persistedAiChatConfig.selectedModels = normalizeSelectedModelIds(
      persistedAiChatConfig.selectedModels,
    );
  }
  return persistedAiChatConfig;
}

/** The AI chat entry of the user settings, from its stored values. */
export function hydrateAIChatSettings(
  storedConfig: Record<string, unknown> | undefined,
): UserSettings["aiChat"] {
  const storedAIChatConfig = storedConfig as
    | {
        openRouterApiKey?: string;
        openRouterApiKeyStatus?: unknown;
        masterPrompt?: string;
        selectedModels?: unknown[];
        selectedModelsMode?: unknown;
        selectedModelDetails?: unknown;
        selectedModelId?: string | null;
        selectedModelSource?: unknown;
        selectedThinkingLevel?: unknown;
        selectedSpeed?: unknown;
        includeWebResults?: unknown;
        favoriteModelIds?: unknown;
        externalAgentLaunchPreference?: unknown;
        aiProviderConnections?: unknown;
        providerRuntime?: {
          connectionId?: unknown;
          connections?: unknown;
        };
        default_models?: {
          chat?: unknown;
        };
        default_thinking_levels?: {
          chat?: unknown;
        };
      }
    | undefined;
  const selectedModels: AIChatSelectedModel[] = Array.isArray(
    storedAIChatConfig?.selectedModels,
  )
    ? normalizeSelectedModelIds(storedAIChatConfig.selectedModels)
    : SETTINGS_CONFIG.aiChat.config.selectedModels;
  const selectedModelDetails = Array.isArray(
    storedAIChatConfig?.selectedModelDetails,
  )
    ? storedAIChatConfig.selectedModelDetails.filter(
        (model): model is OpenRouterModelSummary => {
          const record = getStoredSettingsRecord(model);
          return (
            typeof record?.id === "string" && typeof record.name === "string"
          );
        },
      )
    : undefined;
  const selectedModelsMode = normalizeAIChatSelectedModelsMode({
    storedConfig: storedAIChatConfig,
  });
  const openRouterApiKey =
    storedAIChatConfig?.openRouterApiKey ??
    SETTINGS_CONFIG.aiChat.config.openRouterApiKey;
  const openRouterApiKeyStatus = normalizeOpenRouterApiKeyStatus(
    storedAIChatConfig?.openRouterApiKeyStatus,
    openRouterApiKey,
  );
  const masterPrompt =
    typeof storedAIChatConfig?.masterPrompt === "string"
      ? storedAIChatConfig.masterPrompt
      : SETTINGS_CONFIG.aiChat.config.masterPrompt;
  const selectedModelId =
    typeof storedAIChatConfig?.selectedModelId === "string"
      ? storedAIChatConfig.selectedModelId
      : storedAIChatConfig?.selectedModelId === null
        ? null
        : SETTINGS_CONFIG.aiChat.config.selectedModelId;
  const selectedModelSource = normalizeAIChatModelSource(
    storedAIChatConfig?.selectedModelSource,
  );
  const selectedThinkingLevel =
    normalizeAIThinkingLevel(storedAIChatConfig?.selectedThinkingLevel) ??
    (storedAIChatConfig?.selectedThinkingLevel === null
      ? null
      : SETTINGS_CONFIG.aiChat.config.selectedThinkingLevel);
  const selectedSpeed = normalizeAIChatModelSpeed(
    storedAIChatConfig?.selectedSpeed,
  );
  const includeWebResults = storedAIChatConfig?.includeWebResults !== false;
  const favoriteModelIds = normalizeAIChatFavoriteModelIds({
    storedFavoriteModelIds: storedAIChatConfig?.favoriteModelIds,
    selectedModels,
    selectedModelsMode,
  });
  const externalAgentLaunchPreference = normalizeExternalAgentLaunchPreference(
    storedAIChatConfig?.externalAgentLaunchPreference,
  );
  const normalizedAiProviderConnections =
    normalizeAiProviderConnectionSummaries(
      storedAIChatConfig?.aiProviderConnections,
    );
  const openRouterKeyStatusConnection = buildOpenRouterKeyStatusConnection(
    openRouterApiKeyStatus,
  );
  const aiProviderConnections =
    openRouterKeyStatusConnection &&
    !normalizedAiProviderConnections.some(isOpenRouterKeyStatusConnection)
      ? [...normalizedAiProviderConnections, openRouterKeyStatusConnection]
      : normalizedAiProviderConnections;
  const storedProviderRuntimeConnections = getStoredSettingsRecord(
    storedAIChatConfig?.providerRuntime?.connections,
  );
  const providerRuntimeConnections: AIChatConfig["providerRuntime"]["connections"] =
    {};
  for (const [connectionId, value] of Object.entries(
    storedProviderRuntimeConnections ?? {},
  )) {
    const connection = getStoredSettingsRecord(value);
    const provider = normalizeAiRuntimeProvider(connection?.provider);
    if (!connectionId.trim() || !connection || !provider) continue;
    const availableModels = Array.isArray(connection.availableModels)
      ? connection.availableModels
          .map((model) => normalizeAiRuntimeModel(model, provider))
          .filter((model): model is AiRuntimeModel => model != null)
      : [];
    providerRuntimeConnections[connectionId] = {
      provider,
      selectedModelId:
        typeof connection.selectedModelId === "string"
          ? connection.selectedModelId
          : null,
      availableModels,
      modelsUpdatedAt:
        typeof connection.modelsUpdatedAt === "number" &&
        Number.isFinite(connection.modelsUpdatedAt)
          ? connection.modelsUpdatedAt
          : null,
    };
  }
  const providerRuntime: AIChatConfig["providerRuntime"] = {
    connectionId:
      typeof storedAIChatConfig?.providerRuntime?.connectionId === "string"
        ? storedAIChatConfig.providerRuntime.connectionId
        : null,
    connections: providerRuntimeConnections,
  };
  const hasStoredAIChatDefaultModels =
    storedAIChatConfig?.default_models != null;
  const storedAIChatDefaultModel = normalizeStoredPromptTemplateModel(
    storedAIChatConfig?.default_models?.chat,
  );
  const defaultAIChatModel = hasStoredAIChatDefaultModels
    ? storedAIChatDefaultModel
    : selectedModelId
      ? (() => {
          const selectedModel = selectedModels.find(
            (model) => model.id === selectedModelId,
          );
          return {
            id: selectedModelId,
            name: selectedModel?.name?.trim() || selectedModelId,
          };
        })()
      : SETTINGS_CONFIG.aiChat.config.default_models.chat;
  const defaultAIChatThinkingLevel =
    normalizeAIThinkingLevel(
      storedAIChatConfig?.default_thinking_levels?.chat,
    ) ?? SETTINGS_CONFIG.aiChat.config.default_thinking_levels.chat;

  return {
    ...SETTINGS_CONFIG.aiChat,
    config: {
      ...(SETTINGS_CONFIG.aiChat.config as AIChatConfig),
      openRouterApiKey,
      openRouterApiKeyStatus,
      masterPrompt,
      selectedModels,
      selectedModelsMode,
      ...(selectedModelDetails ? { selectedModelDetails } : {}),
      selectedModelId,
      selectedModelSource,
      selectedThinkingLevel,
      selectedSpeed,
      includeWebResults,
      favoriteModelIds,
      externalAgentLaunchPreference,
      aiProviderConnections,
      providerRuntime,
      default_models: {
        chat: defaultAIChatModel,
      },
      default_thinking_levels: {
        chat: defaultAIChatThinkingLevel,
      },
    },
  };
}
