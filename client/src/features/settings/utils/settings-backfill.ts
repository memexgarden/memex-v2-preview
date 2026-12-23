import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import type {
  FeatureFlagsConfig,
  KindleImportConfig,
  SearchResultDateFormatConfig,
  UserSettings,
  XIntegrationConfig,
} from "@app/common/features/users/types";
import {
  getHideScrollbarsSetting,
  serializeUserSettingsForStorage,
} from "@app/common/features/core/utils/settings/user-settings-serialization";
import { hydrateInpageUiSettings } from "@app/common/features/core/utils/settings/inpage-ui-settings";
import { isSpecialTagType } from "@app/common/features/content-tags/types";
import { normalizeFeatureFlagSettingsConfig } from "@app/common/features/feature-flags/types";
import {
  normalizeResultTemplateSettings,
  type ResultTemplatesConfig,
} from "@app/common/features/result-templates/types";
import {
  backfillFacebookReelsIntegration,
  backfillInstagramIntegration,
  backfillTikTokIntegration,
  backfillYoutubeShortsIntegration,
  type PersistedSettingsConfig,
} from "./social-integrations";
import { backfillAIChat } from "./ai-chat-settings-backfill";

export function backfillSettings(
  storedSettings: UserSettings | null | undefined,
): UserSettings {
  const storedConfigs = storedSettings
    ? buildSettingsConfig(storedSettings)
    : {};
  const shortcuts = backfillShortcuts(storedConfigs);
  const highlightColors = backfillHighlightColors(storedConfigs);
  const searchResultDateFormat = backfillSearchResultDateFormat(storedConfigs);
  const xIntegration = backfillXIntegration(storedConfigs);
  const instagramIntegration = backfillInstagramIntegration(storedConfigs);
  const tiktokIntegration = backfillTikTokIntegration(storedConfigs);
  const facebookReelsIntegration =
    backfillFacebookReelsIntegration(storedConfigs);
  const youtubeShortsIntegration =
    backfillYoutubeShortsIntegration(storedConfigs);
  const aiChat = backfillAIChat(storedConfigs);
  const featureFlags = backfillFeatureFlags(storedConfigs);
  const kindleImport = backfillKindleImport(storedConfigs);
  const resultTemplates = backfillResultTemplates(storedConfigs);
  const inpageUi = hydrateInpageUiSettings(storedConfigs);
  const mcpServer = backfillMcpServer(storedConfigs);
  const mobileApp = backfillMobileApp(storedConfigs);
  return {
    mcpConnected: storedSettings?.mcpConnected,
    shortcuts,
    highlightColors,
    searchResultDateFormat,
    hideScrollbars: getHideScrollbarsSetting(
      storedConfigs[SETTINGS_CONFIG.hideScrollbars.id],
    ),
    xIntegration,
    instagramIntegration,
    tiktokIntegration,
    facebookReelsIntegration,
    youtubeShortsIntegration,
    aiChat,
    featureFlags,
    kindleImport,
    resultTemplates,
    inpageUi,
    mcpServer,
    mobileApp,
  };
}
export function buildSettingsConfig(
  storedSettings: UserSettings | null | undefined,
): PersistedSettingsConfig {
  const configs = serializeUserSettingsForStorage(storedSettings);
  if (storedSettings) {
    // Runtime connections and joined shortlist details must survive
    // UI edits; storage omits them when persisting.
    configs[SETTINGS_CONFIG.aiChat.id] = {
      ...configs[SETTINGS_CONFIG.aiChat.id],
      aiProviderConnections: storedSettings.aiChat.config.aiProviderConnections,
      selectedModelDetails: storedSettings.aiChat.config.selectedModelDetails,
    };
  }
  return configs;
}
function backfillShortcuts(
  storedConfigs: PersistedSettingsConfig,
): UserSettings["shortcuts"] {
  const shortcutsId = SETTINGS_CONFIG.shortcuts.id;
  const storedConfig = storedConfigs[shortcutsId] as
    | {
        enabled?: boolean;
        blocklist?: string[];
      }
    | undefined;
  const defaultConfig = SETTINGS_CONFIG.shortcuts.config;
  const config = {
    enabled: storedConfig?.enabled ?? defaultConfig.enabled,
    blocklist: storedConfig?.blocklist ?? defaultConfig.blocklist,
  };
  const actions: UserSettings["shortcuts"]["actions"] = [];
  for (const actionDefault of SETTINGS_CONFIG.shortcuts.actions) {
    const actionStored = storedConfigs[actionDefault.id] as
      | {
          enabled?: boolean;
          shortcut?: string[];
        }
      | undefined;
    const actionDefaultConfig = actionDefault.config;
    const shortcutArray =
      actionStored?.shortcut ?? actionDefaultConfig.shortcut;
    const shortcut: [string, string] =
      shortcutArray && shortcutArray.length >= 2
        ? [shortcutArray[0], shortcutArray[1]]
        : [actionDefaultConfig.shortcut[0], actionDefaultConfig.shortcut[1]];
    actions.push({
      id: actionDefault.id,
      label: actionDefault.label,
      description: actionDefault.description,
      config: {
        enabled: actionStored?.enabled ?? actionDefaultConfig.enabled,
        shortcut,
      },
    });
  }
  return {
    id: SETTINGS_CONFIG.shortcuts.id,
    label: SETTINGS_CONFIG.shortcuts.label,
    description: SETTINGS_CONFIG.shortcuts.description,
    config,
    actions,
  };
}
function backfillHighlightColors(
  storedConfigs: PersistedSettingsConfig,
): UserSettings["highlightColors"] {
  const highlightColorsId = SETTINGS_CONFIG.highlightColors.id;
  const storedConfig = storedConfigs[highlightColorsId] as
    | {
        colors?: Record<
          number,
          {
            id: string;
            label: string;
            value: string;
          }
        >;
        defaultColor?: number;
      }
    | undefined;
  const defaultConfig = SETTINGS_CONFIG.highlightColors.config;
  const defaultLocalConfig = SETTINGS_CONFIG.highlightColors.localConfig;
  const defaultColors = defaultConfig.colors as Record<
    number,
    {
      id: string;
      label: string;
      value: string;
    }
  >;
  const storedColors = storedConfig?.colors ?? {};
  const mergedColors: Record<
    number,
    {
      id: string;
      label: string;
      value: string;
    }
  > = {};
  for (const [key, defaultColor] of Object.entries(defaultColors)) {
    const numKey = Number(key);
    if (Number.isFinite(numKey)) {
      const storedColor = storedColors[numKey];
      mergedColors[numKey] = storedColor ?? defaultColor;
    }
  }
  for (const [key, storedColor] of Object.entries(storedColors)) {
    const numKey = Number(key);
    if (Number.isFinite(numKey) && !mergedColors[numKey]) {
      mergedColors[numKey] = storedColor;
    }
  }
  const localDefaultColor =
    storedConfig?.defaultColor ?? defaultLocalConfig.defaultColor;
  const resolvedLocalDefaultColor =
    typeof localDefaultColor === "number"
      ? localDefaultColor
      : defaultLocalConfig.defaultColor;
  return {
    id: SETTINGS_CONFIG.highlightColors.id,
    label: SETTINGS_CONFIG.highlightColors.label,
    description: SETTINGS_CONFIG.highlightColors.description,
    config: {
      colors: mergedColors,
    },
    localConfig: {
      defaultColor: resolvedLocalDefaultColor,
    },
  };
}
function backfillSearchResultDateFormat(
  storedConfigs: PersistedSettingsConfig,
): UserSettings["searchResultDateFormat"] {
  const searchResultDateFormatId = SETTINGS_CONFIG.searchResultDateFormat.id;
  const storedConfig = storedConfigs[searchResultDateFormatId] as
    Partial<SearchResultDateFormatConfig> | undefined;
  return {
    id: SETTINGS_CONFIG.searchResultDateFormat.id,
    label: SETTINGS_CONFIG.searchResultDateFormat.label,
    description: SETTINGS_CONFIG.searchResultDateFormat.description,
    config: {
      shortDatePattern:
        storedConfig?.shortDatePattern ??
        SETTINGS_CONFIG.searchResultDateFormat.config.shortDatePattern,
      longDatePattern:
        storedConfig?.longDatePattern ??
        SETTINGS_CONFIG.searchResultDateFormat.config.longDatePattern,
    },
  };
}
function backfillXIntegration(
  storedConfigs: PersistedSettingsConfig,
): UserSettings["xIntegration"] {
  const xIntegrationId = SETTINGS_CONFIG.xIntegration.id;
  const storedConfig = storedConfigs[xIntegrationId] as
    Partial<XIntegrationConfig> | undefined;
  const enabledSaveTypes = Array.isArray(storedConfig?.enabledSaveTypes)
    ? Array.from(
        new Set(storedConfig.enabledSaveTypes.filter(isSpecialTagType)),
      )
    : [...SETTINGS_CONFIG.xIntegration.config.enabledSaveTypes];
  const enabled =
    typeof storedConfig?.enabled === "boolean"
      ? storedConfig.enabled
      : SETTINGS_CONFIG.xIntegration.config.enabled;
  return {
    id: SETTINGS_CONFIG.xIntegration.id,
    label: SETTINGS_CONFIG.xIntegration.label,
    description: SETTINGS_CONFIG.xIntegration.description,
    config: {
      enabled,
      enabledSaveTypes,
    },
  };
}
function backfillFeatureFlags(
  storedConfigs: PersistedSettingsConfig,
): UserSettings["featureFlags"] {
  const featureFlagsId = SETTINGS_CONFIG.featureFlags.id;
  const storedConfig = storedConfigs[featureFlagsId] as
    Partial<FeatureFlagsConfig> | undefined;
  return {
    ...SETTINGS_CONFIG.featureFlags,
    config: normalizeFeatureFlagSettingsConfig(storedConfig),
  };
}
function backfillKindleImport(
  storedConfigs: PersistedSettingsConfig,
): UserSettings["kindleImport"] {
  const kindleImportId = SETTINGS_CONFIG.kindleImport.id;
  const storedConfig = storedConfigs[kindleImportId] as
    Partial<KindleImportConfig> | undefined;
  const defaultConfig = SETTINGS_CONFIG.kindleImport.config;
  const syncsPerDay =
    typeof storedConfig?.syncsPerDay === "number" &&
    Number.isFinite(storedConfig.syncsPerDay)
      ? Math.max(1, Math.min(24, Math.round(storedConfig.syncsPerDay)))
      : defaultConfig.syncsPerDay;
  const marketplaceDomain =
    typeof storedConfig?.marketplaceDomain === "string" ||
    storedConfig?.marketplaceDomain === null
      ? storedConfig.marketplaceDomain
      : defaultConfig.marketplaceDomain;
  const lastSyncAt =
    typeof storedConfig?.lastSyncAt === "string" ||
    storedConfig?.lastSyncAt === null
      ? storedConfig.lastSyncAt
      : defaultConfig.lastSyncAt;
  return {
    ...SETTINGS_CONFIG.kindleImport,
    config: {
      enabled: storedConfig?.enabled ?? defaultConfig.enabled,
      syncsPerDay,
      marketplaceDomain,
      lastSyncAt,
      status: storedConfig?.status ?? defaultConfig.status,
      errorMessage: storedConfig?.errorMessage ?? defaultConfig.errorMessage,
    },
  };
}
function backfillResultTemplates(
  storedConfigs: PersistedSettingsConfig,
): UserSettings["resultTemplates"] {
  const storedConfig = storedConfigs[SETTINGS_CONFIG.resultTemplates.id] as
    Partial<ResultTemplatesConfig> | undefined;
  return {
    ...SETTINGS_CONFIG.resultTemplates,
    config: {
      templates: normalizeResultTemplateSettings(storedConfig?.templates),
    },
  };
}
function backfillMcpServer(
  storedConfigs: PersistedSettingsConfig,
): UserSettings["mcpServer"] {
  const mcpServerId = SETTINGS_CONFIG.mcpServer.id;
  const storedConfig = storedConfigs[mcpServerId] as {
    apiKey?: string;
  };
  return {
    ...SETTINGS_CONFIG.mcpServer,
    config: {
      ...SETTINGS_CONFIG.mcpServer.config,
      ...storedConfig,
    },
  };
}
function backfillMobileApp(
  storedConfigs: PersistedSettingsConfig,
): UserSettings["mobileApp"] {
  const storedConfig = storedConfigs[SETTINGS_CONFIG.mobileApp.id] as
    | {
        lastSeenAt?: unknown;
      }
    | undefined;
  return {
    ...SETTINGS_CONFIG.mobileApp,
    config: {
      lastSeenAt:
        typeof storedConfig?.lastSeenAt === "string"
          ? storedConfig.lastSeenAt
          : null,
    },
  };
}
export async function buildSettingsFromStorageConfig(
  storedConfigs: PersistedSettingsConfig,
): Promise<UserSettings> {
  const shortcuts = backfillShortcuts(storedConfigs);
  const highlightColors = backfillHighlightColors(storedConfigs);
  const searchResultDateFormat = backfillSearchResultDateFormat(storedConfigs);
  const xIntegration = backfillXIntegration(storedConfigs);
  const instagramIntegration = backfillInstagramIntegration(storedConfigs);
  const tiktokIntegration = backfillTikTokIntegration(storedConfigs);
  const facebookReelsIntegration =
    backfillFacebookReelsIntegration(storedConfigs);
  const youtubeShortsIntegration =
    backfillYoutubeShortsIntegration(storedConfigs);
  const aiChat = backfillAIChat(storedConfigs);
  const featureFlags = backfillFeatureFlags(storedConfigs);
  const kindleImport = backfillKindleImport(storedConfigs);
  const resultTemplates = backfillResultTemplates(storedConfigs);
  const inpageUi = hydrateInpageUiSettings(storedConfigs);
  const mcpServer = backfillMcpServer(storedConfigs);
  const mobileApp = backfillMobileApp(storedConfigs);
  return {
    shortcuts,
    highlightColors,
    searchResultDateFormat,
    hideScrollbars: getHideScrollbarsSetting(
      storedConfigs[SETTINGS_CONFIG.hideScrollbars.id],
    ),
    xIntegration,
    instagramIntegration,
    tiktokIntegration,
    facebookReelsIntegration,
    youtubeShortsIntegration,
    aiChat,
    featureFlags,
    kindleImport,
    resultTemplates,
    inpageUi,
    mcpServer,
    mobileApp,
  };
}
