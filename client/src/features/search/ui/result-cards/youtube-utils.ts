import type {
    YoutubeChannelContentEntity,
    YoutubeContentEntity,
} from '@app/common/features/page-interactions/types'
import { mapSharedContentIdDeterministicSync } from '@app/common/features/page-interactions/id-policy'
import {
    getDirectStorageAssetUrl,
    getGlobalImageAssetPath,
    getPublicAssetUrl,
} from '@/utils/image-url'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'
import {
    getYoutubePrimaryThumbnail,
    getYoutubePrimaryThumbnailUrl,
} from '@app/common/features/youtube/utils/media'

const YOUTUBE_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/

function getYoutubeChannelContentEntityId(
    channelId: string | undefined,
): string | undefined {
    const normalizedChannelId = channelId?.trim()
    if (!normalizedChannelId) {
        return undefined
    }

    return mapSharedContentIdDeterministicSync({
        type: 'youtubeChannel',
        externalId: normalizedChannelId,
    })
}

function buildYoutubeThumbnailVariantUrl(
    videoId: string,
    variant: 'maxresdefault' | 'sddefault' | 'hqdefault' | 'default',
    host: 'i.ytimg.com' | 'img.youtube.com' = 'i.ytimg.com',
): string {
    return `https://${host}/vi/${videoId}/${variant}.jpg`
}

export function getYoutubeChannelAvatarUrl(
    entity: Pick<YoutubeContentEntity, 'channel_id' | 'channel_avatar_path'>,
    runtimeConfig: ImageUrlRuntimeConfig,
): string | undefined {
    const channelId = entity.channel_id?.trim()
    const avatarPath = entity.channel_avatar_path?.trim()
    const channelContentEntityId = getYoutubeChannelContentEntityId(channelId)

    if (channelContentEntityId) {
        return getYoutubeChannelStoredAvatarUrl(
            channelContentEntityId,
            runtimeConfig,
        )
    }

    if (!avatarPath || avatarPath.startsWith('http')) {
        return undefined
    }

    return getPublicAssetUrl({ path: avatarPath }, runtimeConfig)
}

export function getYoutubeChannelAvatarFallbackUrls(
    entity: Pick<YoutubeContentEntity, 'channel_id' | 'channel_avatar_path'>,
    runtimeConfig: ImageUrlRuntimeConfig,
): string[] {
    const channelId = entity.channel_id?.trim()
    const avatarPath = entity.channel_avatar_path?.trim()
    const channelContentEntityId = getYoutubeChannelContentEntityId(channelId)

    return [
        channelContentEntityId
            ? getYoutubeChannelDirectAvatarUrl(
                  channelContentEntityId,
                  runtimeConfig,
              )
            : undefined,
        avatarPath && !avatarPath.startsWith('http')
            ? getDirectStorageAssetUrl({ path: avatarPath }, runtimeConfig)
            : undefined,
        avatarPath && !avatarPath.startsWith('http')
            ? getDirectStorageAssetUrl(
                  { path: `images/${avatarPath}` },
                  runtimeConfig,
              )
            : undefined,
    ]
        .filter((candidate): candidate is string => Boolean(candidate))
        .filter((candidate, index, allCandidates) => {
            return allCandidates.indexOf(candidate) === index
        })
}

export function getYoutubeChannelDisplayName(
    entity: YoutubeContentEntity,
): string {
    return (
        entity.channel_title?.trim() || entity.channel_id?.trim() || 'YouTube'
    )
}

export function getYoutubeVideoId(entity: YoutubeContentEntity): string | null {
    const thumbnailMatch =
        getYoutubePrimaryThumbnailUrl(entity)?.match(/\/vi\/([^/]+)/)
    const candidates = [
        entity.external_id,
        thumbnailMatch?.[1],
        entity.id,
    ].filter((candidate): candidate is string => Boolean(candidate))

    for (const candidate of candidates) {
        if (YOUTUBE_VIDEO_ID_PATTERN.test(candidate)) {
            return candidate
        }
    }

    return null
}

export function getYoutubeThumbnailUrl(
    entity: YoutubeContentEntity,
    runtimeConfig: ImageUrlRuntimeConfig,
): string {
    const videoId = getYoutubeVideoId(entity) ?? entity.external_id ?? entity.id
    const primaryThumbnailAssetId =
        getYoutubePrimaryThumbnail(entity)?.asset_id?.trim() || undefined
    if (primaryThumbnailAssetId) {
        return getPublicAssetUrl(
            { path: getGlobalImageAssetPath(primaryThumbnailAssetId) },
            runtimeConfig,
        )
    }

    const primaryThumbnailUrl = getYoutubePrimaryThumbnailUrl(entity)
    if (primaryThumbnailUrl) {
        return primaryThumbnailUrl
    }

    if (YOUTUBE_VIDEO_ID_PATTERN.test(videoId)) {
        return buildYoutubeThumbnailVariantUrl(videoId, 'maxresdefault')
    }

    return buildYoutubeThumbnailVariantUrl(
        videoId,
        'maxresdefault',
        'img.youtube.com',
    )
}

export function getYoutubeThumbnailFallbackUrls(
    entity: YoutubeContentEntity,
    runtimeConfig: ImageUrlRuntimeConfig,
): string[] {
    const videoId = getYoutubeVideoId(entity) ?? entity.external_id ?? entity.id
    const primaryThumbnail = getYoutubeThumbnailUrl(entity, runtimeConfig)
    const primaryThumbnailUrl = getYoutubePrimaryThumbnailUrl(entity)
    const primaryThumbnailAssetId =
        getYoutubePrimaryThumbnail(entity)?.asset_id?.trim() || undefined
    const storedThumbnailUrl = primaryThumbnailAssetId
        ? getPublicAssetUrl(
              { path: getGlobalImageAssetPath(primaryThumbnailAssetId) },
              runtimeConfig,
          )
        : undefined
    const directStorageThumbnailUrl = primaryThumbnailAssetId
        ? getDirectStorageAssetUrl(
              { path: getGlobalImageAssetPath(primaryThumbnailAssetId) },
              runtimeConfig,
          )
        : undefined

    return [
        directStorageThumbnailUrl,
        primaryThumbnailUrl,
        storedThumbnailUrl,
        buildYoutubeThumbnailVariantUrl(videoId, 'hqdefault'),
        buildYoutubeThumbnailVariantUrl(
            videoId,
            'hqdefault',
            'img.youtube.com',
        ),
        buildYoutubeThumbnailVariantUrl(videoId, 'sddefault'),
        buildYoutubeThumbnailVariantUrl(
            videoId,
            'sddefault',
            'img.youtube.com',
        ),
        buildYoutubeThumbnailVariantUrl(videoId, 'default'),
        buildYoutubeThumbnailVariantUrl(videoId, 'default', 'img.youtube.com'),
    ]
        .filter((candidate): candidate is string => !!candidate)
        .filter((candidate, index, allCandidates) => {
            return (
                candidate !== primaryThumbnail &&
                allCandidates.indexOf(candidate) === index
            )
        })
}

function getYoutubeChannelLargestImageUrl(
    images?: Array<{ url?: string; width?: number; height?: number }>,
): string | undefined {
    return [...(images ?? [])]
        .filter(
            (
                image,
            ): image is { url: string; width?: number; height?: number } =>
                typeof image?.url === 'string' && image.url.trim().length > 0,
        )
        .sort((a, b) => {
            const widthDiff = (b.width ?? 0) - (a.width ?? 0)
            if (widthDiff !== 0) {
                return widthDiff
            }

            return (b.height ?? 0) - (a.height ?? 0)
        })[0]
        ?.url?.trim()
}

export function getYoutubeChannelStoredAvatarUrl(
    channelId: string,
    runtimeConfig: ImageUrlRuntimeConfig,
): string {
    return getPublicAssetUrl(
        { path: `images/avatars/youtube-channel/${channelId}` },
        runtimeConfig,
    )
}

export function getYoutubeChannelDirectAvatarUrl(
    channelId: string,
    runtimeConfig: ImageUrlRuntimeConfig,
): string {
    return getDirectStorageAssetUrl(
        { path: `images/avatars/youtube-channel/${channelId}` },
        runtimeConfig,
    )
}

export function getYoutubeChannelStoredBannerUrl(
    channelId: string,
    runtimeConfig: ImageUrlRuntimeConfig,
): string {
    return getPublicAssetUrl(
        { path: `images/banners/youtube-channel/${channelId}` },
        runtimeConfig,
    )
}

export function getYoutubeChannelDirectBannerUrl(
    channelId: string,
    runtimeConfig: ImageUrlRuntimeConfig,
): string {
    return getDirectStorageAssetUrl(
        { path: `images/banners/youtube-channel/${channelId}` },
        runtimeConfig,
    )
}

export function getYoutubeChannelCardAvatarUrl(
    entity: YoutubeChannelContentEntity,
): string | undefined {
    return (
        entity.media?.find((media) => media.type === 'avatar')?.original_url ??
        getYoutubeChannelLargestImageUrl(entity.avatar)
    )
}

export function getYoutubeChannelCardBannerUrl(
    entity: YoutubeChannelContentEntity,
): string | undefined {
    return (
        entity.media?.find((media) => media.type === 'banner')?.original_url ??
        getYoutubeChannelLargestImageUrl(entity.banner)
    )
}
