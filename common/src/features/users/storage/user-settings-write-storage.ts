import { Effect } from "effect";
import type { TablesUpdate } from "@app/common/features/core/database/database.types";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import type { UserSettings } from "@app/common/features/users/types";
import { preserveSystemSettings } from "@app/common/features/users/utils/preserved-user-settings";
import { changeUserProfile } from "./user-profile-change-storage";

/** Returns the new settings in their stored form. */
export type SettingsChange = (
  current: UserSettings & Record<string, unknown>,
) => Record<string, unknown>;

/** Changes the stored settings of a user. False when the user has no profile. */
export function changeUserSettings(
  deps: Parameters<typeof changeUserProfile>[0],
  userId: string,
  change: SettingsChange,
): Effect.Effect<boolean, unknown> {
  return changeUserProfile(deps, userId, (stored) => {
    const currentSettings = hydrateUserSettingsFromStorage(
      stored.settings as Record<string, unknown> | null,
    ) as UserSettings & Record<string, unknown>;
    return {
      settings: preserveSystemSettings({
        currentSettings,
        nextSettings: change(currentSettings),
      }) as TablesUpdate<"user_profiles">["settings"],
    };
  }).pipe(Effect.map((stored) => stored !== null));
}
