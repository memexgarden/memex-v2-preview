const PRESERVED_SETTINGS_KEYS = [
  "legacyFirebaseUid",
  "firestoreMigrationV1",
  "firestoreMigrationV1Execution",
] as const;
export function preserveSystemSettings(params: {
  currentSettings?: Record<string, unknown> | null;
  nextSettings: Record<string, unknown>;
}): Record<string, unknown> {
  const mergedSettings = {
    ...params.nextSettings,
  } as Record<string, unknown>;

  for (const key of PRESERVED_SETTINGS_KEYS) {
    const currentValue = params.currentSettings?.[key];
    if (mergedSettings[key] === undefined && currentValue !== undefined) {
      mergedSettings[key] = currentValue;
    }
  }

  return mergedSettings;
}

function getStorageRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function preserveHiddenOpenRouterApiKey(params: {
  currentSettings: Record<string, unknown> | null;
  nextSettings: Record<string, unknown>;
}): Record<string, unknown> {
  const currentAIChat = getStorageRecord(params.currentSettings?.aiChat);
  const currentAIChatConfig =
    getStorageRecord(currentAIChat?.config) ?? currentAIChat;
  const nextAIChatConfig = getStorageRecord(params.nextSettings.aiChat);
  const currentKey = currentAIChatConfig?.openRouterApiKey;
  if (
    typeof currentKey !== "string" ||
    currentKey.length === 0 ||
    !nextAIChatConfig
  ) {
    return params.nextSettings;
  }

  const nextKeyStatus = getStorageRecord(
    nextAIChatConfig.openRouterApiKeyStatus,
  );
  if (nextAIChatConfig.openRouterApiKey !== "" || !nextKeyStatus) {
    return params.nextSettings;
  }

  return {
    ...params.nextSettings,
    aiChat: {
      ...nextAIChatConfig,
      openRouterApiKey: currentKey,
    },
  };
}
