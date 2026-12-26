import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import {
  type AIChatModelSpeed,
  type OpenRouterApiKeyStatus,
  AI_CHAT_AUTO_MODEL_ID,
} from "@app/common/features/ai-chat/types";
import {
  SETTINGS_CONFIG,
  type AIChatModelSource,
} from "@app/common/features/users/types";
import type {
  AIThinkingLevel,
  PromptTemplateModel,
} from "@app/common/features/prompt-templates/storage/types";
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
import { reportChatError } from "./ai-chat-error-report";
import type { AIChatState } from "./ai-chat-logic-types";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import {
  refreshProviderRuntimeConnection,
  updateAIChatConfig,
} from "./ai-chat-provider-models";
import {
  liveViewSource,
  openRouterSelectedModels,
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

type ModelChoice = Pick<AIChatState, "selectedModelSource"> &
  Partial<
    Pick<
      AIChatState,
      | "openRouterRuntimeModelId"
      | "providerRuntimeConnectionId"
      | "providerRuntimeModelId"
      | "providerRuntimeModels"
    >
  >;

export type AIChatModelConfigUpdates = Partial<
  Pick<
    typeof SETTINGS_CONFIG.aiChat.config,
    "selectedModels" | "selectedModelsMode" | "selectedThinkingLevel"
  >
>;

type ModelPreferenceContext = Pick<
  AIChatOperationContext,
  "deps" | "fields" | "getState" | "setState"
>;

/** Optimistic: shows the speed at once and restores it on failure. */
export function setSelectedSpeed(
  ctx: ModelPreferenceContext,
  selectedSpeed: AIChatModelSpeed,
): Promise<void> {
  return runBoundaryEffect(
    updateModelPreference(ctx, {
      update: { selectedSpeed },
      context: "agent-chat-model-speed-update-failed",
      message: "Could not save the speed",
    }),
  );
}

/** Optimistic: flips the web results choice and restores it on failure. */
export async function toggleIncludeWebResults(
  ctx: ModelPreferenceContext & Pick<AIChatOperationContext, "getViewSource">,
): Promise<void> {
  const includeWebResults = !getIncludeWebResultsFor(liveViewSource(ctx));
  await runBoundaryEffect(
    updateModelPreference(ctx, {
      update: { includeWebResults },
      context: "agent-chat-include-web-results-update-failed",
      message: "Could not save the web results setting",
    }),
  );
}

/** Optimistic: stars or unstars a model and restores it on failure. */
export async function toggleFavoriteModel(
  ctx: ModelPreferenceContext & Pick<AIChatOperationContext, "getViewSource">,
  modelValue: string,
): Promise<void> {
  const favoriteModelIds = getFavoriteModelIdsFor(liveViewSource(ctx));
  await runBoundaryEffect(
    updateModelPreference(ctx, {
      update: {
        favoriteModelIds: favoriteModelIds.includes(modelValue)
          ? favoriteModelIds.filter((id) => id !== modelValue)
          : [...favoriteModelIds, modelValue],
      },
      context: "agent-chat-favorite-model-update-failed",
      message: "Could not save your favourite models",
    }),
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
export function selectModel(
  ctx: AIChatModelPreferencesContext,
  modelValue: string,
): Promise<void> {
  ctx.setState({ modelPreferenceError: null });
  return runBoundaryEffect(
    setSelectedModelId(ctx, modelValue).pipe(
      Effect.catchDefect(Effect.fail),
      Effect.catch((error) =>
        Effect.sync(() => {
          ctx.setState({
            modelPreferenceError:
              error instanceof Error ? error.message : String(error),
          });
          reportChatError(ctx, error, {
            context: "agent-chat-model-selection-failed",
            errorClass: "yellow",
          });
        }),
      ),
    ),
  );
}

function updateModelPreference(
  ctx: ModelPreferenceContext,
  {
    update,
    context,
    message,
  }: {
    update: {
      favoriteModelIds?: string[];
      selectedSpeed?: AIChatModelSpeed;
      includeWebResults?: boolean;
    };
    context: string;
    message: string;
  },
): Effect.Effect<void> {
  return Effect.suspend(() => {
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
    return updateAIChatConfig(ctx, update).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          ctx.setState({ modelPreferenceError: message });
          reportChatError(ctx, error, { context, errorClass: "yellow" });
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          // Settings now hold the saved value, or the old one on failure.
          if (ctx.fields.modelPreferenceUpdateId !== updateId) return;
          ctx.setState({
            favoriteModelIdsOverride: undefined,
            selectedSpeedOverride: undefined,
            includeWebResultsOverride: undefined,
          });
        }),
      ),
    );
  });
}

function applySelectedModelId(
  ctx: Pick<
    AIChatOperationContext,
    "aiChatSettings" | "deps" | "getState" | "getViewSource" | "selectedModels"
  >,
  {
    selectedModelId,
    selectedModelSource,
    modelConfig,
  }: {
    selectedModelId: string | null;
    selectedModelSource?: AIChatModelSource;
    modelConfig: AIChatModelConfigUpdates;
  },
): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    const selectedModel = selectedModelId
      ? resolvePromptTemplateModelForId(ctx, selectedModelId)
      : null;
    return updateAIChatConfig(ctx, {
      ...modelConfig,
      selectedModelId,
      ...(selectedModelSource ? { selectedModelSource } : {}),
      default_models: {
        ...ctx.aiChatSettings().config.default_models,
        chat: selectedModel,
      },
    });
  });
}

/**
 * Shows the choice during its save. A failure restores the previous choice,
 * unless the person has made a newer one.
 */
function saveModelChoice(
  ctx: Pick<AIChatOperationContext, "getState" | "setState">,
  choice: ModelChoice,
  save: Effect.Effect<void, unknown>,
): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    const {
      selectedModelSource,
      openRouterRuntimeModelId,
      providerRuntimeConnectionId,
      providerRuntimeModelId,
    } = ctx.getState();
    ctx.setState(choice);
    return save.pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          if (
            ctx.getState().selectedModelSource !== choice.selectedModelSource
          ) {
            return;
          }
          ctx.setState({
            selectedModelSource,
            openRouterRuntimeModelId,
            providerRuntimeConnectionId,
            providerRuntimeModelId,
          });
        }),
      ),
    );
  });
}

function applyOpenRouterModelSelection(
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
  modelConfig: AIChatModelConfigUpdates,
): Effect.Effect<void, unknown> {
  if (!AI_CHAT_USES_PROVIDER_NATIVE_MODEL_SELECTOR) {
    return applySelectedModelId(ctx, { selectedModelId, modelConfig });
  }
  const source: AIChatModelSource = { type: "openrouter" };
  return saveModelChoice(
    ctx,
    { selectedModelSource: source, openRouterRuntimeModelId: selectedModelId },
    applySelectedModelId(ctx, {
      selectedModelId,
      selectedModelSource: source,
      modelConfig,
    }),
  );
}

export function setSelectedModelId(
  ctx: AIChatModelPreferencesContext,
  selectedModelId: string | null,
  modelConfig: AIChatModelConfigUpdates = {},
): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    if (!AI_CHAT_CAN_CHANGE_SELECTED_MODEL) {
      return applyOpenRouterModelSelection(ctx, null, modelConfig);
    }

    const parsedModelSelection = selectedModelId
      ? parseModelSelectionValue(selectedModelId)
      : null;
    if (
      selectedModelId == null ||
      selectedModelId === AI_CHAT_AUTO_MODEL_ID ||
      (parsedModelSelection?.source.type === "openrouter" &&
        parsedModelSelection.modelId === AI_CHAT_AUTO_MODEL_ID)
    ) {
      return applyOpenRouterModelSelection(ctx, null, modelConfig);
    }

    if (AI_CHAT_USES_PROVIDER_NATIVE_MODEL_SELECTOR) {
      return selectNativeModel(ctx, {
        selectedModelId,
        selection: parsedModelSelection,
        modelConfig,
      });
    }
    if (!ctx.hasValidOpenRouterApiKey()) {
      openModelAccessSetup(ctx, selectedModelId);
      return Effect.void;
    }
    return applySelectedModelId(ctx, { selectedModelId, modelConfig });
  });
}

function selectNativeModel(
  ctx: AIChatModelPreferencesContext,
  {
    selectedModelId,
    selection,
    modelConfig,
  }: {
    selectedModelId: string;
    selection: ReturnType<typeof parseModelSelectionValue>;
    modelConfig: AIChatModelConfigUpdates;
  },
): Effect.Effect<void, unknown> {
  if (!selection) {
    return Effect.fail(
      new Error("Select a model available to one of your connected accounts."),
    );
  }

  if (selection.source.type === "openrouter") {
    if (
      !openRouterSelectedModels(ctx).some(
        (model) => model.id === selection.modelId,
      ) &&
      !modelConfig.selectedModels?.some(
        (model) => model.id === selection.modelId,
      )
    ) {
      return Effect.fail(
        new Error("Select a model available through OpenRouter."),
      );
    }
    if (!ctx.hasValidOpenRouterApiKey()) {
      openModelAccessSetup(ctx, selectedModelId);
      return Effect.void;
    }
    return applyOpenRouterModelSelection(ctx, selection.modelId, modelConfig);
  }

  const selectedSource = selection.source;
  const connection = ctx
    .getState()
    .providerRuntimeConnections.find(
      (candidate) =>
        (selectedSource.provider
          ? candidate.provider === selectedSource.provider
          : candidate.id === selectedSource.connectionId) &&
        getProviderRuntimeConnectionModels(candidate, liveViewSource(ctx)).some(
          (model) => model.id === selection.modelId,
        ),
    );
  if (!connection) {
    openModelAccessSetup(ctx, selectedModelId);
    return Effect.void;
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
    return Effect.fail(
      new Error(
        "The selected model is not available to that provider account.",
      ),
    );
  }
  const { providerRuntime } = ctx.aiChatSettings().config;
  const source: AIChatModelSource = { type: "provider_runtime", connectionId };
  return saveModelChoice(
    ctx,
    {
      selectedModelSource: source,
      providerRuntimeConnectionId: connectionId,
      providerRuntimeModelId: selection.modelId,
      providerRuntimeModels: availableModels,
    },
    updateAIChatConfig(ctx, {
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
            modelsUpdatedAt:
              providerRuntime.connections[connectionId]?.modelsUpdatedAt ??
              Date.now(),
          },
        },
      },
    }),
  );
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

export function connectModelAccess(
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
  return runBoundaryEffect(
    Effect.gen(function* () {
      const pendingSelectionId = ctx.getState().pendingModelAccessSelectionId;
      // A saved key can have an unread connection, which the page reads again.
      yield* Effect.tryPromise({
        try: () =>
          ctx.deps.globalLogic.plugins.settings.refreshDeferredSettings(),
        catch: (error) => error,
      });
      yield* refreshProviderRuntimeConnection(ctx, openRouterKeyStatus);
      setModelAccessSetupOpen(ctx, false);
      if (pendingSelectionId) {
        yield* setSelectedModelId(ctx, pendingSelectionId);
      }
    }),
  );
}

export async function setSelectedThinkingLevel(
  ctx: Pick<AIChatOperationContext, "aiChatSettings" | "deps">,
  selectedThinkingLevel: AIThinkingLevel,
): Promise<void> {
  await runBoundaryEffect(
    updateAIChatConfig(ctx, {
      selectedThinkingLevel,
      default_thinking_levels: {
        ...ctx.aiChatSettings().config.default_thinking_levels,
        chat: selectedThinkingLevel,
      },
    }),
  );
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
