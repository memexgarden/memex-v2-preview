/** MEMEX_FUNCTIONS_URL is the whole HTTP base, including its path. */
export function resolveFunctionsEndpoint(
    apiUrl: string,
    functionsUrl?: string,
): string {
    const configured = functionsUrl?.trim().replace(/\/+$/, '')
    if (configured) return configured
    const origin = apiUrl.trim().replace(/\/+$/, '')
    return origin ? `${origin}/api/v1/functions` : ''
}

/** Route function calls made by the database client while preserving its other APIs. */
export function withFunctionsEndpoint(
    fetchImpl: typeof fetch,
    apiUrl: string,
    functionsUrl?: string,
): typeof fetch {
    const source = resolveFunctionsEndpoint(apiUrl)
    const destination = resolveFunctionsEndpoint(apiUrl, functionsUrl)
    if (!source || destination === source) return fetchImpl
    return withFunctionRoutes(fetchImpl, [source], () => destination)
}

/** Match only configured function origins and path prefixes, including aliases used by frozen handlers. */
export function withFunctionRoutes(
    fetchImpl: typeof fetch,
    functionsUrls: readonly string[],
    getDestination: (slug: string) => string,
): typeof fetch {
    const routes = [...new Set(functionsUrls.filter(Boolean))].map((base) => {
        const url = new URL(base)
        return {
            origin: url.origin,
            prefix: url.pathname.replace(/\/+$/, '') + '/',
        }
    })
    return async (input, init) => {
        let url: URL
        try {
            url =
                input instanceof URL
                    ? input
                    : new URL(input instanceof Request ? input.url : input)
        } catch {
            return fetchImpl(input, init)
        }
        const route = routes.find(
            ({ origin, prefix }) =>
                url.origin === origin && url.pathname.startsWith(prefix),
        )
        if (!route || url.username || url.password)
            return fetchImpl(input, init)
        const remainder = url.pathname.slice(route.prefix.length)
        const slug = remainder.split('/', 1)[0]
        const target = `${getDestination(slug)}/${remainder}${url.search}${url.hash}`
        if (!(input instanceof Request)) return fetchImpl(target, init)

        // Apply native Request overrides before switching the URL. Preserve
        // fetch-specific options (e.g. a Node dispatcher) alongside the
        // effective headers, credentials, redirect mode and abort signal.
        const request = new Request(input, init)
        const options: RequestInit & { duplex: 'half' } = {
            ...init,
            method: request.method,
            headers: request.headers,
            // Fetch accepts a buffered keepalive body but rejects a stream.
            body:
                request.keepalive && request.body
                    ? await request.arrayBuffer()
                    : request.body,
            cache: request.cache,
            credentials: request.credentials,
            integrity: request.integrity,
            keepalive: request.keepalive,
            mode: request.mode,
            redirect: request.redirect,
            referrer: request.referrer,
            referrerPolicy: request.referrerPolicy,
            signal: request.signal,
            duplex: 'half',
        }
        return fetchImpl(target, options)
    }
}
