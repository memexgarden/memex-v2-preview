import { SETTINGS_CONFIG } from '@app/common/features/users/types'
import type {
    FacebookReelsIntegrationConfig,
    InstagramIntegrationConfig,
    TikTokIntegrationConfig,
    UserSettings,
    YoutubeShortsIntegrationConfig,
} from '@app/common/features/users/types'
import {
    isFacebookReelSaveType,
    isInstagramSaveType,
    isTikTokSaveType,
    isYoutubeShortsSaveType,
} from '@app/common/features/page-interactions/constants'

export type PersistedSettingsConfig = Record<string, Record<string, unknown>>

export function backfillInstagramIntegration(
    storedConfigs: PersistedSettingsConfig,
): UserSettings['instagramIntegration'] {
    const instagramIntegrationId = SETTINGS_CONFIG.instagramIntegration.id
    const storedConfig = storedConfigs[instagramIntegrationId] as
        | Partial<InstagramIntegrationConfig>
        | undefined
    const enabledSaveTypes = Array.isArray(storedConfig?.enabledSaveTypes)
        ? Array.from(
              new Set(
                  storedConfig.enabledSaveTypes.filter(isInstagramSaveType),
              ),
          )
        : [...SETTINGS_CONFIG.instagramIntegration.config.enabledSaveTypes]
    return {
        id: SETTINGS_CONFIG.instagramIntegration.id,
        label: SETTINGS_CONFIG.instagramIntegration.label,
        description: SETTINGS_CONFIG.instagramIntegration.description,
        config: {
            enabledSaveTypes,
        },
    }
}

export function backfillTikTokIntegration(
    storedConfigs: PersistedSettingsConfig,
): UserSettings['tiktokIntegration'] {
    const storedConfig = storedConfigs[SETTINGS_CONFIG.tiktokIntegration.id] as
        | Partial<TikTokIntegrationConfig>
        | undefined
    const enabledSaveTypes = Array.isArray(storedConfig?.enabledSaveTypes)
        ? Array.from(
              new Set(storedConfig.enabledSaveTypes.filter(isTikTokSaveType)),
          )
        : [...SETTINGS_CONFIG.tiktokIntegration.config.enabledSaveTypes]
    return {
        ...SETTINGS_CONFIG.tiktokIntegration,
        config: {
            enabledSaveTypes,
        },
    }
}

export function backfillFacebookReelsIntegration(
    storedConfigs: PersistedSettingsConfig,
): UserSettings['facebookReelsIntegration'] {
    const storedConfig = storedConfigs[
        SETTINGS_CONFIG.facebookReelsIntegration.id
    ] as Partial<FacebookReelsIntegrationConfig> | undefined
    const enabledSaveTypes = Array.isArray(storedConfig?.enabledSaveTypes)
        ? Array.from(
              new Set(
                  storedConfig.enabledSaveTypes.filter(isFacebookReelSaveType),
              ),
          )
        : [...SETTINGS_CONFIG.facebookReelsIntegration.config.enabledSaveTypes]
    return {
        ...SETTINGS_CONFIG.facebookReelsIntegration,
        config: {
            enabledSaveTypes,
        },
    }
}

export function backfillYoutubeShortsIntegration(
    storedConfigs: PersistedSettingsConfig,
): UserSettings['youtubeShortsIntegration'] {
    const storedConfig = storedConfigs[
        SETTINGS_CONFIG.youtubeShortsIntegration.id
    ] as Partial<YoutubeShortsIntegrationConfig> | undefined
    const enabledSaveTypes = Array.isArray(storedConfig?.enabledSaveTypes)
        ? Array.from(
              new Set(
                  storedConfig.enabledSaveTypes.filter(isYoutubeShortsSaveType),
              ),
          )
        : [...SETTINGS_CONFIG.youtubeShortsIntegration.config.enabledSaveTypes]
    return {
        ...SETTINGS_CONFIG.youtubeShortsIntegration,
        config: {
            enabledSaveTypes,
        },
    }
}
