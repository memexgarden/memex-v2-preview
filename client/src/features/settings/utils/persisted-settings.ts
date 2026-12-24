import type { UserSettings } from "@app/common/features/users/types";
import {
  sanitizeUserSettingsForProfileCache,
  serializeUserSettingsForStorage,
} from "@app/common/features/core/utils/settings/user-settings-serialization";
import { joinSavedSettings } from "./joined-settings";

function arePersistedSettingsEqual(
  left: UserSettings | null | undefined,
  right: UserSettings | null | undefined,
): boolean {
  return (
    JSON.stringify(serializeUserSettingsForStorage(left)) ===
    JSON.stringify(serializeUserSettingsForStorage(right))
  );
}

/** The settings that a save stored. Throws when the store did not take them. */
export function readBackSettings({
  stored,
  requestedSettings,
  cachedSettings,
  verifyReadback,
}: {
  stored: UserSettings | null;
  requestedSettings: UserSettings;
  cachedSettings: UserSettings | undefined;
  verifyReadback?: boolean;
}): UserSettings {
  if (!stored) {
    throw new Error("Settings save failed: no persisted settings found");
  }
  // Sanitizing re-serializes the settings, which omits runtime connections.
  const savedSettings = sanitizeUserSettingsForProfileCache(stored);
  if (
    verifyReadback &&
    !arePersistedSettingsEqual(
      sanitizeUserSettingsForProfileCache(requestedSettings),
      savedSettings,
    )
  ) {
    throw new Error(
      "Settings save failed: persisted settings do not match requested update",
    );
  }
  return joinSavedSettings({
    savedSettings,
    requestedSettings,
    cachedSettings,
  });
}
