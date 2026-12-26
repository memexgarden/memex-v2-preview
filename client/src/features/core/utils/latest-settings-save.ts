import type { UserSettings } from "@app/common/features/users/types";

/** The last finished save of a background. Each save makes a new object. */
export interface SettingsSave {
  userId: string;
  settings: UserSettings;
}

/**
 * A read that started before the last finished save can hold older settings,
 * so it does not replace the saved ones.
 */
export function keepNewerSave<T extends UserSettings | undefined>({
  userId,
  settings,
  saveAtStart,
  latestSave,
}: {
  userId: string;
  /** What the read gave. */
  settings: T;
  saveAtStart: SettingsSave | undefined;
  latestSave: SettingsSave | undefined;
}): T | UserSettings {
  return latestSave &&
    latestSave !== saveAtStart &&
    latestSave.userId === userId
    ? latestSave.settings
    : settings;
}
