import type { MobileBrowserNavigationStateMessage } from '@app/common/features/mobile-browser/mobile-browser-bridge'
import { getInstagramKindFromUrl } from '@app/common/utils/url-utils/instagram-url'
import { isTikTokVideoUrl } from '@app/common/utils/url-utils/tiktok-url'

export const SAVE_CONTENT_INSUFFICIENT_CREDITS_ERROR_CODE =
    'SAVE_CONTENT_INSUFFICIENT_CREDITS'

export type MobileSaveUrlRequestSource = 'child-runtime' | 'native-share'

export type MobileSaveUrlChildWebViewState = {
    url: string
    openedUrl: string
    savedUrl?: string
    selectorId?: string
    saveRequestUrl?: string
    saveRequestSource?: MobileSaveUrlRequestSource
    savedUrlSource?: MobileSaveUrlRequestSource
    pendingSaveResolutionUrl?: string
    openedWithoutDashboard?: boolean
    openedAt: number
    reloadKey: number
    internalNavigationRecoveryCount: number
    navigationState: MobileBrowserNavigationStateMessage | null
    error: {
        url: string
        description: string
    } | null
    isLoading: boolean
    isRuntimeReady: boolean
    /**
     * Set once the first page load ended or the runtime got ready, and kept
     * through later loads, so a navigation or a runtime reload keeps the page
     * on screen instead of covering it with the loader.
     */
    isPageRevealed?: boolean
}

export function isSaveContentInsufficientCreditsErrorCode(
    errorCode: string | undefined,
): boolean {
    return errorCode === SAVE_CONTENT_INSUFFICIENT_CREDITS_ERROR_CODE
}

function isRedditHostname(hostname: string): boolean {
    return hostname === 'reddit.com' || hostname.endsWith('.reddit.com')
}

function isTikTokHostname(hostname: string): boolean {
    return hostname === 'tiktok.com' || hostname.endsWith('.tiktok.com')
}

export function isRedditShareUrl(url: string): boolean {
    try {
        const parsed = new URL(url)
        return (
            isRedditHostname(parsed.hostname.toLowerCase()) &&
            /^\/r\/[^/]+\/s\/[^/?#]+\/?$/i.test(parsed.pathname)
        )
    } catch {
        return false
    }
}

export function isRedditPostUrl(url: string): boolean {
    try {
        const parsed = new URL(url)
        return (
            isRedditHostname(parsed.hostname.toLowerCase()) &&
            /^\/r\/[^/]+\/comments\/[^/?#]+(?:\/|$)/i.test(parsed.pathname)
        )
    } catch {
        return false
    }
}

export function shouldSkipMobileSharePageTools(url: string): boolean {
    if (getInstagramKindFromUrl(url) === 'post') {
        return true
    }

    try {
        const parsed = new URL(url)
        return (
            isTikTokHostname(parsed.hostname.toLowerCase()) &&
            isTikTokVideoUrl(url)
        )
    } catch {
        return false
    }
}

export const createSavingChildWebViewState = (
    url: string,
): MobileSaveUrlChildWebViewState => ({
    url,
    openedUrl: url,
    saveRequestUrl: url,
    saveRequestSource: 'native-share',
    openedWithoutDashboard: true,
    openedAt: Date.now(),
    reloadKey: 0,
    internalNavigationRecoveryCount: 0,
    navigationState: null,
    error: null,
    isLoading: true,
    isRuntimeReady: false,
})

export const createOpenedChildWebViewState = (
    url: string,
): MobileSaveUrlChildWebViewState => ({
    url,
    openedUrl: url,
    openedWithoutDashboard: true,
    openedAt: Date.now(),
    reloadKey: 0,
    internalNavigationRecoveryCount: 0,
    navigationState: null,
    error: null,
    isLoading: true,
    isRuntimeReady: false,
})

export const createResolvingChildWebViewState = (
    url: string,
): MobileSaveUrlChildWebViewState => ({
    ...createOpenedChildWebViewState(url),
    pendingSaveResolutionUrl: url,
})

export const createInitialSharedUrlChildWebViewState = (
    url: string,
): MobileSaveUrlChildWebViewState => ({
    ...(isRedditShareUrl(url)
        ? createResolvingChildWebViewState(url)
        : createOpenedChildWebViewState(url)),
    openedWithoutDashboard: false,
})

export const createSavedChildWebViewState = (
    url: string,
): MobileSaveUrlChildWebViewState => ({
    url,
    openedUrl: url,
    savedUrl: url,
    savedUrlSource: 'native-share',
    openedWithoutDashboard: true,
    openedAt: Date.now(),
    reloadKey: 0,
    internalNavigationRecoveryCount: 0,
    navigationState: null,
    error: null,
    isLoading: true,
    isRuntimeReady: false,
})

export const keepSaveUrlRequestPending = <
    TState extends MobileSaveUrlChildWebViewState | null,
>(
    state: TState,
    url: string,
    source?: MobileSaveUrlRequestSource,
): TState => {
    if (!state || state.savedUrl === url) {
        return state
    }

    return {
        ...state,
        saveRequestUrl: url,
        saveRequestSource: source,
    }
}

export const applySaveUrlResultToChildWebViewState = <
    TState extends MobileSaveUrlChildWebViewState | null,
>(
    state: TState,
    params: {
        url: string
        ok: boolean
        source?: MobileSaveUrlRequestSource
    },
): TState => {
    if (!state) {
        return state
    }

    if (!params.ok) {
        if (state.savedUrl === params.url) {
            return state
        }

        return {
            ...state,
            saveRequestUrl: params.url,
            saveRequestSource: params.source,
        }
    }

    const matchingRequestSource =
        state.saveRequestUrl === params.url
            ? state.saveRequestSource
            : undefined

    return {
        ...state,
        savedUrl: params.url,
        savedUrlSource:
            matchingRequestSource ?? params.source ?? state.savedUrlSource,
        saveRequestUrl:
            state.saveRequestUrl === params.url
                ? undefined
                : state.saveRequestUrl,
        saveRequestSource:
            state.saveRequestUrl === params.url
                ? undefined
                : state.saveRequestSource,
    }
}

function clearPendingSaveResolution(
    state: MobileSaveUrlChildWebViewState,
): MobileSaveUrlChildWebViewState {
    const nextState = { ...state }
    delete nextState.pendingSaveResolutionUrl
    return nextState
}

export const resolvePendingSaveUrlForNavigation = (
    state: MobileSaveUrlChildWebViewState | null,
    navigationUrl: string,
): {
    state: MobileSaveUrlChildWebViewState | null
    saveUrl?: string
} => {
    if (!state?.pendingSaveResolutionUrl) {
        return { state }
    }

    const originalUrl = state.pendingSaveResolutionUrl
    if (!isRedditShareUrl(originalUrl)) {
        return {
            state: clearPendingSaveResolution(state),
            saveUrl: originalUrl,
        }
    }

    if (isRedditPostUrl(navigationUrl)) {
        return {
            state: clearPendingSaveResolution(state),
            saveUrl: navigationUrl,
        }
    }

    if (isRedditShareUrl(navigationUrl)) {
        return { state }
    }

    return {
        state: clearPendingSaveResolution(state),
        saveUrl: originalUrl,
    }
}
