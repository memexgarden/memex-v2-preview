import type { LoggerServiceInterface } from '../../../common/src/features/core/services/types'
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
    fetchViewerProxyResource,
    ViewerProxyError,
} from '../../../server/src/features/self-hosting/viewer-proxy-runtime'
import type { DevRoute } from './dev-route'

// These dev routes serve fetched pages on the app origin. They use the same
// sandbox directive as production /api/proxy and the header filter below.
// allow-same-origin must never be added here.
const HIGHLIGHT_ANIMATOR_PROXY_SANDBOX_CSP =
    'sandbox allow-scripts allow-popups'
const HIGHLIGHT_ANIMATOR_PROXY_DROPPED_HEADERS = new Set([
    'connection',
    'content-encoding',
    'content-length',
    'transfer-encoding',
    'content-security-policy',
    'content-security-policy-report-only',
    'cross-origin-embedder-policy',
    'cross-origin-opener-policy',
    'cross-origin-resource-policy',
    'clear-site-data',
    'nel',
    'permissions-policy',
    'report-to',
    'reporting-endpoints',
    'service-worker-allowed',
    'set-cookie',
    'set-cookie2',
    'strict-transport-security',
    'x-frame-options',
])
const HIGHLIGHT_ANIMATOR_WORKER_FETCH_DESTINATIONS = new Set([
    'serviceworker',
    'sharedworker',
    'worker',
])

function isHighlightAnimatorWorkerScriptRequest(req: IncomingMessage) {
    return (
        req.headers['service-worker'] != null ||
        HIGHLIGHT_ANIMATOR_WORKER_FETCH_DESTINATIONS.has(
            String(req.headers['sec-fetch-dest'] ?? '').toLowerCase(),
        )
    )
}

function rejectHighlightAnimatorWorkerScriptRequest(res: ServerResponse) {
    res.statusCode = 403
    res.setHeader('Content-Type', 'text/plain')
    res.end('The reader proxy does not serve worker scripts.')
}

function writeHighlightAnimatorProxyResponse(params: {
    res: ServerResponse
    upstream: Pick<Response, 'headers' | 'status'>
    body: Buffer
}) {
    params.res.statusCode = params.upstream.status
    params.upstream.headers.forEach((value, key) => {
        if (HIGHLIGHT_ANIMATOR_PROXY_DROPPED_HEADERS.has(key.toLowerCase())) {
            return
        }

        params.res.setHeader(key, value)
    })
    params.res.setHeader(
        'Content-Security-Policy',
        HIGHLIGHT_ANIMATOR_PROXY_SANDBOX_CSP,
    )
    params.res.setHeader('X-Content-Type-Options', 'nosniff')
    params.res.setHeader('Content-Length', params.body.length)
    params.res.end(params.body)
}

function resolveHighlightAnimatorResourceUrl(
    value: string | null | undefined,
    baseUrl: string,
) {
    const trimmedValue = value
        ?.trim()
        .replace(/^[\\/]*["']+/, '')
        .replace(/[\\/]*["']+$/, '')
    if (
        !trimmedValue ||
        trimmedValue.startsWith('#') ||
        /^data:/i.test(trimmedValue) ||
        /^blob:/i.test(trimmedValue) ||
        /^javascript:/i.test(trimmedValue) ||
        /^mailto:/i.test(trimmedValue)
    ) {
        return null
    }

    try {
        return new URL(trimmedValue, baseUrl).toString()
    } catch {
        return null
    }
}

function buildHighlightAnimatorProxyResourcePath(resourceUrl: string) {
    const parsedResourceUrl = new URL(resourceUrl, 'http://localhost')
    if (
        parsedResourceUrl.pathname ===
        '/tools/highlight-animator/proxy-resource'
    ) {
        return `${parsedResourceUrl.pathname}${parsedResourceUrl.search}`
    }

    const proxyResourceUrl = new URL(
        '/tools/highlight-animator/proxy-resource',
        'http://localhost',
    )
    proxyResourceUrl.searchParams.set('url', parsedResourceUrl.toString())

    return `${proxyResourceUrl.pathname}${proxyResourceUrl.search}`
}

function rewriteHighlightAnimatorCssResourceUrls(
    cssText: string,
    baseUrl: string,
) {
    let output = cssText.replace(
        /@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^'");\s]+))(?:\s*\))?([^;]*);/gi,
        (match, doubleQuotedUrl, singleQuotedUrl, bareUrl, trailing) => {
            const resourceUrl = resolveHighlightAnimatorResourceUrl(
                doubleQuotedUrl ?? singleQuotedUrl ?? bareUrl ?? null,
                baseUrl,
            )

            return resourceUrl
                ? `@import url("${buildHighlightAnimatorProxyResourcePath(resourceUrl)}")${trailing ?? ''};`
                : match
        },
    )

    output = output.replace(
        /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)]*?))\s*\)/gi,
        (match, doubleQuotedUrl, singleQuotedUrl, bareUrl) => {
            const rawUrl = doubleQuotedUrl ?? singleQuotedUrl ?? bareUrl ?? null
            const resourceUrl = resolveHighlightAnimatorResourceUrl(
                rawUrl,
                baseUrl,
            )

            return resourceUrl
                ? `url("${buildHighlightAnimatorProxyResourcePath(resourceUrl)}")`
                : match
        },
    )

    return output
}

async function fetchHighlightAnimatorProxyUrl(params: {
    baseUrls: string[]
    pathname: string
    searchParams: URLSearchParams
    options: RequestInit
}) {
    let lastError: unknown

    for (const baseUrl of params.baseUrls) {
        const proxyUrl = new URL(params.pathname, `${baseUrl}/`)
        params.searchParams.forEach((value, key) => {
            proxyUrl.searchParams.append(key, value)
        })

        try {
            return await fetch(proxyUrl, params.options)
        } catch (error) {
            lastError = error
        }
    }

    throw lastError
}

export function createHighlightAnimatorProxyHtmlRoute({
    isLocalDevRuntime,
    highlightAnimatorProxyBaseUrls,
    logger,
}: {
    isLocalDevRuntime: boolean
    highlightAnimatorProxyBaseUrls: string[]
    logger: LoggerServiceInterface
}): DevRoute {
    return {
        matches: ({ req, pathname }) =>
            isLocalDevRuntime &&
            req.method === 'GET' &&
            pathname === '/tools/highlight-animator/proxy-html',
        handle: async ({ req, res, parsedUrl }) => {
            if (isHighlightAnimatorWorkerScriptRequest(req)) {
                rejectHighlightAnimatorWorkerScriptRequest(res)
                return 'done'
            }

            const sourceUrl = parsedUrl.searchParams.get('url')
            if (!sourceUrl) {
                res.statusCode = 400
                res.setHeader('Content-Type', 'text/plain')
                res.end('Missing url parameter.')
                return 'done'
            }

            const proxySearchParams = new URLSearchParams()
            proxySearchParams.set('url', sourceUrl)
            proxySearchParams.set('tool', 'highlight-animator')

            const frameId = parsedUrl.searchParams.get('frameId')
            if (frameId) {
                proxySearchParams.set('frameId', frameId)
            }

            const host = req.headers.host || 'localhost:3002'
            const protocol = req.headers['x-forwarded-proto'] || 'http'
            proxySearchParams.set('parentOrigin', `${protocol}://${host}`)

            try {
                const proxyResponse = await fetchHighlightAnimatorProxyUrl({
                    baseUrls: highlightAnimatorProxyBaseUrls,
                    pathname: '/proxy',
                    searchParams: proxySearchParams,
                    options: {
                        headers: {
                            ...(req.headers.accept
                                ? { accept: req.headers.accept }
                                : {}),
                            ...(req.headers['user-agent']
                                ? {
                                      'user-agent': req.headers['user-agent'],
                                  }
                                : {}),
                        },
                    },
                })
                const body = Buffer.from(await proxyResponse.arrayBuffer())

                writeHighlightAnimatorProxyResponse({
                    res,
                    upstream: proxyResponse,
                    body,
                })
                return 'done'
            } catch (error) {
                logger.error('Error loading highlight animator proxy HTML', {
                    error,
                })
                res.statusCode = 502
                res.setHeader('Content-Type', 'text/plain')
                res.end(
                    'Could not reach the local reader proxy. Start it with `pnpm run dev:viewer-proxy`.',
                )
                return 'done'
            }
        },
    }
}

export function createHighlightAnimatorProxyResourceRoute({
    isLocalDevRuntime,
    highlightAnimatorProxyBaseUrls,
    publicOrigin,
    logger,
}: {
    isLocalDevRuntime: boolean
    highlightAnimatorProxyBaseUrls: string[]
    publicOrigin: string
    logger: LoggerServiceInterface
}): DevRoute {
    return {
        matches: ({ req, pathname }) =>
            isLocalDevRuntime &&
            req.method === 'GET' &&
            pathname === '/tools/highlight-animator/proxy-resource',
        handle: async ({ req, res, parsedUrl }) => {
            if (isHighlightAnimatorWorkerScriptRequest(req)) {
                rejectHighlightAnimatorWorkerScriptRequest(res)
                return 'done'
            }

            const resourceUrlValue = parsedUrl.searchParams.get('url')
            let resourceUrl: URL | null
            try {
                resourceUrl = resourceUrlValue
                    ? new URL(resourceUrlValue)
                    : null
            } catch {
                resourceUrl = null
            }

            if (
                !resourceUrl ||
                !['http:', 'https:'].includes(resourceUrl.protocol)
            ) {
                res.statusCode = 400
                res.setHeader('Content-Type', 'text/plain')
                res.end('Missing or invalid url parameter.')
                return 'done'
            }

            try {
                const resourceOptions = {
                    headers: {
                        ...(req.headers.accept
                            ? { accept: req.headers.accept }
                            : {}),
                        ...(req.headers['user-agent']
                            ? {
                                  'user-agent': req.headers['user-agent'],
                              }
                            : {}),
                    },
                }
                const upstream =
                    resourceUrl.pathname === '/proxy'
                        ? await fetchHighlightAnimatorProxyUrl({
                              baseUrls: highlightAnimatorProxyBaseUrls,
                              pathname: '/proxy',
                              searchParams: resourceUrl.searchParams,
                              options: resourceOptions,
                          }).then(async (response) => ({
                              status: response.status,
                              headers: response.headers,
                              body: Buffer.from(await response.arrayBuffer()),
                              finalUrl: resourceUrl.toString(),
                          }))
                        : await fetchViewerProxyResource({
                              request: req,
                              rawUrl: resourceUrl.toString(),
                              publicOrigin,
                          })
                const body = upstream.headers
                    .get('content-type')
                    ?.includes('text/css')
                    ? Buffer.from(
                          rewriteHighlightAnimatorCssResourceUrls(
                              upstream.body.toString('utf8'),
                              upstream.finalUrl,
                          ),
                      )
                    : upstream.body

                writeHighlightAnimatorProxyResponse({
                    res,
                    upstream,
                    body,
                })
                return 'done'
            } catch (error) {
                if (error instanceof ViewerProxyError) {
                    res.statusCode = error.statusCode
                    res.setHeader('Content-Type', 'text/plain')
                    res.end(error.message)
                    return 'done'
                }
                logger.error(
                    'Error loading highlight animator proxy resource',
                    { error },
                )
                res.statusCode = 502
                res.setHeader('Content-Type', 'text/plain')
                res.end(
                    'Could not reach the local reader proxy resource. Start it with `pnpm run dev:viewer-proxy`.',
                )
                return 'done'
            }
        },
    }
}
