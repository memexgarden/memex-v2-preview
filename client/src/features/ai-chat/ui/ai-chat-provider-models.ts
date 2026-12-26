import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { resolveCatalogModel } from "@app/common/features/core/utils/ai/ai-runtime-model-catalog";
import type {
  AIChatModelSpeed,
  AIChatSelectedModel,
  AIChatSelectedModelsMode,
  OpenRouterApiKeyStatus,
  OpenRouterModelSummary,
} from "@app/common/features/ai-chat/types";
import {
  SETTINGS_CONFIG,
  type AIChatModelSource,
} from "@app/common/features/users/types";
import type { AIThinkingLevel } from "@app/common/features/prompt-templates/storage/types";
import type {
  AiRuntimeModel,
  AiRuntimeProvider,
} from "@app/common/features/ai-runtime/types";
import {
  parseModelSelectionValue,
  persistsProviderRuntimeModels,
  PROVIDER_RUNTIME_LABELS,
  type ProviderRuntimeConnectionSummary,
} from "./model-selection";
import {
  AI_CHAT_USES_PROVIDER_NATIVE_MODEL_SELECTOR,
  getConnectedProviderRuntimeConnections,
  resolveConfiguredModelSource,
} from "../utils/ai-chat-model-source";
import {
  discoverConnectionModels,
  failWhenAborted,
  listConnectedProviderRuntimeConnections,
  reportModelDiscoveryError,
  resolveDefaultChatSelection,
  resolveProviderRuntimeConnection,
  type ModelDiscovery,
} from "./ai-chat-model-discovery";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { trackAccount, waitForPageLoad } from "./ai-chat-read-scope";
import {
  hasExplicitChatModelSelection,
  liveViewSource,
  selectedModelSource,
  selectedSpeed,
  unavailableChatModelMessage,
} from "./ai-chat-view-source";

export type AIChatProviderModelsContext = Pick<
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
>;

interface LoadProviderRuntimeModelsOptions {
  /** Stops the lookups. A started discovery still saves its models. */
  signal: AbortSignal;
  /**
   * True rediscovers models for all targeted accounts except OpenRouter.
   * A provider name limits discovery to that provider. OpenRouter uses
   * the local catalog, which the picker reloads separately.
   */
  refresh?: boolean | AiRuntimeProvider;
  cachedOnly?: boolean;
  skipSettingsSave?: boolean;
  connectionsFromSettings?: boolean;
}

export function loadProviderRuntimeModels(
  ctx: Pick<
    AIChatOperationContext,
    | "aiChatSettings"
    | "deps"
    | "getState"
    | "getViewSource"
    | "hasValidOpenRouterApiKey"
    | "loadOpenRouterFavoriteModelDetails"
    | "setState"
  >,
  connectionId: string | undefined,
  options: LoadProviderRuntimeModelsOptions,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const { signal } = options;
    const accountChanged = trackAccount(ctx);
    const sourceAtStart = ctx.getState().selectedModelSource;
    if (!options.cachedOnly) {
      ctx.setState({
        providerRuntimeModelsLoadState: "running",
        providerRuntimeModelsLoadError: null,
      });
    }
    const usesSettings =
      options.cachedOnly ||
      (options.connectionsFromSettings &&
        ctx.deps.globalLogic.plugins.settings.state
          .aiProviderConnectionsLoadState === "success");
    const connected = usesSettings
      ? getConnectedProviderRuntimeConnections(liveViewSource(ctx))
      : yield* listConnectedProviderRuntimeConnections(ctx, signal).pipe(
          Effect.catch((error) => {
            if (signal.aborted) return Effect.succeed([]);
            ctx.setState({
              providerRuntimeModelsLoadState: "error",
              providerRuntimeModelsLoadError:
                error instanceof Error ? error.message : String(error),
            });
            return Effect.fail(error);
          }),
        );
    if (signal.aborted) return;
    const activeConnectionId =
      connectionId ??
      (ctx.getState().threadRuntime === "provider"
        ? ctx.getState().providerRuntimeConnectionId
        : undefined);
    const activeConnection = connected.find(
      (connection) => connection.id === activeConnectionId,
    );
    const targetConnections = activeConnection ? [activeConnection] : connected;
    if (
      targetConnections.some(
        (connection) => connection.provider === "openrouter",
      )
    ) {
      yield* ctx.loadOpenRouterFavoriteModelDetails(signal);
      if (signal.aborted) return;
    }

    ctx.setState({
      providerRuntimeModelsLoadState: "running",
      providerRuntimeModelsLoadError: null,
      providerRuntimeConnections: targetConnections,
      providerRuntimeConnectionState:
        targetConnections.length > 0 || ctx.hasValidOpenRouterApiKey()
          ? "configured"
          : "unconfigured",
    });

    yield* discoverAndSaveModels(ctx, {
      connectionId,
      targetConnections,
      options,
      accountChanged,
      sourceAtStart,
    });
  });
}

/**
 * Reads the model list of each account and saves the lists to the settings.
 * The save serves the next open of the chat, so the work and its error reports
 * also finish after the chat closes. They stop when the account changes.
 */
function discoverAndSaveModels(
  ctx: Pick<
    AIChatOperationContext,
    "aiChatSettings" | "deps" | "getState" | "getViewSource" | "setState"
  >,
  {
    connectionId,
    targetConnections,
    options,
    accountChanged,
    sourceAtStart,
  }: {
    connectionId: string | undefined;
    targetConnections: ProviderRuntimeConnectionSummary[];
    options: LoadProviderRuntimeModelsOptions;
    accountChanged: () => boolean;
    sourceAtStart: AIChatModelSource | null | undefined;
  },
): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const configuredAtStart = ctx.aiChatSettings().config.providerRuntime;
      const discoveryByConnectionId: Record<string, ModelDiscovery> = {};
      const errors: string[] = [];
      let modelsChanged = false;

      for (const connection of targetConnections) {
        if (accountChanged()) return;
        const stored = configuredAtStart.connections[connection.id];
        const isOpenRouter = connection.provider === "openrouter";
        if (
          options.cachedOnly &&
          !isOpenRouter &&
          !stored?.availableModels.length
        )
          continue;
        const discovery = yield* discoverConnectionModels(ctx, {
          connection,
          stored,
          refresh:
            options.refresh === true || options.refresh === connection.provider,
        }).pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              errors.push(
                `${PROVIDER_RUNTIME_LABELS[connection.provider]}: ${
                  error instanceof Error ? error.message : String(error)
                }`,
              );
              reportModelDiscoveryError(ctx, error, Boolean(options.refresh));
              return null;
            }),
          ),
        );
        if (!discovery) continue;
        modelsChanged ||=
          persistsProviderRuntimeModels(connection.provider) && discovery.isNew;
        discoveryByConnectionId[connection.id] = discovery;
      }

      if (accountChanged()) return;
      // Model discovery can overlap with a picker selection. Merge against
      // the latest settings and optimistic state so an older request cannot
      // restore the model that was selected before the request started.
      const configured = ctx.aiChatSettings().config.providerRuntime;
      const configuredModelChoice = parseModelSelectionValue(
        ctx.aiChatSettings().config.selectedModelId ?? "",
      );
      const nextConnections = { ...configured.connections };
      const modelsByConnectionId: Record<string, AiRuntimeModel[]> = {};
      for (const connection of targetConnections) {
        const discovery = discoveryByConnectionId[connection.id];
        if (!discovery) continue;

        const { models, modelsUpdatedAt } = discovery;
        // OpenRouter models are read from the shared catalog on demand,
        // not kept per connection.
        if (connection.provider !== "openrouter")
          modelsByConnectionId[connection.id] = models;
        const stored = configured.connections[connection.id];
        const optimisticModelId =
          ctx.getState().providerRuntimeConnectionId === connection.id
            ? ctx.getState().providerRuntimeModelId
            : undefined;
        const configuredChoiceModelId =
          configuredModelChoice?.source.type === "provider_runtime" &&
          (configuredModelChoice.source.provider === connection.provider ||
            configuredModelChoice.source.connectionId === connection.id)
            ? configuredModelChoice.modelId
            : undefined;
        const selectedModel =
          resolveCatalogModel(models, optimisticModelId) ??
          resolveCatalogModel(models, configuredChoiceModelId) ??
          resolveCatalogModel(models, stored?.selectedModelId) ??
          models.find((model) => model.isDefault) ??
          models[0];
        modelsChanged ||= stored?.selectedModelId !== selectedModel.id;
        nextConnections[connection.id] = {
          provider: connection.provider,
          selectedModelId: selectedModel.id,
          availableModels: persistsProviderRuntimeModels(connection.provider)
            ? models
            : [],
          modelsUpdatedAt,
        };
      }

      const selectedSource = resolveConfiguredModelSource(
        targetConnections,
        liveViewSource(ctx),
      );
      const preferredConnectionId =
        connectionId ??
        (selectedSource?.type === "provider_runtime"
          ? selectedSource.connectionId
          : undefined) ??
        configured.connectionId;
      const selectedConnectionId =
        targetConnections.find(
          (candidate) => candidate.id === preferredConnectionId,
        )?.id ?? targetConnections[0]?.id;
      const selectedModels = selectedConnectionId
        ? (discoveryByConnectionId[selectedConnectionId]?.models ?? [])
        : [];
      const selectedModel = selectedModels.find(
        (model) =>
          model.id ===
          nextConnections[selectedConnectionId ?? ""]?.selectedModelId,
      );

      if (options.signal.aborted) {
        // Another thread is open. The lists belong to the accounts, so the
        // picker still gets them.
        ctx.setState({
          providerRuntimeModelsByConnectionId: {
            ...ctx.getState().providerRuntimeModelsByConnectionId,
            ...modelsByConnectionId,
          },
        });
      } else {
        ctx.setState({
          providerRuntimeModelsByConnectionId: modelsByConnectionId,
          providerRuntimeModelsLoadState:
            errors.length > 0 &&
            Object.keys(discoveryByConnectionId).length === 0
              ? "error"
              : "success",
          providerRuntimeModelsLoadError: errors[0] ?? null,
          // A model that the user chose during the discovery stays selected.
          ...(ctx.getState().selectedModelSource === sourceAtStart
            ? {
                providerRuntimeModels: selectedModels,
                providerRuntimeConnectionId: selectedConnectionId,
                providerRuntimeModelId: selectedModel?.id,
              }
            : {}),
        });
      }

      const nextProviderRuntime = {
        connectionId: selectedConnectionId ?? null,
        connections: nextConnections,
      };
      if (
        !options.cachedOnly &&
        !options.skipSettingsSave &&
        Object.keys(discoveryByConnectionId).length > 0 &&
        (modelsChanged ||
          nextProviderRuntime.connectionId !== configured.connectionId)
      ) {
        yield* updateAIChatConfig(ctx, {
          providerRuntime: nextProviderRuntime,
        });
      }
    }),
  );
}

export function resolveProviderRuntimeConnectionId(
  ctx: Pick<
    AIChatOperationContext,
    | "aiChatSettings"
    | "deps"
    | "fields"
    | "getState"
    | "getViewSource"
    | "hasValidOpenRouterApiKey"
    | "loadOpenRouterFavoriteModelDetails"
    | "setState"
  >,
): Effect.Effect<string, unknown> {
  return Effect.gen(function* () {
    const signal = ctx.fields.threadReads;
    const state = ctx.getState();
    if (
      state.providerRuntimeConnectionState === "configured" &&
      state.providerRuntimeConnectionId &&
      state.providerRuntimeModelId
    ) {
      return state.providerRuntimeConnectionId;
    }
    const connectionId = yield* resolveProviderRuntimeConnection(ctx, signal);
    const hasSelectedModel =
      ctx.getState().providerRuntimeConnectionId === connectionId &&
      Boolean(ctx.getState().providerRuntimeModelId);
    if (!hasSelectedModel) {
      // Sending must not write settings; the model picker owns that.
      yield* loadProviderRuntimeModels(ctx, connectionId, {
        signal,
        skipSettingsSave: true,
      });
      yield* failWhenAborted(signal);
    }
    ctx.setState({
      threadRuntime: "provider",
      providerRuntimeConnectionId: connectionId,
    });
    return connectionId;
  });
}

export function refreshProviderRuntimeConnection(
  ctx: AIChatProviderModelsContext,
  openRouterKeyStatus?: OpenRouterApiKeyStatus | null,
): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    if (openRouterKeyStatus) {
      ctx.setState({
        openRouterKeyOptimisticStatus: openRouterKeyStatus,
        selectedModelSource: { type: "openrouter" },
      });
    }
    return loadModelsForCurrentRuntimeEffect(ctx);
  });
}

interface LoadCurrentModelsOptions {
  cachedOnly?: boolean;
  connectionsFromSettings?: boolean;
}

export function loadModelsForCurrentRuntime(
  ctx: AIChatProviderModelsContext,
  options?: LoadCurrentModelsOptions,
): Promise<void> {
  return runBoundaryEffect(loadModelsForCurrentRuntimeEffect(ctx, options));
}

export function loadModelsForCurrentRuntimeEffect(
  ctx: AIChatProviderModelsContext,
  options: LoadCurrentModelsOptions = {},
): Effect.Effect<void, unknown> {
  if (AI_CHAT_USES_PROVIDER_NATIVE_MODEL_SELECTOR) {
    // The selector displays the discovery error; sending remains blocked.
    return loadProviderNativeModels(ctx, options).pipe(
      Effect.catch(() => Effect.void),
    );
  }

  return Effect.gen(function* () {
    ctx.setState({
      availableModels: [],
      availableModelsLoadState: "pristine",
      availableModelsLoadError: null,
    });
    const metadata = ctx.loadSelectedModelMetadata();
    if (options.cachedOnly) return;
    yield* Effect.tryPromise({ try: () => metadata, catch: (error) => error });
  });
}

function loadProviderNativeModels(
  ctx: AIChatProviderModelsContext,
  options: LoadCurrentModelsOptions,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const logicSignal = ctx.getSignal();
    const signal = ctx.fields.threadReads;
    // The settings refresh that onInitialize started brings the
    // live provider connections; waiting for it here replaces a
    // second provider/connections request.
    const { settings } = ctx.deps.globalLogic.plugins;
    const settingsConnections = options.connectionsFromSettings
      ? waitForPageLoad(ctx, signal).pipe(
          Effect.andThen(() =>
            logicSignal.aborted || signal.aborted
              ? Effect.void
              : Effect.tryPromise({
                  try: () => settings.refreshDeferredSettings(),
                  catch: (error) => error,
                }),
          ),
        )
      : Effect.void;
    if (
      ctx.getState().threadRuntime == null &&
      !hasExplicitChatModelSelection(ctx)
    ) {
      // The default belongs to the account, so it also arrives when
      // another thread opens.
      const defaultRead =
        !options.cachedOnly || ctx.getState().defaultChatSelection === undefined
          ? ctx.fields.defaultSelectionRequest.start()
          : undefined;
      yield* Effect.all(
        [
          defaultRead
            ? resolveDefaultChatSelection(ctx, defaultRead)
            : Effect.void,
          settingsConnections,
        ],
        { concurrency: "unbounded" },
      );
      if (signal.aborted || defaultRead?.aborted) return;
      const defaultSelection = ctx.getState().defaultChatSelection;
      if (
        defaultSelection &&
        ctx.getState().threadRuntime == null &&
        !hasExplicitChatModelSelection(ctx)
      ) {
        // Seeds the model discovery below so the picker and
        // the send path both use the runtime's selection.
        ctx.setState({
          providerRuntimeConnectionId: defaultSelection.connectionId,
          providerRuntimeModelId: defaultSelection.modelId ?? undefined,
        });
      }
    } else {
      yield* settingsConnections;
    }
    if (signal.aborted) return;
    // The read uses the thread signal. Once discovery starts, its lists
    // and the selected source must both reach settings before interruption.
    yield* Effect.uninterruptible(
      loadProviderRuntimeModels(
        ctx,
        ctx.getState().threadRuntime === "provider"
          ? ctx.getState().providerRuntimeConnectionId
          : undefined,
        { ...options, signal },
      ).pipe(
        Effect.andThen(() =>
          signal.aborted && !ctx.getSignal().aborted
            ? Effect.void
            : saveResolvedModelSource(ctx, options),
        ),
      ),
    );
  });
}

function saveResolvedModelSource(
  ctx: AIChatProviderModelsContext,
  options: LoadCurrentModelsOptions,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const selectedSource = resolveConfiguredModelSource(
      undefined,
      liveViewSource(ctx),
    );
    ctx.setState({
      providerRuntimeConnectionState: selectedSource
        ? "configured"
        : "unconfigured",
      ...(!selectedSource && ctx.getState().threadRuntime == null
        ? {
            providerRuntimeModelsLoadError:
              ctx.getState().providerRuntimeModelsLoadError ??
              unavailableChatModelMessage(ctx),
          }
        : {}),
    });
    const configuredSource = ctx.aiChatSettings().config.selectedModelSource;
    if (
      !options.cachedOnly &&
      selectedSource &&
      ctx.getState().threadRuntime == null &&
      (configuredSource?.type !== selectedSource.type ||
        (selectedSource.type === "provider_runtime" &&
          configuredSource?.type === "provider_runtime" &&
          configuredSource.connectionId !== selectedSource.connectionId))
    ) {
      yield* updateAIChatConfig(ctx, { selectedModelSource: selectedSource });
    }
  });
}

/**
 * Saves only the changed values. The settings merge them when the save starts,
 * so a save that waited does not restore older values.
 */
export function updateAIChatConfig(
  ctx: Pick<AIChatOperationContext, "deps">,
  config: Partial<{
    openRouterApiKey: string;
    selectedModels: AIChatSelectedModel[];
    selectedModelsMode: AIChatSelectedModelsMode;
    selectedModelDetails: OpenRouterModelSummary[];
    selectedModelId: string | null;
    selectedModelSource: AIChatModelSource | null;
    selectedThinkingLevel: AIThinkingLevel | null;
    selectedSpeed: AIChatModelSpeed | null;
    includeWebResults: boolean;
    favoriteModelIds: string[];
    providerRuntime: typeof SETTINGS_CONFIG.aiChat.config.providerRuntime;
    default_models: typeof SETTINGS_CONFIG.aiChat.config.default_models;
    default_thinking_levels: typeof SETTINGS_CONFIG.aiChat.config.default_thinking_levels;
  }>,
): Effect.Effect<void, unknown> {
  return Effect.tryPromise({
    try: () =>
      ctx.deps.globalLogic.plugins.settings.updateSettingConfig(
        SETTINGS_CONFIG.aiChat.id,
        config,
      ),
    catch: (error) => error,
  });
}
