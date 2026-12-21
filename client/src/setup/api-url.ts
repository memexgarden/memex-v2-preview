import type {
    GlobalWithMemexWebRuntimeConfig,
    MemexWebRuntimeConfig,
} from '@app/common/features/self-hosting/runtime-config'
import { MEMEX_RUNTIME_CONFIG_GLOBAL } from '@app/common/features/self-hosting/runtime-config-global'
import {
    HOSTED_MEMEX_PUBLIC_ORIGIN,
    resolveMemexPublicEndpoints,
} from '@app/common/features/self-hosting/endpoints'

export const PRODUCTION_MEMEX_PUBLIC_ORIGIN = HOSTED_MEMEX_PUBLIC_ORIGIN

const PRODUCTION_PUBLISHABLE_KEY =
    'mx_publishable_oF2D-C0HqeerVe-bj9ly1YoAx2Vl5giJ'

export type WindowWithMobileBridge = Window & {
    ReactNativeWebView?: { postMessage?: (message: string) => void }
}

export type GlobalWithSidebarRuntimeConfig = typeof globalThis & {
    __memexSidebarRuntimeConfig?: {
        savedUrl?: string
        publicOrigin?: string
        publishableKey?: string
        useProductionBackend?: boolean
    }
}

const getSidebarRuntimeConfigValue = (
    key: 'publicOrigin' | 'publishableKey',
): string | undefined => {
    const value = (globalThis as GlobalWithSidebarRuntimeConfig)
        .__memexSidebarRuntimeConfig?.[key]

    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : undefined
}

const getWebRuntimeConfigValue = (
    key: keyof Pick<MemexWebRuntimeConfig, 'publicOrigin' | 'publishableKey'>,
): string | undefined => {
    const value = (globalThis as GlobalWithMemexWebRuntimeConfig)[
        MEMEX_RUNTIME_CONFIG_GLOBAL
    ]?.[key]

    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : undefined
}

export const getMemexWebRuntimeConfig = () =>
    (globalThis as GlobalWithMemexWebRuntimeConfig)[MEMEX_RUNTIME_CONFIG_GLOBAL]

export const isRealtimeEnabled = (): boolean =>
    getMemexWebRuntimeConfig()?.capabilities?.realtime !== false

export const isProviderRuntimeEnabled = (): boolean =>
    getMemexWebRuntimeConfig()?.capabilities?.providerRuntime !== false

const isLocalHost = (host?: string): boolean => {
    const normalizedHost = host?.trim()
    return (
        !normalizedHost ||
        normalizedHost === '127.0.0.1' ||
        normalizedHost === 'localhost' ||
        normalizedHost === '0.0.0.0' ||
        normalizedHost === '[::1]' ||
        normalizedHost === '::1'
    )
}

const shouldForceProductionBackendForHttpsMobileHost = (
    url: string,
): boolean => {
    try {
        const parsed = new URL(url)
        return (
            parsed.protocol === 'http:' &&
            isLocalHost(parsed.hostname) &&
            typeof window !== 'undefined' &&
            typeof (window as WindowWithMobileBridge).ReactNativeWebView
                ?.postMessage === 'function' &&
            window.location?.protocol === 'https:'
        )
    } catch {
        return false
    }
}

const shouldUseProductionBackendForSidebarRuntime = (): boolean => {
    const runtimeConfig = (globalThis as GlobalWithSidebarRuntimeConfig)
        .__memexSidebarRuntimeConfig

    return (
        runtimeConfig?.useProductionBackend === true ||
        import.meta.env?.VITE_USE_PRODUCTION_BACKEND === '1'
    )
}

export const getClientRuntimePublicOrigin = (): string => {
    return (
        getWebRuntimeConfigValue('publicOrigin') ||
        getSidebarRuntimeConfigValue('publicOrigin') ||
        (
            globalThis as typeof globalThis & { MEMEX_PUBLIC_ORIGIN?: string }
        ).MEMEX_PUBLIC_ORIGIN?.trim() ||
        ''
    )
}

export const normalizeMobileWebViewLocalUrl = (url: string): string => {
    const trimmedUrl = url.trim()
    if (!trimmedUrl) {
        return trimmedUrl
    }

    const isMobileWebView =
        typeof window !== 'undefined' &&
        typeof (window as WindowWithMobileBridge).ReactNativeWebView
            ?.postMessage === 'function'

    if (!isMobileWebView) {
        return trimmedUrl
    }

    try {
        const parsed = new URL(trimmedUrl)
        if (!isLocalHost(parsed.hostname)) {
            return parsed.toString()
        }

        const runtimeLocation =
            typeof window !== 'undefined' ? window.location : undefined
        const runtimeHost = runtimeLocation?.hostname?.trim() ?? ''
        const runtimeProtocol = runtimeLocation?.protocol ?? ''
        if (runtimeHost && runtimeProtocol === 'http:') {
            parsed.hostname = runtimeHost
        } else if (/Android/i.test(navigator.userAgent)) {
            parsed.hostname = '10.0.2.2'
        }
        return parsed.toString()
    } catch {
        return trimmedUrl
    }
}

const normalizeBrowserReachableLocalBackendUrl = (url: string): string => {
    const normalizedUrl = normalizeMobileWebViewLocalUrl(url)

    try {
        const backendUrl = new URL(normalizedUrl)
        const pageUrl =
            typeof window !== 'undefined' ? new URL(window.location.href) : null
        const shouldUseDevelopmentRuntimeHostname =
            import.meta.env.VITE_IS_WEB_APP &&
            import.meta.env.VITE_IS_LOCAL_WEB_RUNTIME &&
            backendUrl.protocol === 'http:' &&
            isLocalHost(backendUrl.hostname) &&
            pageUrl?.protocol === 'http:' &&
            !isLocalHost(pageUrl.hostname)
        if (shouldUseDevelopmentRuntimeHostname) {
            backendUrl.hostname = pageUrl.hostname
            return backendUrl.toString()
        }
        const shouldUseDevelopmentOriginProxy =
            import.meta.env.VITE_IS_WEB_APP &&
            import.meta.env.VITE_IS_LOCAL_WEB_RUNTIME &&
            backendUrl.protocol === 'http:' &&
            isLocalHost(backendUrl.hostname) &&
            pageUrl?.protocol === 'https:' &&
            !isLocalHost(pageUrl.hostname)

        return shouldUseDevelopmentOriginProxy ? pageUrl.origin : normalizedUrl
    } catch {
        return normalizedUrl
    }
}

const getBundledPublicOrigin = (): string =>
    import.meta.env?.VITE_MEMEX_PUBLIC_ORIGIN?.trim() ||
    (typeof window === 'undefined' && typeof process !== 'undefined'
        ? process.env.MEMEX_PUBLIC_ORIGIN?.trim() ||
          process.env.VITE_MEMEX_PUBLIC_ORIGIN?.trim()
        : undefined) ||
    PRODUCTION_MEMEX_PUBLIC_ORIGIN

const shouldUseHostedMobileGateway = (): boolean =>
    !getClientRuntimePublicOrigin() &&
    shouldUseProductionBackendForSidebarRuntime() &&
    shouldForceProductionBackendForHttpsMobileHost(getBundledPublicOrigin())

export const getClientPublicEndpoints = () => {
    const runtimeOrigin = getClientRuntimePublicOrigin()
    const origin =
        runtimeOrigin ||
        (shouldUseHostedMobileGateway()
            ? PRODUCTION_MEMEX_PUBLIC_ORIGIN
            : normalizeBrowserReachableLocalBackendUrl(
                  getBundledPublicOrigin(),
              ))
    return resolveMemexPublicEndpoints(origin)
}

export const getApiUrl = (): string => getClientPublicEndpoints().publicOrigin

export const getFunctionsUrl = (): string =>
    getClientPublicEndpoints().functionsUrl

export const getPublishableKey = (): string =>
    shouldUseHostedMobileGateway()
        ? PRODUCTION_PUBLISHABLE_KEY
        : (
              getWebRuntimeConfigValue('publishableKey') ||
              getSidebarRuntimeConfigValue('publishableKey') ||
              (
                  globalThis as typeof globalThis & {
                      MEMEX_PUBLISHABLE_KEY?: string
                  }
              ).MEMEX_PUBLISHABLE_KEY?.trim() ||
              import.meta.env?.VITE_MEMEX_PUBLISHABLE_KEY ||
              ''
          ).trim()
