import {
  SETTINGS_CONFIG,
  type InpageUiConfig,
  type SearchResultDateFormatConfig,
  type UserSettings,
} from "@app/common/features/users/types";
import {
  normalizeFeatureFlagSettingsConfig,
  serializeFeatureFlagSettingsConfig,
} from "@app/common/features/feature-flags/types";
import { isSpecialTagType } from "@app/common/features/content-tags/types";
import {
  hydrateSocialIntegrationSettingsFromStorage,
  serializeSocialIntegrationSettingsForStorage,
} from "../social-media/social-integration-settings-serialization";
import { normalizeMcpConnectedProviders } from "./mcp-connected-providers";
import {
  normalizeResultTemplateSettings,
  type ResultTemplatesConfig,
} from "@app/common/features/result-templates/types";
import {
  getStoredSettingsRecord,
  isStoredSettingsRecord,
  type PersistedSettingsConfig,
  type StoredSettingsRecord,
} from "./stored-settings-record";
import {
  hydrateAIChatSettings,
  serializeAIChatSettingsConfig,
} from "../ai/ai-chat-settings";
import { hydrateKindleImportSettings } from "./kindle-import-settings";
import { normalizeOpenRouterApiKeyStatus } from "./open-router-key-status";
import {
  collectInpageUiConfigs,
  hydrateInpageUiSettings,
} from "./inpage-ui-settings";

export { normalizeActionRibbonOrder } from "./inpage-ui-settings";
export {
  isOpenRouterKeyStatusConnection,
  maskOpenRouterApiKey,
} from "./open-router-key-status";

const PRESERVED_SETTINGS_KEYS = [
  "legacyFirebaseUid",
  "firestoreMigrationV1",
  "firestoreMigrationV1Execution",
] as const;

const SENSITIVE_SETTINGS_CONFIG_KEYS = {
  aiChat: ["openRouterApiKey"],
  mcpServer: ["apiKey"],
} as const;

function getStoredStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  return value.filter((entry): entry is string => typeof entry === "string");
}

function getStoredShortcut(value: unknown): [string, string] | undefined {
  if (
    !Array.isArray(value) ||
    value.length < 2 ||
    typeof value[0] !== "string" ||
    typeof value[1] !== "string"
  ) {
    return undefined;
  }

  return [value[0], value[1]];
}

function extractPersistedConfigs(
  storedSettings: UserSettings | StoredSettingsRecord | null | undefined,
): PersistedSettingsConfig {
  if (!storedSettings) {
    return {};
  }

  if ("shortcuts" in storedSettings || "inpageUi" in storedSettings) {
    const configs = serializeUserSettingsForStorage(
      storedSettings as UserSettings,
    );
    const aiChat = getStoredSettingsRecord(storedSettings.aiChat);
    const aiChatConfig = configs[SETTINGS_CONFIG.aiChat.id];
    if (aiChat && aiChatConfig) {
      // Rows still in this whole-row shape keep the shortlist at the
      // canonical aiChat keys since migration 20261104140000.
      for (const key of ["selectedModels", "selectedModelsMode"]) {
        if (key in aiChat) aiChatConfig[key] = aiChat[key];
      }
      // Read-only catalog details survive re-hydration; they are
      // dropped again whenever settings are serialized for storage.
      const selectedModelDetails =
        getStoredSettingsRecord(aiChat.config)?.selectedModelDetails ??
        aiChat.selectedModelDetails;
      if (selectedModelDetails !== undefined) {
        aiChatConfig.selectedModelDetails = selectedModelDetails;
      }
    }
    return configs;
  }

  const configs: PersistedSettingsConfig = {};
  for (const [key, value] of Object.entries(storedSettings)) {
    if (
      PRESERVED_SETTINGS_KEYS.includes(
        key as (typeof PRESERVED_SETTINGS_KEYS)[number],
      )
    ) {
      continue;
    }

    if (value && typeof value === "object" && !Array.isArray(value)) {
      configs[key] = value as Record<string, unknown>;
    }
  }

  return configs;
}

export function serializeUserSettingsForStorage(
  storedSettings: UserSettings | null | undefined,
): PersistedSettingsConfig {
  const configs: PersistedSettingsConfig = {};

  if (!storedSettings) {
    return configs;
  }

  const storedShortcuts = getStoredSettingsRecord(storedSettings.shortcuts);
  if (storedShortcuts) {
    const storedShortcutsConfig = getStoredSettingsRecord(
      storedShortcuts.config,
    );
    configs[SETTINGS_CONFIG.shortcuts.id] = {
      enabled:
        typeof storedShortcutsConfig?.enabled === "boolean"
          ? storedShortcutsConfig.enabled
          : SETTINGS_CONFIG.shortcuts.config.enabled,
      blocklist:
        getStoredStringArray(storedShortcutsConfig?.blocklist) ??
        SETTINGS_CONFIG.shortcuts.config.blocklist,
    };

    for (const actionEntry of Array.isArray(storedShortcuts.actions)
      ? storedShortcuts.actions
      : []) {
      const action = getStoredSettingsRecord(actionEntry);
      if (typeof action?.id !== "string") {
        continue;
      }

      const actionDefault = SETTINGS_CONFIG.shortcuts.actions.find(
        (defaultAction) => defaultAction.id === action.id,
      );
      if (!actionDefault) {
        continue;
      }

      const actionConfig = getStoredSettingsRecord(action.config);
      configs[action.id] = {
        enabled:
          typeof actionConfig?.enabled === "boolean"
            ? actionConfig.enabled
            : actionDefault.config.enabled,
        shortcut:
          getStoredShortcut(actionConfig?.shortcut) ??
          actionDefault.config.shortcut,
      };
    }
  }

  const storedHighlightColors = getStoredSettingsRecord(
    storedSettings.highlightColors,
  );
  if (storedHighlightColors) {
    const storedHighlightColorsConfig = getStoredSettingsRecord(
      storedHighlightColors.config,
    );
    const storedHighlightColorsLocalConfig = getStoredSettingsRecord(
      storedHighlightColors.localConfig,
    );
    configs[SETTINGS_CONFIG.highlightColors.id] = {
      colors:
        getStoredSettingsRecord(storedHighlightColorsConfig?.colors) ??
        SETTINGS_CONFIG.highlightColors.config.colors,
      defaultColor:
        typeof storedHighlightColorsLocalConfig?.defaultColor === "number"
          ? storedHighlightColorsLocalConfig.defaultColor
          : SETTINGS_CONFIG.highlightColors.localConfig.defaultColor,
    };
  }

  const storedSearchResultDateFormat = getStoredSettingsRecord(
    storedSettings.searchResultDateFormat,
  );
  if (storedSearchResultDateFormat) {
    configs[SETTINGS_CONFIG.searchResultDateFormat.id] =
      getStoredSettingsRecord(storedSearchResultDateFormat.config) ??
      SETTINGS_CONFIG.searchResultDateFormat.config;
  }

  const storedHideScrollbars = getStoredSettingsRecord(
    storedSettings.hideScrollbars,
  );
  if (storedHideScrollbars) {
    configs[SETTINGS_CONFIG.hideScrollbars.id] = {
      enabled:
        getStoredSettingsRecord(storedHideScrollbars.config)?.enabled === true,
    };
  }

  const storedXIntegration = getStoredSettingsRecord(
    storedSettings.xIntegration,
  );
  if (storedXIntegration) {
    configs[SETTINGS_CONFIG.xIntegration.id] =
      getStoredSettingsRecord(storedXIntegration.config) ??
      SETTINGS_CONFIG.xIntegration.config;
  }

  Object.assign(
    configs,
    serializeSocialIntegrationSettingsForStorage(storedSettings),
  );

  const storedAiChat = getStoredSettingsRecord(storedSettings.aiChat);
  if (storedAiChat) {
    configs[SETTINGS_CONFIG.aiChat.id] =
      serializeAIChatSettingsConfig(storedAiChat);
  }

  const storedFeatureFlags = getStoredSettingsRecord(
    storedSettings.featureFlags,
  );
  if (storedFeatureFlags) {
    configs[SETTINGS_CONFIG.featureFlags.id] =
      serializeFeatureFlagSettingsConfig({
        config: getStoredSettingsRecord(storedFeatureFlags.config) as
          Record<string, boolean> | undefined,
      });
  }

  const storedKindleImport = getStoredSettingsRecord(
    storedSettings.kindleImport,
  );
  if (storedKindleImport) {
    configs[SETTINGS_CONFIG.kindleImport.id] = {
      ...(getStoredSettingsRecord(storedKindleImport.config) ??
        SETTINGS_CONFIG.kindleImport.config),
    };
  }

  const storedResultTemplates = getStoredSettingsRecord(
    storedSettings.resultTemplates,
  );
  if (storedResultTemplates) {
    const storedConfig = getStoredSettingsRecord(storedResultTemplates.config);
    configs[SETTINGS_CONFIG.resultTemplates.id] = {
      templates: normalizeResultTemplateSettings(storedConfig?.templates),
    };
  }

  collectInpageUiConfigs(storedSettings.inpageUi, configs);

  const storedMcpServer = getStoredSettingsRecord(storedSettings.mcpServer);
  if (storedMcpServer) {
    configs[SETTINGS_CONFIG.mcpServer.id] =
      getStoredSettingsRecord(storedMcpServer.config) ??
      SETTINGS_CONFIG.mcpServer.config;
  }

  const storedMobileApp = getStoredSettingsRecord(storedSettings.mobileApp);
  if (storedMobileApp) {
    configs[SETTINGS_CONFIG.mobileApp.id] =
      getStoredSettingsRecord(storedMobileApp.config) ??
      SETTINGS_CONFIG.mobileApp.config;
  }

  return configs;
}

export function getHideScrollbarsSetting(
  config: Record<string, unknown> | undefined,
): UserSettings["hideScrollbars"] {
  return {
    ...SETTINGS_CONFIG.hideScrollbars,
    config: { enabled: config?.enabled === true },
  };
}

export function hydrateUserSettingsFromStorage(
  storedSettings: UserSettings | StoredSettingsRecord | null | undefined,
): UserSettings {
  const storedConfigs = extractPersistedConfigs(storedSettings);

  const shortcutsId = SETTINGS_CONFIG.shortcuts.id;
  const storedShortcutsConfig = storedConfigs[shortcutsId] as
    { enabled?: boolean; blocklist?: string[] } | undefined;
  const shortcutConfig = {
    enabled:
      storedShortcutsConfig?.enabled ??
      SETTINGS_CONFIG.shortcuts.config.enabled,
    blocklist:
      storedShortcutsConfig?.blocklist ??
      SETTINGS_CONFIG.shortcuts.config.blocklist,
  };
  const shortcutActions: UserSettings["shortcuts"]["actions"] = [];
  for (const actionDefault of SETTINGS_CONFIG.shortcuts.actions) {
    const actionStored = storedConfigs[actionDefault.id] as
      { enabled?: boolean; shortcut?: string[] } | undefined;
    const shortcutArray =
      actionStored?.shortcut ?? actionDefault.config.shortcut;
    const shortcut: [string, string] =
      shortcutArray && shortcutArray.length >= 2
        ? [shortcutArray[0], shortcutArray[1]]
        : [actionDefault.config.shortcut[0], actionDefault.config.shortcut[1]];

    shortcutActions.push({
      id: actionDefault.id,
      label: actionDefault.label,
      description: actionDefault.description,
      config: {
        enabled: actionStored?.enabled ?? actionDefault.config.enabled,
        shortcut,
      },
    });
  }

  const storedHighlightColorsConfig = storedConfigs[
    SETTINGS_CONFIG.highlightColors.id
  ] as
    | {
        colors?: Record<number, { id: string; label: string; value: string }>;
        defaultColor?: number;
      }
    | undefined;
  const defaultHighlightColors = SETTINGS_CONFIG.highlightColors.config
    .colors as Record<number, { id: string; label: string; value: string }>;
  const storedColors = storedHighlightColorsConfig?.colors ?? {};
  const mergedColors: Record<
    number,
    { id: string; label: string; value: string }
  > = {};
  for (const [key, defaultColor] of Object.entries(defaultHighlightColors)) {
    const numKey = Number(key);
    if (Number.isFinite(numKey)) {
      mergedColors[numKey] = storedColors[numKey] ?? defaultColor;
    }
  }
  for (const [key, storedColor] of Object.entries(storedColors)) {
    const numKey = Number(key);
    if (Number.isFinite(numKey) && !mergedColors[numKey]) {
      mergedColors[numKey] = storedColor;
    }
  }
  const localDefaultColor =
    storedHighlightColorsConfig?.defaultColor ??
    SETTINGS_CONFIG.highlightColors.localConfig.defaultColor;

  const storedSearchResultDateFormatConfig = storedConfigs[
    SETTINGS_CONFIG.searchResultDateFormat.id
  ] as Partial<SearchResultDateFormatConfig> | undefined;

  const storedResultTemplatesConfig = storedConfigs[
    SETTINGS_CONFIG.resultTemplates.id
  ] as Partial<ResultTemplatesConfig> | undefined;
  const storedMobileAppConfig = storedConfigs[SETTINGS_CONFIG.mobileApp.id] as
    { lastSeenAt?: unknown } | undefined;

  const storedXIntegration = getStoredSettingsRecord(
    storedSettings?.xIntegration,
  );
  const storedXIntegrationConfig =
    getStoredSettingsRecord(storedXIntegration?.config) ?? storedXIntegration;
  const enabledSaveTypes = Array.isArray(
    storedXIntegrationConfig?.enabledSaveTypes,
  )
    ? Array.from(
        new Set(
          storedXIntegrationConfig.enabledSaveTypes.filter(isSpecialTagType),
        ),
      )
    : [...SETTINGS_CONFIG.xIntegration.config.enabledSaveTypes];
  const xIntegrationEnabled =
    typeof storedXIntegrationConfig?.enabled === "boolean"
      ? storedXIntegrationConfig.enabled
      : SETTINGS_CONFIG.xIntegration.config.enabled;

  const featureFlagsConfig = normalizeFeatureFlagSettingsConfig(
    storedConfigs[SETTINGS_CONFIG.featureFlags.id],
  );
  const inpageUiItems = hydrateInpageUiSettings(storedConfigs);

  const settings: UserSettings = {
    shortcuts: {
      id: SETTINGS_CONFIG.shortcuts.id,
      label: SETTINGS_CONFIG.shortcuts.label,
      description: SETTINGS_CONFIG.shortcuts.description,
      config: shortcutConfig,
      actions: shortcutActions,
    },
    highlightColors: {
      id: SETTINGS_CONFIG.highlightColors.id,
      label: SETTINGS_CONFIG.highlightColors.label,
      description: SETTINGS_CONFIG.highlightColors.description,
      config: {
        colors: mergedColors,
      },
      localConfig: {
        defaultColor:
          typeof localDefaultColor === "number"
            ? localDefaultColor
            : SETTINGS_CONFIG.highlightColors.localConfig.defaultColor,
      },
    },
    searchResultDateFormat: {
      id: SETTINGS_CONFIG.searchResultDateFormat.id,
      label: SETTINGS_CONFIG.searchResultDateFormat.label,
      description: SETTINGS_CONFIG.searchResultDateFormat.description,
      config: {
        shortDatePattern:
          storedSearchResultDateFormatConfig?.shortDatePattern ??
          SETTINGS_CONFIG.searchResultDateFormat.config.shortDatePattern,
        longDatePattern:
          storedSearchResultDateFormatConfig?.longDatePattern ??
          SETTINGS_CONFIG.searchResultDateFormat.config.longDatePattern,
      },
    },
    hideScrollbars: getHideScrollbarsSetting(
      storedConfigs[SETTINGS_CONFIG.hideScrollbars.id],
    ),
    xIntegration: {
      id: SETTINGS_CONFIG.xIntegration.id,
      label: SETTINGS_CONFIG.xIntegration.label,
      description: SETTINGS_CONFIG.xIntegration.description,
      config: {
        enabled: xIntegrationEnabled,
        enabledSaveTypes,
      },
    },
    ...hydrateSocialIntegrationSettingsFromStorage(storedConfigs),
    aiChat: hydrateAIChatSettings(storedConfigs[SETTINGS_CONFIG.aiChat.id]),
    featureFlags: {
      ...SETTINGS_CONFIG.featureFlags,
      config: featureFlagsConfig,
    },
    kindleImport: hydrateKindleImportSettings(
      storedConfigs[SETTINGS_CONFIG.kindleImport.id],
    ),
    resultTemplates: {
      ...SETTINGS_CONFIG.resultTemplates,
      config: {
        templates: normalizeResultTemplateSettings(
          storedResultTemplatesConfig?.templates,
        ),
      },
    },
    inpageUi: inpageUiItems,
    mcpServer: {
      ...SETTINGS_CONFIG.mcpServer,
      config: {
        ...SETTINGS_CONFIG.mcpServer.config,
        ...(storedConfigs[SETTINGS_CONFIG.mcpServer.id] as {
          apiKey?: string;
        }),
      },
    },
    mobileApp: {
      ...SETTINGS_CONFIG.mobileApp,
      config: {
        lastSeenAt:
          typeof storedMobileAppConfig?.lastSeenAt === "string"
            ? storedMobileAppConfig.lastSeenAt
            : null,
      },
    },
  };

  if (isStoredSettingsRecord(storedSettings)) {
    for (const key of PRESERVED_SETTINGS_KEYS) {
      const value = storedSettings[key];
      if (value !== undefined) {
        (settings as unknown as Record<string, unknown>)[key] = value;
      }
    }
  }

  return settings;
}

export function sanitizeUserSettingsForProfileCache(
  storedSettings: UserSettings | StoredSettingsRecord | null | undefined,
): UserSettings {
  const settings = hydrateUserSettingsFromStorage(storedSettings);
  // Match memex_sanitize_user_settings_for_page_cache: omit one-time
  // migration blobs from cached/API payloads; UsersStorage still preserves
  // them from the database row on write via hydrateUserSettingsFromStorage.
  delete settings.firestoreMigrationV1;
  delete settings.firestoreMigrationV1Execution;

  return {
    ...settings,
    mcpConnected: normalizeMcpConnectedProviders(storedSettings?.mcpConnected),
    aiChat: {
      ...settings.aiChat,
      config: {
        ...settings.aiChat.config,
        openRouterApiKey: "",
        openRouterApiKeyStatus: normalizeOpenRouterApiKeyStatus(
          settings.aiChat.config.openRouterApiKeyStatus,
          settings.aiChat.config.openRouterApiKey,
        ),
      },
    },
    mcpServer: {
      ...settings.mcpServer,
      config: {
        ...settings.mcpServer.config,
        apiKey: "",
      },
    },
  };
}

export function sanitizeOpenRouterApiKeyForClientSettings(
  storedSettings: UserSettings | StoredSettingsRecord | null | undefined,
): UserSettings {
  const settings = hydrateUserSettingsFromStorage(storedSettings);

  return {
    ...settings,
    aiChat: {
      ...settings.aiChat,
      config: {
        ...settings.aiChat.config,
        openRouterApiKey: "",
        openRouterApiKeyStatus: normalizeOpenRouterApiKeyStatus(
          settings.aiChat.config.openRouterApiKeyStatus,
          settings.aiChat.config.openRouterApiKey,
        ),
      },
    },
  };
}

export function preserveSensitiveUserSettings(params: {
  currentSettings?: UserSettings | StoredSettingsRecord | null;
  nextSettings: StoredSettingsRecord;
}): StoredSettingsRecord {
  const currentConfigs = extractPersistedConfigs(params.currentSettings);
  const nextSettings = { ...params.nextSettings };

  for (const [settingsId, configKeys] of Object.entries(
    SENSITIVE_SETTINGS_CONFIG_KEYS,
  )) {
    const currentConfig = currentConfigs[settingsId];
    if (!currentConfig) {
      continue;
    }

    const nextConfig = {
      ...(getStoredSettingsRecord(nextSettings[settingsId]) ?? {}),
    };

    for (const configKey of configKeys) {
      const currentValue = currentConfig[configKey];
      const nextValue = nextConfig[configKey];
      if (
        typeof currentValue === "string" &&
        currentValue.length > 0 &&
        (nextValue === undefined || nextValue === "")
      ) {
        nextConfig[configKey] = currentValue;
      }
    }

    nextSettings[settingsId] = nextConfig;
  }

  return nextSettings;
}
