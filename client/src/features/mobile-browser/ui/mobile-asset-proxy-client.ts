// Client for the native asset request protocol. The native shell ignores
// these requests from the website view, so they time out there.
import type { WindowWithMobileBridge } from '@/setup/api-url'
import type {
    MobileNativeAssetFetchRequestMessage,
    MobileNativeAssetFetchResponseMessage,
} from './mobile-browser-messages'
import {
    MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
    MOBILE_NATIVE_ASSET_FETCH_REQUEST_MESSAGE_TYPE,
    MOBILE_NATIVE_ASSET_FETCH_RESPONSE_MESSAGE_TYPE,
} from './mobile-native-fetch-messages'

const MOBILE_ASSET_PROXY_TIMEOUT_MS = 30_000

const resolvedDataUris = new Map<string, string>()
const inFlightRequests = new Map<string, Promise<string>>()
const resolvedListeners = new Set<() => void>()
let resolvedVersion = 0
let requestCounter = 0

/** Calls the listener each time another asset finished loading. */
export function subscribeToMobileProxiedAssets(
    listener: () => void,
): () => void {
    resolvedListeners.add(listener)
    return () => {
        resolvedListeners.delete(listener)
    }
}

/** Changes each time another asset finished loading. */
export function getMobileProxiedAssetsVersion(): number {
    return resolvedVersion
}

function getMobileBridge(): WindowWithMobileBridge['ReactNativeWebView'] {
    if (typeof window === 'undefined') {
        return undefined
    }
    return (window as WindowWithMobileBridge).ReactNativeWebView
}

export function isMobileAssetProxyAvailable(): boolean {
    return typeof getMobileBridge()?.postMessage === 'function'
}

function toAbsoluteUrl(url: string): string {
    return new URL(url, window.location.href).toString()
}

/** Whether a URL needs the proxy: only assets from another origin than the page. */
export function shouldProxyMobileAssetUrl(url: string): boolean {
    if (!isMobileAssetProxyAvailable()) {
        return false
    }
    if (url.startsWith('data:') || url.startsWith('blob:')) {
        return false
    }
    try {
        const parsed = new URL(url, window.location.href)
        return (
            (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
            parsed.origin !== window.location.origin
        )
    } catch {
        return false
    }
}

export function getMobileProxiedAssetDataUri(url: string): string | null {
    try {
        return resolvedDataUris.get(toAbsoluteUrl(url)) ?? null
    } catch {
        return null
    }
}

function requestAssetFromNative(url: string): Promise<string> {
    const bridge = getMobileBridge()
    const postMessage = bridge?.postMessage
    if (typeof postMessage !== 'function') {
        return Promise.reject(
            new Error('Mobile native asset proxy is not available'),
        )
    }

    requestCounter += 1
    const request: MobileNativeAssetFetchRequestMessage = {
        type: MOBILE_NATIVE_ASSET_FETCH_REQUEST_MESSAGE_TYPE,
        requestId: `native-asset:${Date.now()}:${requestCounter}`,
        url,
    }

    return new Promise<string>((resolve, reject) => {
        const cleanup = () => {
            window.clearTimeout(timeoutId)
            window.removeEventListener(
                MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
                handleResponse,
            )
        }
        const timeoutId = window.setTimeout(() => {
            cleanup()
            reject(new Error(`Mobile native asset proxy timed out: ${url}`))
        }, MOBILE_ASSET_PROXY_TIMEOUT_MS)

        function handleResponse(event: Event) {
            const detail = (event as CustomEvent<unknown>).detail as
                | Partial<MobileNativeAssetFetchResponseMessage>
                | null
                | undefined
            if (
                !detail ||
                typeof detail !== 'object' ||
                detail.type !==
                    MOBILE_NATIVE_ASSET_FETCH_RESPONSE_MESSAGE_TYPE ||
                detail.requestId !== request.requestId
            ) {
                return
            }
            cleanup()
            if (typeof detail.dataUri === 'string' && !detail.error) {
                resolve(detail.dataUri)
                return
            }
            reject(
                new Error(
                    `Mobile native asset proxy failed for ${url}: ${
                        detail.error ?? 'empty response'
                    }`,
                ),
            )
        }

        window.addEventListener(
            MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
            handleResponse,
        )
        postMessage.call(bridge, JSON.stringify(request))
    })
}

/**
 * Posts a native asset request and waits for a response with a data: URI.
 * Results are kept in memory and parallel calls for one URL share one request.
 * Resolves with null when the page does not run inside the mobile app;
 * rejects on an error response or a timeout.
 */
export async function fetchMobileProxiedAssetDataUri(
    url: string,
): Promise<string | null> {
    if (!isMobileAssetProxyAvailable()) {
        return null
    }
    const absoluteUrl = toAbsoluteUrl(url)
    const resolved = resolvedDataUris.get(absoluteUrl)
    if (resolved) {
        return resolved
    }
    const inFlight = inFlightRequests.get(absoluteUrl)
    if (inFlight) {
        return inFlight
    }

    const request = requestAssetFromNative(absoluteUrl)
        .then((dataUri) => {
            resolvedDataUris.set(absoluteUrl, dataUri)
            resolvedVersion += 1
            for (const listener of resolvedListeners) {
                listener()
            }
            return dataUri
        })
        .finally(() => {
            inFlightRequests.delete(absoluteUrl)
        })
    inFlightRequests.set(absoluteUrl, request)
    return request
}
