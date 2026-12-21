import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import {
    resolveFunctionsEndpoint,
    withFunctionRoutes,
} from '@app/common/features/cloud-functions/services/function-endpoint'
import { withMemexApiRequests } from '@app/common/features/self-hosting/api-client-fetch'
import {
    MEMEX_PUBLIC_ENDPOINT_PATHS,
    normalizeMemexPublicOrigin,
} from '@app/common/features/self-hosting/endpoints'
import { resolveFunctionTier } from '@app/common/features/self-hosting/public-gateway-routes'

function withHeaderForPrefix(
    fetchImpl: typeof fetch,
    baseUrl: string,
    headerName: string,
    headerValue: string,
): typeof fetch {
    const target = new URL(baseUrl)
    const prefix = target.pathname.replace(/\/+$/, '')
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
        const matches =
            url.origin === target.origin &&
            (url.pathname === prefix || url.pathname.startsWith(`${prefix}/`))
        if (!matches) return fetchImpl(input, init)

        const headers = new Headers(
            input instanceof Request ? input.headers : undefined,
        )
        if (init?.headers) {
            new Headers(init.headers).forEach((value, key) => {
                headers.set(key, value)
            })
        }
        headers.set(headerName, headerValue)
        if (input instanceof Request) {
            const request = new Request(input, { ...init, headers })
            return fetchImpl(request)
        }
        return fetchImpl(input, { ...init, headers })
    }
}

// Connection errors raised before a request reaches the server. A slept
// Railway service fails the first private-network connection while it wakes.
const CONNECT_FAILURE_CODES = new Set([
    'ECONNREFUSED',
    'ETIMEDOUT',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'UND_ERR_CONNECT_TIMEOUT',
])
const WAKE_TIMEOUT_MS = 30_000
const WAKE_POLL_MS = 250

function isConnectFailure(error: unknown): boolean {
    const cause = (error as { cause?: { code?: unknown } } | null)?.cause
    return (
        error instanceof TypeError &&
        typeof cause?.code === 'string' &&
        CONNECT_FAILURE_CODES.has(cause.code)
    )
}

async function waitUntilAwake(
    fetchImpl: typeof fetch,
    pingUrl: string,
    signal?: AbortSignal | null,
): Promise<boolean> {
    const deadline = Date.now() + WAKE_TIMEOUT_MS
    while (Date.now() < deadline) {
        signal?.throwIfAborted()
        try {
            const response = await fetchImpl(pingUrl, {
                signal: AbortSignal.timeout(WAKE_POLL_MS * 8),
            })
            await response.body?.cancel()
            if (response.ok) return true
        } catch (error) {
            if (!isConnectFailure(error) && !(error instanceof DOMException))
                throw error
        }
        await new Promise((resolve) => setTimeout(resolve, WAKE_POLL_MS))
    }
    return false
}

/**
 * Calls to a sleeping serverless functions service: when the connection fails
 * before the request is sent, wait until the service answers its ping, then
 * send the request once more. A request that reached the service is never
 * sent twice.
 */
function withServiceWake({
    fetchImpl,
    functionsUrl,
    logger,
}: {
    fetchImpl: typeof fetch
    functionsUrl: string
    logger: LoggerServiceInterface
}): typeof fetch {
    const prefix = functionsUrl.replace(/\/+$/, '') + '/'
    const pingUrl = `${new URL(functionsUrl).origin}/ping`
    return async (input, init) => {
        const url =
            input instanceof Request ? input.url : new URL(input).toString()
        if (!url.startsWith(prefix)) return fetchImpl(input, init)
        try {
            return await fetchImpl(input, init)
        } catch (error) {
            const body =
                init?.body ?? (input instanceof Request ? input.body : null)
            if (!isConnectFailure(error) || body instanceof ReadableStream) {
                throw error
            }
            logger.warn('Waking functions service', { url })
            if (!(await waitUntilAwake(fetchImpl, pingUrl, init?.signal))) {
                throw error
            }
            return fetchImpl(input, init)
        }
    }
}

export function resolveApiRouting(read: (name: string) => string | undefined) {
    const projectUrl =
        read('MEMEX_API_URL')?.trim() || read('LOCAL_MEMEX_URL')?.trim() || ''
    const publicOrigin = read('MEMEX_PUBLIC_ORIGIN')?.trim()
    const publicUrl =
        read('MEMEX_PUBLIC_API_URL')?.trim() || publicOrigin || projectUrl
    const internal = read('MEMEX_INTERNAL_URL')?.trim()
    const gateway = internal
        ? normalizeMemexPublicOrigin(internal)
        : projectUrl || publicUrl
    const upstream = (...names: string[]) => {
        for (const name of names) {
            const value = read(name)?.trim()
            if (value) return normalizeMemexPublicOrigin(value)
        }
        return gateway
    }
    const restUrl = upstream('MEMEX_INTERNAL_REST_URL', 'REST_ORIGIN')
    const authUrl = upstream('AUTH_ORIGIN', 'MEMEX_INTERNAL_AUTH_URL')
    const explicitStorageOrigin =
        read('MEMEX_INTERNAL_STORAGE_URL')?.trim() ||
        read('STORAGE_ORIGIN')?.trim() ||
        ''
    const storageUrl = explicitStorageOrigin
        ? normalizeMemexPublicOrigin(explicitStorageOrigin)
        : gateway
    const storageGatewaySecret =
        read('MEMEX_STORAGE_GATEWAY_SECRET')?.trim() ||
        read('STORAGE_GATEWAY_SECRET')?.trim() ||
        read('MEMEX_AUTH_GATEWAY_SECRET')?.trim() ||
        ''
    const alwaysOnOriginRaw = read('ALWAYS_ON_FUNCTIONS_ORIGIN')?.trim() || ''
    const serverlessOriginRaw =
        read('SERVERLESS_FUNCTIONS_ORIGIN')?.trim() || ''
    if (Boolean(alwaysOnOriginRaw) !== Boolean(serverlessOriginRaw)) {
        throw new Error(
            'Both ALWAYS_ON_FUNCTIONS_ORIGIN and SERVERLESS_FUNCTIONS_ORIGIN are required',
        )
    }
    const alwaysOnFunctionsUrl = alwaysOnOriginRaw
        ? resolveFunctionsEndpoint(
              normalizeMemexPublicOrigin(alwaysOnOriginRaw),
          )
        : undefined
    const serverlessFunctionsUrl = serverlessOriginRaw
        ? resolveFunctionsEndpoint(
              normalizeMemexPublicOrigin(serverlessOriginRaw),
          )
        : undefined
    const explicitFunctionsOrigin = read('FUNCTIONS_ORIGIN')?.trim() || ''
    const explicitFunctionsUrl = read('MEMEX_FUNCTIONS_URL')?.trim() || ''
    const functionsUrl = explicitFunctionsUrl
        ? resolveFunctionsEndpoint(gateway, explicitFunctionsUrl)
        : explicitFunctionsOrigin
          ? resolveFunctionsEndpoint(
                normalizeMemexPublicOrigin(explicitFunctionsOrigin),
            )
          : resolveFunctionsEndpoint(gateway)
    const functionBases = [
        ...new Set(
            [
                ...[
                    publicUrl,
                    publicOrigin || '',
                    projectUrl,
                    gateway,
                    explicitFunctionsOrigin
                        ? normalizeMemexPublicOrigin(explicitFunctionsOrigin)
                        : '',
                ].map((url) => resolveFunctionsEndpoint(url)),
                functionsUrl,
                alwaysOnFunctionsUrl ?? '',
                serverlessFunctionsUrl ?? '',
            ].filter(Boolean),
        ),
    ]

    // The SDK constructs signed URLs and OAuth links from its base URL. Switch
    // origins only at dispatch, when the request is actually leaving the server.
    function routeApiFetch(fetchImpl: typeof fetch): typeof fetch {
        let routed = fetchImpl
        if (explicitStorageOrigin && storageGatewaySecret) {
            routed = withHeaderForPrefix(
                routed,
                storageUrl.replace(/\/+$/, '') +
                    MEMEX_PUBLIC_ENDPOINT_PATHS.storage,
                'x-memex-storage-gateway-secret',
                storageGatewaySecret,
            )
        }
        for (const [path, target] of [
            [MEMEX_PUBLIC_ENDPOINT_PATHS.rest, restUrl],
            [MEMEX_PUBLIC_ENDPOINT_PATHS.authApi, authUrl],
            [MEMEX_PUBLIC_ENDPOINT_PATHS.storage, storageUrl],
        ]) {
            if (!target) continue
            const sources = [publicUrl, projectUrl, gateway].filter(
                (url) => url && url !== target,
            )
            if (sources.length) {
                const destination = target.replace(/\/+$/, '') + path
                routed = withFunctionRoutes(
                    routed,
                    sources.map((url) => url.replace(/\/+$/, '') + path),
                    () => destination,
                )
            }
        }
        return routed
    }

    function resolveFunctionEndpoint(slug: string): string {
        if (alwaysOnFunctionsUrl && serverlessFunctionsUrl) {
            return resolveFunctionTier(slug) === 'always-on'
                ? alwaysOnFunctionsUrl
                : serverlessFunctionsUrl
        }
        return functionsUrl
    }

    return {
        publicUrl,
        restUrl,
        authUrl,
        storageUrl,
        functionsUrl,
        alwaysOnFunctionsUrl,
        serverlessFunctionsUrl,
        functionBases,
        resolveFunctionEndpoint,
        routeApiFetch,
        clientFetch(fetchImpl: typeof fetch) {
            const apiFetch = routeApiFetch(fetchImpl)
            const memexOrigins = [
                publicUrl,
                projectUrl,
                gateway,
                restUrl,
                authUrl,
                storageUrl,
                ...functionBases,
            ]
            if (alwaysOnFunctionsUrl && serverlessFunctionsUrl) {
                return withMemexApiRequests(
                    functionBases.length
                        ? withFunctionRoutes(
                              withServiceWake({
                                  fetchImpl: apiFetch,
                                  functionsUrl: serverlessFunctionsUrl,
                                  logger: new ConsoleLoggerService({
                                      minLevel: 'info',
                                  }),
                              }),
                              functionBases,
                              resolveFunctionEndpoint,
                          )
                        : apiFetch,
                    memexOrigins,
                )
            }
            const sources = functionBases.filter(
                (base) => base && base !== functionsUrl,
            )
            return withMemexApiRequests(
                sources.length
                    ? withFunctionRoutes(apiFetch, sources, () => functionsUrl)
                    : apiFetch,
                memexOrigins,
            )
        },
    }
}
