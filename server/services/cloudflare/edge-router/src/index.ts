import releaseVersion from '../../../../../config/release-version.json'
import alwaysOnFunctionNames from '../../../railway/functions/always-on.json'
import { buildMemexInstanceDiscovery } from '../../../../../common/src/features/self-hosting/discovery'
import {
    MEMEX_PUBLIC_ENDPOINT_PATHS,
    resolveMemexPublicEndpoints,
} from '../../../../../common/src/features/self-hosting/endpoints'
import {
    hasPublicGatewayImageTransformQuery,
    isPublicGatewayPathAtOrBelow,
    mapPublicGatewayApiPath as mapApiPath,
    mapPublicGatewayMediaPath,
    resolveParakeetModelArtifactPath,
    resolvePublicGatewayOAuthWellKnownRoute,
    resolvePublicGatewayRoute,
} from '../../../../../common/src/features/self-hosting/public-gateway-routes'
import { renderMemexRuntimeConfigScript } from '../../../../../common/src/features/self-hosting/runtime-config'
import { checkCoreServicesHealth } from './health-monitor'
import { HealthMonitorHttpService } from './health-monitor-http-service'
import { answerLegacyApiRequest, upgradeLegacyApiRequest } from './legacy-api'
import { handleViewerProxyRequest, VIEWER_PROXY_PATH } from './viewer-proxy'

export { mapApiPath }

interface Env {
    STORAGE_ORIGIN: string
    MEMEX_STORAGE_WRITES_PAUSED?: string
    MEMEX_STORAGE_GATEWAY_SECRET?: string
    REST_ORIGIN: string
    REALTIME_ORIGIN: string
    PROVIDER_RUNTIME_ORIGIN: string
    TRANSCRIPTION_ORIGIN: string
    HUGGING_FACE_ORIGIN: string
    PUBLIC_HOST: string
    MEMEX_PUBLIC_ORIGIN?: string
    PUBLIC_ORIGIN?: string
    MEMEX_PUBLISHABLE_KEY: string
    MEMEX_EXTENSION_IDS: string
    IMAGE_BUCKET: string
    APP_ORIGIN?: string
    ALLOWED_PARENT_ORIGINS?: string
    ALWAYS_ON_FUNCTIONS_ORIGIN: string
    SERVERLESS_FUNCTIONS_ORIGIN: string
    AUTH_ORIGIN: string
    MEMEX_AUTH_GATEWAY_SECRET?: string
    HEALTH_ALERT_WEBHOOK_URL?: string
}

const alwaysOnFunctions = new Set(alwaysOnFunctionNames)
const functionPathPrefix = '/api/v1/functions/'

function resolveUpstreamOrigin(env: Env, pathname: string): string {
    if (
        isPublicGatewayPathAtOrBelow(
            pathname,
            MEMEX_PUBLIC_ENDPOINT_PATHS.storage,
        )
    ) {
        return env.STORAGE_ORIGIN
    }
    if (
        isPublicGatewayPathAtOrBelow(pathname, MEMEX_PUBLIC_ENDPOINT_PATHS.rest)
    ) {
        return env.REST_ORIGIN
    }
    if (
        isPublicGatewayPathAtOrBelow(
            pathname,
            MEMEX_PUBLIC_ENDPOINT_PATHS.realtime,
        )
    ) {
        return env.REALTIME_ORIGIN
    }
    if (
        isPublicGatewayPathAtOrBelow(
            pathname,
            MEMEX_PUBLIC_ENDPOINT_PATHS.authApi,
        )
    ) {
        return env.AUTH_ORIGIN
    }
    const slug = pathname.startsWith(functionPathPrefix)
        ? pathname.slice(functionPathPrefix.length).split('/', 1)[0]
        : ''
    return alwaysOnFunctions.has(slug)
        ? env.ALWAYS_ON_FUNCTIONS_ORIGIN
        : env.SERVERLESS_FUNCTIONS_ORIGIN
}

const SEARCH_WARM_UP_FUNCTION_PATH = '/api/v1/functions/stream-search'

const normalizeOrigin = (origin: string): string => origin.replace(/\/$/, '')

const json = (
    body: unknown,
    status = 200,
    extraHeaders?: Record<string, string>,
): Response =>
    new Response(JSON.stringify(body, null, 2), {
        status,
        headers: {
            'content-type': 'application/json; charset=utf-8',
            ...extraHeaders,
        },
    })

const HOSTED_INSTANCE_ID = '00000000-0000-4000-8000-000000000001'

const gatewayEndpoints = (env: Env) =>
    resolveMemexPublicEndpoints(
        env.MEMEX_PUBLIC_ORIGIN || env.PUBLIC_ORIGIN || '',
    )

const buildHostedDiscovery = (env: Env) =>
    buildMemexInstanceDiscovery({
        instanceId: HOSTED_INSTANCE_ID,
        displayName: 'Memex Cloud',
        serverVersion: releaseVersion.version,
        protocolVersion: 1,
        minExtensionVersion: '0.0.0',
        maxExtensionVersion: null,
        recommendedExtensionVersion: releaseVersion.version,
        publicOrigin: gatewayEndpoints(env).publicOrigin,
        publishableKey: env.MEMEX_PUBLISHABLE_KEY,
        adminPath: 'settings',
        serverUpdatePath: 'settings',
        extensionIds: env.MEMEX_EXTENSION_IDS.split(',')
            .map((value) => value.trim())
            .filter(Boolean),
        capabilities: {
            emailAuth: true,
            crossInstanceCollaboration: false,
        },
    })

const createDiscoveryResponse = (env: Env): Response => {
    const discovery = buildHostedDiscovery(env)
    return new Response(JSON.stringify(discovery, null, 2), {
        headers: {
            'access-control-allow-origin': '*',
            'cache-control': 'no-store',
            'content-type': 'application/json; charset=utf-8',
        },
    })
}

// The client's country and continent for search performance telemetry; no
// city or IP. The database trusts these headers, so a value the client sent
// is never forwarded.
const CLIENT_COUNTRY_HEADER = 'x-memex-client-country'
const CLIENT_CONTINENT_HEADER = 'x-memex-client-continent'

const setClientLocationHeaders = (request: Request, headers: Headers): void => {
    headers.delete(CLIENT_COUNTRY_HEADER)
    headers.delete(CLIENT_CONTINENT_HEADER)
    const cf = 'cf' in request ? request.cf : undefined
    if (cf == null || typeof cf !== 'object') {
        return
    }
    if ('country' in cf && typeof cf.country === 'string' && cf.country) {
        headers.set(CLIENT_COUNTRY_HEADER, cf.country)
    }
    if ('continent' in cf && typeof cf.continent === 'string' && cf.continent) {
        headers.set(CLIENT_CONTINENT_HEADER, cf.continent)
    }
}

const UPSTREAM_TIMEOUT_AUTH_MS = 10_000
const UPSTREAM_TIMEOUT_STANDARD_MS = 30_000
const UPSTREAM_TIMEOUT_LONG_RUNNING_MS = 120_000

const isWebSocketUpgradeRequest = (request: Request): boolean =>
    request.headers.get('upgrade')?.toLowerCase() === 'websocket'

const resolveUpstreamTimeoutMs = (
    request: Request,
    env: Env,
    upstreamPath: string,
    upstreamOrigin: string,
    incomingPathname: string,
): number | undefined => {
    if (isWebSocketUpgradeRequest(request)) {
        return undefined
    }
    if (
        isPublicGatewayPathAtOrBelow(
            upstreamPath,
            MEMEX_PUBLIC_ENDPOINT_PATHS.authApi,
        )
    ) {
        return UPSTREAM_TIMEOUT_AUTH_MS
    }
    if (
        isPublicGatewayPathAtOrBelow(
            upstreamPath,
            MEMEX_PUBLIC_ENDPOINT_PATHS.rest,
        ) ||
        isPublicGatewayPathAtOrBelow(
            upstreamPath,
            MEMEX_PUBLIC_ENDPOINT_PATHS.storage,
        ) ||
        isPublicGatewayPathAtOrBelow(
            incomingPathname,
            MEMEX_PUBLIC_ENDPOINT_PATHS.media,
        )
    ) {
        return UPSTREAM_TIMEOUT_STANDARD_MS
    }
    if (
        isPublicGatewayPathAtOrBelow(
            upstreamPath,
            MEMEX_PUBLIC_ENDPOINT_PATHS.functions,
        ) ||
        isPublicGatewayPathAtOrBelow(
            upstreamPath,
            MEMEX_PUBLIC_ENDPOINT_PATHS.realtime,
        ) ||
        upstreamOrigin === env.TRANSCRIPTION_ORIGIN ||
        upstreamOrigin === env.PROVIDER_RUNTIME_ORIGIN
    ) {
        return UPSTREAM_TIMEOUT_LONG_RUNNING_MS
    }
    return UPSTREAM_TIMEOUT_STANDARD_MS
}

// Storage keeps the type the uploader declared, and these routes share the app
// origin, so only inert media types render inline.
const INLINE_ASSET_MIME_TYPE =
    /^(?:image\/(?:avif|bmp|gif|jpeg|png|webp|x-icon|vnd\.microsoft\.icon)|(?:audio|video)\/[a-z0-9.+-]+)$/
const SVG_MIME_TYPE = 'image/svg+xml'
const FALLBACK_ASSET_MIME_TYPE = 'application/octet-stream'
const ASSET_CONTENT_SECURITY_POLICY =
    "default-src 'none'; style-src 'unsafe-inline'; sandbox"

const withStoredAssetHeaders = (response: Response): Response => {
    const headers = new Headers(response.headers)
    const mimeType =
        headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? ''
    headers.set('content-security-policy', ASSET_CONTENT_SECURITY_POLICY)
    headers.set('x-content-type-options', 'nosniff')
    if (!INLINE_ASSET_MIME_TYPE.test(mimeType)) {
        headers.set(
            'content-type',
            mimeType === SVG_MIME_TYPE ? mimeType : FALLBACK_ASSET_MIME_TYPE,
        )
        // Keeps the file name of a requested download.
        if (!/^attachment\b/i.test(headers.get('content-disposition') ?? '')) {
            headers.set('content-disposition', 'attachment')
        }
    }

    return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
    })
}

const isUpstreamTimeoutError = (error: unknown): boolean => {
    if (typeof error === 'object' && error !== null && 'name' in error) {
        return error.name === 'TimeoutError' || error.name === 'AbortError'
    }
    return false
}

const proxyRequest = async (
    request: Request,
    env: Env,
    upstreamPath: string,
    cacheImageResponses = false,
    upstreamOrigin = resolveUpstreamOrigin(env, upstreamPath),
    forwardedPath?: string,
): Promise<Response> => {
    const incomingUrl = new URL(request.url)
    const effectiveForwardedPath = forwardedPath ?? incomingUrl.pathname
    const upstreamUrl = new URL(
        `${normalizeOrigin(upstreamOrigin)}${upstreamPath}${incomingUrl.search}`,
    )

    const headers = new Headers(request.headers)
    headers.delete('x-memex-auth-client-ip')
    headers.delete('x-memex-auth-gateway-secret')
    headers.delete('x-memex-storage-gateway-secret')
    if (
        isPublicGatewayPathAtOrBelow(
            upstreamPath,
            MEMEX_PUBLIC_ENDPOINT_PATHS.storage,
        )
    ) {
        if (
            env.MEMEX_STORAGE_WRITES_PAUSED === '1' &&
            !['GET', 'HEAD', 'OPTIONS'].includes(request.method)
        ) {
            return new Response('Storage writes are temporarily paused', {
                status: 503,
                headers: { 'retry-after': '30', 'cache-control': 'no-store' },
            })
        }
        const storageGatewaySecret =
            env.MEMEX_STORAGE_GATEWAY_SECRET || env.MEMEX_AUTH_GATEWAY_SECRET
        if (env.PUBLIC_HOST !== '*') {
            if (upstreamUrl.protocol !== 'https:' || !storageGatewaySecret) {
                return new Response('Storage gateway is unavailable', {
                    status: 503,
                })
            }
            headers.set('x-memex-storage-gateway-secret', storageGatewaySecret)
        } else if (storageGatewaySecret) {
            headers.set('x-memex-storage-gateway-secret', storageGatewaySecret)
        }
    }
    if (
        upstreamPath.startsWith('/api/v1/auth/') &&
        upstreamOrigin === env.AUTH_ORIGIN &&
        upstreamUrl.protocol === 'https:' &&
        'cf' in request &&
        request.cf &&
        env.MEMEX_AUTH_GATEWAY_SECRET &&
        new TextEncoder().encode(env.MEMEX_AUTH_GATEWAY_SECRET).length >= 32
    ) {
        // Cloudflare supplies this address at ingress. The auth service
        // validates the literal IP and authenticates this private header.
        const address = request.headers.get('cf-connecting-ip')
        if (address && /^[0-9a-f:.]{2,45}$/i.test(address)) {
            headers.set('x-memex-auth-client-ip', address)
            headers.set(
                'x-memex-auth-gateway-secret',
                env.MEMEX_AUTH_GATEWAY_SECRET,
            )
        }
    }
    headers.set('host', upstreamUrl.host)
    headers.set('x-forwarded-host', incomingUrl.host)
    headers.set('x-forwarded-path', effectiveForwardedPath)
    headers.set('x-forwarded-proto', incomingUrl.protocol.replace(':', ''))
    headers.set('x-memex-forwarded-host', incomingUrl.host)
    headers.set('x-memex-forwarded-path', effectiveForwardedPath)
    headers.set(
        'x-memex-forwarded-proto',
        incomingUrl.protocol.replace(':', ''),
    )
    if (upstreamPath.startsWith(functionPathPrefix)) {
        setClientLocationHeaders(request, headers)
    }

    const timeoutMs = resolveUpstreamTimeoutMs(
        request,
        env,
        upstreamPath,
        upstreamOrigin,
        incomingUrl.pathname,
    )

    const requestInit: RequestInit & { cf?: Record<string, unknown> } = {
        method: request.method,
        headers,
        body:
            request.method === 'GET' || request.method === 'HEAD'
                ? undefined
                : request.body,
        redirect: 'manual',
        cf: cacheImageResponses
            ? {
                  cacheEverything: true,
                  cacheTtlByStatus: {
                      '200-299': 86400,
                      '404': 60,
                      '500-599': 0,
                  },
              }
            : undefined,
    }
    if (timeoutMs !== undefined) {
        requestInit.signal = AbortSignal.timeout(timeoutMs)
    }

    try {
        const response = await fetch(upstreamUrl, requestInit)
        // Keyed on the upstream, not the path, so every route that reaches
        // storage gets the same response policy.
        return upstreamOrigin === env.STORAGE_ORIGIN &&
            (request.method === 'GET' || request.method === 'HEAD')
            ? withStoredAssetHeaders(response)
            : response
    } catch (error) {
        const timedOut = isUpstreamTimeoutError(error)
        console.error(
            JSON.stringify({
                event: timedOut
                    ? 'edge_router.upstream_timeout'
                    : 'edge_router.upstream_fetch_error',
                method: request.method,
                path: upstreamPath,
                timeoutMs,
                errorName: error instanceof Error ? error.name : 'UnknownError',
                error: error instanceof Error ? error.message : String(error),
            }),
        )
        return json(
            {
                error: timedOut
                    ? 'Upstream service timed out'
                    : 'Upstream service unavailable',
            },
            timedOut ? 504 : 502,
            { 'cache-control': 'no-store' },
        )
    }
}

/**
 * The provider runtime allows only the public origin. The app can run on
 * another origin (the local web app on :3002), so its calls are allowed too.
 */
const allowAppOrigin = (
    request: Request,
    env: Env,
    response: Response,
): Response => {
    const origin = request.headers.get('origin')
    const appOrigin = env.APP_ORIGIN?.replace(/\/+$/, '')
    if (!origin || !appOrigin || origin !== appOrigin) return response
    const allowed = new Response(response.body, response)
    allowed.headers.set('access-control-allow-origin', origin)
    allowed.headers.append('vary', 'Origin')
    return allowed
}

const proxyParakeetArtifactRequest = async (
    request: Request,
    env: Env,
    apiPath: string,
): Promise<Response> => {
    if (request.method === 'OPTIONS') {
        return new Response(null, {
            status: 204,
            headers: {
                'access-control-allow-headers': '*',
                'access-control-allow-methods': 'GET, HEAD, OPTIONS',
                'access-control-allow-origin': '*',
                'access-control-max-age': '86400',
            },
        })
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response('Method not allowed', {
            status: 405,
            headers: { allow: 'GET, HEAD, OPTIONS' },
        })
    }

    const incomingUrl = new URL(request.url)
    const artifactPath = resolveParakeetModelArtifactPath(apiPath)
    if (!artifactPath) {
        return new Response('Not found', { status: 404 })
    }

    const upstreamUrl = new URL(
        `${normalizeOrigin(env.HUGGING_FACE_ORIGIN)}${artifactPath}`,
    )
    const headers = new Headers(request.headers)
    headers.set('host', upstreamUrl.host)
    headers.set('x-forwarded-host', incomingUrl.host)
    headers.set('x-forwarded-path', incomingUrl.pathname)
    headers.set('x-forwarded-proto', incomingUrl.protocol.replace(':', ''))

    const upstream = await fetch(upstreamUrl, {
        method: request.method,
        headers,
        redirect: 'follow',
    })
    const responseHeaders = new Headers(upstream.headers)
    responseHeaders.set('access-control-allow-origin', '*')
    responseHeaders.set(
        'access-control-expose-headers',
        'Accept-Ranges, Content-Length, Content-Range, ETag, Last-Modified',
    )
    responseHeaders.set('cache-control', 'public, max-age=31536000, immutable')

    return new Response(request.method === 'HEAD' ? null : upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: responseHeaders,
    })
}

export const fetchPublicGatewayRequest = async (
    incoming: Request,
    env: Env,
): Promise<Response> =>
    answerLegacyApiRequest(
        incoming,
        await fetchCurrentApiRequest(
            upgradeLegacyApiRequest(incoming, env),
            env,
        ),
    )

const fetchCurrentApiRequest = async (
    request: Request,
    env: Env,
): Promise<Response> => {
    const url = new URL(request.url)
    const host = url.hostname.toLowerCase()
    const imageBucket = env.IMAGE_BUCKET || 'images'
    const allowedHosts = env.PUBLIC_HOST.split(',')
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean)

    if (
        !allowedHosts.includes('*') &&
        !allowedHosts.includes(host) &&
        host !==
            new URL(gatewayEndpoints(env).publicOrigin).hostname.toLowerCase()
    ) {
        return json(
            {
                error: 'Unknown host',
                allowedHosts,
            },
            404,
        )
    }

    if (
        url.pathname === '/runtime-config.js' &&
        (request.method === 'GET' || request.method === 'HEAD')
    ) {
        const body = renderMemexRuntimeConfigScript(buildHostedDiscovery(env))
        return new Response(request.method === 'HEAD' ? null : body, {
            headers: {
                'content-type': 'application/javascript; charset=utf-8',
                'cache-control': 'no-store',
                'x-content-type-options': 'nosniff',
            },
        })
    }

    if (url.pathname === VIEWER_PROXY_PATH) {
        return handleViewerProxyRequest(request, env)
    }

    const oauthWellKnownRoute = resolvePublicGatewayOAuthWellKnownRoute(
        url.pathname,
    )
    if (
        oauthWellKnownRoute &&
        (request.method === 'GET' ||
            request.method === 'HEAD' ||
            request.method === 'OPTIONS')
    ) {
        return proxyRequest(
            request,
            env,
            oauthWellKnownRoute.upstreamPath,
            false,
            undefined,
            oauthWellKnownRoute.forwardedPath,
        )
    }

    const route = resolvePublicGatewayRoute(url.pathname)
    switch (route.kind) {
        case 'discovery':
            return createDiscoveryResponse(env)
        case 'api':
            if (route.pathname === '/__health') {
                return json({
                    ok: true,
                    host,
                    mode: 'public-gateway',
                })
            }
            return proxyRequest(request, env, mapApiPath(route.pathname))
        case 'model':
            return proxyParakeetArtifactRequest(request, env, route.pathname)
        case 'transcriptionRuntime':
            return proxyRequest(
                request,
                env,
                route.pathname,
                false,
                env.TRANSCRIPTION_ORIGIN,
            )
        case 'providerRuntime':
            return allowAppOrigin(
                request,
                env,
                await proxyRequest(
                    request,
                    env,
                    route.pathname,
                    false,
                    env.PROVIDER_RUNTIME_ORIGIN,
                ),
            )
        case 'backend':
            return proxyRequest(request, env, route.pathname)
        case 'media':
            return proxyRequest(
                request,
                env,
                mapPublicGatewayMediaPath(
                    route.pathname,
                    imageBucket,
                    hasPublicGatewayImageTransformQuery(url),
                ),
                request.method === 'GET' || request.method === 'HEAD',
            )
        case 'unknown':
            // The local API gateway and Vite run on different ports. OAuth returns
            // to the public gateway, which serves the local app at that same origin.
            if (
                env.PUBLIC_HOST === '*' &&
                env.APP_ORIGIN &&
                new URL(env.APP_ORIGIN).origin !== url.origin &&
                (request.method === 'GET' || request.method === 'HEAD')
            ) {
                return proxyRequest(
                    request,
                    env,
                    url.pathname,
                    false,
                    env.APP_ORIGIN,
                )
            }
            return json(
                {
                    error: 'Unknown path',
                    allowedPathPrefixes: [
                        '/api/',
                        '/api/v1/functions/',
                        '/api/v1/auth/',
                        '/api/v1/rest/',
                        '/api/v1/realtime/',
                        '/api/v1/storage/',
                        '/media/',
                        MEMEX_PUBLIC_ENDPOINT_PATHS.discovery,
                    ],
                },
                404,
            )
    }
}

// Keeps one search function instance and its upstream Qdrant/PostgREST
// connections warm in the pinned region, so a search after a quiet period
// does not wait for cold starts or TLS handshakes.
export const warmUpSearchFunction = async (env: Env): Promise<void> => {
    const origin = resolveUpstreamOrigin(env, SEARCH_WARM_UP_FUNCTION_PATH)

    const response = await fetch(
        `${normalizeOrigin(origin)}${SEARCH_WARM_UP_FUNCTION_PATH}`,
        {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'x-memex-key': env.MEMEX_PUBLISHABLE_KEY,
            },
            body: JSON.stringify({ warmUp: true, warmConnections: true }),
        },
    )
    if (!response.ok) {
        throw new Error(
            `Search function warm-up failed with status ${response.status}`,
        )
    }
}

export default {
    fetch: fetchPublicGatewayRequest,
    scheduled: async (_controller: unknown, env: Env): Promise<void> => {
        const [warmUpResult, healthResult] = await Promise.allSettled([
            warmUpSearchFunction(env),
            checkCoreServicesHealth(env, new HealthMonitorHttpService()),
        ])

        if (warmUpResult.status === 'rejected') {
            console.error(
                JSON.stringify({
                    event: 'edge_router.search_warm_up_failed',
                    error:
                        warmUpResult.reason instanceof Error
                            ? warmUpResult.reason.message
                            : String(warmUpResult.reason),
                }),
            )
        }

        if (healthResult.status === 'rejected') {
            console.error(
                JSON.stringify({
                    event: 'edge_router.core_services_health_check_failed',
                    error:
                        healthResult.reason instanceof Error
                            ? healthResult.reason.message
                            : String(healthResult.reason),
                }),
            )
        } else if (!healthResult.value.ok) {
            const unhealthyServices = Object.values(healthResult.value.services)
                .filter((service) => !service.ok)
                .map((service) => service.service)
            console.error(
                JSON.stringify({
                    event: 'edge_router.scheduled_health_check_unhealthy',
                    unhealthyServices,
                }),
            )
        }
    },
}
