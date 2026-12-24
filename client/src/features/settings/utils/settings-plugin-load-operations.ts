import { Effect } from "effect";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import type { UserSettings } from "@app/common/features/users/types";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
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

/** The background stores the new connections also after the plugin closes. */
export function refreshAfterConnectionChange(
  deps: Pick<
    SettingsGlobalLogicPluginDependencies,
    "settings" | "errorHandling"
  >,
): Promise<void> {
  return runCacheRead(
    cacheRead(() => deps.settings.refreshSettings({ afterPending: true })).pipe(
      Effect.asVoid,
      Effect.catch((error) =>
        Effect.sync(() => reportFailedConnectionRefresh(deps, error)),
      ),
    ),
  );
}

export function reportFailedConnectionRefresh(
  deps: Pick<SettingsGlobalLogicPluginDependencies, "errorHandling">,
  error: unknown,
): void {
  deps.errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options: {
      context: "refresh-user-settings-ai-provider-connections",
      errorClass: "yellow",
    },
  });
}

/**
 * Shows the settings of the profile, or reads them when the profile has none.
 * A load that a later load replaced shows nothing, also no failure.
 */
export function showLoadedSettingsEffect({
  deps,
  user,
  signal,
  isReplaced,
  showSettings,
  setState,
}: {
  deps: Pick<SettingsGlobalLogicPluginDependencies, "settings">;
  user: ReturnType<SettingsGlobalLogicPluginDependencies["getUser"]> | null;
  signal: AbortSignal;
  isReplaced(): boolean;
  showSettings(settings: UserSettings | null | undefined): Promise<void>;
  setState(
    update: Pick<
      SettingsGlobalLogicPluginState,
      "settingsLoadState" | "settingsLoadError"
    >,
  ): void;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const settings =
      user && !user.settings
        ? yield* cacheRead(() => deps.settings.getSettings())
        : null;
    if (signal.aborted || isReplaced()) return;
    yield* cacheRead(() => showSettings(user?.settings ? undefined : settings));
  }).pipe(
    Effect.catch((error) =>
      Effect.suspend(() => {
        if (isReplaced()) return Effect.void;
        if (!signal.aborted) {
          setState({
            settingsLoadState: "error",
            settingsLoadError:
              error instanceof Error ? error.message : String(error),
          });
        }
        return Effect.fail(error);
      }),
    ),
  );
}

/**
 * Loads and syncs model lists for connected accounts other than OpenRouter
 * when the cached list is missing or empty. A later call can reload an
 * empty list. Reports each failure and throws the first to the caller.
 */
export function loadMissingProviderRuntimeModelsEffect({
  deps,
  signal,
  getSettings,
  updateSettingConfig,
}: {
  deps: Pick<
    SettingsGlobalLogicPluginDependencies,
    "aiExecutions" | "errorHandling" | "getUser"
  >;
  signal: AbortSignal;
  getSettings(): UserSettings | undefined;
  updateSettingConfig(
    settingId: string,
    config: Partial<Record<string, unknown>>,
  ): Promise<void>;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const userId = deps.getUser()?.id;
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
    const [loaded, errors] = yield* Effect.partition(
      missing,
      (connection) =>
        cacheRead(async () => ({
          connection,
          models: (
            await deps.aiExecutions.listConnectionModels(connection.id)
          ).sort((left, right) => left.name.localeCompare(right.name)),
        })),
      { concurrency: "unbounded" },
    );
    if (signal.aborted || deps.getUser()?.id !== userId) return;
    if (loaded.length > 0) {
      const providerRuntime = getSettings()?.aiChat.config.providerRuntime;
      const connections = { ...providerRuntime?.connections };
      for (const { connection, models } of loaded) {
        connections[connection.id] = {
          provider: connection.provider,
          selectedModelId: connections[connection.id]?.selectedModelId ?? null,
          availableModels: models,
          modelsUpdatedAt: Date.now(),
        };
      }
      yield* cacheRead(() =>
        updateSettingConfig(SETTINGS_CONFIG.aiChat.id, {
          providerRuntime: { ...providerRuntime, connections },
        }),
      );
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
    if (errors.length > 0) return yield* Effect.fail(errors[0]);
  });
}
