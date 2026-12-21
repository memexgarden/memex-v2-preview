import {
    MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM,
    MOBILE_OAUTH_RESUME_MESSAGE_TYPE,
    parseMobileOAuthBridgeRequest,
    type MobileOAuthBridgeRequest,
    type SupportedMobileOAuthProvider,
} from '@app/common/features/auth/mobile-oauth-bridge'
import {
    parseMobileAuthStateSyncBridgeRequest,
    type MobileAuthStateSyncBridgeRequest,
} from '@app/common/features/auth/mobile-auth-state-bridge'
import {
    parseMobileAuthSessionSyncBridgeRequest,
    type MobileAuthRequiredBridgeRequest,
    type MobileAuthSessionSyncBridgeRequest,
} from '@app/common/features/auth/mobile-auth-session-bridge'
import {
    parseMobileUpgradeBridgeRequest,
    type MobileUpgradeBridgeRequest,
} from '@app/common/features/entitlements/mobile-upgrade-bridge'
import {
    parseMobileRestorePurchaseBridgeRequest,
    type MobileRestorePurchaseBridgeRequest,
} from '@app/common/features/entitlements/mobile-restore-purchase-bridge'
import {
    parseMobileOnboardingCompleteBridgeRequest,
    type MobileOnboardingCompleteBridgeRequest,
} from '@app/common/features/onboarding/mobile-onboarding-bridge'
import {
    parseMobileShareBridgeRequest,
    type MobileShareBridgeRequest,
} from '@app/common/features/mobile-share/mobile-share-bridge'
import {
    parseMobileBrowserBridgeMessage,
    parseMobilePageBridgeMessage,
    type MobileBrowserBridgeMessage,
    type MobileImageFullscreenRequestMessage,
    type MobilePageBridgeMessage,
} from '@app/common/features/mobile-browser/mobile-browser-bridge'
import {
    parseMobileSelectInstanceBridgeRequest,
    type MobileSelectInstanceBridgeRequest,
} from '@app/common/features/self-hosting/mobile-instance-bridge'
import { normalizeLocalUrlForPlatform } from './mobile-web-app-url'

export type {
    MobileOAuthBridgeRequest,
    MobileAuthStateSyncBridgeRequest,
    MobileAuthRequiredBridgeRequest,
    MobileAuthSessionSyncBridgeRequest,
    SupportedMobileOAuthProvider,
    MobileUpgradeBridgeRequest,
    MobileRestorePurchaseBridgeRequest,
    MobileOnboardingCompleteBridgeRequest,
    MobileShareBridgeRequest,
    MobileImageFullscreenRequestMessage,
    MobileSelectInstanceBridgeRequest,
}

/** Posted once by each new document of the child web view, at its start. */
export const MOBILE_WEBVIEW_DOCUMENT_STARTED_MESSAGE_TYPE =
    'MEMEX_MOBILE_WEBVIEW_DOCUMENT_STARTED'

export interface MobileWebViewDocumentStartedMessage {
    type: typeof MOBILE_WEBVIEW_DOCUMENT_STARTED_MESSAGE_TYPE
    url: string
    documentId: string
}

export type MobileWebViewBridgeMessage =
    | MobileOAuthBridgeRequest
    | { type: typeof MOBILE_OAUTH_RESUME_MESSAGE_TYPE }
    | MobileAuthStateSyncBridgeRequest
    | MobileAuthRequiredBridgeRequest
    | MobileAuthSessionSyncBridgeRequest
    | MobileUpgradeBridgeRequest
    | MobileRestorePurchaseBridgeRequest
    | MobileOnboardingCompleteBridgeRequest
    | MobileShareBridgeRequest
    | MobileSelectInstanceBridgeRequest
    | MobileWebViewDocumentStartedMessage
    | MobilePageBridgeMessage
    | MobileBrowserBridgeMessage

function parseMobileWebViewDocumentStartedMessage(
    rawData: string,
): MobileWebViewDocumentStartedMessage | null {
    try {
        const message: unknown = JSON.parse(rawData)
        if (
            typeof message !== 'object' ||
            message == null ||
            !('type' in message) ||
            message.type !== MOBILE_WEBVIEW_DOCUMENT_STARTED_MESSAGE_TYPE ||
            !('url' in message) ||
            typeof message.url !== 'string' ||
            !('documentId' in message) ||
            typeof message.documentId !== 'string'
        ) {
            return null
        }

        return {
            type: MOBILE_WEBVIEW_DOCUMENT_STARTED_MESSAGE_TYPE,
            url: message.url,
            documentId: message.documentId,
        }
    } catch {
        return null
    }
}

export function getSupportedMobileOAuthProviderForUrl(
    url: string,
): SupportedMobileOAuthProvider | null {
    if (!url) {
        return null
    }

    try {
        const parsed = new URL(url)

        if (parsed.hostname === 'appleid.apple.com') {
            return 'apple'
        }

        if (parsed.hostname === 'accounts.google.com') {
            return 'google'
        }

        if (parsed.pathname.includes('/api/v1/auth/authorize')) {
            const provider = parsed.searchParams.get('provider')
            if (
                provider === 'apple' ||
                provider === 'google' ||
                provider === 'twitter' ||
                provider === 'x'
            ) {
                return provider === 'x' ? 'twitter' : provider
            }
        }
    } catch {
        if (url.includes('appleid.apple.com')) {
            return 'apple'
        }
        if (url.includes('accounts.google.com')) {
            return 'google'
        }
        if (
            url.includes('/api/v1/auth/authorize') &&
            url.includes('provider=apple')
        ) {
            return 'apple'
        }
        if (
            url.includes('/api/v1/auth/authorize') &&
            url.includes('provider=google')
        ) {
            return 'google'
        }
        if (
            url.includes('/api/v1/auth/authorize') &&
            url.includes('provider=twitter')
        ) {
            return 'twitter'
        }
        if (
            url.includes('/api/v1/auth/authorize') &&
            url.includes('provider=x')
        ) {
            return 'twitter'
        }
    }

    return null
}

export function rewriteMobileOAuthAuthorizeUrl(params: {
    authorizeUrl: string
    callbackUrl: string
    platform?: 'ios' | 'android'
}): string {
    try {
        const normalizedAuthorizeUrl = params.platform
            ? normalizeLocalUrlForPlatform({
                  url: params.authorizeUrl,
                  platform: params.platform,
              })
            : params.authorizeUrl
        const parsed = new URL(normalizedAuthorizeUrl)

        if (!parsed.pathname.includes('/api/v1/auth/authorize')) {
            return normalizedAuthorizeUrl
        }

        parsed.searchParams.set('redirect_to', params.callbackUrl)
        parsed.searchParams.set('skip_http_redirect', 'true')

        return parsed.toString()
    } catch {
        return params.authorizeUrl
    }
}

export function buildMobileWebViewUrl(
    baseUrl: string,
    params: {
        dataUrl?: string
        mobileShareNonce?: string
        mobilePlatform?: 'ios' | 'android'
        mobileOAuthCallbackUrl?: string
    },
): string {
    const webViewUrl = new URL(baseUrl)
    webViewUrl.searchParams.set('mobileApp', '1')

    if (params.dataUrl?.trim()) {
        webViewUrl.searchParams.set('dataUrl', params.dataUrl.trim())
    }
    if (params.mobileShareNonce) {
        webViewUrl.searchParams.set(
            'mobile_share_nonce',
            params.mobileShareNonce,
        )
    }
    if (params.mobilePlatform) {
        webViewUrl.searchParams.set('mobilePlatform', params.mobilePlatform)
    }
    if (params.mobileOAuthCallbackUrl?.trim()) {
        webViewUrl.searchParams.set(
            MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM,
            params.mobileOAuthCallbackUrl.trim(),
        )
    }

    return webViewUrl.toString()
}

export function shouldOpenUrlInMobileWebViewBrowser(url: string): boolean {
    return /^https?:\/\//i.test(url)
}

const isHostnameMatchingDomain = (hostname: string, domain: string): boolean =>
    hostname === domain || hostname.endsWith(`.${domain}`)

export function shouldUseDefaultMobileWebViewUserAgent(
    url: string | null | undefined,
): boolean {
    if (!url) {
        return false
    }

    try {
        const hostname = new URL(url).hostname.toLowerCase()

        return (
            isHostnameMatchingDomain(hostname, 'youtube.com') ||
            isHostnameMatchingDomain(hostname, 'youtu.be') ||
            isHostnameMatchingDomain(hostname, 'youtube-nocookie.com')
        )
    } catch {
        return false
    }
}

export const MOBILE_WEBVIEW_ORIGIN_WHITELIST: string[] = ['*']

export function shouldBlockMobileWebViewExternalAppNavigation(
    url: string,
): boolean {
    if (shouldOpenUrlInMobileWebViewBrowser(url)) {
        return false
    }

    if (/^(about:blank|about:srcdoc|blob:|data:)/i.test(url)) {
        return false
    }

    try {
        return new URL(url).protocol !== ''
    } catch {
        return false
    }
}

export function parseMobileWebViewBridgeMessage(
    rawData: string,
): MobileWebViewBridgeMessage | null {
    return (
        parseMobileWebViewDocumentStartedMessage(rawData) ??
        parseMobileOAuthBridgeRequest(rawData) ??
        parseMobileAuthStateSyncBridgeRequest(rawData) ??
        parseMobileAuthSessionSyncBridgeRequest(rawData) ??
        parseMobileUpgradeBridgeRequest(rawData) ??
        parseMobileRestorePurchaseBridgeRequest(rawData) ??
        parseMobileOnboardingCompleteBridgeRequest(rawData) ??
        parseMobileShareBridgeRequest(rawData) ??
        parseMobileSelectInstanceBridgeRequest(rawData) ??
        parseMobilePageBridgeMessage(rawData) ??
        parseMobileBrowserBridgeMessage(rawData)
    )
}
