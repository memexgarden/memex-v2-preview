import type { Duplex } from 'node:stream'
import {
    request as requestHttp,
    type IncomingHttpHeaders,
    type IncomingMessage,
    type RequestOptions,
    type ServerResponse,
} from 'node:http'
import { request as requestHttps } from 'node:https'
import {
    extractPublicGatewayFunctionSlug,
    hasPublicGatewayImageTransformQuery,
    isPublicGatewayPathAtOrBelow,
    mapPublicGatewayApiPath,
    mapPublicGatewayMediaPath,
    PUBLIC_GATEWAY_API_PREFIX,
    PUBLIC_GATEWAY_MODEL_PREFIX,
    resolveFunctionTier,
    resolveParakeetModelArtifactPath,
    resolvePublicGatewayOAuthWellKnownRoute,
    resolvePublicGatewayRoute,
} from '@app/common/features/self-hosting/public-gateway-routes'
import type { SelfHostedServerConfig } from './config'
import { MEMEX_PUBLIC_ENDPOINT_PATHS } from '@app/common/features/self-hosting/endpoints'
import { writeJson } from './http'

type ProxyTarget = {
    origin: string
    pathname: string
    forwardedPath?: string
    followRedirects?: boolean
    preserveAuthGatewayHeaders?: boolean
    storageGatewaySecret?: string
    responseHeaders?: Record<string, string>
    storedAsset?: boolean
}

// Storage keeps the type the uploader declared, and these routes share the app
// origin, so only inert media types render inline. Same policy as the hosted
// edge router.
const INLINE_ASSET_MIME_TYPE =
    /^(?:image\/(?:avif|bmp|gif|jpeg|png|webp|x-icon|vnd\.microsoft\.icon)|(?:audio|video)\/[a-z0-9.+-]+)$/
const SVG_MIME_TYPE = 'image/svg+xml'
const FALLBACK_ASSET_MIME_TYPE = 'application/octet-stream'
const ASSET_CONTENT_SECURITY_POLICY =
    "default-src 'none'; style-src 'unsafe-inline'; sandbox"

function withStoredAssetHeaders(
    headers: IncomingHttpHeaders,
): IncomingHttpHeaders {
    const contentType = headers['content-type']
    const mimeType = contentType?.split(';')[0]?.trim().toLowerCase() ?? ''
    const disposition = headers['content-disposition']
    return {
        ...headers,
        'content-security-policy': ASSET_CONTENT_SECURITY_POLICY,
        'x-content-type-options': 'nosniff',
        ...(INLINE_ASSET_MIME_TYPE.test(mimeType)
            ? {}
            : {
                  'content-type':
                      mimeType === SVG_MIME_TYPE
                          ? mimeType
                          : FALLBACK_ASSET_MIME_TYPE,
                  // Keeps the file name of a requested download.
                  'content-disposition': /^attachment\b/i.test(
                      disposition ?? '',
                  )
                      ? disposition
                      : 'attachment',
              }),
    }
}

const LOCAL_API_PREFIXES = [
    '/admin',
    '/auth/extension-pairing',
    '/compatibility',
    '/proxy',
    '/setup',
] as const

const HOP_BY_HOP_HEADERS = [
    'connection',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailer',
    'transfer-encoding',
    'upgrade',
] as const

function forwardedValue(
    headers: IncomingHttpHeaders,
    memexName: string,
    standardName: string,
    fallback: string,
): string {
    const value = headers[memexName] ?? headers[standardName]
    return (Array.isArray(value) ? value[0] : value) || fallback
}

function publicRequestDetails(
    request: IncomingMessage,
    url: URL,
    forwardedPathOverride?: string,
) {
    return {
        host: forwardedValue(
            request.headers,
            'x-memex-forwarded-host',
            'x-forwarded-host',
            request.headers.host ?? url.host,
        ),
        path:
            forwardedPathOverride ??
            forwardedValue(
                request.headers,
                'x-memex-forwarded-path',
                'x-forwarded-path',
                url.pathname,
            ),
        proto: forwardedValue(
            request.headers,
            'x-memex-forwarded-proto',
            'x-forwarded-proto',
            url.protocol.replace(':', ''),
        ),
    }
}

function applyForwardedHeaders(
    request: IncomingMessage,
    url: URL,
    forwardedPathOverride?: string,
): void {
    const forwarded = publicRequestDetails(request, url, forwardedPathOverride)
    request.headers['x-forwarded-host'] = forwarded.host
    request.headers['x-forwarded-path'] = forwarded.path
    request.headers['x-forwarded-proto'] = forwarded.proto
    request.headers['x-memex-forwarded-host'] = forwarded.host
    request.headers['x-memex-forwarded-path'] = forwarded.path
    request.headers['x-memex-forwarded-proto'] = forwarded.proto
}

function copyProxyHeaders(
    request: IncomingMessage,
    incomingUrl: URL,
    upstreamUrl: URL,
    options: {
        preserveUpgrade?: boolean
        preserveAuthGatewayHeaders?: boolean
        storageGatewaySecret?: string
        forwardedPath?: string
    } = {},
): IncomingHttpHeaders {
    const headers = { ...request.headers }
    if (!options.preserveUpgrade) {
        const connectionHeader = headers.connection
        const connectionTokens = (
            Array.isArray(connectionHeader)
                ? connectionHeader.join(',')
                : (connectionHeader ?? '')
        )
            .split(',')
            .map((token) => token.trim().toLowerCase())
            .filter(Boolean)
        for (const name of [...HOP_BY_HOP_HEADERS, ...connectionTokens]) {
            delete headers[name]
        }
    }

    // Strip incoming storage gateway and geo headers. Keep incoming Auth
    // gateway headers only when the target sets preserveAuthGatewayHeaders.
    delete headers['x-memex-storage-gateway-secret']
    delete headers['x-memex-client-country']
    delete headers['x-memex-client-continent']
    if (!options.preserveAuthGatewayHeaders) {
        delete headers['x-memex-auth-client-ip']
        delete headers['x-memex-auth-gateway-secret']
    }
    if (options.storageGatewaySecret) {
        headers['x-memex-storage-gateway-secret'] = options.storageGatewaySecret
    }

    const forwarded = publicRequestDetails(
        request,
        incomingUrl,
        options.forwardedPath,
    )
    headers.host = upstreamUrl.host
    headers['x-forwarded-host'] = forwarded.host
    headers['x-forwarded-path'] = forwarded.path
    headers['x-forwarded-proto'] = forwarded.proto
    headers['x-memex-forwarded-host'] = forwarded.host
    headers['x-memex-forwarded-path'] = forwarded.path
    headers['x-memex-forwarded-proto'] = forwarded.proto
    return headers
}

function requestUpstream(target: URL, options: RequestOptions) {
    return target.protocol === 'https:'
        ? requestHttps(target, options)
        : requestHttp(target, options)
}

function proxyHttpRequest(params: {
    request: IncomingMessage
    response: ServerResponse
    incomingUrl: URL
    target: ProxyTarget
}): Promise<void> {
    const initialUrl = new URL(params.target.origin)
    initialUrl.pathname = params.target.pathname
    initialUrl.search = params.incomingUrl.search

    const send = (upstreamUrl: URL, redirectCount: number): Promise<void> =>
        new Promise((resolve, reject) => {
            const upstreamRequest = requestUpstream(upstreamUrl, {
                method: params.request.method,
                headers: copyProxyHeaders(
                    params.request,
                    params.incomingUrl,
                    upstreamUrl,
                    {
                        preserveAuthGatewayHeaders:
                            params.target.preserveAuthGatewayHeaders,
                        storageGatewaySecret:
                            params.target.storageGatewaySecret,
                        forwardedPath: params.target.forwardedPath,
                    },
                ),
            })
            upstreamRequest.once('response', (upstreamResponse) => {
                const location = upstreamResponse.headers.location
                if (
                    params.target.followRedirects &&
                    location &&
                    (upstreamResponse.statusCode ?? 0) >= 300 &&
                    (upstreamResponse.statusCode ?? 0) < 400
                ) {
                    upstreamResponse.resume()
                    if (redirectCount >= 5) {
                        reject(
                            new Error('Public gateway redirect limit exceeded'),
                        )
                        return
                    }
                    void send(
                        new URL(location, upstreamUrl),
                        redirectCount + 1,
                    ).then(resolve, reject)
                    return
                }
                params.response.writeHead(upstreamResponse.statusCode ?? 502, {
                    ...(params.target.storedAsset &&
                    (params.request.method === 'GET' ||
                        params.request.method === 'HEAD')
                        ? withStoredAssetHeaders(upstreamResponse.headers)
                        : upstreamResponse.headers),
                    ...params.target.responseHeaders,
                })
                if (params.request.method === 'HEAD') {
                    upstreamResponse.resume()
                    params.response.end()
                    resolve()
                    return
                }
                upstreamResponse.pipe(params.response)
                upstreamResponse.once('end', resolve)
                upstreamResponse.once('error', reject)
            })
            upstreamRequest.once('error', reject)
            params.request.once('aborted', () => upstreamRequest.destroy())
            if (
                params.request.method === 'GET' ||
                params.request.method === 'HEAD'
            ) {
                upstreamRequest.end()
            } else {
                params.request.pipe(upstreamRequest)
            }
        })

    return send(initialUrl, 0)
}

function resolveFunctionUpstreamOrigin(
    config: SelfHostedServerConfig,
    pathname: string,
): string | null {
    if (
        config.upstreams.alwaysOnFunctions &&
        config.upstreams.serverlessFunctions
    ) {
        const slug = extractPublicGatewayFunctionSlug(pathname)
        return resolveFunctionTier(slug) === 'always-on'
            ? config.upstreams.alwaysOnFunctions
            : config.upstreams.serverlessFunctions
    }
    return config.upstreams.functions ?? null
}

export function createPublicGatewayRuntime(config: SelfHostedServerConfig) {
    if (
        Boolean(config.upstreams.alwaysOnFunctions) !==
        Boolean(config.upstreams.serverlessFunctions)
    ) {
        throw new Error(
            'Both alwaysOnFunctions and serverlessFunctions upstreams must be configured together',
        )
    }

    const buildStorageTarget = (pathname: string): ProxyTarget => ({
        origin: config.upstreams.storage,
        pathname,
        storageGatewaySecret: config.useDedicatedStorageGateway
            ? config.storageGatewaySecret
            : undefined,
        storedAsset: true,
    })

    const resolveProxyTarget = (url: URL): ProxyTarget | null => {
        const route = resolvePublicGatewayRoute(url.pathname)
        if (route.kind === 'backend') {
            if (
                isPublicGatewayPathAtOrBelow(
                    route.pathname,
                    MEMEX_PUBLIC_ENDPOINT_PATHS.functions,
                )
            ) {
                // Functions pass through server.ts so client
                // compatibility checks run before proxying or local dispatch.
                return null
            }
            if (
                isPublicGatewayPathAtOrBelow(
                    route.pathname,
                    MEMEX_PUBLIC_ENDPOINT_PATHS.authApi,
                )
            ) {
                return {
                    origin: config.upstreams.auth,
                    pathname: route.pathname,
                    preserveAuthGatewayHeaders: true,
                }
            }
            if (
                isPublicGatewayPathAtOrBelow(
                    route.pathname,
                    MEMEX_PUBLIC_ENDPOINT_PATHS.rest,
                )
            ) {
                return {
                    origin: config.upstreams.rest,
                    pathname: route.pathname,
                }
            }
            if (
                isPublicGatewayPathAtOrBelow(
                    route.pathname,
                    MEMEX_PUBLIC_ENDPOINT_PATHS.storage,
                )
            ) {
                return buildStorageTarget(route.pathname)
            }
            if (
                isPublicGatewayPathAtOrBelow(
                    route.pathname,
                    MEMEX_PUBLIC_ENDPOINT_PATHS.realtime,
                )
            ) {
                return {
                    origin: config.upstreams.realtime,
                    pathname: route.pathname,
                }
            }
            return {
                origin: config.upstreams.gateway,
                pathname: route.pathname,
            }
        }
        if (route.kind === 'media') {
            const mapped = mapPublicGatewayMediaPath(
                route.pathname,
                config.imageBucket,
                hasPublicGatewayImageTransformQuery(url),
            )
            if (
                isPublicGatewayPathAtOrBelow(
                    mapped,
                    MEMEX_PUBLIC_ENDPOINT_PATHS.storage,
                )
            ) {
                return buildStorageTarget(mapped)
            }
            return null
        }
        if (route.kind === 'providerRuntime') {
            return {
                origin: config.upstreams.providerRuntime,
                pathname: route.pathname,
            }
        }
        if (route.kind === 'transcriptionRuntime') {
            return {
                origin: config.upstreams.transcriptionRuntime,
                pathname: route.pathname,
            }
        }
        if (route.kind === 'model') {
            const pathname = resolveParakeetModelArtifactPath(route.pathname)
            return pathname
                ? {
                      origin: config.upstreams.modelOrigin,
                      pathname,
                      followRedirects: true,
                      responseHeaders: {
                          'access-control-allow-origin': '*',
                          'access-control-expose-headers':
                              'Accept-Ranges, Content-Length, Content-Range, ETag, Last-Modified',
                          'cache-control':
                              'public, max-age=31536000, immutable',
                      },
                  }
                : null
        }
        return null
    }

    const enforceStorageGuard = (
        request: IncomingMessage,
        response: ServerResponse,
        target: ProxyTarget,
    ): boolean => {
        if (
            !isPublicGatewayPathAtOrBelow(
                target.pathname,
                MEMEX_PUBLIC_ENDPOINT_PATHS.storage,
            )
        ) {
            return false
        }
        const method = (request.method ?? 'GET').toUpperCase()
        if (
            config.storageWritesPaused &&
            !['GET', 'HEAD', 'OPTIONS'].includes(method)
        ) {
            response.writeHead(503, {
                'content-type': 'text/plain; charset=utf-8',
                'retry-after': '30',
                'cache-control': 'no-store',
            })
            response.end('Storage writes are temporarily paused')
            return true
        }
        if (config.useDedicatedStorageGateway && !config.storageGatewaySecret) {
            response.writeHead(503, {
                'content-type': 'text/plain; charset=utf-8',
                'cache-control': 'no-store',
            })
            response.end('Storage gateway is unavailable')
            return true
        }
        return false
    }

    return {
        normalizeLocalRequest(request: IncomingMessage, url: URL): URL | null {
            const oauthWellKnownRoute = resolvePublicGatewayOAuthWellKnownRoute(
                url.pathname,
            )
            if (
                oauthWellKnownRoute &&
                (request.method === 'GET' ||
                    request.method === 'HEAD' ||
                    request.method === 'OPTIONS')
            ) {
                applyForwardedHeaders(
                    request,
                    url,
                    oauthWellKnownRoute.forwardedPath,
                )
                const normalized = new URL(url)
                normalized.pathname = oauthWellKnownRoute.upstreamPath
                return normalized
            }

            applyForwardedHeaders(request, url)
            const route = resolvePublicGatewayRoute(url.pathname)
            if (route.kind === 'media') {
                const mapped = mapPublicGatewayMediaPath(
                    route.pathname,
                    config.imageBucket,
                    hasPublicGatewayImageTransformQuery(url),
                )
                if (
                    isPublicGatewayPathAtOrBelow(
                        mapped,
                        MEMEX_PUBLIC_ENDPOINT_PATHS.functions,
                    )
                ) {
                    const normalized = new URL(url)
                    normalized.pathname = mapped
                    return normalized
                }
                return null
            }
            if (route.kind === 'api') {
                const apiPath = route.pathname
                if (
                    LOCAL_API_PREFIXES.some((prefix) =>
                        isPublicGatewayPathAtOrBelow(apiPath, prefix),
                    )
                ) {
                    return url
                }
                const normalized = new URL(url)
                normalized.pathname = mapPublicGatewayApiPath(apiPath)
                return normalized
            }
            if (
                route.kind === 'providerRuntime' ||
                route.kind === 'transcriptionRuntime' ||
                route.kind === 'model'
            ) {
                return null
            }
            return url
        },

        async handleProxyRequest(params: {
            request: IncomingMessage
            response: ServerResponse
            url: URL
        }): Promise<boolean> {
            if (params.url.pathname === '/api/__health') {
                writeJson(params.response, 200, {
                    ok: true,
                    host: params.url.hostname.toLowerCase(),
                    mode: 'public-gateway',
                })
                return true
            }
            if (
                params.url.pathname.startsWith(
                    `${PUBLIC_GATEWAY_API_PREFIX}${PUBLIC_GATEWAY_MODEL_PREFIX}`,
                )
            ) {
                if (params.request.method === 'OPTIONS') {
                    params.response.writeHead(204, {
                        'access-control-allow-headers': '*',
                        'access-control-allow-methods': 'GET, HEAD, OPTIONS',
                        'access-control-allow-origin': '*',
                        'access-control-max-age': '86400',
                    })
                    params.response.end()
                    return true
                }
                if (
                    params.request.method !== 'GET' &&
                    params.request.method !== 'HEAD'
                ) {
                    params.response.writeHead(405, {
                        Allow: 'GET, HEAD, OPTIONS',
                    })
                    params.response.end('Method not allowed')
                    return true
                }
            }
            const target = resolveProxyTarget(params.url)
            if (!target) {
                if (
                    params.url.pathname.startsWith(
                        `${PUBLIC_GATEWAY_API_PREFIX}${PUBLIC_GATEWAY_MODEL_PREFIX}`,
                    )
                ) {
                    writeJson(params.response, 404, {
                        error: 'not_found',
                        message: 'Model artifact not found',
                    })
                    return true
                }
                return false
            }
            if (enforceStorageGuard(params.request, params.response, target)) {
                return true
            }
            await proxyHttpRequest({
                ...params,
                incomingUrl: params.url,
                target,
            })
            return true
        },

        async proxyFunctionRequest(params: {
            request: IncomingMessage
            response: ServerResponse
            url: URL
        }): Promise<boolean> {
            const origin = resolveFunctionUpstreamOrigin(
                config,
                params.url.pathname,
            )
            if (!origin) return false
            await proxyHttpRequest({
                request: params.request,
                response: params.response,
                incomingUrl: params.url,
                target: {
                    origin,
                    pathname: params.url.pathname,
                },
            })
            return true
        },

        handleUpgrade(
            request: IncomingMessage,
            socket: Duplex,
            head: Buffer,
        ): boolean {
            const requestTarget = request.url ?? '/'
            // This runs outside the HTTP error handler, and a target such as
            // `//` makes URL parsing throw, so only origin-form targets pass.
            if (!/^\/(?![/\\])/.test(requestTarget)) return false
            const url = new URL(requestTarget, config.discovery.publicOrigin)
            const target = resolveProxyTarget(url)
            if (
                !target ||
                !isPublicGatewayPathAtOrBelow(
                    url.pathname,
                    MEMEX_PUBLIC_ENDPOINT_PATHS.realtime,
                )
            ) {
                return false
            }
            const upstreamUrl = new URL(target.origin)
            upstreamUrl.pathname = target.pathname
            upstreamUrl.search = url.search
            const upstreamRequest = requestUpstream(upstreamUrl, {
                method: request.method,
                headers: copyProxyHeaders(request, url, upstreamUrl, {
                    preserveUpgrade: true,
                }),
            })
            upstreamRequest.once(
                'upgrade',
                (upstreamResponse, upstreamSocket, upstreamHead) => {
                    const statusLine = `HTTP/${upstreamResponse.httpVersion} ${upstreamResponse.statusCode} ${upstreamResponse.statusMessage}\r\n`
                    const headers = upstreamResponse.rawHeaders
                        .reduce<
                            string[]
                        >((lines, value, index, all) => (index % 2 === 0 ? [...lines, `${value}: ${all[index + 1]}`] : lines), [])
                        .join('\r\n')
                    socket.write(`${statusLine}${headers}\r\n\r\n`)
                    if (upstreamHead.length) socket.write(upstreamHead)
                    if (head.length) upstreamSocket.write(head)
                    upstreamSocket.once('error', () => socket.destroy())
                    socket.once('close', () => upstreamSocket.destroy())
                    upstreamSocket.pipe(socket).pipe(upstreamSocket)
                },
            )
            upstreamRequest.once('response', (upstreamResponse) => {
                socket.write(
                    `HTTP/1.1 ${upstreamResponse.statusCode ?? 502} ${upstreamResponse.statusMessage ?? 'Bad Gateway'}\r\nConnection: close\r\n\r\n`,
                )
                socket.destroy()
            })
            upstreamRequest.once('error', () => socket.destroy())
            upstreamRequest.end()
            return true
        },
    }
}
