import { Effect, Result } from "effect";
import type { UserSettings } from "@app/common/features/users/types";
import type { AiProviderConnectionSummary } from "@app/common/features/ai-runtime/types";
import { sanitizeUserSettingsForProfileCache } from "@app/common/features/core/utils/settings/user-settings-serialization";
import { cacheRead } from "@/features/core/utils/cache-read";
import {
  joinRuntimeConnections,
  summarizeRuntimeConnections,
} from "./ai-provider-connection-summaries";
import { joinRemoteSettings } from "./joined-settings";
import {
  keepNewerSave,
  type SettingsSave,
} from "@/features/core/utils/latest-settings-save";
import type { Deps } from "../logic/settings-background-logic";

export function loadFreshSettings({
  userId,
  deps,
  checkAccount,
  getLatestSave,
  publish,
}: {
  userId: string;
  deps: Pick<Deps, "services" | "storage" | "getCachedCurrentUser">;
  checkAccount: Effect.Effect<void, unknown>;
  getLatestSave(): SettingsSave | undefined;
  publish(settings: UserSettings): Effect.Effect<void, unknown>;
}) {
  const cached = Effect.gen(function* () {
    const getUser = deps.getCachedCurrentUser;
    const user = getUser ? yield* cacheRead(() => getUser()) : null;
    return user?.id === userId ? user.settings : undefined;
  });
  const apply = (
    readSettings: UserSettings,
    runtimeConnections: AiProviderConnectionSummary[],
    saveAtStart: SettingsSave | undefined,
  ) =>
    Effect.gen(function* () {
      const cachedSettings = yield* cached;
      yield* checkAccount;
      const merged = joinRemoteSettings({
        settings: keepNewerSave({
          userId,
          settings: readSettings,
          saveAtStart,
          latestSave: getLatestSave(),
        }),
        cachedSettings,
        runtimeConnections,
      });
      yield* publish(merged);
      yield* checkAccount;
      return merged;
    });

  return Effect.gen(function* () {
    const saveAtStart = getLatestSave();
    const cachedSettings = yield* cached;
    const aiRuntime = deps.services.aiRuntime;
    if (!aiRuntime)
      return yield* Effect.fail(
        new Error("Provider runtime service is not configured"),
      );
    yield* checkAccount;
    const connections = Effect.gen(function* () {
      const live = yield* cacheRead(() => aiRuntime.listConnections());
      const runtimeConnections = summarizeRuntimeConnections(live);
      if (cachedSettings) {
        yield* apply(
          sanitizeUserSettingsForProfileCache(cachedSettings),
          runtimeConnections,
          saveAtStart,
        );
      }
      return runtimeConnections;
    });
    const [settingsResult, connectionsResult, account] = yield* Effect.all(
      [
        Effect.result(
          cacheRead(() =>
            deps.services.cloudFunctions.callFunction(
              "get-current-user-settings",
              {},
            ),
          ),
        ),
        Effect.result(connections),
        Effect.result(
          cacheRead((signal) =>
            deps.storage.user.getCurrentUserSettings(userId, { signal }),
          ),
        ),
      ],
      { concurrency: "unbounded" },
    );
    yield* checkAccount;
    if (Result.isFailure(account) || account.success == null) {
      const error = Result.isFailure(account)
        ? account.failure
        : new Error("Account settings not found during refresh");
      deps.services.errorHandling.captureError(error, {
        context: "load-account-scrollbar-preference",
        errorClass: "yellow",
      });
      return yield* Effect.fail(error);
    }
    if (Result.isFailure(settingsResult))
      return yield* Effect.fail(settingsResult.failure);
    if (Result.isFailure(connectionsResult))
      return yield* Effect.fail(connectionsResult.failure);
    const settings = sanitizeUserSettingsForProfileCache(
      settingsResult.success.settings,
    );
    const runtimeConnections = joinRuntimeConnections(
      settings,
      connectionsResult.success,
    );
    const hideScrollbars = account.success.hideScrollbars;
    return yield* apply(
      { ...settings, hideScrollbars },
      runtimeConnections,
      saveAtStart,
    );
  });
}
