import { Effect } from "effect";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import type { TablesUpdate } from "@app/common/features/core/database/database.types";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import type { UserSettings } from "@app/common/features/users/types";
import { preserveSystemSettings } from "@app/common/features/users/utils/preserved-user-settings";
import { readDatabaseRow } from "../../core/storage/database-row-read";

const MAX_ATTEMPTS = 5;

/** Returns the new settings in their stored form. */
export type SettingsChange = (
  current: UserSettings & Record<string, unknown>,
) => Record<string, unknown>;

/**
 * Changes the stored settings of a user. Another write between the read and the
 * write starts it again with the new values, so both changes stay. False when
 * the user has no profile. A started change finishes.
 */
export function changeUserSettings(
  deps: {
    storage: CommonDataClient;
    clearUserCache: (userId: string) => void;
  },
  userId: string,
  change: SettingsChange,
): Effect.Effect<boolean, unknown> {
  const profiles = () => deps.storage.from("user_profiles");
  return Effect.gen(function* () {
    for (let tries = 0; tries < MAX_ATTEMPTS; tries += 1) {
      const row = yield* readDatabaseRow((signal) =>
        profiles()
          .select("settings, updated_at")
          .eq("id", userId)
          .abortSignal(signal)
          .maybeSingle(),
      );
      if (!row) return false;
      const settings = yield* Effect.try({
        try: () => {
          const currentSettings = hydrateUserSettingsFromStorage(
            row.settings as Record<string, unknown> | null,
          ) as UserSettings & Record<string, unknown>;
          return preserveSystemSettings({
            currentSettings,
            nextSettings: change(currentSettings),
          }) as TablesUpdate<"user_profiles">["settings"];
        },
        catch: (error) => error,
      });
      // The database sets `updated_at` at each update of the row.
      const { data, error } = yield* Effect.tryPromise({
        try: () =>
          profiles()
            .update({ settings })
            .eq("id", userId)
            .eq("updated_at", row.updated_at)
            .select("id"),
        catch: (failure) => failure,
      });
      if (error) return yield* Effect.fail(error);
      if (data.length > 0) return true;
    }
    return yield* Effect.fail(
      new Error(
        "Other changes of the user profile kept the settings write out",
      ),
    );
  }).pipe(
    Effect.ensuring(Effect.sync(() => deps.clearUserCache(userId))),
    Effect.uninterruptible,
  );
}
