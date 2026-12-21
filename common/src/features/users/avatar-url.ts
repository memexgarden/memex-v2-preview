import {
    getMemexPublicAssetPathFromUrl,
    getPublicAssetUrl,
} from '@app/common/utils/image-url'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'

export const MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000

export function getMemexUserAvatarAssetPath(userId: string): string {
    return `images/avatars/memex/${userId}/avatar`
}

export function getMemexUserBannerAssetPath(userId: string): string {
    return `images/banners/memex/${userId}/banner`
}

export function getMemexUserAvatarUrl(
    userId: string,
    runtimeConfig: ImageUrlRuntimeConfig,
): string {
    return getPublicAssetUrl(
        {
            path: getMemexUserAvatarAssetPath(userId),
            profile: 'original',
        },
        runtimeConfig,
    )
}

export function getMemexUserBannerUrl(
    userId: string,
    runtimeConfig: ImageUrlRuntimeConfig,
): string {
    return getPublicAssetUrl(
        {
            path: getMemexUserBannerAssetPath(userId),
            profile: 'original',
        },
        runtimeConfig,
    )
}

function getMemexUserAvatarAssetPathFromUrl(
    url: URL,
    runtimeConfig: ImageUrlRuntimeConfig,
): string | null {
    const assetPath = getMemexPublicAssetPathFromUrl(url, runtimeConfig)
    return assetPath?.startsWith('images/avatars/memex/') ? assetPath : null
}

export function removeMemexUserAvatarTransformParams(
    picture: string | null,
    runtimeConfig: ImageUrlRuntimeConfig,
): string | null {
    if (!picture) {
        return null
    }

    let url: URL
    try {
        url = new URL(picture)
    } catch {
        return picture
    }

    const avatarAssetPath = getMemexUserAvatarAssetPathFromUrl(
        url,
        runtimeConfig,
    )
    if (!avatarAssetPath) {
        return picture
    }

    return getPublicAssetUrl(
        {
            path: avatarAssetPath,
            profile: 'original',
        },
        runtimeConfig,
    )
}
