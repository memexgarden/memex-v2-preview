import { Effect } from "effect";
import type { AiRuntimeModel } from "@app/common/features/ai-runtime/types";
import type { SETTINGS_CONFIG } from "@app/common/features/users/types";
import { getProviderRuntimeConnectionModels } from "../utils/ai-chat-model-source";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { liveViewSource } from "./ai-chat-view-source";
import type { ProviderRuntimeConnectionSummary } from "./model-selection";

type StoredProviderConnection =
  (typeof SETTINGS_CONFIG.aiChat.config.providerRuntime.connections)[string];

export interface ModelDiscovery {
  models: AiRuntimeModel[];
  modelsUpdatedAt: number;
  isNew: boolean;
}

export async function listConnectedProviderRuntimeConnections(
  ctx: Pick<AIChatOperationContext, "deps">,
  signal: AbortSignal,
): Promise<ProviderRuntimeConnectionSummary[]> {
  const connections = await ctx.deps.bgModules.aiExecutions.listConnections({
    signal,
    timeoutMs: undefined,
  });
  return connections
    .filter((connection) => connection.status === "connected")
    .map(({ id, provider, authMode, status }) => ({
      id,
      provider,
      authMode,
      status,
    }));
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
