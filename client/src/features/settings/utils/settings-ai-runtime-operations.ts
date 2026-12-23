import { Effect, Result } from "effect";
import type { SettingsOperationContext } from "./settings-operation-context";
import type {
  AiRuntimeConnection,
  AiRuntimeModel,
  AiRuntimeProvider,
} from "@app/common/features/ai-runtime/types";
import type { AiRuntimeTaskKind } from "@app/common/features/ai-runtime/services/types";
import { parseProviderRuntimeModelSelectionValue } from "@app/common/features/ai-runtime/types";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import {
  getCurrentRouteSettings,
  updateSettingConfig,
  loadSettingsForSettingsRoute,
  showSavedMessage,
} from "./settings-route-operations";

export async function refreshAiRuntimeSettings(
  ctx: Pick<SettingsOperationContext, "deps" | "setState" | "runSettingsTask">,
): Promise<void> {
  let taskFailure:
    | {
        error: unknown;
      }
    | undefined;
  await ctx
    .runSettingsTask("aiRuntime", async () => {
      try {
        ctx.setState({
          aiRuntimeError: null,
        });
        try {
          const taskKinds: AiRuntimeTaskKind[] = [
            "chat",
            "auto_tagging",
            "content_summary",
          ];
          const preferences = await Promise.all(
            taskKinds.map((taskKind) =>
              ctx.deps.bgModules.aiExecutions.getTaskPreference(taskKind),
            ),
          );
          ctx.setState({
            aiRuntimePreferences: Object.fromEntries(
              taskKinds.map((taskKind, index) => [
                taskKind,
                preferences[index] ?? null,
              ]),
            ),
          });
        } catch (error) {
          ctx.setState({
            aiRuntimeError:
              error instanceof Error ? error.message : String(error),
          });
          throw error;
        }
      } catch (error) {
        taskFailure = {
          error,
        };
        throw error;
      }
    })
    .then(() => {
      if (taskFailure) throw taskFailure.error;
    });
}

type ModelRefreshContext = Pick<
  SettingsOperationContext,
  "deps" | "getSignal" | "getState" | "setState" | "runSettingsEffect"
>;

interface RefreshedModels {
  connection: AiRuntimeConnection;
  models: AiRuntimeModel[];
}

const toError = (error: unknown) => error;

const modelRefreshFailure = (error: unknown) => ({
  type: "captureError" as const,
  error,
  options: {
    context: "settings-ai-runtime-models-refresh-failed",
    errorClass: "yellow" as const,
  },
});

/** Closing the page stops the reads. A started save of the lists finishes. */
export function refreshAiRuntimeModels(
  ctx: ModelRefreshContext,
  options: {
    onlyMissing?: boolean;
  } = {},
): Promise<void> {
  const signal = ctx.getSignal();
  return ctx.runSettingsEffect("aiRuntime", () =>
    Effect.gen(function* () {
      ctx.setState({ aiRuntimeError: null });
      const results = yield* readConnectionModels(ctx, options);
      const refreshed = results.flatMap((result) =>
        Result.isSuccess(result) ? [result.success] : [],
      );
      const [failed] = results.flatMap((result) =>
        Result.isFailure(result) ? [result.failure] : [],
      );
      if (refreshed.length > 0) {
        yield* Effect.tryPromise({
          try: () =>
            ctx.runSettingsEffect("settingsMutation", () =>
              saveRefreshedModels(ctx, refreshed),
            ),
          catch: toError,
        });
      }
      if (failed !== undefined) {
        const error = new Error(
          failed instanceof Error ? failed.message : String(failed),
        );
        ctx.setState({ aiRuntimeError: error.message });
        if (refreshed.length === 0) yield* Effect.fail(error);
      }
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          ctx.setState({
            aiRuntimeError:
              error instanceof Error ? error.message : String(error),
          });
          ctx.deps.bgModules.errorHandling.events.emitDetached(
            modelRefreshFailure(error),
          );
        }),
      ),
    ),
  );
}

/** One result for each connection, so one failure keeps the other lists. */
function readConnectionModels(
  ctx: ModelRefreshContext,
  { onlyMissing }: { onlyMissing?: boolean },
) {
  const { aiExecutions } = ctx.deps.bgModules;
  return Effect.gen(function* () {
    const connections = yield* Effect.tryPromise({
      try: () => aiExecutions.listConnections(),
      catch: toError,
    });
    const connectionsToRefresh = yield* Effect.try({
      try: () => {
        const cached =
          getCurrentRouteSettings(ctx).aiChat.config.providerRuntime
            .connections;
        return connections.filter(
          ({ id, provider, status }) =>
            status === "connected" &&
            provider !== "openrouter" &&
            (!onlyMissing || (cached[id]?.availableModels.length ?? 0) === 0),
        );
      },
      catch: toError,
    });
    return yield* Effect.forEach(
      connectionsToRefresh,
      (connection) =>
        Effect.tryPromise({
          // Missing lists load the server's cached list;
          // the Refresh button rediscovers them.
          try: () =>
            onlyMissing
              ? aiExecutions.listConnectionModels(connection.id)
              : aiExecutions.refreshConnectionModels(connection.id),
          catch: toError,
        }).pipe(
          Effect.flatMap((models) =>
            Effect.try({
              try: (): RefreshedModels => ({
                connection,
                models: models.toSorted((left, right) =>
                  left.name.localeCompare(right.name),
                ),
              }),
              catch: toError,
            }),
          ),
          Effect.result,
        ),
      { concurrency: "unbounded" },
    );
  });
}

function saveRefreshedModels(
  ctx: ModelRefreshContext,
  refreshed: RefreshedModels[],
) {
  const signal = ctx.getSignal();
  return Effect.gen(function* () {
    const activeConnections = yield* Effect.tryPromise({
      try: () => ctx.deps.bgModules.aiExecutions.listConnections(),
      catch: toError,
    });
    const providerRuntime = yield* Effect.try({
      try: () => withRefreshedModels(ctx, refreshed, activeConnections),
      catch: toError,
    });
    if (!providerRuntime) return;
    yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const saved = yield* Effect.result(
          Effect.tryPromise({
            try: () =>
              updateSettingConfig(ctx, SETTINGS_CONFIG.aiChat.id, {
                providerRuntime,
              }),
            catch: toError,
          }),
        );
        if (Result.isSuccess(saved)) return;
        // The caller reports a failure while the page is open.
        if (signal.aborted) {
          yield* Effect.tryPromise({
            try: () =>
              ctx.deps.bgModules.errorHandling.events.emit(
                modelRefreshFailure(saved.failure),
              ),
            catch: toError,
          });
        }
        yield* Effect.fail(saved.failure);
      }),
    );
  });
}

/** The settings with the new lists, or `undefined` when each connection changed. */
function withRefreshedModels(
  ctx: ModelRefreshContext,
  refreshed: RefreshedModels[],
  activeConnections: AiRuntimeConnection[],
) {
  const { providerRuntime } = getCurrentRouteSettings(ctx).aiChat.config;
  const connections = { ...providerRuntime.connections };
  const modelsUpdatedAt = Date.now();
  let changed = false;
  for (const { connection, models } of refreshed) {
    const active = activeConnections.find((item) => item.id === connection.id);
    if (
      active?.status !== "connected" ||
      active.provider !== connection.provider ||
      active.authMode !== connection.authMode ||
      active.credential?.id !== connection.credential?.id
    ) {
      continue;
    }
    connections[connection.id] = {
      provider: connection.provider,
      selectedModelId: connections[connection.id]?.selectedModelId ?? null,
      availableModels: models,
      modelsUpdatedAt,
    };
    changed = true;
  }
  return changed ? { ...providerRuntime, connections } : undefined;
}

export function openAiProviderConnection(
  ctx: Pick<SettingsOperationContext, "setState">,
  defaultProvider?: AiRuntimeProvider,
  mode: "connection-required" | "connection-failed" = "connection-required",
): void {
  ctx.setState({
    aiProviderConnectionDialog: {
      defaultProvider,
      mode,
    },
  });
}

export function closeAiProviderConnection(
  ctx: Pick<SettingsOperationContext, "setState">,
): void {
  ctx.setState({
    aiProviderConnectionDialog: null,
  });
}

export async function onAiProviderConnected(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
    | "runSettingsEffect"
  >,
): Promise<void> {
  return ctx.runSettingsTask("aiProviderConnected", async () => {
    await ctx.deps.bgModules.settings.refreshSettings({
      afterPending: true,
    });
    await loadSettingsForSettingsRoute(ctx);
    await refreshAiRuntimeSettings(ctx);
    await refreshAiRuntimeModels(ctx, {
      onlyMissing: true,
    }).catch(() => undefined);
    closeAiProviderConnection(ctx);
  });
}

export async function removeAiRuntimeConnection(
  ctx: Pick<SettingsOperationContext, "deps" | "setState" | "runSettingsTask">,
  connectionId: string,
): Promise<void> {
  return ctx.runSettingsTask("removeAiRuntimeConnection", async () => {
    await ctx.deps.bgModules.aiExecutions.deleteConnection(connectionId);
    await refreshAiRuntimeSettings(ctx);
  });
}

export async function validateAiRuntimeConnection(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
    | "runSettingsEffect"
  >,
  connectionId: string,
): Promise<void> {
  if (ctx.getState().aiRuntimeValidatingConnections[connectionId]) return;
  const connection =
    ctx.deps.globalLogic.plugins.settings.state.settings?.aiChat.config.aiProviderConnections.find(
      (entry) => entry.id === connectionId,
    );
  ctx.setState({
    aiRuntimeError: null,
    aiRuntimeValidatingConnections: {
      ...ctx.getState().aiRuntimeValidatingConnections,
      [connectionId]: true,
    },
  });
  try {
    if (
      connection?.authMode === "subscription" &&
      connection.status === "reauthentication_required" &&
      connection.provider !== "openrouter"
    ) {
      openAiProviderConnection(ctx, connection.provider, "connection-failed");
      return;
    }
    try {
      await ctx.deps.bgModules.aiExecutions.validateConnection(connectionId);
    } finally {
      await refreshAiRuntimeSettings(ctx);
    }
    await refreshAiRuntimeModels(ctx, {
      onlyMissing: true,
    }).catch(() => undefined);
  } catch (error) {
    ctx.setState({
      aiRuntimeError: error instanceof Error ? error.message : String(error),
    });
  } finally {
    ctx.setState({
      aiRuntimeValidatingConnections: {
        ...ctx.getState().aiRuntimeValidatingConnections,
        [connectionId]: false,
      },
    });
  }
}

export async function updateAiRuntimeTaskPreference(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "getState" | "setState" | "runSettingsTask"
  >,
  params: {
    taskKind: AiRuntimeTaskKind;
    connectionId: string | null;
    modelId: string | null;
  },
): Promise<void> {
  return ctx.runSettingsTask("updateAiRuntimeTaskPreference", async () => {
    const currentPreference =
      ctx.getState().aiRuntimePreferences[params.taskKind];
    const preference =
      await ctx.deps.bgModules.aiExecutions.updateTaskPreference(
        params.taskKind,
        {
          connectionId: params.connectionId,
          modelId: params.modelId,
          betaEnabled: currentPreference?.betaEnabled ?? true,
        },
      );
    ctx.setState({
      aiRuntimePreferences: {
        ...ctx.getState().aiRuntimePreferences,
        [params.taskKind]: preference,
      },
    });
  });
}

/** Selects a model when the value parses as a provider runtime model selection. */
export function selectAiRuntimeTaskModel(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "getState" | "setState" | "runSettingsTask"
  >,
  taskKind: AiRuntimeTaskKind,
  value: string | number | null,
): void {
  if (value === null) {
    return;
  }
  if (!parseProviderRuntimeModelSelectionValue(String(value))) {
    return;
  }
  void updateAiRuntimeTaskPreference(ctx, {
    taskKind,
    connectionId: null,
    modelId: String(value),
  });
}

export function selectAskButtonProvider(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  value: string | number | null,
): void {
  if (value !== null) {
    void setAskButtonProvider(ctx, String(value));
  }
}

export async function setAskButtonProvider(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  provider: string,
): Promise<void> {
  if (
    provider !== "" &&
    provider !== "codex" &&
    provider !== "claude" &&
    provider !== "grok"
  )
    return;
  await ctx
    .runSettingsTask("aiRuntime", async () => {
      const currentPreference =
        getCurrentRouteSettings(ctx).aiChat.config
          .externalAgentLaunchPreference;
      await updateSettingConfig(ctx, SETTINGS_CONFIG.aiChat.id, {
        externalAgentLaunchPreference: provider
          ? {
              provider,
              destination: currentPreference?.destination ?? "web",
            }
          : null,
      });
      showSavedMessage(ctx);
    })
    .catch(() => undefined);
}
