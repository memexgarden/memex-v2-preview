import { Effect } from "effect";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import type { UserSettings } from "@app/common/features/users/types";
import type { SettingsGlobalLogicPluginState } from "../types";
import type { SettingsGlobalLogicPluginDependencies } from "../ui/settings-global-plugin-types";

export async function loadXSyncStatus({
  deps,
  signal,
  setState,
}: {
  deps: Pick<
    SettingsGlobalLogicPluginDependencies,
    "auth" | "settings" | "errorHandling" | "getUser"
  >;
  signal: AbortSignal;
  setState(update: Pick<SettingsGlobalLogicPluginState, "xSyncStatus">): void;
}): Promise<void> {
  // A content script starts this read before the profile loads. Then the
  // account of the auth read owns the result.
  const profileId = deps.getUser()?.id;
  let owner = profileId;
  const active = () => {
    const current = deps.getUser()?.id;
    return (
      !signal.aborted && (current ? !owner || current === owner : !profileId)
    );
  };
  if (!active()) return;
  const result = await runTask({
    deps,
    name: "loadXSyncStatus",
    signal,
    task: () =>
      Effect.gen(function* () {
        const user = yield* Effect.tryPromise({
          try: () => deps.auth.getCurrentAuthUser(),
          catch: (error) => error,
        });
        if (!active()) return;
        if (!user) {
          setState({ xSyncStatus: { state: "signed-out" } });
          return;
        }
        owner ??= user.uid;
        if (signal.aborted || owner !== user.uid || !active()) return;
        const { status } = yield* Effect.tryPromise({
          try: () => deps.settings.manageXSync({ action: "status" }),
          catch: (error) => error,
        });
        if (active())
          setState({
            xSyncStatus: { state: "loaded", userId: user.uid, status },
          });
      }),
  });
  if (
    signal.aborted ||
    !active() ||
    result.kind === "success" ||
    result.kind === "interrupted"
  )
    return;
  deps.errorHandling.events.emitDetached({
    type: "captureError",
    error: result.error,
    options: { context: "load-x-sync-status-on-x-page", errorClass: "yellow" },
  });
  setState({ xSyncStatus: { state: "error" } });
}

/**
 * Loads and syncs model lists for connected accounts other than OpenRouter
 * when the cached list is missing or empty. A later call can reload an
 * empty list. Reports each failure and throws the first to the caller.
 */
export async function loadMissingProviderRuntimeModels({
  deps,
  signal,
  getSettings,
  updateSettingConfig,
}: {
  deps: Pick<
    SettingsGlobalLogicPluginDependencies,
    "aiExecutions" | "errorHandling"
  >;
  signal: AbortSignal;
  getSettings(): UserSettings | undefined;
  updateSettingConfig(
    settingId: string,
    config: Partial<Record<string, unknown>>,
  ): Promise<void>;
}): Promise<void> {
  const config = getSettings()?.aiChat.config;
  if (!config) return;
  const missing = config.aiProviderConnections.filter(
    (connection) =>
      connection.provider !== "openrouter" &&
      connection.status === "connected" &&
      !config.providerRuntime.connections[connection.id]?.availableModels
        .length,
  );
  if (missing.length === 0) return;
  const results = await Promise.allSettled(
    missing.map(async (connection) => ({
      connection,
      models: (
        await deps.aiExecutions.listConnectionModels(connection.id)
      ).sort((left, right) => left.name.localeCompare(right.name)),
    })),
  );
  if (signal.aborted) return;
  const connections = {
    ...(getSettings()?.aiChat.config.providerRuntime.connections ?? {}),
  };
  const errors: unknown[] = [];
  for (const result of results) {
    if (result.status === "rejected") {
      errors.push(result.reason);
      continue;
    }
    const { connection, models } = result.value;
    connections[connection.id] = {
      provider: connection.provider,
      selectedModelId: connections[connection.id]?.selectedModelId ?? null,
      availableModels: models,
      modelsUpdatedAt: Date.now(),
    };
  }
  if (errors.length < results.length) {
    await updateSettingConfig(SETTINGS_CONFIG.aiChat.id, {
      providerRuntime: {
        ...getSettings()?.aiChat.config.providerRuntime,
        connections,
      },
    });
  }
  if (!signal.aborted) {
    for (const error of errors) {
      deps.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "load-provider-runtime-models",
          errorClass: "yellow",
        },
      });
    }
  }
  if (errors.length > 0) throw errors[0];
}
