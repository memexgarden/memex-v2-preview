import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes'
import type { AuthSessionPayload } from '@app/common/features/auth/services/types'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { HostEnvironment } from '@/features/ui-environment/host-environment'
import {
    MOBILE_OAUTH_RESULT_EVENT_TYPE,
    type MobileOAuthBridgeResult,
} from '@/features/auth/ui/mobile-oauth-bridge'
import {
    MOBILE_SELECT_INSTANCE_RESULT_EVENT_TYPE,
    type MobileSelectInstanceBridgeResult,
} from '@app/common/features/self-hosting/mobile-instance-bridge'
import {
    MOBILE_UPGRADE_RESULT_EVENT_TYPE,
    type MobileUpgradeBridgeResult,
} from '@app/common/features/entitlements/mobile-upgrade-bridge'
import {
    MOBILE_RESTORE_PURCHASE_RESULT_EVENT_TYPE,
    type MobileRestorePurchaseBridgeResult,
} from '@app/common/features/entitlements/mobile-restore-purchase-bridge'
import {
    MOBILE_SHARE_RESULT_EVENT_TYPE,
    type MobileShareBridgeResult,
} from '@app/common/features/mobile-share/mobile-share-bridge'
import {
    MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
    type MobileBrowserBridgeMessage,
    type MobileContentScriptRpcEventMessage,
    type MobileContentScriptRpcRequestMessage,
    type MobileShellColorThemeSyncMessage,
} from '@app/common/features/mobile-browser/mobile-browser-bridge'
import {
    MOBILE_SIDEBAR_PAGE_PATH,
    type MobileSidebarCommandMessage,
    type MobileSidebarPageContextMessage,
    type MobileSidebarPageHelperReadyMessage,
    type MobileSidebarPanelMessage,
} from '@app/common/features/mobile-browser/page-bridge-protocol'
import {
    buildMobileWebViewUrl,
    MOBILE_WEBVIEW_DOCUMENT_STARTED_MESSAGE_TYPE,
    rewriteMobileOAuthAuthorizeUrl,
    shouldUseDefaultMobileWebViewUserAgent,
    type SupportedMobileOAuthProvider,
} from '../ui/mobile-webview-bridge'
import { resolveInitialMobileWebViewUrl } from './auth-callback-routing'
import type { MobilePlatform } from '../services/native-runtime-service'
import { type MobileSaveUrlChildWebViewState } from '../ui/mobile-save-url-state'
import { getJwtIssuer } from '~/utils/jwt'
import { nativeAuthIssuerMatchesBackend } from '~/utils/backend-origin'

export { decodeBase64Url, getJwtIssuer } from '~/utils/jwt'

export const MOBILE_PENDING_SHARE_STORAGE_KEY = 'memex-mobile-pending-share-url'
export const MOBILE_SHARE_EVENT_NAME = 'memex-mobile-share'
export const MOBILE_SHARE_WINDOW_KEY = '__MEMEX_MOBILE_PENDING_SHARE__'
export const MOBILE_SAVED_URL_EVENT_NAME = 'memex-mobile-saved-url'
export const MOBILE_SAVE_URL_REQUEST_TIMEOUT_MS = 20_000
export const MOBILE_SAVE_URL_SENT_PILL_MS = 2_400
export const MOBILE_SAVE_URL_SENT_PILL_FALLBACK_MS = 8_000
export const MOBILE_SAVE_URL_TOP_UP_SOURCE = 'mobile-save-url-out-of-credits'
export const FEATUREBASE_HELP_URL = 'https://help.memex.garden/'
export const MOBILE_APP_OAUTH_CALLBACK_URL = 'memex://auth/callback'

export type MobileSharedPayloadItem =
    | {
          kind: 'url'
          value: string
          placeholderId?: string
          recipientUserId?: string
      }
    | {
          kind: 'image'
          value: string
          fileName?: string
          mimeType?: string
          placeholderId?: string
          recipientUserId?: string
      }
    | {
          kind: 'image-placeholder'
          id: string
          fileName?: string
      }
    | {
          kind: 'image-cancelled'
          id: string
      }

export type MobileSharedPayload = {
    items: MobileSharedPayloadItem[]
    nonce: string | null
    savedAt: number
}

export type MobileOAuthOverlayState = {
    mode: 'bridge' | 'fallback'
    authorizeUrl: string
    callbackUrl: string
    provider: SupportedMobileOAuthProvider
    targetSurface: MobileBrowserWebViewSurface
    requestId?: string
    error?: string | null
}

export type PendingExternalOAuthState = {
    mode: 'bridge' | 'fallback'
    provider: SupportedMobileOAuthProvider
    callbackUrl: string
    requestId?: string
}

export type MainWebViewErrorState = {
    url: string
    description: string
}

export type ChildWebViewState = MobileSaveUrlChildWebViewState

export type MobileBrowserWebViewSurface =
    | 'main'
    | 'child'
    | 'auth'
    | 'bridge'
    | 'sidebar'

export type AuthWebViewState = {
    url: string
    openerSurface: MobileBrowserWebViewSurface
    reason?: string
}

export type ChildContentScriptInjectionAttempt = {
    key: string
    count: number
    firstAttemptAt: number
    lastAttemptAt: number
    reportedStalled: boolean
}

export type SaveUrlRequestState = {
    url: string
    source: 'child-runtime' | 'native-share'
    phase: 'queued' | 'sent'
}

export function getSavedContentEntityFromRpcResult(
    result: unknown,
): ContentEntity | null {
    if (!result || typeof result !== 'object') {
        return null
    }

    const entity = Reflect.get(result, 'entity')
    if (!entity || typeof entity !== 'object') {
        return null
    }

    const id = Reflect.get(entity, 'id')
    const type = Reflect.get(entity, 'type')
    if (typeof id !== 'string' || typeof type !== 'string') {
        return null
    }

    return entity as ContentEntity
}

export type SaveUrlRequestFailureState = {
    url: string
    requestId: string
    errorMessage: string
    errorCode?: string
}

export type SaveUrlSentPillState = {
    id: string
    url: string
}

export const createSaveUrlSentPillState = (
    url: string,
): SaveUrlSentPillState => ({
    id: `${Date.now()}:${Math.random().toString(36).slice(2)}`,
    url,
})

export type FeaturebaseJwtRequestState = {
    resolve: (jwtToken: string | undefined) => void
    timeoutId: ReturnType<typeof setTimeout>
}

export type PendingBridgeMessage = {
    target: MobileBrowserWebViewSurface
    message:
        | MobileContentScriptRpcRequestMessage
        | MobileContentScriptRpcEventMessage
}

export type FailedPageOpenTarget = {
    label: string
}

export const shouldUseEmbeddedOAuthOverlay = (
    provider: SupportedMobileOAuthProvider,
    platform: MobilePlatform,
): boolean => platform === 'android' && provider !== 'google'

export const rewriteInterceptedOAuthAuthorizeUrl = (params: {
    authorizeUrl: string
    callbackUrl: string
    platform: MobilePlatform
}): string =>
    rewriteMobileOAuthAuthorizeUrl({
        authorizeUrl: params.authorizeUrl,
        callbackUrl: params.callbackUrl,
        platform: params.platform,
    })

export const buildMobileSharedPayload = (params: {
    items: MobileSharedPayloadItem[]
    shareNonce?: string
}): MobileSharedPayload | null => {
    if (params.items.length === 0) {
        return null
    }

    return {
        items: params.items,
        nonce: params.shareNonce ?? null,
        savedAt: Date.now(),
    }
}

export const WEB_UI_THEME_STORAGE_KEY = 'memex-ext-ui-theme'
export const WEB_UI_THEME_FALLBACK_STORAGE_KEY = 'ui-theme'

export const buildMobileOAuthResultDispatchScript = (
    result: MobileOAuthBridgeResult,
    trustedOrigin?: string,
): string => {
    const serializedResult = JSON.stringify(result)
        .replaceAll('\\', '\\\\')
        .replaceAll("'", "\\'")
    const serializedEventType = JSON.stringify(MOBILE_OAUTH_RESULT_EVENT_TYPE)

    return `(() => {
  try {
    ${trustedOrigin ? `if (location.origin !== ${JSON.stringify(trustedOrigin)}) return;` : ''}
    ${result.resumed ? 'if (!["/auth", "/auth/"].includes(location.pathname)) return;' : ''}
    const detail = JSON.parse('${serializedResult}');
    window.dispatchEvent(new CustomEvent(${serializedEventType}, { detail }));
  } catch {
  }
})();
true;`
}

export const buildMobileSelectInstanceResultDispatchScript = (
    result: MobileSelectInstanceBridgeResult,
    trustedOrigin: string,
): string => {
    const serializedResult = JSON.stringify(result)
        .replaceAll('\\', '\\\\')
        .replaceAll("'", "\\'")
    const serializedEventType = JSON.stringify(
        MOBILE_SELECT_INSTANCE_RESULT_EVENT_TYPE,
    )

    return `(() => {
  try {
    if (location.origin !== ${JSON.stringify(trustedOrigin)}) return;
    const detail = JSON.parse('${serializedResult}');
    window.dispatchEvent(new CustomEvent(${serializedEventType}, { detail }));
  } catch {
  }
})();
true;`
}

export const buildMobileUpgradeResultDispatchScript = (
    result: MobileUpgradeBridgeResult,
): string => {
    const serializedResult = JSON.stringify(result)
        .replaceAll('\\', '\\\\')
        .replaceAll("'", "\\'")
    const serializedEventType = JSON.stringify(MOBILE_UPGRADE_RESULT_EVENT_TYPE)

    return `(() => {
  try {
    const detail = JSON.parse('${serializedResult}');
    window.dispatchEvent(new CustomEvent(${serializedEventType}, { detail }));
  } catch {
  }
})();
true;`
}

export const buildMobileRestorePurchaseResultDispatchScript = (
    result: MobileRestorePurchaseBridgeResult,
): string => {
    const serializedResult = JSON.stringify(result)
        .replaceAll('\\', '\\\\')
        .replaceAll("'", "\\'")
    const serializedEventType = JSON.stringify(
        MOBILE_RESTORE_PURCHASE_RESULT_EVENT_TYPE,
    )

    return `(() => {
  try {
    const detail = JSON.parse('${serializedResult}');
    window.dispatchEvent(new CustomEvent(${serializedEventType}, { detail }));
  } catch {
  }
})();
true;`
}

export const buildMobileShareResultDispatchScript = (
    result: MobileShareBridgeResult,
): string => {
    const serializedDetail = JSON.stringify(result)
    const serializedEventType = JSON.stringify(MOBILE_SHARE_RESULT_EVENT_TYPE)

    return `(() => {
  try {
    const detail = ${serializedDetail};
    window.dispatchEvent(new CustomEvent(${serializedEventType}, { detail }));
  } catch {
  }
})();
true;`
}

/** What the app dispatches into a web view on the native message event. */
export type MobileNativeDispatchMessage =
    | MobileBrowserBridgeMessage
    | MobileSidebarPageContextMessage
    | MobileSidebarCommandMessage
    | MobileSidebarPanelMessage
    | MobileSidebarPageHelperReadyMessage

export const buildMobileNativeBridgeDispatchScript = (
    message: MobileNativeDispatchMessage,
): string => {
    const serializedMessage = JSON.stringify(message)
    const serializedEventName = JSON.stringify(
        MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
    )

    return `(() => {
  try {
    window.dispatchEvent(new CustomEvent(${serializedEventName}, { detail: ${serializedMessage} }));
  } catch {
  }
})();
true;`
}

export const buildMobileShellColorThemeSyncDispatchScript = (
    message: MobileShellColorThemeSyncMessage,
): string => buildMobileNativeBridgeDispatchScript(message)

export const MOBILE_CONTENT_SCRIPT_RETRY_INTERVAL_MS = 5_000
export const MOBILE_CONTENT_SCRIPT_INJECTION_STALL_MS = 10_000
export const MOBILE_CONTENT_SCRIPT_DEV_REFRESH_INTERVAL_MS = 15_000

export const getMobileBrowserUserAgent = (
    deviceType: 'phone' | 'tablet',
    platform: MobilePlatform,
): string => {
    if (platform === 'ios') {
        return deviceType === 'tablet'
            ? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
            : 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
    }

    return 'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.6478.122 Mobile Safari/537.36'
}

export const getMobileBrowserUserAgentForUrl = (
    url: string | null | undefined,
    deviceType: 'phone' | 'tablet',
    platform: MobilePlatform,
): string | undefined => {
    if (shouldUseDefaultMobileWebViewUserAgent(url)) {
        return undefined
    }

    return getMobileBrowserUserAgent(deviceType, platform)
}

/**
 * Hashes every character of the runtime source, which takes hundreds of
 * milliseconds on the JS thread for a multi-megabyte source: call it once
 * when the source is set, never from render or a getter.
 */
export const getMobileContentScriptSourceKey = (
    source: string | null | undefined,
): string => {
    if (!source) {
        return 'none'
    }

    let hash = 0x811c9dc5
    for (let index = 0; index < source.length; index += 1) {
        hash ^= source.charCodeAt(index)
        hash = Math.imul(hash, 0x01000193)
    }

    return `${source.length}:${(hash >>> 0).toString(36)}`
}

export const doesAuthSessionMatchApiUrl = (
    session: AuthSessionPayload | null,
    apiUrl: string,
): boolean => {
    if (!session) {
        return true
    }

    const issuer = getJwtIssuer(session.accessToken)
    if (!issuer) {
        return false
    }

    try {
        const expectedUrl = new URL(apiUrl)
        const issuerUrl = new URL(issuer)
        return (
            issuerUrl.origin === expectedUrl.origin ||
            nativeAuthIssuerMatchesBackend(issuer, apiUrl) ||
            areEquivalentLocalOrigins(issuerUrl, expectedUrl)
        )
    } catch {
        return false
    }
}

const isLocalNetworkHost = (host: string): boolean => {
    const normalizedHost = host.toLowerCase()
    if (
        normalizedHost === '127.0.0.1' ||
        normalizedHost === 'localhost' ||
        normalizedHost === '0.0.0.0' ||
        normalizedHost === '::1'
    ) {
        return true
    }

    if (normalizedHost.startsWith('192.168.')) {
        return true
    }

    if (normalizedHost.startsWith('10.')) {
        return true
    }

    const privateNetworkMatch = normalizedHost.match(/^172\.(\d+)\./)
    if (!privateNetworkMatch) {
        return false
    }

    const secondOctet = Number(privateNetworkMatch[1])
    return secondOctet >= 16 && secondOctet <= 31
}

const areEquivalentLocalOrigins = (issuerUrl: URL, expectedUrl: URL): boolean =>
    issuerUrl.protocol === 'http:' &&
    expectedUrl.protocol === 'http:' &&
    issuerUrl.port === expectedUrl.port &&
    isLocalNetworkHost(issuerUrl.hostname) &&
    isLocalNetworkHost(expectedUrl.hostname)

export const getUrlOrigin = (url: string): string | null => {
    try {
        return new URL(url).origin
    } catch {
        return null
    }
}

export const getResponseHeaders = (
    headers: Headers,
): Record<string, string> => {
    const result: Record<string, string> = {}
    headers.forEach((value, key) => {
        result[key] = value
    })
    return result
}

export const buildMobileSavedUrlSignalScript = (savedUrl: string): string => `
    globalThis.__memexMobileSavedUrl = ${JSON.stringify(savedUrl)};
    window.dispatchEvent(new CustomEvent(${JSON.stringify(MOBILE_SAVED_URL_EVENT_NAME)}, {
      detail: { savedUrl: ${JSON.stringify(savedUrl)} },
    }));
`

export const MOBILE_WEBVIEW_LOADING_OVERLAY_ID = 'memex-mobile-webview-loading'

export const buildMobileWebViewLoadingOverlayScript = (params: {
    backgroundColor: string
}): string => `
(() => {
  const overlayId = ${JSON.stringify(MOBILE_WEBVIEW_LOADING_OVERLAY_ID)};
  const ensureOverlay = () => {
    if (document.getElementById(overlayId)) {
      return;
    }

    const overlay = document.createElement('div');
    overlay.id = overlayId;
    overlay.setAttribute('aria-hidden', 'true');
    overlay.style.cssText = [
      'position:fixed',
      'inset:0',
      'z-index:2147483647',
      'display:flex',
      'align-items:center',
      'justify-content:center',
      'background:${params.backgroundColor}',
      'pointer-events:none',
    ].join(';');

    const spinner = document.createElement('div');
    spinner.style.cssText = [
      'width:40px',
      'height:40px',
      'border-radius:999px',
      'border:4px solid ' + getComputedStyle(document.documentElement).getPropertyValue('--border'),
      'border-bottom-color:' + getComputedStyle(document.documentElement).getPropertyValue('--primary'),
      'animation:memex-mobile-loading-spin 1s linear infinite',
    ].join(';');

    const style = document.createElement('style');
    style.textContent = '@keyframes memex-mobile-loading-spin { to { transform: rotate(360deg); } }';

    overlay.appendChild(style);
    overlay.appendChild(spinner);
    (document.body || document.documentElement).appendChild(overlay);
  };

  if (document.body || document.documentElement) {
    ensureOverlay();
  } else {
    document.addEventListener('DOMContentLoaded', ensureOverlay, { once: true });
  }
})();
`

export const buildMobileWebViewLoadingOverlayRemovalScript = (): string => `
(() => {
  const overlay = document.getElementById(${JSON.stringify(MOBILE_WEBVIEW_LOADING_OVERLAY_ID)});
  if (overlay) {
    overlay.remove();
  }
})();
true;`

/**
 * Tells the app once per document, at document start, that this document
 * exists, so the app injects the runtime without waiting for the body. The
 * flag stops a late run in the previous document (Android injects this script
 * from `onPageStarted`) from posting for it again.
 *
 * A page restored from the back/forward cache (Back) runs no injected
 * script, and the runtime removed itself on `pagehide`. It announces itself
 * again under a new id, so the app injects the runtime again.
 */
export const buildMobileWebViewDocumentStartedScript = (): string => `
(() => {
  if (globalThis.__memexMobileDocumentStarted === true) {
    return;
  }
  globalThis.__memexMobileDocumentStarted = true;
  const bridge = globalThis.ReactNativeWebView;
  if (!bridge || typeof bridge.postMessage !== 'function') {
    return;
  }
  const postDocumentStarted = () => {
    bridge.postMessage(JSON.stringify({
      type: ${JSON.stringify(MOBILE_WEBVIEW_DOCUMENT_STARTED_MESSAGE_TYPE)},
      url: String(location.href || ''),
      documentId: [Date.now(), Math.random().toString(36).slice(2)].join('-'),
    }));
  };
  postDocumentStarted();
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      postDocumentStarted();
    }
  });
})();
`

/**
 * The page helper's config in the website view. The website can read it, so
 * it never holds a session, key or backend address.
 */
export const buildSidebarRuntimeVersionConfigScript = (
    runtimeVersion: string | undefined,
    forceInitialSidebarOpen?: boolean,
    savedUrl?: string,
): string => {
    const config: {
        runtimeVersion?: string
        forceInitialSidebarOpen?: boolean
        savedUrl?: string
    } = {}

    if (runtimeVersion) {
        config.runtimeVersion = runtimeVersion
    }

    if (forceInitialSidebarOpen != null) {
        config.forceInitialSidebarOpen = forceInitialSidebarOpen
    }

    if (savedUrl) {
        config.savedUrl = savedUrl
    }

    if (Object.keys(config).length === 0) {
        return ''
    }

    return `globalThis.__memexSidebarRuntimeConfig = Object.assign({}, globalThis.__memexSidebarRuntimeConfig, ${JSON.stringify(config)});`
}

const buildSidebarRuntimeDesktopLayoutConfigScript = (
    forceDesktopSidebarLayout: boolean | undefined,
): string =>
    forceDesktopSidebarLayout === undefined
        ? ''
        : `globalThis.__memexSidebarRuntimeForceDesktopLayout = ${JSON.stringify(forceDesktopSidebarLayout)};`

const buildHostEnvironmentConfigScript = (
    hostEnvironment: HostEnvironment | undefined,
): string => {
    if (!hostEnvironment) {
        return ''
    }

    return `
(() => {
    const nativeHostEnvironment = ${JSON.stringify(hostEnvironment)};
    const hasHoverSurface =
        typeof globalThis.matchMedia === 'function' &&
        globalThis.matchMedia('(any-hover: hover)').matches;

    globalThis.__memexHostEnvironment = hasHoverSurface
        ? {
              ...nativeHostEnvironment,
              presentation: 'web',
              deviceType: 'desktop',
          }
        : nativeHostEnvironment;
})();`
}

export const buildInjectedJavaScriptBeforeContentLoaded = (params: {
    preloadScript: string
    mobileContentScriptRuntimeVersion?: string
    savedUrl?: string
    showWebViewLoadingOverlay?: boolean
    webViewLoadingOverlayBackgroundColor?: string
    forceInitialSidebarOpen?: boolean
    hostEnvironment?: HostEnvironment
    forceDesktopSidebarLayout?: boolean
}): string => {
    if (
        !params.savedUrl &&
        params.mobileContentScriptRuntimeVersion === undefined &&
        params.forceInitialSidebarOpen === undefined &&
        !params.showWebViewLoadingOverlay &&
        !params.hostEnvironment &&
        params.forceDesktopSidebarLayout === undefined
    ) {
        return params.preloadScript
    }

    return `${buildHostEnvironmentConfigScript(params.hostEnvironment)}
${buildSidebarRuntimeDesktopLayoutConfigScript(params.forceDesktopSidebarLayout)}
${params.preloadScript}
(() => {
  try {
${buildSidebarRuntimeVersionConfigScript(params.mobileContentScriptRuntimeVersion, params.forceInitialSidebarOpen, params.savedUrl)}
${params.savedUrl ? buildMobileSavedUrlSignalScript(params.savedUrl) : ''}
${params.showWebViewLoadingOverlay ? buildMobileWebViewLoadingOverlayScript({ backgroundColor: params.webViewLoadingOverlayBackgroundColor ?? 'var(--background)' }) : ''}
  } catch {
  }
})();
true;`
}

export const buildMobileContentScriptInjectionScript = (params: {
    mobileContentScriptSource: string
    runtimeVersion?: string
    cleanupExisting?: boolean
    savedUrl?: string
    hostEnvironment?: HostEnvironment
    forceDesktopSidebarLayout?: boolean
}): string => `(() => {
  void (async () => {
${buildHostEnvironmentConfigScript(params.hostEnvironment)}
${buildSidebarRuntimeDesktopLayoutConfigScript(params.forceDesktopSidebarLayout)}
  const requestedRuntimeVersion = ${JSON.stringify(params.runtimeVersion ?? null)};
  const shouldRestartForRuntimeVersion =
    requestedRuntimeVersion != null &&
    globalThis.__memexSidebarRuntimeMounted === true &&
    globalThis.__memexSidebarRuntimeMountedVersion !== requestedRuntimeVersion;
  if (shouldRestartForRuntimeVersion) {
    try {
      if (typeof globalThis.__memex_cleanup === 'function') {
        await globalThis.__memex_cleanup();
      }
    } catch {
    }
    window.location.reload();
    return;
  }
  ${
      params.cleanupExisting
          ? `try {
    if (typeof globalThis.__memex_cleanup === 'function') {
      await globalThis.__memex_cleanup();
    }
  } catch {
  }`
          : ''
  }
  ${
      params.savedUrl
          ? `try {
${buildMobileSavedUrlSignalScript(params.savedUrl)}
  } catch {
  }`
          : ''
  }
  try {
${buildSidebarRuntimeVersionConfigScript(params.runtimeVersion, undefined, params.savedUrl)}
${params.mobileContentScriptSource}
  } catch {
  }
  })();
})();
true;`

/**
 * Injects drawer chunks if the page has a registry. If both runtime versions
 * are known, they must match. The script runs before the registry looks up the
 * request ID, so another page with the same runtime version can get the chunks.
 */
export const buildMobileSidebarChunksInjectionScript = (params: {
    chunksSource: string
    requestId: string
    runtimeVersion?: string
}): string => `(() => {
  const registry = globalThis.__memexSidebarChunks;
  if (!registry) {
    return;
  }
  const requestedRuntimeVersion = ${JSON.stringify(params.runtimeVersion ?? null)};
  if (
    requestedRuntimeVersion != null &&
    registry.runtimeVersion != null &&
    registry.runtimeVersion !== requestedRuntimeVersion
  ) {
    return;
  }
  const requestId = ${JSON.stringify(params.requestId)};
  try {
${params.chunksSource}
  } catch (error) {
    registry.failRequest(requestId, error instanceof Error ? error.message : String(error));
    return;
  }
  registry.completeRequest(requestId);
})();
true;`

/** Tells the page's chunk registry that the app could not load its chunks. */
export const buildMobileSidebarChunksFailureScript = (params: {
    requestId: string
    message: string
}): string => `(() => {
  try {
    globalThis.__memexSidebarChunks?.failRequest(${JSON.stringify(params.requestId)}, ${JSON.stringify(params.message)});
  } catch {
  }
})();
true;`

export const buildMobileSavedUrlInjectionScript = (
    savedUrl: string,
): string => `(() => {
  try {
${buildMobileSavedUrlSignalScript(savedUrl)}
  } catch {
  }
})();
true;`

export const createMobileSaveUrlRequestId = (): string =>
    `mobile-save-url:${Date.now()}:${Math.random().toString(36).slice(2)}`

export const createMobileSaveUrlTopUpRequestId = (): string =>
    `mobile-save-url-top-up:${Date.now()}:${Math.random().toString(36).slice(2)}`

export const createMobileFeaturebaseJwtRequestId = (): string =>
    `mobile-featurebase-jwt:${Date.now()}:${Math.random().toString(36).slice(2)}`

export function getRpcResponseErrorMessage(error: unknown): string | undefined {
    if (!error) {
        return undefined
    }

    if (typeof error === 'string') {
        return error
    }

    if (
        typeof error === 'object' &&
        'message' in error &&
        typeof error.message === 'string'
    ) {
        return error.message
    }

    return String(error)
}

export function getRpcResponseErrorCode(error: unknown): string | undefined {
    if (
        error &&
        typeof error === 'object' &&
        'errorCode' in error &&
        typeof error.errorCode === 'string'
    ) {
        return error.errorCode
    }

    return undefined
}

export function buildFeaturebaseHelpUrl(params: {
    jwtToken?: string
    theme: 'dark' | 'light'
}): string {
    const url = new URL(FEATUREBASE_HELP_URL)
    const jwtToken = params.jwtToken?.trim()

    if (jwtToken) {
        url.searchParams.set('jwt', jwtToken)
    }
    url.searchParams.set('theme', params.theme)

    return url.toString()
}

export const getFirstParamValue = (
    value: string | string[] | undefined,
): string | undefined => {
    if (Array.isArray(value)) {
        return value[0]
    }
    return value
}

export const isHttpUrl = (url: string): boolean => /^https?:\/\//i.test(url)

export const getHostnameFromUrl = (url: string): string | null => {
    try {
        return new URL(url).hostname.toLowerCase().replace(/^www\./, '')
    } catch {
        return null
    }
}

export const isHostnameMatchingDomain = (
    hostname: string,
    domain: string,
): boolean => hostname === domain || hostname.endsWith(`.${domain}`)

export const isXTwitterUrl = (url: string | null | undefined): boolean => {
    if (!url) {
        return false
    }

    const hostname = getHostnameFromUrl(url)
    return (
        hostname != null &&
        (isHostnameMatchingDomain(hostname, 'x.com') ||
            isHostnameMatchingDomain(hostname, 'twitter.com'))
    )
}

export const isYouTubeUrl = (url: string | null | undefined): boolean => {
    if (!url) {
        return false
    }

    const hostname = getHostnameFromUrl(url)
    return (
        hostname != null &&
        (isHostnameMatchingDomain(hostname, 'youtube.com') ||
            isHostnameMatchingDomain(hostname, 'youtu.be'))
    )
}

export const getFailedPageOpenTarget = (
    url: string,
    platform: MobilePlatform,
): FailedPageOpenTarget => {
    const hostname = getHostnameFromUrl(url)

    if (
        hostname &&
        (isHostnameMatchingDomain(hostname, 'x.com') ||
            isHostnameMatchingDomain(hostname, 'twitter.com'))
    ) {
        return { label: 'X' }
    }

    if (
        hostname &&
        (isHostnameMatchingDomain(hostname, 'youtube.com') ||
            isHostnameMatchingDomain(hostname, 'youtu.be'))
    ) {
        return { label: 'YouTube' }
    }

    if (
        hostname &&
        (isHostnameMatchingDomain(hostname, 'reddit.com') ||
            isHostnameMatchingDomain(hostname, 'redd.it'))
    ) {
        return { label: 'Reddit' }
    }

    if (hostname && isHostnameMatchingDomain(hostname, 'linkedin.com')) {
        return { label: 'LinkedIn' }
    }

    if (hostname && isHostnameMatchingDomain(hostname, 'tiktok.com')) {
        return { label: 'TikTok' }
    }

    if (platform === 'ios') {
        return { label: 'Safari' }
    }

    return { label: 'Browser' }
}

export const isInternalWebViewUrl = (url: string): boolean =>
    /^(about:blank|about:srcdoc|blob:|data:)/i.test(url)

export const isSameOriginAsDashboard = (
    url: string,
    mobileDashboardUrl: string,
): boolean => {
    try {
        return new URL(url).origin === new URL(mobileDashboardUrl).origin
    } catch {
        return false
    }
}

export const shouldInjectMobileContentScriptIntoUrl = (
    url: string,
    mobileDashboardUrl: string,
): boolean =>
    isHttpUrl(url) && !isSameOriginAsDashboard(url, mobileDashboardUrl)

export const isTopFrameNavigation = (
    request: ShouldStartLoadRequest,
): boolean => {
    const requestWithTopFrame = request as ShouldStartLoadRequest & {
        isTopFrame?: boolean
    }
    if (typeof requestWithTopFrame.isTopFrame === 'boolean') {
        return requestWithTopFrame.isTopFrame
    }
    return true
}

export const buildWebOAuthCompletionUrl = (params: {
    callbackUrl: string
    mobileOAuthCallbackUrl: string
    mobileAuthUrl: string
    mobilePlatform: MobilePlatform
}): string => {
    const hostedAuthUrl = new URL(
        buildMobileWebViewUrl(params.mobileAuthUrl, {
            mobilePlatform: params.mobilePlatform,
            mobileOAuthCallbackUrl: params.mobileOAuthCallbackUrl,
        }),
    )
    const callback = new URL(params.callbackUrl)

    if (isNativeOAuthCallbackUrl(params.callbackUrl)) {
        // The native app owns its verifier across a cold start; the WebView
        // asks for the native result once its auth listener is installed.
        hostedAuthUrl.searchParams.set('resumeNativeOAuth', '1')
        return hostedAuthUrl.href
    }
    // Every sign-in the app starts is native. Any other callback can come
    // from anyone, so the auth page gets only its error, never a code or
    // tokens that would sign it in.
    for (const key of ['error', 'error_description']) {
        const value = callback.searchParams.get(key)
        if (value != null) {
            hostedAuthUrl.searchParams.set(key, value)
        }
    }

    return hostedAuthUrl.toString()
}

/**
 * Checks for the native OAuth request and provider parameters.
 * NativeOAuthService verifies the pending request.
 */
export const isNativeOAuthCallbackUrl = (url: string): boolean => {
    try {
        const callback = new URL(url)
        return (
            callback.searchParams.has('memex_native_oauth') &&
            callback.searchParams.has('memex_native_provider')
        )
    } catch {
        return false
    }
}

/**
 * Whether a URL carries a session in its fragment, as an OAuth callback does.
 * A Memex page that loads it signs in with that session.
 */
export const hasAuthSessionFragment = (url: string): boolean => {
    try {
        const fragment = new URLSearchParams(new URL(url).hash.slice(1))
        return fragment.has('access_token') && fragment.has('refresh_token')
    } catch {
        return false
    }
}

/** The URL without a session fragment; other URLs stay as they are. */
export const withoutAuthSessionFragment = (url: string): string => {
    if (!hasAuthSessionFragment(url)) {
        return url
    }
    const parsed = new URL(url)
    parsed.hash = ''
    return parsed.toString()
}

export function resolveInitialWelcomeWebViewUrl(params: {
    initialSharedUrl: string | undefined
    shouldWaitForInitialShareIntent: boolean
    mobileDashboardUrl: string
    mobileAuthUrl: string
    mobilePlatform: MobilePlatform
    rawOAuthCallbackUrl: string | undefined
    mobileOAuthCallbackUrl: string
}): string | null {
    if (params.initialSharedUrl || params.shouldWaitForInitialShareIntent) {
        return null
    }

    return resolveInitialMobileWebViewUrl({
        defaultUrl: params.mobileDashboardUrl,
        rawOAuthCallbackUrl: params.rawOAuthCallbackUrl,
        expectedCallbackUrl: params.mobileOAuthCallbackUrl,
        buildCompletionUrl: (callbackUrl) =>
            buildWebOAuthCompletionUrl({
                callbackUrl,
                mobileOAuthCallbackUrl: params.mobileOAuthCallbackUrl,
                mobileAuthUrl: params.mobileAuthUrl,
                mobilePlatform: params.mobilePlatform,
            }),
    })
}

/**
 * The website view's document-start script. The website can read all of it:
 * it holds no session, key or backend address.
 */
export function buildChildInjectedJavaScriptBeforeContentLoaded(params: {
    preloadScript: string
    mobileContentScriptRuntimeVersion: string | undefined
    savedUrl?: string
    forceInitialSidebarOpen: boolean
    hostEnvironment: HostEnvironment
    forceDesktopSidebarLayout?: boolean
}): string {
    const injectedScript = buildInjectedJavaScriptBeforeContentLoaded({
        preloadScript: params.preloadScript,
        mobileContentScriptRuntimeVersion:
            params.mobileContentScriptRuntimeVersion,
        savedUrl: params.savedUrl,
        forceInitialSidebarOpen: params.forceInitialSidebarOpen,
        hostEnvironment: params.hostEnvironment,
        forceDesktopSidebarLayout: params.forceDesktopSidebarLayout,
    })

    return `${injectedScript}\n${buildMobileWebViewDocumentStartedScript()}`
}

/**
 * Sets the bottom safe-area inset the native shell measured as a CSS variable
 * on the page. Android System WebView does not report the navigation bar in
 * `env(safe-area-inset-bottom)`, so Memex pages read this variable instead.
 * Android runs the document-start script when the page starts loading, which
 * can be before the new document has its root element; the variable is then
 * set once parsing finishes, before the app's module scripts run.
 */
export const buildNativeSafeAreaInsetScript = (
    bottomInsetPx: number | null,
): string =>
    bottomInsetPx == null
        ? ''
        : `(() => {
  const applyNativeSafeAreaInset = () => {
    document.documentElement.style.setProperty('--memex-native-safe-area-inset-bottom', ${JSON.stringify(`${Math.round(bottomInsetPx)}px`)});
  };
  if (document.documentElement) {
    applyNativeSafeAreaInset();
  } else {
    document.addEventListener('readystatechange', applyNativeSafeAreaInset, { once: true });
  }
})();
`

/**
 * Runs a script only in a document on `origin`. A web view that navigates to
 * another site runs its document-start script there too.
 */
export const buildOriginGuardedScript = (
    origin: string,
    script: string,
): string => `if (location.origin === ${JSON.stringify(origin)}) {
${script}
}
true;`

/**
 * Runs a script only in the document at `documentUrl` (its hash ignored). An
 * injection sent during a navigation can run in the next document, which
 * must not get it. `documentUrl` must come from native navigation state.
 *
 * The page can replace globals such as `URL` and prototype methods, so the
 * check reads only `location`'s own unforgeable getters, which return
 * strings, and compares them with `!==` against values native parsed. Both
 * sides use WHATWG URL serialization, so encodings and an empty search ('')
 * match for a URL the web view reported.
 */
export const buildDocumentGuardedScript = (
    documentUrl: string,
    script: string,
): string => {
    const expected = new URL(documentUrl)
    return `(() => {
  if (
    location.origin !== ${JSON.stringify(expected.origin)} ||
    location.pathname !== ${JSON.stringify(expected.pathname)} ||
    location.search !== ${JSON.stringify(expected.search)}
  ) {
    return;
  }
${script}
})();
true;`
}

/** Whether a URL is the sidebar view's own page on the instance origin. */
export const isMobileSidebarPageUrl = (
    url: string | null | undefined,
    mobileDashboardUrl: string,
): boolean => {
    if (!url || !isSameOriginAsDashboard(url, mobileDashboardUrl)) {
        return false
    }
    try {
        const pathname = new URL(url).pathname
        return (
            pathname === MOBILE_SIDEBAR_PAGE_PATH ||
            `${pathname}/` === MOBILE_SIDEBAR_PAGE_PATH
        )
    } catch {
        return false
    }
}
