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

export async function refreshAiRuntimeModels(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "getSignal" | "getState" | "setState" | "runSettingsTask"
  >,
  options: {
    onlyMissing?: boolean;
  } = {},
): Promise<void> {
  let taskFailure:
    | {
        error: unknown;
      }
    | undefined;
  await ctx
    .runSettingsTask("aiRuntime", async () => {
      const signal = ctx.getSignal();
      try {
        ctx.setState({
          aiRuntimeError: null,
        });
        try {
          const connections = (
            await ctx.deps.bgModules.aiExecutions.listConnections()
          ).filter(
            (connection) =>
              connection.status === "connected" &&
              connection.provider !== "openrouter",
          );
          if (signal.aborted) return;
          const currentSettings = getCurrentRouteSettings(ctx);
          const cachedConnections =
            currentSettings.aiChat.config.providerRuntime.connections;
          const connectionsToRefresh = options.onlyMissing
            ? connections.filter(
                (connection) =>
                  (cachedConnections[connection.id]?.availableModels.length ??
                    0) === 0,
              )
            : connections;
          if (connectionsToRefresh.length === 0) return;
          const modelResults = await Promise.allSettled(
            connectionsToRefresh.map(
              async (
                connection,
              ): Promise<{
                connection: AiRuntimeConnection;
                models: AiRuntimeModel[];
              }> => ({
                connection,
                // Missing lists load the server's cached list;
                // the Refresh button rediscovers them.
                models: (options.onlyMissing
                  ? await ctx.deps.bgModules.aiExecutions.listConnectionModels(
                      connection.id,
                    )
                  : await ctx.deps.bgModules.aiExecutions.refreshConnectionModels(
                      connection.id,
                    )
                ).sort((left, right) => left.name.localeCompare(right.name)),
              }),
            ),
          );
          if (signal.aborted) return;
          const refreshed = modelResults.flatMap((result) =>
            result.status === "fulfilled" ? [result.value] : [],
          );
          const errors = modelResults.flatMap((result) =>
            result.status === "rejected"
              ? [
                  result.reason instanceof Error
                    ? result.reason.message
                    : String(result.reason),
                ]
              : [],
          );
          if (refreshed.length > 0) {
            await ctx.runSettingsTask("settingsMutation", async () => {
              if (signal.aborted) return;
              const activeConnections =
                await ctx.deps.bgModules.aiExecutions.listConnections();
              if (signal.aborted) return;
              const providerRuntime =
                getCurrentRouteSettings(ctx).aiChat.config.providerRuntime;
              const nextConnections = {
                ...providerRuntime.connections,
              };
              const modelsUpdatedAt = Date.now();
              let changed = false;
              for (const { connection, models } of refreshed) {
                const active = activeConnections.find(
                  (item) => item.id === connection.id,
                );
                if (
                  active?.status !== "connected" ||
                  active.provider !== connection.provider ||
                  active.authMode !== connection.authMode ||
                  active.credential?.id !== connection.credential?.id
                ) {
                  continue;
                }
                nextConnections[connection.id] = {
                  provider: connection.provider,
                  selectedModelId:
                    nextConnections[connection.id]?.selectedModelId ?? null,
                  availableModels: models,
                  modelsUpdatedAt,
                };
                changed = true;
              }
              if (changed) {
                await updateSettingConfig(ctx, SETTINGS_CONFIG.aiChat.id, {
                  providerRuntime: {
                    ...providerRuntime,
                    connections: nextConnections,
                  },
                });
              }
            });
            if (signal.aborted) return;
          }
          if (errors.length > 0) {
            const error = new Error(errors[0]);
            ctx.setState({
              aiRuntimeError: error.message,
            });
            if (refreshed.length === 0) throw error;
          }
        } catch (error) {
          if (signal.aborted) return;
          ctx.setState({
            aiRuntimeError:
              error instanceof Error ? error.message : String(error),
          });
          ctx.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "settings-ai-runtime-models-refresh-failed",
              errorClass: "yellow",
            },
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
    "deps" | "getSignal" | "getState" | "setState" | "runSettingsTask"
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
    "deps" | "getSignal" | "getState" | "setState" | "runSettingsTask"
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
