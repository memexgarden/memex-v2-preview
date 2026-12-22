import type {
  AIChatModelSpeed,
  OpenRouterApiKeyStatus,
} from "@app/common/features/ai-chat/types";
import {
  SETTINGS_CONFIG,
  type AIChatModelSource,
} from "@app/common/features/users/types";
import type {
  AIThinkingLevel,
  PromptTemplateModel,
} from "@app/common/features/prompt-templates/storage/types";
import { AI_CHAT_AUTO_MODEL_ID } from "@app/common/features/ai-chat/constants";
import {
  parseModelSelectionValue,
  persistsProviderRuntimeModels,
} from "./model-selection";
import {
  AI_CHAT_CAN_CHANGE_SELECTED_MODEL,
  AI_CHAT_USES_PROVIDER_NATIVE_MODEL_SELECTOR,
  getProviderRuntimeConnectionModels,
} from "../utils/ai-chat-model-source";
import {
  getFavoriteModelIdsFor,
  getIncludeWebResultsFor,
} from "../utils/ai-chat-model-picker";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import {
  refreshProviderRuntimeConnection,
  updateAIChatConfig,
} from "./ai-chat-provider-models";
import {
  liveViewSource,
  openRouterSelectedModels,
  selectedModelSource,
  selectedSpeed,
} from "./ai-chat-view-source";

export type AIChatModelPreferencesContext = Pick<
  AIChatOperationContext,
  | "aiChatSettings"
  | "deps"
  | "getState"
  | "getViewSource"
  | "hasValidOpenRouterApiKey"
  | "selectedModels"
  | "setState"
>;

export type AIChatModelConfigUpdates = Partial<
  Pick<
    typeof SETTINGS_CONFIG.aiChat.config,
    "selectedModels" | "selectedModelsMode" | "selectedThinkingLevel"
  >
>;

/** Optimistic: shows the speed at once and restores it on failure. */
export async function setSelectedSpeed(
  ctx: Pick<
    AIChatOperationContext,
    "aiChatSettings" | "deps" | "fields" | "getState" | "setState"
  >,
  selectedSpeed: AIChatModelSpeed,
) {
  await updateModelPreference(
    ctx,
    { selectedSpeed },
    "agent-chat-model-speed-update-failed",
    "Could not save the speed",
  );
}

/** Optimistic: flips the web results choice and restores it on failure. */
export async function toggleIncludeWebResults(
  ctx: Pick<
    AIChatOperationContext,
    | "aiChatSettings"
    | "deps"
    | "fields"
    | "getState"
    | "getViewSource"
    | "setState"
  >,
) {
  await updateModelPreference(
    ctx,
    {
      includeWebResults: !getIncludeWebResultsFor(liveViewSource(ctx)),
    },
    "agent-chat-include-web-results-update-failed",
    "Could not save the web results setting",
  );
}

/** Optimistic: stars or unstars a model and restores it on failure. */
export async function toggleFavoriteModel(
  ctx: Pick<
    AIChatOperationContext,
    | "aiChatSettings"
    | "deps"
    | "fields"
    | "getState"
    | "getViewSource"
    | "setState"
  >,
  modelValue: string,
) {
  const favoriteModelIds = getFavoriteModelIdsFor(liveViewSource(ctx));
  await updateModelPreference(
    ctx,
    {
      favoriteModelIds: favoriteModelIds.includes(modelValue)
        ? favoriteModelIds.filter((id) => id !== modelValue)
        : [...favoriteModelIds, modelValue],
    },
    "agent-chat-favorite-model-update-failed",
    "Could not save your favourite models",
  );
}

/** Alt+1 to Alt+9: selects the favourite at that position. */
export function selectFavoriteModel(
  ctx: AIChatModelPreferencesContext,
  index: number,
): boolean {
  const modelValue = getFavoriteModelIdsFor(liveViewSource(ctx))[index];
  if (!modelValue || !AI_CHAT_CAN_CHANGE_SELECTED_MODEL) return false;
  void selectModel(ctx, modelValue);
  return true;
}

/** The picker's and the hotkeys' model choice; a failure shows there. */
export async function selectModel(
  ctx: AIChatModelPreferencesContext,
  modelValue: string,
): Promise<void> {
  ctx.setState({ modelPreferenceError: null });
  try {
    await setSelectedModelId(ctx, modelValue);
  } catch (error) {
    handleModelSelectionError(ctx, error);
  }
}

function handleModelSelectionError(
  ctx: Pick<AIChatOperationContext, "deps" | "setState">,
  error: unknown,
): void {
  ctx.setState({
    modelPreferenceError:
      error instanceof Error ? error.message : String(error),
  });
  ctx.deps.bgModules.errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options: {
      context: "agent-chat-model-selection-failed",
      errorClass: "yellow",
    },
  });
}

async function updateModelPreference(
  ctx: Pick<
    AIChatOperationContext,
    "aiChatSettings" | "deps" | "fields" | "getState" | "setState"
  >,
  update: {
    favoriteModelIds?: string[];
    selectedSpeed?: AIChatModelSpeed;
    includeWebResults?: boolean;
  },
  context: string,
  message: string,
): Promise<void> {
  const updateId = ++ctx.fields.modelPreferenceUpdateId;
  const overrides = {
    favoriteModelIds: ctx.getState().favoriteModelIdsOverride,
    selectedSpeed: ctx.getState().selectedSpeedOverride,
    includeWebResults: ctx.getState().includeWebResultsOverride,
    ...update,
  };
  ctx.setState({
    favoriteModelIdsOverride: overrides.favoriteModelIds,
    selectedSpeedOverride: overrides.selectedSpeed,
    includeWebResultsOverride: overrides.includeWebResults,
    modelPreferenceError: null,
  });
  try {
    await updateAIChatConfig(ctx, update);
  } catch (error) {
    ctx.setState({ modelPreferenceError: message });
    // oxlint-disable-next-line architecture/logic-signal -- Rule W: the failed preference save is reported also when the page has closed.
    ctx.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "yellow" },
    });
  } finally {
    // Settings now hold the saved value, or the old one on failure.
    if (ctx.fields.modelPreferenceUpdateId === updateId) {
      ctx.setState({
        favoriteModelIdsOverride: undefined,
        selectedSpeedOverride: undefined,
        includeWebResultsOverride: undefined,
      });
    }
  }
}

async function applySelectedModelId(
  ctx: Pick<
    AIChatOperationContext,
    "aiChatSettings" | "deps" | "getState" | "getViewSource" | "selectedModels"
  >,
  selectedModelId: string | null,
  selectedModelSource?: AIChatModelSource,
  modelConfig: AIChatModelConfigUpdates = {},
): Promise<void> {
  const selectedModel = selectedModelId
    ? resolvePromptTemplateModelForId(ctx, selectedModelId)
    : null;

  await updateAIChatConfig(ctx, {
    ...modelConfig,
    selectedModelId,
    ...(selectedModelSource ? { selectedModelSource } : {}),
    default_models: {
      ...ctx.aiChatSettings().config.default_models,
      chat: selectedModel,
    },
  });
}

async function applyOpenRouterModelSelection(
  ctx: Pick<
    AIChatOperationContext,
    | "aiChatSettings"
    | "deps"
    | "getState"
    | "getViewSource"
    | "selectedModels"
    | "setState"
  >,
  selectedModelId: string | null,
  modelConfig: AIChatModelConfigUpdates = {},
): Promise<void> {
  if (!AI_CHAT_USES_PROVIDER_NATIVE_MODEL_SELECTOR) {
    await applySelectedModelId(ctx, selectedModelId, undefined, modelConfig);
    return;
  }

  const previousSource = ctx.getState().selectedModelSource;
  const previousOpenRouterModelId = ctx.getState().openRouterRuntimeModelId;
  const source: AIChatModelSource = { type: "openrouter" };
  ctx.setState({
    selectedModelSource: source,
    openRouterRuntimeModelId: selectedModelId,
  });
  try {
    await applySelectedModelId(ctx, selectedModelId, source, modelConfig);
  } catch (error) {
    ctx.setState({
      selectedModelSource: previousSource,
      openRouterRuntimeModelId: previousOpenRouterModelId,
    });
    throw error;
  }
}

export async function setSelectedModelId(
  ctx: AIChatModelPreferencesContext,
  selectedModelId: string | null,
  modelConfig: AIChatModelConfigUpdates = {},
) {
  if (!AI_CHAT_CAN_CHANGE_SELECTED_MODEL) {
    await applyOpenRouterModelSelection(ctx, null, modelConfig);
    return;
  }

  const parsedModelSelection = selectedModelId
    ? parseModelSelectionValue(selectedModelId)
    : null;
  const isOpenRouterAutoSelection =
    selectedModelId == null ||
    selectedModelId === AI_CHAT_AUTO_MODEL_ID ||
    (parsedModelSelection?.source.type === "openrouter" &&
      parsedModelSelection.modelId === AI_CHAT_AUTO_MODEL_ID);
  if (isOpenRouterAutoSelection) {
    await applyOpenRouterModelSelection(ctx, null, modelConfig);
    return;
  }
  if (selectedModelId == null) return;

  if (AI_CHAT_USES_PROVIDER_NATIVE_MODEL_SELECTOR) {
    const selection = selectedModelId
      ? parseModelSelectionValue(selectedModelId)
      : null;
    if (!selection) {
      throw new Error(
        "Select a model available to one of your connected accounts.",
      );
    }

    const previousSource = ctx.getState().selectedModelSource;
    const previousConnectionId = ctx.getState().providerRuntimeConnectionId;
    const previousModelId = ctx.getState().providerRuntimeModelId;

    if (selection.source.type === "openrouter") {
      if (
        !openRouterSelectedModels(ctx).some(
          (model) => model.id === selection.modelId,
        ) &&
        !modelConfig.selectedModels?.some(
          (model) => model.id === selection.modelId,
        )
      ) {
        throw new Error("Select a model available through OpenRouter.");
      }
      const openRouterModelId =
        selection.modelId === AI_CHAT_AUTO_MODEL_ID ? null : selection.modelId;
      if (openRouterModelId != null && !ctx.hasValidOpenRouterApiKey()) {
        openModelAccessSetup(ctx, selectedModelId);
        return;
      }
      await applyOpenRouterModelSelection(ctx, openRouterModelId, modelConfig);
      return;
    }

    const selectedSource = selection.source;
    const connection = ctx
      .getState()
      .providerRuntimeConnections.find(
        (candidate) =>
          (selectedSource.provider
            ? candidate.provider === selectedSource.provider
            : candidate.id === selectedSource.connectionId) &&
          getProviderRuntimeConnectionModels(
            candidate,
            liveViewSource(ctx),
          ).some((model) => model.id === selection.modelId),
      );
    if (!connection) {
      openModelAccessSetup(ctx, selectedModelId);
      return;
    }
    const connectionId = connection.id;
    const availableModels = getProviderRuntimeConnectionModels(
      connection,
      liveViewSource(ctx),
    );
    const selectedProviderModel = availableModels.find(
      (model) => model.id === selection.modelId,
    );
    if (!selectedProviderModel) {
      throw new Error(
        "The selected model is not available to that provider account.",
      );
    }
    const providerRuntime = ctx.aiChatSettings().config.providerRuntime;
    const storedConnection = providerRuntime.connections[connectionId];
    const source: AIChatModelSource = {
      type: "provider_runtime",
      connectionId,
    };
    ctx.setState({
      selectedModelSource: source,
      providerRuntimeConnectionId: connectionId,
      providerRuntimeModelId: selection.modelId,
      providerRuntimeModels: availableModels,
    });
    try {
      await updateAIChatConfig(ctx, {
        ...modelConfig,
        selectedModelId,
        selectedModelSource: source,
        providerRuntime: {
          connectionId,
          connections: {
            ...providerRuntime.connections,
            [connectionId]: {
              provider: selectedProviderModel.provider,
              selectedModelId: selection.modelId,
              availableModels: persistsProviderRuntimeModels(
                selectedProviderModel.provider,
              )
                ? availableModels
                : [],
              modelsUpdatedAt: storedConnection?.modelsUpdatedAt ?? Date.now(),
            },
          },
        },
      });
    } catch (error) {
      ctx.setState({
        selectedModelSource: previousSource,
        providerRuntimeConnectionId: previousConnectionId,
        providerRuntimeModelId: previousModelId,
      });
      throw error;
    }
    return;
  }
  selectedModelId =
    selectedModelId === AI_CHAT_AUTO_MODEL_ID ? null : selectedModelId;
  if (selectedModelId == null) {
    await applySelectedModelId(ctx, null, undefined, modelConfig);
    return;
  }

  if (!ctx.hasValidOpenRouterApiKey()) {
    openModelAccessSetup(ctx, selectedModelId);
    return;
  }

  await applySelectedModelId(ctx, selectedModelId, undefined, modelConfig);
}

function openModelAccessSetup(
  ctx: Pick<AIChatOperationContext, "setState">,
  selectedModelId: string,
): void {
  ctx.setState({
    isModelAccessSetupOpen: true,
    pendingModelAccessSelectionId: selectedModelId,
  });
}

export function setModelAccessSetupOpen(
  ctx: Pick<AIChatOperationContext, "setState">,
  isOpen: boolean,
): void {
  ctx.setState({
    isModelAccessSetupOpen: isOpen,
    ...(!isOpen ? { pendingModelAccessSelectionId: null } : {}),
  });
}

export async function connectModelAccess(
  ctx: Pick<
    AIChatOperationContext,
    | "aiChatSettings"
    | "defaultChatModel"
    | "deps"
    | "fields"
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
  openRouterKeyStatus?: OpenRouterApiKeyStatus | null,
): Promise<void> {
  const pendingSelectionId = ctx.getState().pendingModelAccessSelectionId;
  await refreshProviderRuntimeConnection(ctx, openRouterKeyStatus);
  setModelAccessSetupOpen(ctx, false);
  if (pendingSelectionId) {
    await setSelectedModelId(ctx, pendingSelectionId);
  }
}

export async function setSelectedThinkingLevel(
  ctx: Pick<AIChatOperationContext, "aiChatSettings" | "deps">,
  selectedThinkingLevel: AIThinkingLevel,
) {
  await updateAIChatConfig(ctx, {
    selectedThinkingLevel,
    default_thinking_levels: {
      ...ctx.aiChatSettings().config.default_thinking_levels,
      chat: selectedThinkingLevel,
    },
  });
}

function resolvePromptTemplateModelForId(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "getState" | "getViewSource" | "selectedModels"
  >,
  modelId: string,
): PromptTemplateModel {
  const model =
    ctx.selectedModels().find((candidate) => candidate.id === modelId) ??
    ctx
      .getState()
      .availableModels.find((candidate) => candidate.id === modelId);

  return {
    id: modelId,
    name: model?.name ?? modelId,
  };
}
