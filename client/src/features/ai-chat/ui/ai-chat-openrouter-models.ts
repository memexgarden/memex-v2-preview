import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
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
import { reportChatError } from "./ai-chat-error-report";
import { trackAccount } from "./ai-chat-read-scope";
import { getLiveGlobalState, selectedModelSource } from "./ai-chat-view-source";
import {
  loadModelsForCurrentRuntime,
  loadProviderRuntimeModels,
  type AIChatProviderModelsContext,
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
      if (!selectedModelSource(ctx)) {
        await loadModelsForCurrentRuntime(ctx, {
          connectionsFromSettings: true,
        });
      }
    } else {
      await loadModelsForCurrentRuntime(ctx);
    }
  }
}

export async function saveOpenRouterKeyAndLoadModels(
  ctx: AIChatProviderModelsContext &
    Pick<AIChatOperationContext, "executeTask">,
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

  const accountChanged = trackAccount(ctx);
  const expectedUserId = getLiveGlobalState(ctx).user?.id;
  await ctx.executeTask("openRouterKeySave", () =>
    saveOpenRouterKey(ctx, { key: nextKey, accountChanged, expectedUserId }),
  );
  if (
    !ctx.getSignal().aborted &&
    !accountChanged() &&
    ctx.getState().openRouterKeySaveState === "success"
  ) {
    await loadAvailableModels(ctx);
    if (
      ctx.deps.globalLogic.plugins.settings.state
        .aiProviderConnectionsLoadState !== "success"
    ) {
      await loadModelsForCurrentRuntime(ctx, { connectionsFromSettings: true });
    }
  }
}

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const KEY_CHANGE_START = {
  openRouterKeyMutationResult: null,
  openRouterKeyOptimisticStatus: null,
  availableModelsLoadError: null,
} as const;

function saveOpenRouterKey(
  ctx: Pick<AIChatOperationContext, "deps" | "setState">,
  {
    key,
    accountChanged,
    expectedUserId,
  }: {
    key: string;
    accountChanged: () => boolean;
    expectedUserId: string | undefined;
  },
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    ctx.setState(KEY_CHANGE_START);
    const settings = yield* Effect.tryPromise({
      try: () =>
        ctx.deps.bgModules.settings.saveOpenRouterApiKey(key, {
          expectedUserId,
        }),
      catch: (error) => error,
    });
    if (accountChanged()) return;
    ctx.setState({
      openRouterKeyDraft: "",
      openRouterKeyMutationResult: "saved",
      openRouterKeyOptimisticStatus:
        settings.aiChat.config.openRouterApiKeyStatus,
      availableModelsLoadError: null,
    });
  }).pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the failed key save is reported also when the page has closed.
        ctx.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "agent-chat-openrouter-key-save-failed",
            errorClass: "yellow",
          },
        });
        if (accountChanged()) return;
        ctx.setState({
          ...KEY_CHANGE_START,
          openRouterKeyDraft: "",
          availableModelsLoadState: "error",
          availableModelsLoadError: getErrorMessage(error),
        });
      }),
    ),
    Effect.uninterruptible,
  );
}

export function removeOpenRouterKey(
  ctx: Pick<AIChatOperationContext, "deps" | "executeTask" | "setState">,
): Promise<void> {
  const accountChanged = trackAccount(ctx);
  const expectedUserId = getLiveGlobalState(ctx).user?.id;
  return ctx.executeTask("openRouterKeySave", () =>
    Effect.gen(function* () {
      ctx.setState(KEY_CHANGE_START);
      yield* Effect.tryPromise({
        try: () =>
          ctx.deps.bgModules.settings.removeOpenRouterApiKey({
            expectedUserId,
          }),
        catch: (error) => error,
      });
      if (accountChanged()) return;
      ctx.setState({
        ...KEY_CHANGE_START,
        openRouterKeyDraft: "",
        openRouterKeyMutationResult: "removed",
      });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          reportChatError(ctx, error, {
            context: "agent-chat-openrouter-key-remove-failed",
            errorClass: "yellow",
          });
          if (accountChanged()) return;
          ctx.setState({
            ...KEY_CHANGE_START,
            availableModelsLoadError: getErrorMessage(error),
          });
        }),
      ),
    ),
  );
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

function loadAvailableModels(
  ctx: Pick<AIChatOperationContext, "deps" | "fields" | "setState">,
  options: { refresh?: boolean } = {},
): Promise<void> {
  return runBoundaryEffect(
    readAvailableModels(ctx, {
      ...options,
      signal: ctx.fields.availableModelsRequest.start(),
    }),
  );
}

function fetchCatalogModels(
  ctx: Pick<AIChatOperationContext, "deps">,
  {
    modelIds,
    requireTools,
    signal,
  }: { modelIds?: string[]; requireTools?: boolean; signal: AbortSignal },
): Effect.Effect<OpenRouterModelSummary[], unknown> {
  return Effect.tryPromise({
    try: () =>
      ctx.deps.bgModules.settings.fetchOpenRouterModels(
        modelIds,
        requireTools ? { requireTools } : undefined,
        { signal },
      ),
    catch: (error) => error,
  });
}

function readAvailableModels(
  ctx: Pick<AIChatOperationContext, "deps" | "setState">,
  { signal, refresh }: { signal: AbortSignal; refresh?: boolean },
): Effect.Effect<void> {
  return Effect.gen(function* () {
    ctx.setState({
      availableModelsLoadState: "running",
      availableModelsLoadError: null,
    });
    if (refresh) {
      // All accounts share the list on the server, so a refresh that started
      // also finishes for a reader that left.
      yield* Effect.tryPromise({
        try: () => ctx.deps.bgModules.settings.refreshOpenRouterModels(),
        catch: (error) => error,
      });
      if (signal.aborted) return;
    }
    // The shortlist editor and chat picker use this catalog of
    // tool-capable OpenRouter models.
    const availableModels = yield* fetchCatalogModels(ctx, {
      requireTools: true,
      signal,
    });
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
          availableModelsLoadError: getErrorMessage(error),
        });
        ctx.deps.bgModules.errorHandling.events.emitDetached({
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
}

type SelectedModelMetadataContext = Pick<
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
>;

export function loadSelectedModelMetadata(
  ctx: SelectedModelMetadataContext,
  additionalModelIds: string[] = [],
): Promise<void> {
  return runBoundaryEffect(readSelectedModelMetadata(ctx, additionalModelIds));
}

export function readSelectedModelMetadata(
  ctx: SelectedModelMetadataContext,
  additionalModelIds: string[],
): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    const signal = ctx.fields.threadReads;
    if (!AI_CHAT_USES_PROVIDER_NATIVE_MODEL_SELECTOR) {
      return loadOpenRouterSelectedModelMetadata(
        ctx,
        additionalModelIds,
        signal,
      );
    }
    // The picker's OpenRouter entry lists the whole shared catalog.
    if (
      ctx.getState().availableModelsLoadState === "pristine" ||
      ctx.getState().availableModelsLoadState === "error"
    ) {
      void loadAvailableModels(ctx);
    }
    return loadProviderRuntimeModels(ctx, undefined, { signal });
  });
}

type ModelRefreshContext = Pick<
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
>;

/**
 * The picker's Refresh: rediscovers the model lists of the active rail
 * entry's provider accounts (all of them for favourites). For OpenRouter
 * the server refreshes the shared catalog. The current lists stay shown
 * meanwhile.
 */
export function refreshSelectedModelMetadata(
  ctx: ModelRefreshContext,
  railId: string = AI_CHAT_MODEL_PICKER_FAVORITES_ID,
): Promise<void> {
  return runBoundaryEffect(refreshModelLists(ctx, railId));
}

function refreshModelLists(
  ctx: ModelRefreshContext,
  railId: string,
): Effect.Effect<void> {
  return Effect.suspend(() => {
    if (!AI_CHAT_USES_PROVIDER_NATIVE_MODEL_SELECTOR) {
      return readAvailableModels(ctx, {
        refresh: true,
        signal: ctx.fields.availableModelsRequest.start(),
      });
    }
    const refreshesAll = railId === AI_CHAT_MODEL_PICKER_FAVORITES_ID;
    if (refreshesAll || railId === "openrouter") {
      void loadAvailableModels(ctx, { refresh: true });
      if (!refreshesAll) return Effect.void;
    }
    if (ctx.getState().providerRuntimeModelsLoadState === "running") {
      return Effect.void;
    }
    return refreshProviderModels(
      ctx,
      refreshesAll ? true : (railId as AiRuntimeProvider),
    );
  });
}

function refreshProviderModels(
  ctx: ModelRefreshContext,
  refresh: true | AiRuntimeProvider,
): Effect.Effect<void> {
  return loadProviderRuntimeModels(ctx, undefined, {
    signal: ctx.fields.threadReads,
    refresh,
  }).pipe(
    // The picker shows the failure; this only reports it.
    Effect.catch((error) =>
      Effect.sync(() =>
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the refresh saves the models to the settings, so its failure is reported also when the page has closed.
        ctx.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "agent-chat-refresh-provider-models",
            errorClass: "yellow",
          },
        }),
      ),
    ),
  );
}

/**
 * Loads the catalog details of favourite and selected OpenRouter models,
 * and of the default model, which a connection without a chosen model
 * runs (the full catalog loads only when the picker opens).
 */
export function loadOpenRouterFavoriteModelDetails(
  ctx: Pick<
    AIChatOperationContext,
    "aiChatSettings" | "deps" | "getState" | "setState"
  >,
  signal: AbortSignal,
): Effect.Effect<void> {
  return Effect.suspend(() =>
    addCatalogModels(ctx, {
      modelIds: getMissingFavoriteModelIds(ctx),
      signal,
      onFailure: (error) =>
        ctx.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "agent-chat-load-openrouter-favorite-models",
            errorClass: "yellow",
          },
        }),
    }),
  );
}

function getMissingFavoriteModelIds(
  ctx: Pick<AIChatOperationContext, "aiChatSettings" | "getState">,
): string[] {
  const config = ctx.aiChatSettings().config;
  const loadedIds = new Set(
    ctx.getState().availableModels.map((model) => model.id),
  );
  return Array.from(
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
}

function addCatalogModels(
  ctx: Pick<AIChatOperationContext, "deps" | "getState" | "setState">,
  {
    modelIds,
    signal,
    onFailure,
  }: {
    modelIds: string[];
    signal: AbortSignal;
    onFailure?: (error: unknown) => void;
  },
): Effect.Effect<void> {
  if (modelIds.length === 0) return Effect.void;
  return fetchCatalogModels(ctx, { modelIds, signal }).pipe(
    Effect.match({
      onSuccess: (models) => {
        if (signal.aborted) return;
        mergeAvailableModels(ctx, models);
      },
      onFailure: (error) => {
        if (signal.aborted) return;
        ctx.setState({
          availableModelsLoadError: getErrorMessage(error),
        });
        onFailure?.(error);
      },
    }),
  );
}

function loadOpenRouterSelectedModelMetadata(
  ctx: Pick<
    AIChatOperationContext,
    | "aiChatSettings"
    | "defaultChatModel"
    | "deps"
    | "getState"
    | "openRouterSelectedModelIds"
    | "setState"
  >,
  additionalModelIds: string[],
  signal: AbortSignal,
): Effect.Effect<void> {
  if (ctx.getState().availableModelsLoadState === "running") {
    return Effect.void;
  }

  const availableModelsById = new Map(
    ctx.getState().availableModels.map((model) => [model.id, model]),
  );
  const modelIds = Array.from(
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
  return addCatalogModels(ctx, { modelIds, signal });
}

export async function requestUpgradeForModelSelection(
  ctx: AIChatOpenRouterModelsContext,
): Promise<void> {
  await ctx.deps.globalLogic.requestUpgradeFlow({
    source: "ai-model-selection",
  });
}
