import { MEMEX_API_KEY_HEADER, MEMEX_PUBLIC_ENDPOINT_PATHS } from './endpoints'

// The `createClient` library builds these fixed paths from its base URL and always sends its
// key in an `apikey` header; neither can be configured. Memex serves the same
// APIs under MEMEX_PUBLIC_ENDPOINT_PATHS and reads the key from
// MEMEX_API_KEY_HEADER, so that client's fetch rewrites both.
const LIBRARY_PATHS = [
    ['/rest/v1', MEMEX_PUBLIC_ENDPOINT_PATHS.rest],
    ['/auth/v1', MEMEX_PUBLIC_ENDPOINT_PATHS.authApi],
    ['/storage/v1', MEMEX_PUBLIC_ENDPOINT_PATHS.storage],
    ['/functions/v1', MEMEX_PUBLIC_ENDPOINT_PATHS.functions],
] as const

const LIBRARY_KEY_HEADER = 'apikey'

/**
 * Give to a `createClient` client as `global.fetch`. Only requests to `origins`
 * change; the libraries call fetch with a URL and an init, never a Request.
 */
export function withMemexApiRequests(
    fetchImpl: typeof fetch,
    origins: readonly string[],
): typeof fetch {
    const memexOrigins = new Set(
        origins.filter(Boolean).map((origin) => new URL(origin).origin),
    )
    return (input, init) => {
        if (input instanceof Request) return fetchImpl(input, init)
        const url = new URL(input)
        if (!memexOrigins.has(url.origin)) return fetchImpl(input, init)
        const route = LIBRARY_PATHS.find(
            ([path]) =>
                url.pathname === path || url.pathname.startsWith(`${path}/`),
        )
        if (!route) return fetchImpl(input, init)
        url.pathname = route[1] + url.pathname.slice(route[0].length)
        const headers = new Headers(init?.headers)
        const key = headers.get(LIBRARY_KEY_HEADER)
        if (key !== null) {
            headers.delete(LIBRARY_KEY_HEADER)
            if (!headers.has(MEMEX_API_KEY_HEADER))
                headers.set(MEMEX_API_KEY_HEADER, key)
        }
        return fetchImpl(url.href, { ...init, headers })
    }
}
