import type { OpenRouterModelSummary } from "@app/common/features/ai-chat/types";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import type { UserSettings } from "@app/common/features/users/types";
import { normalizeExternalAgentLaunchPreference } from "@app/common/features/users/utils/ai-chat-settings";
import { normalizeAiProviderConnectionSummaries } from "@app/common/features/users/utils/ai-provider-connections";
import { maskOpenRouterApiKey } from "@app/common/features/users/utils/open-router-key-status";
import {
  normalizeAIChatFavoriteModelIds,
  normalizeAIChatModelSpeed,
  normalizeAIChatSelectedModelsMode,
} from "@app/common/features/ai-chat/utils/selected-models";
import { normalizeAIThinkingLevel } from "@app/common/features/prompt-templates/storage/types";
import type { PersistedSettingsConfig } from "../logic-plugin/social-integrations";

type StoredPromptTemplateModel = {
  id: string;
  name: string;
};
function normalizeStoredPromptTemplateModel(
  value: unknown,
): StoredPromptTemplateModel | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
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
export function backfillAIChat(
  storedConfigs: PersistedSettingsConfig,
): UserSettings["aiChat"] {
  const aiChatId = SETTINGS_CONFIG.aiChat.id;
  const storedConfig = storedConfigs[aiChatId] as
    | {
        openRouterApiKey?: string;
        openRouterApiKeyStatus?: unknown;
        masterPrompt?: string;
        selectedModels?: Array<{
          id?: string;
          name?: string;
          contextWindowTokens?: number;
        }>;
        selectedModelsMode?: unknown;
        selectedModelDetails?: OpenRouterModelSummary[];
        selectedModelId?: string | null;
        selectedModelSource?: unknown;
        selectedThinkingLevel?: unknown;
        selectedSpeed?: unknown;
        includeWebResults?: unknown;
        favoriteModelIds?: unknown;
        externalAgentLaunchPreference?: unknown;
        aiProviderConnections?: unknown;
        providerRuntime?: UserSettings["aiChat"]["config"]["providerRuntime"];
        default_models?: {
          chat?: unknown;
        };
        default_thinking_levels?: {
          chat?: unknown;
        };
      }
    | undefined;
  const selectedModels = Array.isArray(storedConfig?.selectedModels)
    ? storedConfig.selectedModels.filter(
        (
          model,
        ): model is {
          id: string;
          name?: string;
          contextWindowTokens?: number;
        } =>
          typeof model?.id === "string" &&
          model.id.trim().length > 0 &&
          (model.name == null ||
            (typeof model.name === "string" && model.name.trim().length > 0)) &&
          (model.contextWindowTokens == null ||
            (typeof model.contextWindowTokens === "number" &&
              Number.isFinite(model.contextWindowTokens) &&
              model.contextWindowTokens > 0)),
      )
    : SETTINGS_CONFIG.aiChat.config.selectedModels;
  const selectedModelsMode = normalizeAIChatSelectedModelsMode({
    storedConfig,
  });
  const openRouterApiKey =
    storedConfig?.openRouterApiKey ??
    SETTINGS_CONFIG.aiChat.config.openRouterApiKey;
  const storedOpenRouterStatus =
    storedConfig?.openRouterApiKeyStatus &&
    typeof storedConfig.openRouterApiKeyStatus === "object" &&
    !Array.isArray(storedConfig.openRouterApiKeyStatus)
      ? (storedConfig.openRouterApiKeyStatus as {
          valid?: unknown;
          maskedKey?: unknown;
          validatedAt?: unknown;
          invalidatedAt?: unknown;
          errorMessage?: unknown;
        })
      : null;
  const legacyMaskedOpenRouterKey = maskOpenRouterApiKey(openRouterApiKey);
  const openRouterApiKeyStatus =
    typeof storedOpenRouterStatus?.valid === "boolean"
      ? {
          valid: storedOpenRouterStatus.valid,
          maskedKey:
            typeof storedOpenRouterStatus.maskedKey === "string" &&
            storedOpenRouterStatus.maskedKey.trim().length > 0
              ? storedOpenRouterStatus.maskedKey
              : null,
          ...(typeof storedOpenRouterStatus.validatedAt === "number" &&
          Number.isFinite(storedOpenRouterStatus.validatedAt)
            ? {
                validatedAt: storedOpenRouterStatus.validatedAt,
              }
            : {}),
          ...(typeof storedOpenRouterStatus.invalidatedAt === "number" &&
          Number.isFinite(storedOpenRouterStatus.invalidatedAt)
            ? {
                invalidatedAt: storedOpenRouterStatus.invalidatedAt,
              }
            : {}),
          ...(typeof storedOpenRouterStatus.errorMessage === "string" &&
          storedOpenRouterStatus.errorMessage.trim().length > 0
            ? {
                errorMessage: storedOpenRouterStatus.errorMessage,
              }
            : {}),
        }
      : legacyMaskedOpenRouterKey
        ? {
            valid: true,
            maskedKey: legacyMaskedOpenRouterKey,
          }
        : null;
  const masterPrompt =
    typeof storedConfig?.masterPrompt === "string"
      ? storedConfig.masterPrompt
      : SETTINGS_CONFIG.aiChat.config.masterPrompt;
  const selectedModelId =
    typeof storedConfig?.selectedModelId === "string"
      ? storedConfig.selectedModelId
      : storedConfig?.selectedModelId === null
        ? null
        : SETTINGS_CONFIG.aiChat.config.selectedModelId;
  const storedSelectedModelSource =
    storedConfig?.selectedModelSource != null &&
    typeof storedConfig.selectedModelSource === "object" &&
    !Array.isArray(storedConfig.selectedModelSource)
      ? (storedConfig.selectedModelSource as {
          type?: unknown;
          connectionId?: unknown;
        })
      : null;
  const selectedModelSource =
    storedSelectedModelSource?.type === "openrouter"
      ? ({
          type: "openrouter",
        } as const)
      : storedSelectedModelSource?.type === "provider_runtime" &&
          typeof storedSelectedModelSource.connectionId === "string" &&
          storedSelectedModelSource.connectionId.trim().length > 0
        ? ({
            type: "provider_runtime",
            connectionId: storedSelectedModelSource.connectionId,
          } as const)
        : null;
  const selectedThinkingLevel =
    normalizeAIThinkingLevel(storedConfig?.selectedThinkingLevel) ??
    (storedConfig?.selectedThinkingLevel === null
      ? null
      : SETTINGS_CONFIG.aiChat.config.selectedThinkingLevel);
  const selectedSpeed = normalizeAIChatModelSpeed(storedConfig?.selectedSpeed);
  const includeWebResults = storedConfig?.includeWebResults !== false;
  const favoriteModelIds = normalizeAIChatFavoriteModelIds({
    storedFavoriteModelIds: storedConfig?.favoriteModelIds,
    selectedModels,
    selectedModelsMode,
  });
  const externalAgentLaunchPreference = normalizeExternalAgentLaunchPreference(
    storedConfig?.externalAgentLaunchPreference,
  );
  const aiProviderConnections = normalizeAiProviderConnectionSummaries(
    storedConfig?.aiProviderConnections,
  );
  const hasStoredAIChatDefaultModels = storedConfig?.default_models != null;
  const storedAIChatDefaultModel = normalizeStoredPromptTemplateModel(
    storedConfig?.default_models?.chat,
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
    normalizeAIThinkingLevel(storedConfig?.default_thinking_levels?.chat) ??
    SETTINGS_CONFIG.aiChat.config.default_thinking_levels.chat;
  return {
    ...SETTINGS_CONFIG.aiChat,
    config: {
      ...SETTINGS_CONFIG.aiChat.config,
      openRouterApiKey,
      openRouterApiKeyStatus,
      masterPrompt,
      selectedModels,
      selectedModelsMode,
      selectedModelDetails: storedConfig?.selectedModelDetails,
      selectedModelId,
      selectedModelSource,
      selectedThinkingLevel,
      selectedSpeed,
      includeWebResults,
      favoriteModelIds,
      externalAgentLaunchPreference,
      aiProviderConnections,
      providerRuntime: {
        ...SETTINGS_CONFIG.aiChat.config.providerRuntime,
        ...storedConfig?.providerRuntime,
        connections: {
          ...SETTINGS_CONFIG.aiChat.config.providerRuntime.connections,
          ...storedConfig?.providerRuntime?.connections,
        },
      },
      default_models: {
        chat: defaultAIChatModel,
      },
      default_thinking_levels: {
        chat: defaultAIChatThinkingLevel,
      },
    },
  };
}
