import {
  SETTINGS_CONFIG,
  type KindleImportConfig,
  type UserSettings,
} from "@app/common/features/users/types";

function isKindleImportStatus(
  value: unknown,
): value is KindleImportConfig["status"] {
  return (
    value === "pristine" ||
    value === "running" ||
    value === "success" ||
    value === "error"
  );
}

/** The Kindle import entry of the user settings, from its stored values. */
export function hydrateKindleImportSettings(
  storedConfig: Record<string, unknown> | undefined,
): UserSettings["kindleImport"] {
  const storedKindleImportConfig = storedConfig as
    Partial<KindleImportConfig> | undefined;
  const syncsPerDay =
    typeof storedKindleImportConfig?.syncsPerDay === "number" &&
    Number.isFinite(storedKindleImportConfig.syncsPerDay)
      ? Math.max(
          1,
          Math.min(24, Math.round(storedKindleImportConfig.syncsPerDay)),
        )
      : SETTINGS_CONFIG.kindleImport.config.syncsPerDay;
  const marketplaceDomain =
    storedKindleImportConfig?.marketplaceDomain === null ||
    typeof storedKindleImportConfig?.marketplaceDomain === "string"
      ? storedKindleImportConfig.marketplaceDomain
      : SETTINGS_CONFIG.kindleImport.config.marketplaceDomain;
  const lastSyncAt =
    storedKindleImportConfig?.lastSyncAt === null ||
    typeof storedKindleImportConfig?.lastSyncAt === "string"
      ? storedKindleImportConfig.lastSyncAt
      : SETTINGS_CONFIG.kindleImport.config.lastSyncAt;
  const status = isKindleImportStatus(storedKindleImportConfig?.status)
    ? storedKindleImportConfig.status
    : SETTINGS_CONFIG.kindleImport.config.status;
  const errorMessage =
    storedKindleImportConfig?.errorMessage === null ||
    typeof storedKindleImportConfig?.errorMessage === "string"
      ? storedKindleImportConfig.errorMessage
      : SETTINGS_CONFIG.kindleImport.config.errorMessage;

  return {
    ...SETTINGS_CONFIG.kindleImport,
    config: {
      enabled:
        storedKindleImportConfig?.enabled ??
        SETTINGS_CONFIG.kindleImport.config.enabled,
      syncsPerDay,
      marketplaceDomain,
      lastSyncAt,
      status,
      errorMessage,
    },
  };
}
