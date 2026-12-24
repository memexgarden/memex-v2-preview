import { Effect } from "effect";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import {
  type OpenRouterModelSummary,
  AGENT_CHAT_DEFAULT_MODEL_ID,
} from "@app/common/features/ai-chat/types";
import type { AiRuntimeProvider } from "@app/common/features/ai-runtime/types";
import {
  AI_CHAT_MODEL_PICKER_FAVORITES_ID,
  parseModelSelectionValue,
} from "./model-selection";
import {
  AI_CHAT_CAN_USE_CUSTOM_AI_MODELS,
  AI_CHAT_USES_PROVIDER_NATIVE_MODEL_SELECTOR,
} from "../utils/ai-chat-model-source";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import {
  loadModelsForCurrentRuntime,
  loadProviderRuntimeModels,
} from "./ai-chat-provider-models";

export type AIChatOpenRouterModelsContext = Pick<
  AIChatOperationContext,
  "deps"
>;

export async function setModelPickerOpen(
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
    | "setState"
  >,
  isOpen: boolean,
) {
  ctx.setState({
    isModelPickerOpen: isOpen,
    openRouterKeyDraft: "",
    modelSearchQuery: isOpen ? ctx.getState().modelSearchQuery : "",
    showOnlyFreeModels: isOpen ? ctx.getState().showOnlyFreeModels : false,
    availableModelsLoadError: isOpen
      ? ctx.getState().availableModelsLoadError
      : null,
  });

  if (isOpen && ctx.getState().availableModelsLoadState !== "running") {
    if (ctx.hasValidOpenRouterApiKey()) {
      await loadAvailableModels(ctx);
    } else {
      await loadModelsForCurrentRuntime(ctx);
    }
  }
}

export async function saveOpenRouterKeyAndLoadModels(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "executeTask" | "fields" | "getSignal" | "getState" | "setState"
  >,
) {
  if (!AI_CHAT_CAN_USE_CUSTOM_AI_MODELS) {
    await requestUpgradeForModelSelection(ctx);
    return;
  }

  const nextKey = ctx.getState().openRouterKeyDraft.trim();
  if (!nextKey.length) {
    ctx.setState({
      availableModelsLoadError:
        "Enter an OpenRouter API key to save a personal key.",
    });
    return;
  }

  await ctx.executeTask("openRouterKeySave", async () => {
    try {
      ctx.setState({
        openRouterKeyMutationResult: null,
        openRouterKeyOptimisticStatus: null,
        availableModelsLoadError: null,
      });

      const settings =
        await ctx.deps.bgModules.settings.saveOpenRouterApiKey(nextKey);

      ctx.setState({
        openRouterKeyDraft: "",
        openRouterKeyMutationResult: "saved",
        openRouterKeyOptimisticStatus:
          settings.aiChat.config.openRouterApiKeyStatus,
        availableModelsLoadError: null,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      ctx.setState({
        openRouterKeyDraft: "",
        openRouterKeyMutationResult: null,
        openRouterKeyOptimisticStatus: null,
        availableModelsLoadState: "error",
        availableModelsLoadError: message,
      });
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the failed key save is reported also when the page has closed.
      ctx.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "agent-chat-openrouter-key-save-failed",
          errorClass: "yellow",
        },
      });
      throw error;
    }
  });
  if (
    !ctx.getSignal().aborted &&
    ctx.getState().openRouterKeySaveState === "success"
  ) {
    await loadAvailableModels(ctx);
  }
}

export async function removeOpenRouterKey(
  ctx: Pick<AIChatOperationContext, "deps" | "executeTask" | "setState">,
) {
  await ctx.executeTask("openRouterKeySave", async () => {
    try {
      ctx.setState({
        openRouterKeyMutationResult: null,
        openRouterKeyOptimisticStatus: null,
        availableModelsLoadError: null,
      });
      await ctx.deps.bgModules.settings.removeOpenRouterApiKey();
      ctx.setState({
        openRouterKeyDraft: "",
        openRouterKeyMutationResult: "removed",
        openRouterKeyOptimisticStatus: null,
        availableModelsLoadError: null,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      ctx.setState({
        openRouterKeyMutationResult: null,
        openRouterKeyOptimisticStatus: null,
        availableModelsLoadError: message,
      });
      throw error;
    }
  });
}

function mergeAvailableModels(
  ctx: Pick<AIChatOperationContext, "getState" | "setState">,
  models: OpenRouterModelSummary[],
): void {
  if (models.length === 0) {
    return;
  }

  const nextModels = new Map(
    ctx.getState().availableModels.map((model) => [model.id, model]),
  );
  for (const model of models) {
    nextModels.set(model.id, model);
  }

  ctx.setState({
    availableModels: Array.from(nextModels.values()).sort((a, b) =>
      a.name.localeCompare(b.name),
    ),
  });
}

async function fetchAgentOpenRouterModels(
  ctx: AIChatOpenRouterModelsContext,
  _openRouterApiKey?: string,
  modelIds?: string[],
): Promise<OpenRouterModelSummary[]> {
  return ctx.deps.bgModules.settings.fetchOpenRouterModels(modelIds);
}

function loadAvailableModels(
  ctx: Pick<AIChatOperationContext, "deps" | "fields" | "setState">,
  options: { refresh?: boolean } = {},
): Promise<void> {
  return readAvailableModels(
    ctx,
    ctx.fields.availableModelsRequest.start(),
    options,
  );
}

async function readAvailableModels(
  ctx: Pick<AIChatOperationContext, "deps" | "setState">,
  signal: AbortSignal,
  options: { refresh?: boolean },
): Promise<void> {
  const { settings, errorHandling } = ctx.deps.bgModules;
  ctx.setState({
    availableModelsLoadState: "running",
    availableModelsLoadError: null,
  });
  const load = Effect.gen(function* () {
    if (options.refresh) {
      yield* cacheRead(() => settings.refreshOpenRouterModels());
      if (signal.aborted) return;
    }
    // The shortlist editor and chat picker use this catalog of
    // tool-capable OpenRouter models.
    const availableModels = yield* cacheRead(() =>
      settings.fetchOpenRouterModels(undefined, { requireTools: true }),
    );
    if (signal.aborted) return;
    ctx.setState({
      availableModels,
      availableModelsLoadState: "success",
    });
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        if (signal.aborted) return;
        ctx.setState({
          availableModelsLoadState: "error",
          availableModelsLoadError:
            error instanceof Error ? error.message : String(error),
        });
        errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "agent-chat-load-openrouter-catalog",
            errorClass: "yellow",
          },
        });
      }),
    ),
  );
  await runCacheRead(load);
}

export async function loadSelectedModelMetadata(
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
    | "openRouterApiKey"
    | "openRouterSelectedModelIds"
    | "setState"
  >,
  additionalModelIds: string[] = [],
): Promise<void> {
  if (AI_CHAT_USES_PROVIDER_NATIVE_MODEL_SELECTOR) {
    // The picker's OpenRouter entry lists the whole shared catalog.
    if (
      ctx.getState().availableModelsLoadState === "pristine" ||
      ctx.getState().availableModelsLoadState === "error"
    ) {
      void loadAvailableModels(ctx);
    }
    await loadProviderRuntimeModels(ctx);
    return;
  }
  await loadOpenRouterSelectedModelMetadata(ctx, additionalModelIds);
}

/**
 * The picker's Refresh: rediscovers the model lists of the active rail
 * entry's provider accounts (all of them for favourites). For OpenRouter
 * the server refreshes the shared catalog. The current lists stay shown
 * meanwhile.
 */
export async function refreshSelectedModelMetadata(
  ctx: Pick<
    AIChatOperationContext,
    | "aiChatSettings"
    | "deps"
    | "fields"
    | "getSignal"
    | "getState"
    | "getViewSource"
    | "hasValidOpenRouterApiKey"
    | "loadOpenRouterFavoriteModelDetails"
    | "setState"
  >,
  railId: string = AI_CHAT_MODEL_PICKER_FAVORITES_ID,
): Promise<void> {
  if (!AI_CHAT_USES_PROVIDER_NATIVE_MODEL_SELECTOR) {
    await loadAvailableModels(ctx, { refresh: true });
    return;
  }
  const refreshesAll = railId === AI_CHAT_MODEL_PICKER_FAVORITES_ID;
  if (refreshesAll || railId === "openrouter") {
    void loadAvailableModels(ctx, { refresh: true });
    if (!refreshesAll) return;
  }
  if (ctx.getState().providerRuntimeModelsLoadState === "running") return;
  await loadProviderRuntimeModels(ctx, undefined, {
    refresh: refreshesAll ? true : (railId as AiRuntimeProvider),
  }).catch((error: unknown) => {
    // The picker shows the failure; this only reports it.
    // oxlint-disable-next-line architecture/logic-signal -- Rule W: the refresh saves the models to the settings, so its failure is reported also when the page has closed.
    ctx.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "agent-chat-refresh-provider-models",
        errorClass: "yellow",
      },
    });
  });
}

/**
 * Loads the catalog details of favourite and selected OpenRouter models,
 * and of the default model, which a connection without a chosen model
 * runs (the full catalog loads only when the picker opens).
 */
export async function loadOpenRouterFavoriteModelDetails(
  ctx: Pick<
    AIChatOperationContext,
    "aiChatSettings" | "deps" | "getSignal" | "getState" | "setState"
  >,
): Promise<void> {
  const signal = ctx.getSignal();
  const config = ctx.aiChatSettings().config;
  const loadedIds = new Set(
    ctx.getState().availableModels.map((model) => model.id),
  );
  const modelIds = Array.from(
    new Set([
      AGENT_CHAT_DEFAULT_MODEL_ID,
      ...[...config.favoriteModelIds, config.selectedModelId ?? ""]
        .map((value) => parseModelSelectionValue(value))
        .flatMap((selection) =>
          selection?.source.type === "provider_runtime" &&
          selection.source.provider === "openrouter"
            ? [selection.modelId]
            : [],
        ),
      ...Object.values(config.providerRuntime.connections).flatMap(
        (connection) =>
          connection.provider === "openrouter" && connection.selectedModelId
            ? [connection.selectedModelId]
            : [],
      ),
    ]),
  ).filter((modelId) => !loadedIds.has(modelId));
  if (modelIds.length === 0) return;
  try {
    const models = await fetchAgentOpenRouterModels(ctx, undefined, modelIds);
    if (signal.aborted) return;
    mergeAvailableModels(ctx, models);
  } catch (error) {
    if (signal.aborted) return;
    ctx.setState({
      availableModelsLoadError:
        error instanceof Error ? error.message : String(error),
    });
    ctx.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "agent-chat-load-openrouter-favorite-models",
        errorClass: "yellow",
      },
    });
  }
}

async function loadOpenRouterSelectedModelMetadata(
  ctx: Pick<
    AIChatOperationContext,
    | "aiChatSettings"
    | "defaultChatModel"
    | "deps"
    | "getState"
    | "getViewSource"
    | "openRouterApiKey"
    | "openRouterSelectedModelIds"
    | "setState"
  >,
  additionalModelIds: string[] = [],
): Promise<void> {
  if (ctx.getState().availableModelsLoadState === "running") {
    return;
  }

  const availableModelsById = new Map(
    ctx.getState().availableModels.map((model) => [model.id, model]),
  );
  const missingModelIds = Array.from(
    new Set([
      ...ctx.openRouterSelectedModelIds(),
      ctx.aiChatSettings().config.selectedModelId ??
        ctx.defaultChatModel()?.id ??
        AGENT_CHAT_DEFAULT_MODEL_ID,
      ...additionalModelIds,
    ]),
  ).filter((modelId) => {
    const availableModel = availableModelsById.get(modelId);
    return (
      availableModel == null ||
      typeof availableModel.inputPricePerMillion !== "number" ||
      availableModel.name.trim().length === 0
    );
  });

  if (missingModelIds.length === 0) {
    return;
  }

  try {
    const models = await fetchAgentOpenRouterModels(
      ctx,
      ctx.openRouterApiKey(),
      missingModelIds,
    );
    mergeAvailableModels(ctx, models);
  } catch (error) {
    ctx.setState({
      availableModelsLoadError:
        error instanceof Error ? error.message : String(error),
    });
  }
}

export async function requestUpgradeForModelSelection(
  ctx: AIChatOpenRouterModelsContext,
): Promise<void> {
  await ctx.deps.globalLogic.requestUpgradeFlow({
    source: "ai-model-selection",
  });
}
