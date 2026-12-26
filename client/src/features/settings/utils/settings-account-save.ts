import { Effect } from "effect";
import type { UserSettings } from "@app/common/features/users/types";
import { cacheRead } from "@/features/core/utils/cache-read";
import {
  AccountChangedError,
  isAccountChangedError,
  requireCurrentAccount,
} from "@/features/core/utils/require-current-account";
import type { SettingsGlobalLogicPluginDependencies } from "../ui/settings-global-plugin-types";

/** Gives the settings to save. */
export type SettingsChange = (settings: UserSettings) => Promise<UserSettings>;

/**
 * Saves a change for the account that asked for it. Without loaded settings it
 * fails, because a save replaces all stored settings. After another account
 * signs in, a change that has not started is not saved, a saved one is not
 * shown, and a failure goes to the error system in place of the caller.
 */
export function saveSettingsChangeEffect({
  deps,
  userId,
  change,
  getShownSettings,
  showSavedSettings,
}: {
  deps: Pick<
    SettingsGlobalLogicPluginDependencies,
    "auth" | "errorHandling" | "getUser" | "pageHelperMode" | "settings"
  >;
  /** The account that asked for the save. */
  userId: string | undefined;
  change: SettingsChange;
  /** The settings of the account, when the page shows them. */
  getShownSettings(): UserSettings | undefined;
  showSavedSettings(saved: UserSettings, colorsChanged: boolean): void;
}): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      if (deps.getUser()?.id !== userId) {
        return yield* Effect.fail(new AccountChangedError());
      }
      let current = getShownSettings();
      if (!current && userId !== undefined) {
        current =
          (yield* cacheRead(() => deps.settings.getSettings())) ?? undefined;
      }
      if (!current) {
        return yield* Effect.fail(
          new Error("The settings have not loaded yet. Try again in a moment."),
        );
      }
      const loaded = current;
      const next = yield* cacheRead(() => change(loaded));
      // The session changes before the profile, and the background saves for
      // the account of the session.
      if (userId !== undefined && !deps.pageHelperMode) {
        yield* requireCurrentAccount(
          { getCurrentUser: () => deps.auth.getCurrentAuthUser() },
          userId,
        );
      }
      // TODO: Only checks reference equality - check values instead
      const colorsChanged =
        loaded.highlightColors?.config.colors !==
        next.highlightColors?.config.colors;
      const saved = yield* cacheRead(async () => {
        // The account can change in the steps above.
        if (deps.getUser()?.id !== userId) throw new AccountChangedError();
        return deps.settings.updateSettings(next, { expectedUserId: userId });
      });
      yield* Effect.try({
        try: () => {
          if (deps.getUser()?.id === userId) {
            showSavedSettings(saved, colorsChanged);
          }
        },
        catch: (error) => error,
      });
    }).pipe(
      Effect.catch((error) =>
        Effect.suspend(() => {
          if (deps.getUser()?.id === userId && !isAccountChangedError(error)) {
            return Effect.fail(error);
          }
          deps.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "settings-earlier-account-failed",
              errorClass: "yellow",
            },
          });
          return Effect.void;
        }),
      ),
    ),
  );
}
