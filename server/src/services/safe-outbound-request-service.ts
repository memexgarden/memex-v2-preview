import { lookup } from 'node:dns/promises'
import {
    OutboundRequestBlockedError,
    OutboundResponseTooLargeError,
    resolveOutboundDestination,
    type OutboundRequestOptions,
    type SafeOutboundBytesResponse,
    type SafeOutboundDestination,
    type SafeOutboundResponse,
} from '../utils/outbound-request-safety'

const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024
const DEFAULT_TIMEOUT_MS = 15_000
const DEFAULT_MAX_REDIRECTS = 5
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304])
const CROSS_ORIGIN_SAFE_HEADERS = new Set([
    'accept',
    'accept-language',
    'range',
    'user-agent',
])

/**
 * Sends one request hop to already-validated addresses. Runtimes that can bind
 * a connection to those addresses install one with
 * `setSafeOutboundTransport`; elsewhere `fetch` resolves the name again, and
 * only a network egress rule stops DNS rebinding.
 */
export type SafeOutboundTransport = (
    url: URL,
    init: RequestInit,
    addresses: readonly string[],
) => Promise<Response>

// Process-wide, because each deployed function is a separate bundle with its
// own copy of this module, while the server that hosts them installs it once.
const INSTALLED_TRANSPORT_KEY = Symbol.for('memex.safeOutboundTransport')
type TransportRegistry = {
    [INSTALLED_TRANSPORT_KEY]?: SafeOutboundTransport | null
}

function getInstalledTransport(): SafeOutboundTransport | null {
    return (globalThis as TransportRegistry)[INSTALLED_TRANSPORT_KEY] ?? null
}

export function setSafeOutboundTransport(
    transport: SafeOutboundTransport | null,
): void {
    ;(globalThis as TransportRegistry)[INSTALLED_TRANSPORT_KEY] = transport
}

export interface SafeOutboundRequestServiceInterface {
    fetchText(
        rawUrl: string | URL,
        options?: OutboundRequestOptions,
    ): Promise<SafeOutboundResponse>
    fetchBytes(
        rawUrl: string | URL,
        options?: OutboundRequestOptions,
    ): Promise<SafeOutboundBytesResponse>
    /**
     * Returns a `Response` whose `url` is the final hop and whose body enforces
     * the byte limit and total deadline while it is read.
     */
    fetchResponse(
        rawUrl: string | URL,
        options?: OutboundRequestOptions,
    ): Promise<Response>
    assertAllowedDestination(
        rawUrl: string | URL,
        options?: OutboundRequestOptions,
    ): Promise<void>
}

async function resolveWithSystemDns(hostname: string): Promise<string[]> {
    return (await lookup(hostname, { all: true, verbatim: true })).map(
        (record) => record.address,
    )
}

function rejectOnAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const onAbort = () =>
            reject(new DOMException('Outbound request aborted', 'AbortError'))
        if (signal.aborted) {
            onAbort()
            return
        }
        signal.addEventListener('abort', onAbort, { once: true })
        work.then(resolve, reject).finally(() =>
            signal.removeEventListener('abort', onAbort),
        )
    })
}

function withoutCredentialHeaders(headers: Headers): Headers {
    const safeHeaders = new Headers()
    headers.forEach((value, name) => {
        if (CROSS_ORIGIN_SAFE_HEADERS.has(name.toLowerCase())) {
            safeHeaders.set(name, value)
        }
    })
    return safeHeaders
}

function limitResponseBody(params: {
    response: Response
    url: URL
    maxResponseBytes: number
    onFinished: () => void
}): Response {
    const { response, maxResponseBytes, onFinished } = params
    const contentLength = Number.parseInt(
        response.headers.get('content-length') ?? '',
        10,
    )
    if (Number.isFinite(contentLength) && contentLength > maxResponseBytes) {
        throw new OutboundResponseTooLargeError()
    }

    let body: ReadableStream<Uint8Array> | null = null
    if (response.body && !NULL_BODY_STATUSES.has(response.status)) {
        const reader = response.body.getReader()
        let totalBytes = 0
        body = new ReadableStream<Uint8Array>({
            async pull(controller) {
                try {
                    const { done, value } = await reader.read()
                    if (done) {
                        onFinished()
                        controller.close()
                        return
                    }
                    totalBytes += value.byteLength
                    if (totalBytes > maxResponseBytes) {
                        throw new OutboundResponseTooLargeError()
                    }
                    controller.enqueue(value)
                } catch (error) {
                    onFinished()
                    reader.cancel().catch(() => undefined)
                    controller.error(error)
                }
            },
            cancel(reason) {
                onFinished()
                return reader.cancel(reason)
            },
        })
    } else {
        onFinished()
    }

    const limited = new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
    })
    Object.defineProperty(limited, 'url', { value: params.url.toString() })
    return limited
}

export class SafeOutboundRequestService implements SafeOutboundRequestServiceInterface {
    constructor(
        private readonly fetch: typeof globalThis.fetch,
        private readonly resolveHostname: (
            hostname: string,
        ) => Promise<string[]> = resolveWithSystemDns,
    ) {}

    async fetchText(
        rawUrl: string | URL,
        options: OutboundRequestOptions = {},
    ): Promise<SafeOutboundResponse> {
        const response = await this.fetchResponse(rawUrl, options)
        return {
            url: new URL(response.url),
            status: response.status,
            headers: response.headers,
            body: await response.text(),
        }
    }

    async fetchBytes(
        rawUrl: string | URL,
        options: OutboundRequestOptions = {},
    ): Promise<SafeOutboundBytesResponse> {
        const response = await this.fetchResponse(rawUrl, options)
        return {
            url: new URL(response.url),
            status: response.status,
            headers: response.headers,
            bytes: new Uint8Array(await response.arrayBuffer()),
        }
    }

    async assertAllowedDestination(
        rawUrl: string | URL,
        options: OutboundRequestOptions = {},
    ): Promise<void> {
        await resolveOutboundDestination(rawUrl, options, this.resolveHostname)
    }

    async fetchResponse(
        rawUrl: string | URL,
        options: OutboundRequestOptions = {},
    ): Promise<Response> {
        const timeoutMs =
            options.timeoutMs === undefined
                ? DEFAULT_TIMEOUT_MS
                : options.timeoutMs
        const headersTimeoutMs = options.headersTimeoutMs ?? timeoutMs
        const controller = new AbortController()
        const abort = () => controller.abort()
        const totalTimeout =
            timeoutMs === null ? undefined : setTimeout(abort, timeoutMs)
        const headersTimeout =
            headersTimeoutMs === null
                ? undefined
                : setTimeout(abort, headersTimeoutMs)
        const onFinished = () => {
            clearTimeout(totalTimeout)
            options.signal?.removeEventListener('abort', abort)
        }

        options.signal?.addEventListener('abort', abort, { once: true })
        if (options.signal?.aborted) abort()

        try {
            const { response, url } = await this.followRedirects(
                rawUrl,
                options,
                controller.signal,
            )
            clearTimeout(headersTimeout)
            return limitResponseBody({
                response,
                url,
                maxResponseBytes:
                    options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES,
                onFinished,
            })
        } catch (error) {
            clearTimeout(headersTimeout)
            onFinished()
            abort()
            throw error
        }
    }

    private async followRedirects(
        rawUrl: string | URL,
        options: OutboundRequestOptions,
        signal: AbortSignal,
    ): Promise<{ response: Response; url: URL }> {
        const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS
        const resolveDestination = (url: string | URL) =>
            rejectOnAbort(
                resolveOutboundDestination(url, options, this.resolveHostname),
                signal,
            )
        let destination = await resolveDestination(rawUrl)
        let headers = new Headers(options.headers)

        for (
            let redirectCount = 0;
            redirectCount <= maxRedirects;
            redirectCount++
        ) {
            const response = await this.send(destination, {
                method: options.method ?? 'GET',
                headers,
                redirect: 'manual',
                signal,
            })
            if (
                response.status < 300 ||
                response.status >= 400 ||
                response.status === 304
            ) {
                return { response, url: destination.url }
            }

            await response.body?.cancel().catch(() => undefined)
            const location = response.headers.get('location')
            if (!location) {
                throw new Error('Outbound redirect is missing a destination')
            }
            if (redirectCount === maxRedirects) {
                throw new Error('Outbound request exceeded redirect limit')
            }

            const nextUrl = new URL(location, destination.url)
            if (
                destination.url.protocol === 'https:' &&
                nextUrl.protocol !== 'https:'
            ) {
                throw new OutboundRequestBlockedError()
            }
            const nextDestination = await resolveDestination(nextUrl)
            if (nextDestination.url.origin !== destination.url.origin) {
                headers = withoutCredentialHeaders(headers)
            }
            destination = nextDestination
        }

        throw new Error('Outbound request exceeded redirect limit')
    }

    private send(
        destination: SafeOutboundDestination,
        init: RequestInit,
    ): Promise<Response> {
        const transport = getInstalledTransport()
        return transport && destination.addresses.length > 0
            ? transport(destination.url, init, destination.addresses)
            : this.fetch(destination.url, init)
    }
}
