import type { LookupAddress } from 'node:dns'
import { lookup } from 'node:dns/promises'
import {
    request as requestHttp,
    type IncomingHttpHeaders,
    type IncomingMessage,
    type ServerResponse,
} from 'node:http'
import { request as requestHttps } from 'node:https'
import { BlockList, isIP } from 'node:net'
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib'
import { parseHTML } from 'linkedom'
import type { SelfHostedServerConfig } from './config'

export const VIEWER_PROXY_PATH = '/api/proxy'

const VIEWER_CONTENT_BRIDGE_CONFIG_GLOBAL = '__memexViewerContentBridgeConfig'
const VIEWER_CONTENT_RUNTIME_PATH = '/viewer-content-runtime.js'
const VIEWER_SOURCE_URL_META_NAME = 'memex-source-url'
const REQUEST_TIMEOUT_MS = 20_000
const MAX_REDIRECTS = 5
const MAX_HTML_BYTES = 10 * 1024 * 1024
const MAX_CSS_BYTES = 10 * 1024 * 1024
const MAX_ASSET_BYTES = 75 * 1024 * 1024
const DEFAULT_USER_AGENT = 'MemexViewerProxy/1.0 (+https://memex.garden)'
const DEFAULT_MAX_CONCURRENT_REQUESTS_PER_ORIGIN = 6
const WIKIMEDIA_MAX_CONCURRENT_REQUESTS = 3

// Proxied responses share the app's URL origin. The sandbox gives them an opaque
// origin in every context, including a top-level navigation to the proxy URL.
// allow-same-origin must never be added here.
const VIEWER_PROXY_SANDBOX_CSP = 'sandbox allow-scripts allow-popups'
const WORKER_FETCH_DESTINATIONS = new Set([
    'serviceworker',
    'sharedworker',
    'worker',
])

const REQUEST_HEADER_ALLOWLIST = ['accept', 'accept-language', 'range'] as const
const RESPONSE_HEADER_BLOCKLIST = new Set([
    'connection',
    'content-security-policy',
    'content-security-policy-report-only',
    'cross-origin-embedder-policy',
    'cross-origin-opener-policy',
    'cross-origin-resource-policy',
    'clear-site-data',
    'keep-alive',
    'nel',
    'permissions-policy',
    'proxy-authenticate',
    'proxy-authorization',
    'report-to',
    'reporting-endpoints',
    'service-worker-allowed',
    'set-cookie',
    'set-cookie2',
    'strict-transport-security',
    'trailer',
    'transfer-encoding',
    'upgrade',
    'x-frame-options',
])
const BLOCKED_HOSTNAMES = new Set([
    'localhost',
    'host.docker.internal',
    'gateway.docker.internal',
    'metadata.google.internal',
])
const URL_ATTRIBUTES_BY_TAG: Record<string, string[]> = {
    a: ['href'],
    area: ['href'],
    audio: ['src'],
    embed: ['src'],
    form: ['action'],
    iframe: ['src'],
    img: ['src', 'longdesc'],
    input: ['src', 'formaction'],
    link: ['href'],
    object: ['data'],
    script: ['src'],
    source: ['src'],
    track: ['src'],
    video: ['src', 'poster'],
}
const SRCSET_ATTRIBUTES_BY_TAG: Record<string, string[]> = {
    img: ['srcset'],
    source: ['srcset'],
}
const STYLE_URL_PATTERN = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi
const STYLE_IMPORT_PATTERN =
    /@import\s+(?:url\(\s*)?(?:(['"])([^'")]+)\1|([^'"\s)]+))\s*\)?/gi

type ViewerProxyResponseKind = 'html' | 'css' | 'asset'

type UpstreamResponse = {
    statusCode: number
    statusMessage?: string
    headers: IncomingHttpHeaders
    body: Buffer
}

export class ViewerProxyError extends Error {
    constructor(
        readonly statusCode: number,
        message: string,
    ) {
        super(message)
    }
}

type ViewerProxyOriginConfig = {
    discovery: Pick<SelfHostedServerConfig['discovery'], 'publicOrigin'>
}

class OriginRequestLimiter {
    private activeCount = 0
    private readonly queue: Array<() => void> = []

    constructor(private readonly maxConcurrentRequests: number) {}

    async run<T>(operation: () => Promise<T>): Promise<T> {
        await this.acquire()
        try {
            return await operation()
        } finally {
            this.release()
        }
    }

    private async acquire(): Promise<void> {
        if (this.activeCount < this.maxConcurrentRequests) {
            this.activeCount += 1
            return
        }
        await new Promise<void>((resolve) => this.queue.push(resolve))
        this.activeCount += 1
    }

    private release(): void {
        this.activeCount = Math.max(0, this.activeCount - 1)
        this.queue.shift()?.()
    }
}

const originLimiters = new Map<string, OriginRequestLimiter>()
// One list per family: a BlockList also matches IPv4 addresses against its
// IPv4-mapped IPv6 rule (::ffff:0:0/96), which would block every IPv4 host.
const blockedIpv4Addresses = new BlockList()
const blockedIpv6Addresses = new BlockList()

for (const [network, prefix] of [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.88.99.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4],
] as const) {
    blockedIpv4Addresses.addSubnet(network, prefix, 'ipv4')
}

for (const [network, prefix] of [
    ['::', 96],
    ['::ffff:0:0', 96],
    ['64:ff9b::', 96],
    ['64:ff9b:1::', 48],
    ['100::', 64],
    ['2001::', 23],
    ['2001:db8::', 32],
    ['2002::', 16],
    ['fc00::', 7],
    ['fe80::', 10],
    ['fec0::', 10],
    ['ff00::', 8],
] as const) {
    blockedIpv6Addresses.addSubnet(network, prefix, 'ipv6')
}

function normalizeOrigin(value: string): string {
    return value.replace(/\/$/, '')
}

function normalizeHostname(value: string): string {
    return value
        .toLowerCase()
        .replace(/^\[|\]$/g, '')
        .replace(/\.$/, '')
}

function getBlockedRuntimeHostnames(
    config: ViewerProxyOriginConfig,
): Set<string> {
    const hostnames = new Set(BLOCKED_HOSTNAMES)
    hostnames.add(
        normalizeHostname(new URL(config.discovery.publicOrigin).hostname),
    )
    return hostnames
}

function isBlockedHostname(
    hostname: string,
    config: ViewerProxyOriginConfig,
): boolean {
    const normalized = normalizeHostname(hostname)
    return (
        !normalized ||
        getBlockedRuntimeHostnames(config).has(normalized) ||
        normalized.endsWith('.localhost') ||
        normalized.endsWith('.local') ||
        normalized.endsWith('.internal')
    )
}

function isBlockedAddress(address: string): boolean {
    const family = isIP(address)
    if (family === 4) {
        return blockedIpv4Addresses.check(address, 'ipv4')
    }
    if (family === 6) {
        return blockedIpv6Addresses.check(address, 'ipv6')
    }
    return true
}

function parseViewerProxyUrl(params: {
    rawUrl: string
    config: ViewerProxyOriginConfig
    baseUrl?: string
}): URL {
    const normalized = params.rawUrl.trim()
    if (!normalized) {
        throw new ViewerProxyError(400, 'Missing "url" query parameter')
    }

    let parsed: URL
    try {
        parsed = params.baseUrl
            ? new URL(normalized, params.baseUrl)
            : new URL(normalized)
    } catch {
        throw new ViewerProxyError(400, 'Invalid viewer proxy URL')
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new ViewerProxyError(400, 'Blocked viewer proxy URL')
    }
    if (parsed.username || parsed.password) {
        throw new ViewerProxyError(
            400,
            'Viewer proxy URL cannot contain credentials',
        )
    }
    if (isBlockedHostname(parsed.hostname, params.config)) {
        throw new ViewerProxyError(400, 'Blocked viewer proxy URL')
    }

    const literalAddress = normalizeHostname(parsed.hostname)
    if (isIP(literalAddress) && isBlockedAddress(literalAddress)) {
        throw new ViewerProxyError(400, 'Blocked viewer proxy URL')
    }

    return parsed
}

async function resolvePublicAddresses(url: URL): Promise<LookupAddress[]> {
    const hostname = normalizeHostname(url.hostname)
    const literalFamily = isIP(hostname)
    let addresses: LookupAddress[]
    try {
        addresses = literalFamily
            ? [{ address: hostname, family: literalFamily }]
            : await lookup(hostname, { all: true, verbatim: true })
    } catch {
        throw new ViewerProxyError(
            502,
            'Viewer proxy hostname could not be resolved',
        )
    }

    if (addresses.length === 0) {
        throw new ViewerProxyError(502, 'Viewer proxy hostname did not resolve')
    }
    if (addresses.some(({ address }) => isBlockedAddress(address))) {
        throw new ViewerProxyError(400, 'Blocked viewer proxy URL resolution')
    }

    return addresses
}

function getOriginLimiter(url: URL): OriginRequestLimiter {
    const existing = originLimiters.get(url.origin)
    if (existing) {
        return existing
    }
    const hostname = normalizeHostname(url.hostname)
    const maxConcurrentRequests =
        hostname.endsWith('wikipedia.org') ||
        hostname.endsWith('wikimedia.org') ||
        hostname.endsWith('mediawiki.org')
            ? WIKIMEDIA_MAX_CONCURRENT_REQUESTS
            : DEFAULT_MAX_CONCURRENT_REQUESTS_PER_ORIGIN
    const limiter = new OriginRequestLimiter(maxConcurrentRequests)
    originLimiters.set(url.origin, limiter)
    return limiter
}

function getRequestHeader(
    request: IncomingMessage,
    name: string,
): string | undefined {
    const value = request.headers[name]
    return Array.isArray(value) ? value[0] : value
}

function isServiceWorkerScriptRequest(request: IncomingMessage): boolean {
    return (
        getRequestHeader(request, 'service-worker') != null ||
        getRequestHeader(request, 'sec-fetch-dest')?.toLowerCase() ===
            'serviceworker'
    )
}

function isWorkerScriptRequest(request: IncomingMessage): boolean {
    return (
        getRequestHeader(request, 'service-worker') != null ||
        WORKER_FETCH_DESTINATIONS.has(
            getRequestHeader(request, 'sec-fetch-dest')?.toLowerCase() ?? '',
        )
    )
}

function buildForwardedHeaders(
    request: IncomingMessage,
    targetUrl: URL,
): Record<string, string> {
    const headers: Record<string, string> = {}
    for (const name of REQUEST_HEADER_ALLOWLIST) {
        const value = getRequestHeader(request, name)
        if (value) {
            headers[name] = value
        }
    }
    headers.accept ??=
        'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    headers['accept-language'] ??= 'en-US,en;q=0.9'
    headers['accept-encoding'] = 'identity'
    headers.referer = `${targetUrl.origin}/`
    headers['user-agent'] = DEFAULT_USER_AGENT
    headers['api-user-agent'] = DEFAULT_USER_AGENT
    headers.host = targetUrl.host
    return headers
}

function getResponseKind(
    headers: IncomingHttpHeaders,
): ViewerProxyResponseKind {
    const contentType = String(headers['content-type'] ?? '').toLowerCase()
    if (
        contentType.includes('text/html') ||
        contentType.includes('application/xhtml+xml')
    ) {
        return 'html'
    }
    return contentType.includes('text/css') ? 'css' : 'asset'
}

function getResponseSizeLimit(kind: ViewerProxyResponseKind): number {
    if (kind === 'html') return MAX_HTML_BYTES
    if (kind === 'css') return MAX_CSS_BYTES
    return MAX_ASSET_BYTES
}

function requestUpstreamHop(params: {
    request: IncomingMessage
    method: 'GET' | 'HEAD'
    targetUrl: URL
    addresses: LookupAddress[]
}): Promise<UpstreamResponse> {
    return new Promise((resolve, reject) => {
        const address =
            params.addresses.find(({ family }) => family === 4) ??
            params.addresses[0]
        const transport =
            params.targetUrl.protocol === 'https:' ? requestHttps : requestHttp
        let timeout: ReturnType<typeof setTimeout>
        const upstreamRequest = transport(
            {
                protocol: params.targetUrl.protocol,
                hostname: address.address,
                family: address.family,
                port: params.targetUrl.port || undefined,
                path: `${params.targetUrl.pathname}${params.targetUrl.search}`,
                method: params.method,
                headers: buildForwardedHeaders(
                    params.request,
                    params.targetUrl,
                ),
                agent: false,
                ...(params.targetUrl.protocol === 'https:'
                    ? {
                          ...(isIP(normalizeHostname(params.targetUrl.hostname))
                              ? {}
                              : {
                                    servername: normalizeHostname(
                                        params.targetUrl.hostname,
                                    ),
                                }),
                          rejectUnauthorized: true,
                      }
                    : {}),
            },
            (upstreamResponse) => {
                const statusCode = upstreamResponse.statusCode ?? 502
                if (statusCode >= 300 && statusCode < 400) {
                    clearTimeout(timeout)
                    upstreamResponse.resume()
                    resolve({
                        statusCode,
                        statusMessage: upstreamResponse.statusMessage,
                        headers: upstreamResponse.headers,
                        body: Buffer.alloc(0),
                    })
                    return
                }

                const kind = getResponseKind(upstreamResponse.headers)
                const maxBytes = getResponseSizeLimit(kind)
                const contentLength = Number(
                    upstreamResponse.headers['content-length'] ?? 0,
                )
                if (
                    Number.isFinite(contentLength) &&
                    contentLength > maxBytes
                ) {
                    clearTimeout(timeout)
                    upstreamResponse.destroy()
                    reject(
                        new ViewerProxyError(
                            413,
                            `Viewer proxy response is too large (${contentLength} bytes)`,
                        ),
                    )
                    return
                }

                const chunks: Buffer[] = []
                let byteLength = 0
                upstreamResponse.on('data', (chunk: Buffer | string) => {
                    const buffer = Buffer.isBuffer(chunk)
                        ? chunk
                        : Buffer.from(chunk)
                    byteLength += buffer.byteLength
                    if (byteLength > maxBytes) {
                        upstreamResponse.destroy(
                            new ViewerProxyError(
                                413,
                                'Viewer proxy response is too large',
                            ),
                        )
                        return
                    }
                    chunks.push(buffer)
                })
                upstreamResponse.once('end', () => {
                    clearTimeout(timeout)
                    resolve({
                        statusCode,
                        statusMessage: upstreamResponse.statusMessage,
                        headers: upstreamResponse.headers,
                        body: Buffer.concat(chunks),
                    })
                })
                upstreamResponse.once('error', (error) => {
                    clearTimeout(timeout)
                    reject(error)
                })
            },
        )

        timeout = setTimeout(() => {
            upstreamRequest.destroy(
                new ViewerProxyError(
                    504,
                    'Timed out fetching viewer proxy URL',
                ),
            )
        }, REQUEST_TIMEOUT_MS)
        upstreamRequest.once('error', (error) => {
            clearTimeout(timeout)
            reject(
                error instanceof ViewerProxyError
                    ? error
                    : new ViewerProxyError(
                          502,
                          'Failed to fetch viewer proxy URL',
                      ),
            )
        })
        upstreamRequest.end()
    })
}

async function fetchUpstream(params: {
    request: IncomingMessage
    method: 'GET' | 'HEAD'
    config: ViewerProxyOriginConfig
    initialUrl: URL
}): Promise<{ response: UpstreamResponse; finalUrl: URL }> {
    let currentUrl = params.initialUrl

    for (
        let redirectCount = 0;
        redirectCount <= MAX_REDIRECTS;
        redirectCount++
    ) {
        const addresses = await resolvePublicAddresses(currentUrl)
        const response = await getOriginLimiter(currentUrl).run(() =>
            requestUpstreamHop({
                request: params.request,
                method: params.method,
                targetUrl: currentUrl,
                addresses,
            }),
        )

        if (response.statusCode < 300 || response.statusCode >= 400) {
            return { response, finalUrl: currentUrl }
        }

        const location = response.headers.location
        if (!location) {
            return { response, finalUrl: currentUrl }
        }
        currentUrl = parseViewerProxyUrl({
            rawUrl: location,
            config: params.config,
            baseUrl: currentUrl.toString(),
        })
        if (
            isDocumentNavigationRequest(params.request) &&
            !isSameSiteViewerUrl(currentUrl, params.initialUrl)
        ) {
            throw new ViewerProxyError(
                502,
                'Viewer proxy blocked a cross-site redirect',
            )
        }
    }

    throw new ViewerProxyError(508, 'Too many viewer proxy redirects')
}

/**
 * A document load (the viewer's page or a frame inside it) runs with the
 * page's authority, so it may only follow redirects within the same site.
 * Browsers omit Sec-Fetch-Mode on insecure origins; treat that as a document.
 */
function isDocumentNavigationRequest(request: IncomingMessage): boolean {
    const mode = getRequestHeader(request, 'sec-fetch-mode')
    return mode == null || mode === 'navigate'
}

// Require the same normalized hostname, ignoring a leading www.
function isSameSiteViewerUrl(url: URL, siteUrl: URL): boolean {
    const normalizeSite = (hostname: string) =>
        normalizeHostname(hostname).replace(/^www\./, '')
    return normalizeSite(url.hostname) === normalizeSite(siteUrl.hostname)
}

function isRewritableUrl(value: string): boolean {
    const normalized = value.trim().toLowerCase()
    return (
        normalized.length > 0 &&
        !normalized.startsWith('#') &&
        !normalized.startsWith('about:') &&
        !normalized.startsWith('blob:') &&
        !normalized.startsWith('data:') &&
        !normalized.startsWith('javascript:') &&
        !normalized.startsWith('mailto:') &&
        !normalized.startsWith('tel:')
    )
}

function buildProxyUrl(params: {
    requestUrl: URL
    targetUrl: string
    baseUrl: string
    config: SelfHostedServerConfig
}): string {
    if (!isRewritableUrl(params.targetUrl)) {
        return params.targetUrl
    }

    let targetUrl: URL
    try {
        targetUrl = parseViewerProxyUrl({
            rawUrl: params.targetUrl,
            config: params.config,
            baseUrl: params.baseUrl,
        })
    } catch {
        return params.targetUrl
    }

    const proxyUrl = new URL(VIEWER_PROXY_PATH, params.requestUrl.origin)
    proxyUrl.searchParams.set('url', targetUrl.toString())
    const frameId =
        params.requestUrl.searchParams.get('frameId') ??
        params.requestUrl.searchParams.get('bridgeId')
    if (frameId) {
        proxyUrl.searchParams.set('frameId', frameId)
    }
    const parentOrigin = params.requestUrl.searchParams.get('parentOrigin')
    if (parentOrigin) {
        proxyUrl.searchParams.set('parentOrigin', parentOrigin)
    }
    return proxyUrl.toString()
}

function rewriteStyleUrls(params: {
    value: string
    requestUrl: URL
    baseUrl: string
    config: SelfHostedServerConfig
}): string {
    return params.value
        .replace(STYLE_URL_PATTERN, (match, quote: string, rawUrl: string) => {
            const rewrittenUrl = buildProxyUrl({
                ...params,
                targetUrl: rawUrl,
            })
            return rewrittenUrl === rawUrl
                ? match
                : `url(${quote}${rewrittenUrl}${quote})`
        })
        .replace(
            STYLE_IMPORT_PATTERN,
            (
                match,
                quote: string | undefined,
                quotedUrl: string | undefined,
                unquotedUrl: string | undefined,
            ) => {
                const rawUrl = quotedUrl ?? unquotedUrl
                if (!rawUrl) return match
                const rewrittenUrl = buildProxyUrl({
                    ...params,
                    targetUrl: rawUrl,
                })
                if (rewrittenUrl === rawUrl) return match
                return quote
                    ? `@import ${quote}${rewrittenUrl}${quote}`
                    : `@import url(${rewrittenUrl})`
            },
        )
}

function rewriteSrcset(params: {
    value: string
    requestUrl: URL
    baseUrl: string
    config: SelfHostedServerConfig
}): string {
    return params.value
        .split(',')
        .map((candidate) => {
            const trimmed = candidate.trim()
            if (!trimmed || trimmed.toLowerCase().startsWith('data:')) {
                return candidate
            }
            const [rawUrl, ...descriptor] = trimmed.split(/\s+/)
            return [
                buildProxyUrl({ ...params, targetUrl: rawUrl }),
                ...descriptor,
            ].join(' ')
        })
        .join(', ')
}

function escapeScriptJson(value: unknown): string {
    return JSON.stringify(value).replace(/</g, '\\u003c')
}

function escapeHtmlAttribute(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
}

function getAllowedParentOrigins(config: SelfHostedServerConfig): Set<string> {
    return new Set([
        normalizeOrigin(config.discovery.publicOrigin),
        ...config.allowedCorsOrigins.map(normalizeOrigin),
        ...config.allowedExtensionOrigins.map(normalizeOrigin),
    ])
}

function getTrustedParentOrigin(
    requestUrl: URL,
    config: SelfHostedServerConfig,
): string | null {
    const parentOrigin = requestUrl.searchParams.get('parentOrigin')?.trim()
    if (!parentOrigin) return null

    try {
        const parsed = new URL(parentOrigin)
        const normalized = normalizeOrigin(
            parsed.protocol === 'http:' || parsed.protocol === 'https:'
                ? parsed.origin
                : `${parsed.protocol}//${parsed.host}`,
        )
        return getAllowedParentOrigins(config).has(normalized)
            ? normalized
            : null
    } catch {
        return null
    }
}

function buildViewerContentRuntimeInjection(params: {
    requestUrl: URL
    finalUrl: URL
    config: SelfHostedServerConfig
}): string {
    const parentOrigin = getTrustedParentOrigin(
        params.requestUrl,
        params.config,
    )
    const runtimeUrl = new URL(
        VIEWER_CONTENT_RUNTIME_PATH,
        `${params.config.discovery.publicOrigin}/`,
    ).toString()
    const configJson = escapeScriptJson({
        frameId:
            params.requestUrl.searchParams.get('frameId') ??
            params.requestUrl.searchParams.get('bridgeId') ??
            '',
        parentOrigin,
        sourceUrl: params.finalUrl.toString(),
    })
    return [
        `<meta name="${VIEWER_SOURCE_URL_META_NAME}" content="${escapeHtmlAttribute(params.finalUrl.toString())}">`,
        `<script data-memex-viewer-content-config="">window.${VIEWER_CONTENT_BRIDGE_CONFIG_GLOBAL}=${configJson};</script>`,
        `<script data-memex-viewer-content-runtime="" src="${escapeHtmlAttribute(runtimeUrl)}" async></script>`,
    ].join('')
}

function transformHtml(params: {
    html: string
    requestUrl: URL
    finalUrl: URL
    config: SelfHostedServerConfig
}): string {
    const { document } = parseHTML(params.html)
    const rewriteParams = {
        requestUrl: params.requestUrl,
        baseUrl: params.finalUrl.toString(),
        config: params.config,
    }

    for (const meta of Array.from(document.querySelectorAll('*'))) {
        if (meta.tagName.toLowerCase() !== 'meta') continue
        // linkedom keeps the source's attribute case; browsers lowercase it.
        const attributes = Array.from(meta.attributes) as Array<{
            name: string
            value: string
        }>
        const attributeValue = (name: string) =>
            attributes
                .find((attribute) => attribute.name.toLowerCase() === name)
                ?.value.toLowerCase()
                .trim()
        if (
            attributeValue('http-equiv') === 'content-security-policy' ||
            attributeValue('name') === VIEWER_SOURCE_URL_META_NAME
        ) {
            meta.remove()
        }
    }

    for (const element of Array.from(document.querySelectorAll('*'))) {
        const tagName = element.tagName.toLowerCase()
        if (tagName === 'form') {
            element.setAttribute('method', 'get')
        }
        for (const attribute of URL_ATTRIBUTES_BY_TAG[tagName] ?? []) {
            const value = element.getAttribute(attribute)
            if (value) {
                element.setAttribute(
                    attribute,
                    buildProxyUrl({ ...rewriteParams, targetUrl: value }),
                )
            }
        }
        for (const attribute of SRCSET_ATTRIBUTES_BY_TAG[tagName] ?? []) {
            const value = element.getAttribute(attribute)
            if (value) {
                element.setAttribute(
                    attribute,
                    rewriteSrcset({ ...rewriteParams, value }),
                )
            }
        }
        const style = element.getAttribute('style')
        if (style) {
            element.setAttribute(
                'style',
                rewriteStyleUrls({ ...rewriteParams, value: style }),
            )
        }
    }

    for (const style of Array.from(document.querySelectorAll('style'))) {
        style.textContent = rewriteStyleUrls({
            ...rewriteParams,
            value: style.textContent ?? '',
        })
    }

    const bridge = buildViewerContentRuntimeInjection(params)
    const injectionTarget = document.querySelector('head, body')
    if (injectionTarget) {
        injectionTarget.insertAdjacentHTML('beforeend', bridge)
        return document.toString()
    }
    return `${bridge}${document.toString()}`
}

function decodeTransformedBody(response: UpstreamResponse): Buffer {
    const contentEncoding = String(
        response.headers['content-encoding'] ?? '',
    ).toLowerCase()
    const maxOutputLength = getResponseSizeLimit(
        getResponseKind(response.headers),
    )
    if (!contentEncoding || contentEncoding === 'identity') return response.body

    try {
        if (contentEncoding === 'gzip') {
            return gunzipSync(response.body, { maxOutputLength })
        }
        if (contentEncoding === 'br') {
            return brotliDecompressSync(response.body, { maxOutputLength })
        }
        if (contentEncoding === 'deflate') {
            return inflateSync(response.body, { maxOutputLength })
        }
    } catch {
        throw new ViewerProxyError(
            413,
            'Viewer proxy response is too large or could not be decoded',
        )
    }
    throw new ViewerProxyError(
        502,
        `Unsupported viewer proxy content encoding: ${contentEncoding}`,
    )
}

export async function fetchViewerProxyResource(params: {
    request: IncomingMessage
    rawUrl: string
    publicOrigin: string
}) {
    const config = { discovery: { publicOrigin: params.publicOrigin } }
    const { response, finalUrl } = await fetchUpstream({
        request: params.request,
        method: 'GET',
        config,
        initialUrl: parseViewerProxyUrl({ rawUrl: params.rawUrl, config }),
    })
    const headers = new Headers()
    for (const [name, value] of Object.entries(response.headers)) {
        if (value != null) headers.set(name, String(value))
    }
    return {
        status: response.statusCode,
        headers,
        body: decodeTransformedBody(response),
        finalUrl: finalUrl.toString(),
    }
}

function copyResponseHeaders(
    upstreamHeaders: IncomingHttpHeaders,
    transformBody: boolean,
): Record<string, string | string[]> {
    const headers: Record<string, string | string[]> = {}
    for (const [name, value] of Object.entries(upstreamHeaders)) {
        if (
            value == null ||
            RESPONSE_HEADER_BLOCKLIST.has(name.toLowerCase())
        ) {
            continue
        }
        if (
            transformBody &&
            ['content-length', 'content-encoding', 'content-range'].includes(
                name.toLowerCase(),
            )
        ) {
            continue
        }
        headers[name] = value
    }
    headers['content-security-policy'] = VIEWER_PROXY_SANDBOX_CSP
    headers['x-content-type-options'] = 'nosniff'
    return headers
}

function addCorsHeaders(
    headers: Record<string, string | string[]>,
    request: IncomingMessage,
    config: SelfHostedServerConfig,
): void {
    const origin = getRequestHeader(request, 'origin')
    // 'null' is the sandboxed proxied page loading its own subresources.
    if (
        !origin ||
        (origin !== 'null' &&
            !getAllowedParentOrigins(config).has(normalizeOrigin(origin)))
    ) {
        return
    }
    headers['access-control-allow-origin'] = origin
    headers['access-control-allow-credentials'] = 'false'
    headers.vary = headers.vary ? `${String(headers.vary)}, Origin` : 'Origin'
}

function writeJsonError(params: {
    request: IncomingMessage
    response: ServerResponse
    config: SelfHostedServerConfig
    statusCode: number
    message: string
    extraHeaders?: Record<string, string>
}): void {
    const headers: Record<string, string | string[]> = {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        ...params.extraHeaders,
    }
    addCorsHeaders(headers, params.request, params.config)
    params.response.writeHead(params.statusCode, headers)
    params.response.end(`${JSON.stringify({ error: params.message })}\n`)
}

export function createViewerProxyRuntime(config: SelfHostedServerConfig) {
    return {
        async handle(params: {
            request: IncomingMessage
            response: ServerResponse
            url: URL
        }): Promise<boolean> {
            if (params.url.pathname !== VIEWER_PROXY_PATH) return false

            if (
                params.request.method !== 'GET' &&
                params.request.method !== 'HEAD'
            ) {
                writeJsonError({
                    ...params,
                    config,
                    statusCode: 405,
                    message: 'Method not allowed',
                    extraHeaders: { allow: 'GET, HEAD' },
                })
                return true
            }

            if (isWorkerScriptRequest(params.request)) {
                writeJsonError({
                    ...params,
                    config,
                    statusCode: 403,
                    message: 'Viewer proxy does not serve worker scripts',
                    // A worker that an old proxied page registered asks for its
                    // own script here on each update check, and that request
                    // bypasses the worker. Off by default because clearing
                    // storage signs the user out.
                    ...(config.viewerProxyClearSiteData &&
                    isServiceWorkerScriptRequest(params.request)
                        ? {
                              extraHeaders: {
                                  'clear-site-data': '"storage"',
                              },
                          }
                        : {}),
                })
                return true
            }

            let sourceUrl: URL
            try {
                sourceUrl = parseViewerProxyUrl({
                    rawUrl: params.url.searchParams.get('url') ?? '',
                    config,
                })
            } catch (error) {
                writeJsonError({
                    ...params,
                    config,
                    statusCode:
                        error instanceof ViewerProxyError
                            ? error.statusCode
                            : 400,
                    message:
                        error instanceof Error
                            ? error.message
                            : 'Invalid viewer proxy URL',
                })
                return true
            }

            try {
                const method = params.request.method as 'GET' | 'HEAD'
                const result = await fetchUpstream({
                    request: params.request,
                    method,
                    config,
                    initialUrl: sourceUrl,
                })
                const kind = getResponseKind(result.response.headers)
                const transformBody = method === 'GET' && kind !== 'asset'
                const headers = copyResponseHeaders(
                    result.response.headers,
                    transformBody,
                )
                headers['x-memex-viewer-proxy-source-url'] =
                    result.finalUrl.toString()
                addCorsHeaders(headers, params.request, config)

                let body: Buffer | undefined
                if (method === 'GET') {
                    if (!transformBody) {
                        body = result.response.body
                    } else {
                        const decodedBody = decodeTransformedBody(
                            result.response,
                        )
                        const transformed =
                            kind === 'css'
                                ? rewriteStyleUrls({
                                      value: decodedBody.toString('utf8'),
                                      requestUrl: params.url,
                                      baseUrl: result.finalUrl.toString(),
                                      config,
                                  })
                                : transformHtml({
                                      html: decodedBody.toString('utf8'),
                                      requestUrl: params.url,
                                      finalUrl: result.finalUrl,
                                      config,
                                  })
                        body = Buffer.from(transformed)
                        if (body.byteLength > getResponseSizeLimit(kind)) {
                            throw new ViewerProxyError(
                                413,
                                'Viewer proxy transformed response is too large',
                            )
                        }
                    }
                }

                if (result.response.statusMessage) {
                    params.response.writeHead(
                        result.response.statusCode,
                        result.response.statusMessage,
                        headers,
                    )
                } else {
                    params.response.writeHead(
                        result.response.statusCode,
                        headers,
                    )
                }
                params.response.end(body)
            } catch (error) {
                writeJsonError({
                    ...params,
                    config,
                    statusCode:
                        error instanceof ViewerProxyError
                            ? error.statusCode
                            : 502,
                    message:
                        error instanceof Error
                            ? error.message
                            : 'Viewer proxy request failed',
                })
            }
            return true
        },
    }
}
