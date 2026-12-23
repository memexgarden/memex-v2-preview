import type { UserSettings } from "@app/common/features/users/types";
import { serializeUserSettingsForStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";

export function arePersistedSettingsEqual(
  left: UserSettings | null | undefined,
  right: UserSettings | null | undefined,
): boolean {
  return (
    JSON.stringify(serializeUserSettingsForStorage(left)) ===
    JSON.stringify(serializeUserSettingsForStorage(right))
  );
}
