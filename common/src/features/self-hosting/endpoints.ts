import { MEMEX_PUBLIC_ENDPOINT_PATHS } from './types'

export { MEMEX_PUBLIC_ENDPOINT_PATHS } from './types'

export const HOSTED_MEMEX_PUBLIC_ORIGIN = 'https://memex.garden'
export const MEMEX_ADMIN_SETTINGS_PATH = '/dashboard?settings=admin'
export const DEFAULT_LOCAL_MEMEX_GATEWAY_ORIGIN = 'http://localhost:8787'
export const DEFAULT_LOCAL_MEMEX_WEB_APP_PORT = '3002'
export const DEFAULT_LOCAL_MEMEX_WEB_APP_ORIGIN = `http://localhost:${DEFAULT_LOCAL_MEMEX_WEB_APP_PORT}`

/** The request header that carries a Memex project key. */
export const MEMEX_API_KEY_HEADER = 'x-memex-key'
/** The query parameter that carries a Memex project key where a header cannot (WebSocket URLs). */
export const MEMEX_API_KEY_QUERY_PARAM = 'key'
export const MEMEX_PUBLISHABLE_KEY_PREFIX = 'mx_publishable_'
export const MEMEX_SECRET_KEY_PREFIX = 'mx_secret_'

export interface MemexPublicEndpoints {
    publicOrigin: string
    dashboardUrl: string
    authUrl: string
    apiUrl: string
    functionsUrl: string
    authApiUrl: string
    authCallbackUrl: string
    restUrl: string
    realtimeUrl: string
    storageUrl: string
    mediaUrl: string
    discoveryUrl: string
    providerRuntimeUrl: string
    transcriptionUrl: string
    mcpUrl: string
}

export function normalizeMemexPublicOrigin(value: string): string {
    const url = new URL(value.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new Error('Memex public origin must use HTTP or HTTPS')
    }
    if (
        url.username ||
        url.password ||
        (url.pathname !== '/' && url.pathname !== '') ||
        url.search ||
        url.hash
    ) {
        throw new Error(
            'Memex public origin must not include a path or credentials',
        )
    }

    return url.origin
}

/** How an instance is named to people: "Memex Cloud" for the hosted deployment, otherwise its bare host. */
export function getMemexInstanceDisplayName(origin: string): string {
    try {
        const url = new URL(origin)
        return url.origin === HOSTED_MEMEX_PUBLIC_ORIGIN
            ? 'Memex Cloud'
            : url.host
    } catch {
        return origin
    }
}

/** Normalises what a person typed (a bare host or a URL) to an instance origin; HTTPS only, except HTTP on localhost. */
export function normalizeMemexInstanceOriginInput(value: string): string {
    const candidate = /^[a-z]+:\/\//i.test(value.trim())
        ? value.trim()
        : `https://${value.trim()}`
    const url = new URL(candidate)
    const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (url.protocol !== 'https:' && !(isLocal && url.protocol === 'http:')) {
        throw new Error('Self-hosted instances must use HTTPS')
    }
    return url.origin
}

export function resolveMemexPublicEndpoints(
    publicOrigin: string,
): MemexPublicEndpoints {
    const origin = normalizeMemexPublicOrigin(publicOrigin)
    const resolve = (pathname: string): string =>
        new URL(pathname, origin).toString()

    return Object.freeze({
        publicOrigin: origin,
        dashboardUrl: resolve(MEMEX_PUBLIC_ENDPOINT_PATHS.dashboard),
        authUrl: resolve(MEMEX_PUBLIC_ENDPOINT_PATHS.auth),
        apiUrl: resolve(MEMEX_PUBLIC_ENDPOINT_PATHS.api),
        functionsUrl: resolve(MEMEX_PUBLIC_ENDPOINT_PATHS.functions),
        authApiUrl: resolve(MEMEX_PUBLIC_ENDPOINT_PATHS.authApi),
        authCallbackUrl: resolve(
            `${MEMEX_PUBLIC_ENDPOINT_PATHS.authApi}/callback`,
        ),
        restUrl: resolve(MEMEX_PUBLIC_ENDPOINT_PATHS.rest),
        realtimeUrl: resolve(MEMEX_PUBLIC_ENDPOINT_PATHS.realtime),
        storageUrl: resolve(MEMEX_PUBLIC_ENDPOINT_PATHS.storage),
        mediaUrl: resolve(MEMEX_PUBLIC_ENDPOINT_PATHS.media),
        discoveryUrl: resolve(MEMEX_PUBLIC_ENDPOINT_PATHS.discovery),
        providerRuntimeUrl: resolve(
            `${MEMEX_PUBLIC_ENDPOINT_PATHS.api}/provider`,
        ),
        transcriptionUrl: resolve(
            `${MEMEX_PUBLIC_ENDPOINT_PATHS.api}/transcription`,
        ),
        mcpUrl: resolve(`${MEMEX_PUBLIC_ENDPOINT_PATHS.api}/mcp`),
    })
}

export function appendMemexEndpointPath(
    endpointUrl: string,
    path: string,
): string {
    const normalizedEndpoint = endpointUrl.trim().replace(/\/+$/, '')
    const normalizedPath = path.trim().replace(/^\/+/, '')
    return normalizedPath
        ? `${normalizedEndpoint}/${normalizedPath}`
        : normalizedEndpoint
}

export function resolveMemexApiUrl(publicOrigin: string, path: string): string {
    return appendMemexEndpointPath(
        resolveMemexPublicEndpoints(publicOrigin).apiUrl,
        path,
    )
}
