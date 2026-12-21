import {
    FACEBOOK_REEL_SAVE_TYPES,
    INSTAGRAM_SAVE_TYPES,
    SPECIAL_TAG_TYPES,
    TIKTOK_SAVE_TYPES,
    YOUTUBE_SHORTS_SAVE_TYPES,
    type FacebookReelSaveType,
    type InstagramSaveType,
    type TikTokSaveType,
    type TwitterSaveType,
    type YoutubeShortsSaveType,
} from '@app/common/features/page-interactions/constants'
import { hydrateUserSettingsFromStorage } from '@app/common/features/users/settings-storage'
import {
    SETTINGS_CONFIG,
    type UserSettings,
} from '@app/common/features/users/types'

function toggleSaveType<T>(
    currentEnabledSaveTypes: readonly T[],
    orderedSaveTypes: readonly T[],
    saveType: T,
    enabled: boolean,
): T[] {
    const nextEnabledSaveTypes = new Set(currentEnabledSaveTypes)
    if (enabled) {
        nextEnabledSaveTypes.add(saveType)
    } else {
        nextEnabledSaveTypes.delete(saveType)
    }
    return orderedSaveTypes.filter((type) => nextEnabledSaveTypes.has(type))
}

export function buildNextXIntegrationSaveTypes(
    settings: UserSettings,
    saveType: TwitterSaveType,
    enabled: boolean,
): TwitterSaveType[] {
    const current =
        settings.xIntegration.config.enabledSaveTypes ??
        SETTINGS_CONFIG.xIntegration.config.enabledSaveTypes
    return toggleSaveType(current, SPECIAL_TAG_TYPES, saveType, enabled)
}

export function buildNextInstagramIntegrationSaveTypes(
    settings: UserSettings,
    saveType: InstagramSaveType,
    enabled: boolean,
): InstagramSaveType[] {
    const current =
        settings.instagramIntegration.config.enabledSaveTypes ??
        SETTINGS_CONFIG.instagramIntegration.config.enabledSaveTypes
    return toggleSaveType(current, INSTAGRAM_SAVE_TYPES, saveType, enabled)
}

export function buildNextTikTokIntegrationSaveTypes(
    settings: UserSettings,
    saveType: TikTokSaveType,
    enabled: boolean,
): TikTokSaveType[] {
    return toggleSaveType(
        hydrateUserSettingsFromStorage(settings).tiktokIntegration.config
            .enabledSaveTypes,
        TIKTOK_SAVE_TYPES,
        saveType,
        enabled,
    )
}

export function buildNextFacebookReelsIntegrationSaveTypes(
    settings: UserSettings,
    saveType: FacebookReelSaveType,
    enabled: boolean,
): FacebookReelSaveType[] {
    return toggleSaveType(
        hydrateUserSettingsFromStorage(settings).facebookReelsIntegration.config
            .enabledSaveTypes,
        FACEBOOK_REEL_SAVE_TYPES,
        saveType,
        enabled,
    )
}

export function buildNextYoutubeShortsIntegrationSaveTypes(
    settings: UserSettings,
    saveType: YoutubeShortsSaveType,
    enabled: boolean,
): YoutubeShortsSaveType[] {
    return toggleSaveType(
        hydrateUserSettingsFromStorage(settings).youtubeShortsIntegration.config
            .enabledSaveTypes,
        YOUTUBE_SHORTS_SAVE_TYPES,
        saveType,
        enabled,
    )
}
