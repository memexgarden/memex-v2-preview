import { Effect } from "effect";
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
  listConnectedProviderRuntimeConnections,
  reportModelDiscoveryError,
  type ModelDiscovery,
} from "./ai-chat-model-discovery";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { trackAccount } from "./ai-chat-read-scope";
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

async function resolveProviderRuntimeConnection(
  ctx: Pick<
    AIChatOperationContext,
    "aiChatSettings" | "deps" | "getState" | "setState"
  >,
  signal: AbortSignal,
): Promise<string> {
  const modelId = ctx.aiChatSettings().config.selectedModelId;
  const modelChoice = parseModelSelectionValue(modelId ?? "");
  try {
    const selection =
      await ctx.deps.bgModules.aiExecutions.resolveTaskSelection(
        "chat",
        {
          modelId:
            modelChoice?.source.type === "provider_runtime"
              ? (modelId ?? undefined)
              : undefined,
          connectionId:
            ctx.getState().threadRuntime === "provider"
              ? ctx.getState().providerRuntimeConnectionId
              : undefined,
        },
        { signal },
      );
    signal.throwIfAborted();
    ctx.setState({ providerRuntimeConnectionState: "configured" });
    return selection.connection.id;
  } catch (error) {
    if (!signal.aborted) {
      ctx.setState({ providerRuntimeConnectionState: "unconfigured" });
    }
    throw error;
  }
}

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

export async function loadProviderRuntimeModels(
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
): Promise<void> {
  const { signal } = options;
  const accountChanged = trackAccount(ctx);
  const sourceAtStart = ctx.getState().selectedModelSource;
  if (!options.cachedOnly) {
    ctx.setState({
      providerRuntimeModelsLoadState: "running",
      providerRuntimeModelsLoadError: null,
    });
  }
  let connected: ProviderRuntimeConnectionSummary[];
  try {
    connected =
      options.cachedOnly ||
      (options.connectionsFromSettings &&
        ctx.deps.globalLogic.plugins.settings.state
          .aiProviderConnectionsLoadState === "success")
        ? getConnectedProviderRuntimeConnections(liveViewSource(ctx))
        : await listConnectedProviderRuntimeConnections(ctx, signal);
  } catch (error) {
    if (signal.aborted) return;
    ctx.setState({
      providerRuntimeModelsLoadState: "error",
      providerRuntimeModelsLoadError:
        error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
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
    targetConnections.some((connection) => connection.provider === "openrouter")
  ) {
    await ctx.loadOpenRouterFavoriteModelDetails(signal);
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

  await Effect.runPromise(
    discoverAndSaveModels(ctx, {
      connectionId,
      targetConnections,
      options,
      accountChanged,
      sourceAtStart,
    }),
  );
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
        yield* Effect.tryPromise({
          try: () =>
            updateAIChatConfig(ctx, { providerRuntime: nextProviderRuntime }),
          catch: (error) => error,
        });
      }
    }),
  );
}

export async function resolveProviderRuntimeConnectionId(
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
): Promise<string> {
  const signal = ctx.fields.threadReads;
  const state = ctx.getState();
  if (
    state.providerRuntimeConnectionState === "configured" &&
    state.providerRuntimeConnectionId &&
    state.providerRuntimeModelId
  ) {
    return state.providerRuntimeConnectionId;
  }
  const connectionId = await resolveProviderRuntimeConnection(ctx, signal);
  const hasSelectedModel =
    ctx.getState().providerRuntimeConnectionId === connectionId &&
    Boolean(ctx.getState().providerRuntimeModelId);
  if (!hasSelectedModel) {
    // Sending must not write settings; the model picker owns that.
    await loadProviderRuntimeModels(ctx, connectionId, {
      signal,
      skipSettingsSave: true,
    });
    signal.throwIfAborted();
  }
  ctx.setState({
    threadRuntime: "provider",
    providerRuntimeConnectionId: connectionId,
  });
  return connectionId;
}

export async function refreshProviderRuntimeConnection(
  ctx: AIChatProviderModelsContext,
  openRouterKeyStatus?: OpenRouterApiKeyStatus | null,
): Promise<void> {
  if (openRouterKeyStatus) {
    ctx.setState({
      openRouterKeyOptimisticStatus: openRouterKeyStatus,
      selectedModelSource: { type: "openrouter" },
    });
  }
  await loadModelsForCurrentRuntime(ctx);
}

async function resolveDefaultChatSelection(
  ctx: Pick<AIChatOperationContext, "deps" | "setState">,
  signal: AbortSignal,
): Promise<void> {
  try {
    const selection =
      await ctx.deps.bgModules.aiExecutions.resolveTaskSelection(
        "chat",
        undefined,
        { signal },
      );
    if (signal.aborted) return;
    ctx.setState({
      defaultChatSelection: {
        connectionId: selection.connection.id,
        modelId: selection.modelId,
      },
      defaultChatSelectionError: null,
    });
  } catch (error) {
    if (signal.aborted) return;
    ctx.setState({
      defaultChatSelection: null,
      defaultChatSelectionError:
        error instanceof Error ? error.message : String(error),
    });
  }
}

export async function loadModelsForCurrentRuntime(
  ctx: AIChatProviderModelsContext,
  options: {
    cachedOnly?: boolean;
    connectionsFromSettings?: boolean;
  } = {},
): Promise<void> {
  const signal = ctx.fields.threadReads;
  if (AI_CHAT_USES_PROVIDER_NATIVE_MODEL_SELECTOR) {
    try {
      // The settings refresh that onInitialize started brings the
      // live provider connections; waiting for it here replaces a
      // second provider/connections request.
      const settingsConnections = options.connectionsFromSettings
        ? ctx.deps.globalLogic.plugins.settings.refreshDeferredSettings()
        : undefined;
      if (
        ctx.getState().threadRuntime == null &&
        !hasExplicitChatModelSelection(ctx)
      ) {
        // The default belongs to the account, so it also arrives when
        // another thread opens.
        const defaultRead =
          !options.cachedOnly ||
          ctx.getState().defaultChatSelection === undefined
            ? ctx.fields.defaultSelectionRequest.start()
            : undefined;
        await Promise.all([
          defaultRead && resolveDefaultChatSelection(ctx, defaultRead),
          settingsConnections,
        ]);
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
      }
      await settingsConnections;
      if (signal.aborted) return;
      await loadProviderRuntimeModels(
        ctx,
        ctx.getState().threadRuntime === "provider"
          ? ctx.getState().providerRuntimeConnectionId
          : undefined,
        { ...options, signal },
      );
      // A closed chat still saves the source for the accounts that it read.
      if (signal.aborted && !ctx.getSignal().aborted) return;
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
        await updateAIChatConfig(ctx, {
          selectedModelSource: selectedSource,
        });
      }
    } catch {
      // The selector displays the discovery error; sending remains blocked.
    }
    return;
  }

  ctx.setState({
    availableModels: [],
    availableModelsLoadState: "pristine",
    availableModelsLoadError: null,
  });
  const metadata = ctx.loadSelectedModelMetadata();
  if (!options.cachedOnly) await metadata;
}

export async function updateAIChatConfig(
  ctx: Pick<AIChatOperationContext, "aiChatSettings" | "deps">,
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
): Promise<void> {
  const nextConfig = {
    ...ctx.aiChatSettings().config,
    ...config,
  };

  await ctx.deps.globalLogic.plugins.settings.updateSettingConfig(
    SETTINGS_CONFIG.aiChat.id,
    nextConfig,
  );
}
