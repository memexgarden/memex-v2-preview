import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type {
  AIChatModelSpeed,
  AIChatSelectedModel,
  OpenRouterApiKeyStatus,
} from "@app/common/features/ai-chat/types";

import type {
  AIThinkingLevel,
  PromptTemplateModel,
} from "@app/common/features/prompt-templates/storage/types";
import type { AIModelSelection } from "@app/common/features/entitlements/types";
import { AI_CHAT_MODEL_PICKER_FAVORITES_ID } from "./model-selection";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import {
  connectModelAccess,
  selectFavoriteModel,
  selectModel,
  setModelAccessSetupOpen,
  setSelectedSpeed,
  setSelectedThinkingLevel,
  toggleFavoriteModel,
  toggleIncludeWebResults,
} from "./ai-chat-model-preferences";
import {
  loadSelectedModelMetadata,
  refreshSelectedModelMetadata,
  removeOpenRouterKey,
  requestUpgradeForModelSelection,
  saveOpenRouterKeyAndLoadModels,
  setModelPickerOpen,
} from "./ai-chat-openrouter-models";
import {
  requestProviderForInsufficientCredits,
  requestProviderReconnect,
  requestProviderReconnectFor,
  requestUpgradeForInsufficientCredits,
} from "./ai-chat-provider-access";
import { refreshProviderRuntimeConnection } from "./ai-chat-provider-models";
import { liveViewSource, selectedSpeed } from "./ai-chat-view-source";
import {
  AI_CHAT_CAN_USE_CUSTOM_AI_MODELS,
  getDefaultChatModelFor,
  getSelectedModelIdFor,
} from "../utils/ai-chat-model-source";
import {
  getHasValidOpenRouterApiKeyFor,
  getInsufficientCreditsDisplayMessageFor,
  getOpenRouterApiKeyStatusFor,
  getSelectedModelSelectionFor,
} from "../utils/ai-chat-model-access";
import {
  getOpenRouterSelectedModelIdsFor,
  getSelectedModelsFor,
  getSelectedThinkingLevelFor,
} from "../utils/ai-chat-model-picker";

/** The model picker, model preference and model access actions of the AI chat, which the Logic exposes as one group. */
export function createAIChatModelSelectionActions(
  ctx: Pick<
    AIChatOperationContext,
    | "aiChatSettings"
    | "defaultChatModel"
    | "deps"
    | "executeTask"
    | "fields"
    | "getInputs"
    | "getSignal"
    | "getState"
    | "getViewSource"
    | "hasValidOpenRouterApiKey"
    | "loadOpenRouterFavoriteModelDetails"
    | "loadSelectedModelMetadata"
    | "openRouterApiKey"
    | "openRouterSelectedModelIds"
    | "selectedModels"
    | "setState"
  >,
) {
  return {
    get selectedModelId(): string | null {
      return getSelectedModelIdFor(liveViewSource(ctx));
    },
    get defaultChatModel(): PromptTemplateModel | null {
      return getDefaultChatModelFor(liveViewSource(ctx));
    },
    get selectedThinkingLevel(): AIThinkingLevel {
      return getSelectedThinkingLevelFor(liveViewSource(ctx));
    },
    canUseCustomAiModels: AI_CHAT_CAN_USE_CUSTOM_AI_MODELS,
    get openRouterSelectedModelIds(): string[] {
      return getOpenRouterSelectedModelIdsFor(liveViewSource(ctx));
    },
    get selectedModels(): AIChatSelectedModel[] {
      return getSelectedModelsFor(liveViewSource(ctx));
    },
    get openRouterApiKey(): string {
      return ctx.aiChatSettings().config.openRouterApiKey;
    },
    get openRouterApiKeyStatus() {
      return getOpenRouterApiKeyStatusFor(liveViewSource(ctx));
    },
    get hasValidOpenRouterApiKey(): boolean {
      return getHasValidOpenRouterApiKeyFor(liveViewSource(ctx));
    },
    get insufficientCreditsDisplayMessage(): string {
      return getInsufficientCreditsDisplayMessageFor(liveViewSource(ctx));
    },
    get selectedModelSelection(): AIModelSelection {
      return getSelectedModelSelectionFor(liveViewSource(ctx));
    },
    requestUpgradeForInsufficientCredits: (): Promise<void> =>
      requestUpgradeForInsufficientCredits(ctx),
    requestProviderForInsufficientCredits: (): void =>
      requestProviderForInsufficientCredits(ctx),
    requestProviderReconnect: (): void => requestProviderReconnect(ctx),
    requestUpgradeForModelSelection: (): Promise<void> =>
      requestUpgradeForModelSelection(ctx),
    setModelPickerOpen: (isOpen: boolean) => setModelPickerOpen(ctx, isOpen),
    setModelSearchQuery: (modelSearchQuery: string) => {
      ctx.setState({ modelSearchQuery });
    },
    setShowOnlyFreeModels: (showOnlyFreeModels: boolean) => {
      ctx.setState({ showOnlyFreeModels });
    },
    setOpenRouterKeyDraft: (openRouterKeyDraft: string) => {
      ctx.setState({
        openRouterKeyDraft,
        openRouterKeyMutationResult: null,
        openRouterKeyOptimisticStatus: null,
      });
    },
    saveOpenRouterKeyAndLoadModels: () => saveOpenRouterKeyAndLoadModels(ctx),
    removeOpenRouterKey: () => removeOpenRouterKey(ctx),
    loadSelectedModelMetadata: (
      additionalModelIds: string[] = [],
    ): Promise<void> => loadSelectedModelMetadata(ctx, additionalModelIds),
    /**
     * The picker's Refresh: rediscovers the model lists of the active rail
     * entry's provider accounts (all of them for favourites). OpenRouter
     * reloads the daily catalog. The current lists stay shown meanwhile.
     */
    refreshSelectedModelMetadata: (
      railId: string = AI_CHAT_MODEL_PICKER_FAVORITES_ID,
    ): Promise<void> => refreshSelectedModelMetadata(ctx, railId),
    /** Optimistic: shows the speed at once and restores it on failure. */
    setSelectedSpeed: (selectedSpeed: AIChatModelSpeed) =>
      setSelectedSpeed(ctx, selectedSpeed),
    /** Optimistic: flips the web results choice and restores it on failure. */
    toggleIncludeWebResults: () => toggleIncludeWebResults(ctx),
    /** Optimistic: stars or unstars a model and restores it on failure. */
    toggleFavoriteModel: (modelValue: string) =>
      toggleFavoriteModel(ctx, modelValue),
    /** Alt+1 to Alt+9: selects the favourite at that position. */
    selectFavoriteModel: (index: number): boolean =>
      selectFavoriteModel(ctx, index),
    /** The picker's and the hotkeys' model choice; a failure shows there. */
    selectModel: (modelValue: string): Promise<void> =>
      selectModel(ctx, modelValue),
    /** Opens the reconnect flow for a provider the picker warned about. */
    requestProviderReconnectFor: (providerId: string): void =>
      requestProviderReconnectFor(ctx, providerId),
    setModelAccessSetupOpen: (isOpen: boolean): void =>
      setModelAccessSetupOpen(ctx, isOpen),
    connectModelAccess: (
      openRouterKeyStatus?: OpenRouterApiKeyStatus | null,
    ): Promise<void> => connectModelAccess(ctx, openRouterKeyStatus),
    setSelectedThinkingLevel: (selectedThinkingLevel: AIThinkingLevel) =>
      setSelectedThinkingLevel(ctx, selectedThinkingLevel),
    refreshProviderRuntimeConnection: (
      openRouterKeyStatus?: OpenRouterApiKeyStatus | null,
    ): Promise<void> =>
      runBoundaryEffect(
        refreshProviderRuntimeConnection(ctx, openRouterKeyStatus),
      ),
  };
}
