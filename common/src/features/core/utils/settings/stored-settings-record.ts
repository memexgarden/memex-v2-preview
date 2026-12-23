import type { UserSettings } from "@app/common/features/users/types";

export type PersistedSettingsConfig = Record<string, Record<string, unknown>>;

export type StoredSettingsRecord = Record<string, unknown>;

export function isStoredSettingsRecord(
  value: UserSettings | StoredSettingsRecord | null | undefined,
): value is StoredSettingsRecord {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function getStoredSettingsRecord(
  value: unknown,
): StoredSettingsRecord | undefined {
  return isStoredSettingsRecord(
    value as StoredSettingsRecord | null | undefined,
  )
    ? (value as StoredSettingsRecord)
    : undefined;
}
