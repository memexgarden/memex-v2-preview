import { Effect } from "effect";
import type { AiRuntimeModel } from "@app/common/features/ai-runtime/types";
import type { SETTINGS_CONFIG } from "@app/common/features/users/types";
import { getProviderRuntimeConnectionModels } from "../utils/ai-chat-model-source";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { liveViewSource } from "./ai-chat-view-source";
import {
  parseModelSelectionValue,
  type ProviderRuntimeConnectionSummary,
} from "./model-selection";

type StoredProviderConnection =
  (typeof SETTINGS_CONFIG.aiChat.config.providerRuntime.connections)[string];

export interface ModelDiscovery {
  models: AiRuntimeModel[];
  modelsUpdatedAt: number;
  isNew: boolean;
}

export function listConnectedProviderRuntimeConnections(
  ctx: Pick<AIChatOperationContext, "deps">,
  signal: AbortSignal,
): Effect.Effect<ProviderRuntimeConnectionSummary[], unknown> {
  return Effect.tryPromise({
    try: () =>
      ctx.deps.bgModules.aiExecutions.listConnections({
        signal,
        timeoutMs: undefined,
      }),
    catch: (error) => error,
  }).pipe(
    Effect.map((connections) =>
      connections
        .filter((connection) => connection.status === "connected")
        .map(({ id, provider, authMode, status }) => ({
          id,
          provider,
          authMode,
          status,
        })),
    ),
  );
}

export function failWhenAborted(
  signal: AbortSignal,
): Effect.Effect<void, unknown> {
  return Effect.try({
    try: () => signal.throwIfAborted(),
    catch: (error) => error,
  });
}

/** Gives the id of the account that the server selects for the chat. */
export function resolveProviderRuntimeConnection(
  ctx: Pick<
    AIChatOperationContext,
    "aiChatSettings" | "deps" | "getState" | "setState"
  >,
  signal: AbortSignal,
): Effect.Effect<string, unknown> {
  return Effect.gen(function* () {
    const modelId = ctx.aiChatSettings().config.selectedModelId;
    const modelChoice = parseModelSelectionValue(modelId ?? "");
    const selection = yield* Effect.tryPromise({
      try: () =>
        ctx.deps.bgModules.aiExecutions.resolveTaskSelection(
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
        ),
      catch: (error) => error,
    });
    yield* failWhenAborted(signal);
    ctx.setState({ providerRuntimeConnectionState: "configured" });
    return selection.connection.id;
  }).pipe(
    Effect.tapError(() =>
      Effect.sync(() => {
        if (signal.aborted) return;
        ctx.setState({ providerRuntimeConnectionState: "unconfigured" });
      }),
    ),
  );
}

/** Reads the model that a chat without a chosen model uses. */
export function resolveDefaultChatSelection(
  ctx: Pick<AIChatOperationContext, "deps" | "setState">,
  signal: AbortSignal,
): Effect.Effect<void> {
  return Effect.tryPromise({
    try: () =>
      ctx.deps.bgModules.aiExecutions.resolveTaskSelection("chat", undefined, {
        signal,
      }),
    catch: (error) => error,
  }).pipe(
    Effect.match({
      onSuccess: (selection) => {
        if (signal.aborted) return;
        ctx.setState({
          defaultChatSelection: {
            connectionId: selection.connection.id,
            modelId: selection.modelId,
          },
          defaultChatSelectionError: null,
        });
      },
      onFailure: (error) => {
        if (signal.aborted) return;
        ctx.setState({
          defaultChatSelection: null,
          defaultChatSelectionError:
            error instanceof Error ? error.message : String(error),
        });
      },
    }),
  );
}

/**
 * Each account keeps its own model list: the cached one, the server's list on
 * first use, a rediscovered one on Refresh. Gives null for OpenRouter until
 * the picker has loaded its catalog.
 */
export function discoverConnectionModels(
  ctx: Pick<AIChatOperationContext, "deps" | "getState" | "getViewSource">,
  {
    connection,
    stored,
    refresh,
  }: {
    connection: ProviderRuntimeConnectionSummary;
    stored: StoredProviderConnection | undefined;
    refresh: boolean;
  },
): Effect.Effect<ModelDiscovery | null, unknown> {
  return Effect.gen(function* () {
    const models =
      connection.provider === "openrouter"
        ? getProviderRuntimeConnectionModels(connection, liveViewSource(ctx))
        : !refresh && stored?.availableModels.length
          ? stored.availableModels
          : yield* Effect.tryPromise({
              try: () =>
                refresh
                  ? ctx.deps.bgModules.aiExecutions.refreshConnectionModels(
                      connection.id,
                    )
                  : ctx.deps.bgModules.aiExecutions.listConnectionModels(
                      connection.id,
                    ),
              catch: (error) => error,
            });
    if (models.length === 0) {
      return connection.provider === "openrouter"
        ? null
        : yield* Effect.fail(new Error("No available chat models"));
    }
    const storedAt =
      models === stored?.availableModels ? stored.modelsUpdatedAt : null;
    return {
      models: yield* Effect.try({
        try: () =>
          [...models].sort((left, right) =>
            left.name.localeCompare(right.name),
          ),
        catch: (error) => error,
      }),
      modelsUpdatedAt: storedAt || Date.now(),
      isNew: !storedAt,
    };
  });
}

export function reportModelDiscoveryError(
  ctx: Pick<AIChatOperationContext, "deps">,
  error: unknown,
  isRefresh: boolean,
): void {
  ctx.deps.bgModules.errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options: {
      context: isRefresh
        ? "agent-chat-refresh-provider-models"
        : "agent-chat-load-provider-models",
      errorClass: "yellow",
    },
  });
}
