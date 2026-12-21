// TEMPORARY: serves clients built before the API moved to /api/v1, until the
// browser extension and mobile app with the new paths are out. To remove it,
// delete this file, its two calls in index.ts, the old paths in the hosted
// wrangler.production.toml routes and its MEMEX_LEGACY_PUBLISHABLE_KEY.
//
// Rewrites an old request into the new form, so everything after it sees only
// new requests: /rest/v1 -> /api/v1/rest (and auth, storage, functions,
// realtime), the apikey header and query parameter -> x-memex-key and key,
// x-supabase-api-version -> x-memex-api-version, and the old hosted
// publishable key (MEMEX_LEGACY_PUBLISHABLE_KEY; unset on a deployment that
// never had one) -> the current one. A browser's CORS preflight still names
// the old headers, so their answer lists them again.

const LEGACY_PATHS = [
    ['/rest/v1', '/api/v1/rest'],
    ['/auth/v1', '/api/v1/auth'],
    ['/storage/v1', '/api/v1/storage'],
    ['/functions/v1', '/api/v1/functions'],
    ['/realtime/v1', '/api/v1/realtime'],
    [
        '/.well-known/oauth-protected-resource/functions/v1/mcp-server',
        '/.well-known/oauth-protected-resource/api/v1/functions/mcp-server',
    ],
] as const

const LEGACY_HEADERS = [
    ['apikey', 'x-memex-key'],
    ['x-supabase-api-version', 'x-memex-api-version'],
] as const

const legacyRoute = (request: Request) => {
    const { pathname } = new URL(request.url)
    return LEGACY_PATHS.find(
        ([path]) => pathname === path || pathname.startsWith(`${path}/`),
    )
}

interface LegacyKeys {
    MEMEX_PUBLISHABLE_KEY: string
    MEMEX_LEGACY_PUBLISHABLE_KEY?: string
}

export function upgradeLegacyApiRequest(
    request: Request,
    keys: LegacyKeys,
): Request {
    const publishableKey = keys.MEMEX_PUBLISHABLE_KEY
    const legacyKey = keys.MEMEX_LEGACY_PUBLISHABLE_KEY || null
    const url = new URL(request.url)
    const route = legacyRoute(request)
    const currentKey = (key: string) =>
        key === legacyKey ? publishableKey : key
    if (!route)
        return legacyKey
            ? upgradeLegacyKey(request, currentKey, publishableKey, legacyKey)
            : request

    url.pathname = route[1] + url.pathname.slice(route[0].length)
    const queryKey = url.searchParams.get('apikey')
    if (queryKey !== null) {
        url.searchParams.delete('apikey')
        if (!url.searchParams.has('key'))
            url.searchParams.set('key', currentKey(queryKey))
    }

    const upgraded = new Request(url.href, request)
    for (const [legacy, current] of LEGACY_HEADERS) {
        const value = upgraded.headers.get(legacy)
        if (value === null) continue
        upgraded.headers.delete(legacy)
        if (!upgraded.headers.has(current))
            upgraded.headers.set(
                current,
                legacy === 'apikey' ? currentKey(value) : value,
            )
    }
    const requested = upgraded.headers.get('access-control-request-headers')
    if (requested !== null)
        upgraded.headers.set(
            'access-control-request-headers',
            requested
                .split(',')
                .map((name) => {
                    const trimmed = name.trim().toLowerCase()
                    return (
                        LEGACY_HEADERS.find(
                            ([legacy]) => legacy === trimmed,
                        )?.[1] ?? trimmed
                    )
                })
                .join(','),
        )
    if (
        legacyKey &&
        upgraded.headers.get('authorization') === `Bearer ${legacyKey}`
    )
        upgraded.headers.set('authorization', `Bearer ${publishableKey}`)
    return upgraded
}

// Extensions that stored their hosted server profile before the key change
// send the old key on new /api/v1 paths. Swaps it for the current one there
// too, until the extension that rebuilds that profile is out.
function upgradeLegacyKey(
    request: Request,
    currentKey: (key: string) => string,
    publishableKey: string,
    legacyKey: string,
): Request {
    const url = new URL(request.url)
    const headerKey = request.headers.get('x-memex-key')
    const queryKey = url.searchParams.get('key')
    const legacyAuthorization =
        request.headers.get('authorization') === `Bearer ${legacyKey}`
    if (
        headerKey !== legacyKey &&
        queryKey !== legacyKey &&
        !legacyAuthorization
    )
        return request

    if (queryKey !== null) url.searchParams.set('key', currentKey(queryKey))
    const upgraded = new Request(url.href, request)
    if (headerKey !== null)
        upgraded.headers.set('x-memex-key', currentKey(headerKey))
    if (legacyAuthorization)
        upgraded.headers.set('authorization', `Bearer ${publishableKey}`)
    return upgraded
}

export function answerLegacyApiRequest(
    incoming: Request,
    response: Response,
): Response {
    const allowed = response.headers.get('access-control-allow-headers')
    if (!legacyRoute(incoming) || allowed === null || response.status === 101)
        return response
    const names = allowed.split(',').map((name) => name.trim().toLowerCase())
    const missing = LEGACY_HEADERS.map(([legacy]) => legacy).filter(
        (legacy) => !names.includes(legacy),
    )
    if (!missing.length) return response
    const answered = new Response(response.body, response)
    answered.headers.set(
        'access-control-allow-headers',
        [allowed, ...missing].join(', '),
    )
    return answered
}
