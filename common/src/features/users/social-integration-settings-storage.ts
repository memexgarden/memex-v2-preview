import {
    isFacebookReelSaveType,
    isInstagramSaveType,
    isTikTokSaveType,
    isYoutubeShortsSaveType,
} from '@app/common/features/content-tags/types'
import {
    SETTINGS_CONFIG,
    type FacebookReelsIntegrationConfig,
    type InstagramIntegrationConfig,
    type TikTokIntegrationConfig,
    type UserSettings,
    type YoutubeShortsIntegrationConfig,
} from './types'

type StoredSettingsRecord = Record<string, unknown>
type PersistedSettingsConfig = Record<string, Record<string, unknown>>

function getStoredSettingsRecord(
    value: unknown,
): StoredSettingsRecord | undefined {
    return !!value && typeof value === 'object' && !Array.isArray(value)
        ? (value as StoredSettingsRecord)
        : undefined
}

function normalizeEnabledSaveTypes<TSaveType extends string>(params: {
    storedConfig:
        | {
              enabledSaveTypes?: unknown
              config?: { enabledSaveTypes?: unknown }
          }
        | undefined
    isSaveType: (value: unknown) => value is TSaveType
    defaultSaveTypes: readonly TSaveType[]
}): TSaveType[] {
    // Scoped mobile page-bridge reads return only the site's hydrated slice
    // ({ config: { enabledSaveTypes } }) without top-level shortcuts/inpageUi.
    const rawEnabledSaveTypes = Array.isArray(
        params.storedConfig?.enabledSaveTypes,
    )
        ? params.storedConfig.enabledSaveTypes
        : params.storedConfig?.config?.enabledSaveTypes
    return Array.isArray(rawEnabledSaveTypes)
        ? Array.from(new Set(rawEnabledSaveTypes.filter(params.isSaveType)))
        : [...params.defaultSaveTypes]
}

export function serializeSocialIntegrationSettingsForStorage(
    storedSettings: UserSettings,
): PersistedSettingsConfig {
    const configs: PersistedSettingsConfig = {}

    const storedInstagramIntegration = getStoredSettingsRecord(
        storedSettings.instagramIntegration,
    )
    if (storedInstagramIntegration) {
        configs[SETTINGS_CONFIG.instagramIntegration.id] =
            getStoredSettingsRecord(storedInstagramIntegration.config) ??
            SETTINGS_CONFIG.instagramIntegration.config
    }

    const storedTikTokIntegration = getStoredSettingsRecord(
        storedSettings.tiktokIntegration,
    )
    if (storedTikTokIntegration) {
        configs[SETTINGS_CONFIG.tiktokIntegration.id] =
            getStoredSettingsRecord(storedTikTokIntegration.config) ??
            SETTINGS_CONFIG.tiktokIntegration.config
    }

    const storedFacebookReelsIntegration = getStoredSettingsRecord(
        storedSettings.facebookReelsIntegration,
    )
    if (storedFacebookReelsIntegration) {
        configs[SETTINGS_CONFIG.facebookReelsIntegration.id] =
            getStoredSettingsRecord(storedFacebookReelsIntegration.config) ??
            SETTINGS_CONFIG.facebookReelsIntegration.config
    }

    const storedYoutubeShortsIntegration = getStoredSettingsRecord(
        storedSettings.youtubeShortsIntegration,
    )
    if (storedYoutubeShortsIntegration) {
        configs[SETTINGS_CONFIG.youtubeShortsIntegration.id] =
            getStoredSettingsRecord(storedYoutubeShortsIntegration.config) ??
            SETTINGS_CONFIG.youtubeShortsIntegration.config
    }

    return configs
}

export function hydrateSocialIntegrationSettingsFromStorage(
    storedConfigs: PersistedSettingsConfig,
): Pick<
    UserSettings,
    | 'instagramIntegration'
    | 'tiktokIntegration'
    | 'facebookReelsIntegration'
    | 'youtubeShortsIntegration'
> {
    const storedInstagramIntegrationConfig = storedConfigs[
        SETTINGS_CONFIG.instagramIntegration.id
    ] as Partial<InstagramIntegrationConfig> | undefined
    const storedTikTokIntegrationConfig = storedConfigs[
        SETTINGS_CONFIG.tiktokIntegration.id
    ] as Partial<TikTokIntegrationConfig> | undefined
    const storedFacebookReelsIntegrationConfig = storedConfigs[
        SETTINGS_CONFIG.facebookReelsIntegration.id
    ] as Partial<FacebookReelsIntegrationConfig> | undefined
    const storedYoutubeShortsIntegrationConfig = storedConfigs[
        SETTINGS_CONFIG.youtubeShortsIntegration.id
    ] as Partial<YoutubeShortsIntegrationConfig> | undefined

    return {
        instagramIntegration: {
            ...SETTINGS_CONFIG.instagramIntegration,
            config: {
                enabledSaveTypes: normalizeEnabledSaveTypes({
                    storedConfig: storedInstagramIntegrationConfig,
                    isSaveType: isInstagramSaveType,
                    defaultSaveTypes:
                        SETTINGS_CONFIG.instagramIntegration.config
                            .enabledSaveTypes,
                }),
            },
        },
        tiktokIntegration: {
            ...SETTINGS_CONFIG.tiktokIntegration,
            config: {
                enabledSaveTypes: normalizeEnabledSaveTypes({
                    storedConfig: storedTikTokIntegrationConfig,
                    isSaveType: isTikTokSaveType,
                    defaultSaveTypes:
                        SETTINGS_CONFIG.tiktokIntegration.config
                            .enabledSaveTypes,
                }),
            },
        },
        facebookReelsIntegration: {
            ...SETTINGS_CONFIG.facebookReelsIntegration,
            config: {
                enabledSaveTypes: normalizeEnabledSaveTypes({
                    storedConfig: storedFacebookReelsIntegrationConfig,
                    isSaveType: isFacebookReelSaveType,
                    defaultSaveTypes:
                        SETTINGS_CONFIG.facebookReelsIntegration.config
                            .enabledSaveTypes,
                }),
            },
        },
        youtubeShortsIntegration: {
            ...SETTINGS_CONFIG.youtubeShortsIntegration,
            config: {
                enabledSaveTypes: normalizeEnabledSaveTypes({
                    storedConfig: storedYoutubeShortsIntegrationConfig,
                    isSaveType: isYoutubeShortsSaveType,
                    defaultSaveTypes:
                        SETTINGS_CONFIG.youtubeShortsIntegration.config
                            .enabledSaveTypes,
                }),
            },
        },
    }
}
