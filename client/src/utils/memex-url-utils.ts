import {
    getClientPublicEndpoints,
    getClientRuntimePublicOrigin,
} from '@/setup/api-url'
import {
    DEFAULT_LOCAL_MEMEX_WEB_APP_ORIGIN,
    HOSTED_MEMEX_PUBLIC_ORIGIN,
} from '@app/common/features/self-hosting/endpoints'

const PRODUCTION_MEMEX_URL = HOSTED_MEMEX_PUBLIC_ORIGIN
const VIEWER_PROXY_PATH = '/api/proxy'
const LOCAL_MEMEX_HOSTNAMES = new Set([
    'localhost',
    '127.0.0.1',
    '0.0.0.0',
    '[::1]',
])
const TUNNEL_MEMEX_HOST_SUFFIXES = [
    '.ngrok-free.app',
    '.ngrok.app',
    '.ngrok.io',
]

export function isLocalMemexHostname(hostname: string): boolean {
    return LOCAL_MEMEX_HOSTNAMES.has(hostname)
}

export function isTunnelMemexHostname(hostname: string): boolean {
    return TUNNEL_MEMEX_HOST_SUFFIXES.some((suffix) =>
        hostname.endsWith(suffix),
    )
}

export function isKnownMemexHostname(hostname: string): boolean {
    let runtimeHostname: string | null = null
    try {
        runtimeHostname = new URL(getClientPublicEndpoints().publicOrigin)
            .hostname
    } catch {
        runtimeHostname = null
    }

    return (
        isLocalMemexHostname(hostname) ||
        hostname === runtimeHostname ||
        hostname === 'memex.garden' ||
        hostname.endsWith('.memex.garden') ||
        isTunnelMemexHostname(hostname)
    )
}

function isEnvFlagEnabled(value: unknown): boolean {
    return value === true || String(value) === 'true'
}

function getLocalMemexOrigin(): string {
    const configuredOrigin = import.meta.env.VITE_MEMEX_WEB_APP_ORIGIN?.trim()
    if (!configuredOrigin) {
        return DEFAULT_LOCAL_MEMEX_WEB_APP_ORIGIN
    }

    try {
        return new URL(configuredOrigin).origin
    } catch {
        return DEFAULT_LOCAL_MEMEX_WEB_APP_ORIGIN
    }
}

function getCurrentMemexOrigin(): string | null {
    if (typeof window === 'undefined') {
        return null
    }

    const { origin, protocol, hostname, port } = window.location
    const isWebAppRuntime = isEnvFlagEnabled(import.meta.env.VITE_IS_WEB_APP)
    const isLocalWebRuntime = isEnvFlagEnabled(
        import.meta.env.VITE_IS_LOCAL_WEB_RUNTIME,
    )

    if (protocol !== 'http:' && protocol !== 'https:') {
        return null
    }

    const configuredLocalUrl = new URL(getLocalMemexOrigin())
    const isLocalMemexHost =
        isLocalMemexHostname(hostname) && port === configuredLocalUrl.port
    const isProductionMemexHost =
        hostname === 'memex.garden' || hostname.endsWith('.memex.garden')
    const isTunnelMemexHost = isTunnelMemexHostname(hostname)

    if (
        isLocalWebRuntime &&
        !isLocalMemexHost &&
        !isProductionMemexHost &&
        !isTunnelMemexHost
    ) {
        return null
    }

    if (isWebAppRuntime) {
        return origin
    }

    if (!isLocalMemexHost && !isProductionMemexHost && !isTunnelMemexHost) {
        return null
    }

    return origin
}

export function isLocalMemexWebRuntime(): boolean {
    return (
        isEnvFlagEnabled(import.meta.env.VITE_IS_LOCAL_WEB_RUNTIME) ||
        getCurrentMemexOrigin() === getLocalMemexOrigin()
    )
}

export function getMemexBaseUrl(): string {
    return (
        getClientRuntimePublicOrigin() ||
        getCurrentMemexOrigin() ||
        (isLocalMemexWebRuntime()
            ? getLocalMemexOrigin()
            : getClientPublicEndpoints().publicOrigin)
    )
}

export function getHostedMemexUrl(path: string): string {
    const cleanPath = path.startsWith('/') ? path : `/${path}`
    return `${PRODUCTION_MEMEX_URL}${cleanPath}`
}

export function getMemexUrl(path: string): string {
    const cleanPath = path.startsWith('/') ? path : `/${path}`
    return `${getMemexBaseUrl()}${cleanPath}`
}

function matchesMemexPath(url: string, path: string): boolean {
    try {
        const parsedUrl = new URL(url)
        const pathname = parsedUrl.pathname.replace(/\/$/, '')

        return isKnownMemexHostname(parsedUrl.hostname) && pathname === path
    } catch (e) {
        return false
    }
}

export function isMemexPage(url: string): boolean {
    return matchesMemexPath(url, '/dashboard') || matchesMemexPath(url, '/auth')
}

export function isMemexDashboardPage(url: string): boolean {
    return matchesMemexPath(url, '/dashboard')
}

function isConfiguredMemexPageOrigin(origin: string): boolean {
    return [
        getClientRuntimePublicOrigin(),
        import.meta.env.VITE_MEMEX_PUBLIC_ORIGIN,
        import.meta.env.VITE_MEMEX_WEB_APP_ORIGIN,
        PRODUCTION_MEMEX_URL,
    ].some((candidate) => {
        try {
            return !!candidate && new URL(candidate).origin === origin
        } catch {
            return false
        }
    })
}

export function isViewerProxyUrl(url: string): boolean {
    try {
        return new URL(url).pathname.replace(/\/$/, '') === VIEWER_PROXY_PATH
    } catch {
        return false
    }
}

function isViewerRuntime(): boolean {
    // Set by the viewer proxy for its own page-realm runtime. Extension content
    // scripts run in an isolated world, so this is always false for them. They
    // recognize a proxied document with isViewerProxyUrl instead.
    return (
        (
            globalThis as typeof globalThis & {
                __memexViewerContentBridgeConfig?: unknown
            }
        ).__memexViewerContentBridgeConfig != null
    )
}

export function getPageSourceUrlOverride(document: Document): string | null {
    // location.origin stays the app origin in a sandboxed proxied document.
    const location = document.location
    const isRuntimeDocument =
        document === globalThis.document && isViewerRuntime()
    if (
        !location ||
        (!isRuntimeDocument &&
            (!isConfiguredMemexPageOrigin(location.origin) ||
                isViewerProxyUrl(location.href)))
    ) {
        return null
    }

    const sourceUrl = document
        .querySelector<HTMLMetaElement>('meta[name="memex-source-url"]')
        ?.content?.trim()

    if (!sourceUrl) {
        return null
    }

    try {
        return new URL(sourceUrl).toString()
    } catch {
        return null
    }
}

export function isMemexUrl(url: string): boolean {
    try {
        const parsedUrl = new URL(url)
        return isKnownMemexHostname(parsedUrl.hostname)
    } catch (e) {
        if (
            url.includes('memex.garden') ||
            url.includes(new URL(getLocalMemexOrigin()).host)
        ) {
            return true
        }

        return (
            url.includes('.ngrok.app') ||
            url.includes('.ngrok-free.app') ||
            url.includes('.ngrok.io')
        )
    }
}

export function isMemexTutorialPage(url: string): boolean {
    return matchesMemexPath(url, '/tutorial')
}

export function isMemexLandingYoutubeDemoPage(url: string): boolean {
    return matchesMemexPath(url, '/landing-youtube-demo')
}

export function isMemexGetStartedPage(url: string): boolean {
    return matchesMemexPath(url, '/get-started')
}
