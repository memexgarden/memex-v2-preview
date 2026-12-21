import type { IconSource } from '@/features/icons/types'
import { getNativeHostEnvironment } from '@/features/ui-environment/host-environment'
import {
    MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE,
    MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE,
    MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
} from '@/features/mobile-browser/ui/mobile-browser-messages'
import type { SubstackPublicationContentEntity } from '@app/common/features/page-interactions/types'
import { getPreservedMobileViewerSearch } from '@/utils/open-in-viewer'
import { getMemexUrl } from '@/utils/memex-url-utils'
import type { SearchResultEntity } from '../../search-container/logic'
import {
    buildSharedAskPath,
    buildSharedReadPath,
} from '@app/common/features/sharing/shared-link-url'
import { GlobeIcon, PlayIcon } from '@/features/icons'

export function shouldForceMobileActionSheetForCurrentWindow(): boolean {
    if (typeof window === 'undefined') {
        return false
    }

    const hostEnvironment = getNativeHostEnvironment(window)
    if (hostEnvironment?.presentation === 'web') {
        return false
    }

    return (
        hostEnvironment?.presentation === 'touch' ||
        new URLSearchParams(window.location.search).get('mobilePreview') === '1'
    )
}

export const getCurrentLocationSearch = (): string =>
    typeof window !== 'undefined' ? window.location.search : ''

export type NativeOpenTarget = {
    label: string
    icon: IconSource
    originalImage: boolean
}

export function getMobilePlatformFromCurrentWindow():
    | 'ios'
    | 'android'
    | undefined {
    if (typeof window === 'undefined') {
        return undefined
    }

    const mobilePlatform = new URLSearchParams(window.location.search).get(
        'mobilePlatform',
    )

    return mobilePlatform === 'ios' || mobilePlatform === 'android'
        ? mobilePlatform
        : undefined
}

export function getNativeOpenTarget(params: {
    entity: SearchResultEntity
    platform?: 'ios' | 'android'
}): NativeOpenTarget {
    switch (params.entity.type) {
        case 'twitter':
        case 'twitterProfile':
            return { label: 'X', icon: 'xLogo', originalImage: true }
        case 'youtube':
        case 'youtubeShorts':
        case 'youtubeChannel':
            return {
                label: 'YouTube',
                icon: 'youtubeLogo',
                originalImage: true,
            }
        case 'reddit':
        case 'subreddit':
            return { label: 'Reddit', icon: 'reddit', originalImage: true }
        case 'instagram':
        case 'instagramProfile':
            return {
                label: 'Instagram',
                icon: 'instagramLogo',
                originalImage: true,
            }
        case 'linkedin':
            return { label: 'LinkedIn', icon: 'linkedin', originalImage: true }
        case 'tiktok':
            return { label: 'TikTok', icon: 'tiktokLogo', originalImage: true }
        case 'rumble':
        case 'rumbleChannel':
            return { label: 'Rumble', icon: PlayIcon, originalImage: false }
        default:
            return {
                label: params.platform === 'ios' ? 'Safari' : 'Browser',
                icon: GlobeIcon,
                originalImage: false,
            }
    }
}

export function openUrlViaNativeOptions(url: string): void {
    const bridge = (
        window as Window & {
            ReactNativeWebView?: {
                postMessage?: (message: string) => void
            }
        }
    ).ReactNativeWebView

    if (typeof bridge?.postMessage === 'function') {
        const message = JSON.stringify({
            type: MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE,
            url,
        })
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ReactNativeWebView.postMessage takes only the serialized message string and has no targetOrigin argument
        bridge.postMessage(message)
        return
    }

    window.open(url, '_blank', 'noopener,noreferrer')
}

export function getMobileWebViewBrowserUrl(url: string): string {
    try {
        const parsed = new URL(url)
        const hostname = parsed.hostname.toLowerCase().replace(/^www\./, '')

        if (hostname === 'x.com' || hostname.endsWith('.x.com')) {
            parsed.hostname = 'mobile.twitter.com'
            return parsed.toString()
        }

        if (hostname === 'twitter.com' || hostname.endsWith('.twitter.com')) {
            parsed.hostname = 'mobile.twitter.com'
            return parsed.toString()
        }
    } catch {
        return url
    }

    return url
}

export function openUrlInMobileAppWebView(
    url: string,
    options: { savedUrl?: string | null; selectorId?: string | null } = {},
): boolean {
    const bridge = (
        window as Window & {
            ReactNativeWebView?: {
                postMessage?: (message: string) => void
            }
        }
    ).ReactNativeWebView

    if (typeof bridge?.postMessage !== 'function') {
        return false
    }

    const message = JSON.stringify({
        type: MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
        url: getMobileWebViewBrowserUrl(url),
        savedUrl: options.savedUrl
            ? getMobileWebViewBrowserUrl(options.savedUrl)
            : undefined,
        selectorId: options.selectorId ?? undefined,
        returnToDashboard: true,
    })
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ReactNativeWebView.postMessage takes only the serialized message string and has no targetOrigin argument
    bridge.postMessage(message)
    return true
}

export function showImageInMobileNativeFullscreen(params: {
    url: string
    altText?: string | null
}): boolean {
    const bridge = (
        window as Window & {
            ReactNativeWebView?: {
                postMessage?: (message: string) => void
            }
        }
    ).ReactNativeWebView

    if (typeof bridge?.postMessage !== 'function') {
        return false
    }

    const message = JSON.stringify({
        type: MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE,
        url: params.url,
        altText: params.altText ?? undefined,
    })
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ReactNativeWebView.postMessage takes only the serialized message string and has no targetOrigin argument
    bridge.postMessage(message)
    return true
}

export function openUrlInNewBrowserTab(url: string): void {
    window.open(url, '_blank', 'noopener,noreferrer')
}

export function getViewerUrlForResultCardContentId(contentId: string): string {
    const search =
        typeof window === 'undefined'
            ? ''
            : getPreservedMobileViewerSearch(window.location.search)
    const viewerParams = new URLSearchParams(search)
    const queryString = viewerParams.toString().replace(/\+/g, '%20')

    return getMemexUrl(
        `${buildSharedReadPath({ contentId })}${queryString ? `?${queryString}` : ''}`,
    )
}

export function getAiChatUrlForResultCardThread(threadId: string): string {
    const search =
        typeof window === 'undefined'
            ? ''
            : getPreservedMobileViewerSearch(window.location.search)
    const params = new URLSearchParams(search)
    params.set('agentSessionId', threadId)
    params.delete('threadId')
    params.delete('content_id')
    const queryString = params.toString().replace(/\+/g, '%20')

    return getMemexUrl(
        `${buildSharedAskPath()}${queryString ? `?${queryString}` : ''}`,
    )
}

export function getPrimaryMobileMemexOpenUrl(params: {
    entity: SearchResultEntity
    shareUrl: string | null
    viewerUrl: string
}): string {
    if (params.entity.type === 'chatThread') {
        return getAiChatUrlForResultCardThread(params.entity.id)
    }

    if (params.entity.type === 'pdf') {
        return params.viewerUrl
    }

    if (params.entity.type === 'substackPublication') {
        const publicationEntity =
            params.entity as SubstackPublicationContentEntity
        return publicationEntity.site_url ?? publicationEntity.feed_url
    }

    return params.shareUrl ?? params.viewerUrl
}
