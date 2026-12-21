import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { detectContentType } from '@app/common/features/page-interactions/utils'
import { decodeUrl } from '@app/common/utils/url-encoding'
import {
    isRumbleChannelExternalId,
    isRumbleVideoExternalId,
} from '@app/common/utils/url-utils/rumble-url'

const ENCODED_URL_EXTERNAL_ID_MARKERS = [
    '--',
    '__q__',
    '__e__',
    '__a__',
    '__pct__',
    '__h__',
] as const

const looksLikeEncodedUrlExternalId = (externalId: string): boolean =>
    ENCODED_URL_EXTERNAL_ID_MARKERS.some((marker) =>
        externalId.includes(marker),
    )

export const inferLookupContentTypesFromExternalId = (
    externalId: string,
): ContentEntity['type'][] | undefined => {
    if (externalId.startsWith('reddit:')) {
        return ['reddit']
    }
    if (externalId.startsWith('subreddit:')) {
        return ['subreddit']
    }
    if (
        externalId.startsWith('facebook:video:') ||
        externalId.startsWith('fb:reel:')
    ) {
        return ['facebook']
    }
    if (externalId.startsWith('claude:chat:')) {
        return ['claude']
    }
    if (isRumbleChannelExternalId(externalId)) {
        return ['rumbleChannel']
    }
    if (isRumbleVideoExternalId(externalId)) {
        return ['rumble']
    }

    if (looksLikeEncodedUrlExternalId(externalId)) {
        const detectedType = detectContentType(decodeUrl(externalId))
        switch (detectedType) {
            case 'web':
                return ['web', 'substack']
            case 'substack':
            case 'pdf':
            case 'twitter':
            case 'twitterProfile':
            case 'youtube':
            case 'youtubeShorts':
            case 'youtubeChannel':
            case 'facebook':
            case 'instagram':
            case 'instagramProfile':
            case 'tiktok':
            case 'rumble':
            case 'rumbleChannel':
            case 'reddit':
            case 'subreddit':
            case 'chatgpt':
            case 'claude':
                return [detectedType]
            default:
                return undefined
        }
    }

    if (/^UC[\w-]{20,}$/.test(externalId)) {
        return ['youtubeChannel']
    }
    if (
        /^[A-Za-z0-9_-]{11}$/.test(externalId) &&
        /[A-Za-z_-]/.test(externalId)
    ) {
        return ['youtube', 'youtubeShorts', 'instagram']
    }
    if (/^\d{6,}$/.test(externalId)) {
        return ['twitter', 'tiktok']
    }
    if (/^[A-Za-z0-9_]{1,15}$/.test(externalId)) {
        return ['twitterProfile', 'instagramProfile']
    }

    return undefined
}
