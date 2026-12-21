import { WebFetchFailedError, type FetchedPublicUrlContent } from '../types'
import { parseFirecrawlResponse } from './firecrawl-response'
import {
    getTransportFailureReason,
    getWebFetchTransportFailure,
} from './public-url-transport-failure'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import {
    OutboundRequestBlockedError,
    OutboundResponseTooLargeError,
    type OutboundRequestOptions,
} from '../../../utils/outbound-request-safety'

const PUBLIC_URL_MAX_RESPONSE_BYTES = 150 * 1024 * 1024
const FEED_CANDIDATE_MAX_RESPONSE_BYTES = 5 * 1024 * 1024
const FEED_CANDIDATE_TIMEOUT_MS = 15_000
const PDF_SOURCE_BODY_TIMEOUT_MS = 5 * 60 * 1000
const REDIRECT_RESOLUTION_TIMEOUT_MS = 15_000

const FIRECRAWL_SCRAPE_TIMEOUT_MS = 60_000

const WEB_FETCH_MAX_ATTEMPTS = 2
const WEB_FETCH_RETRY_DELAY_MS = 300
const RETRYABLE_WEB_FETCH_STATUSES = new Set([
    408, 425, 429, 500, 502, 503, 504,
])

async function waitBeforeWebFetchRetry(attempt: number): Promise<void> {
    await new Promise((resolve) => {
        setTimeout(resolve, WEB_FETCH_RETRY_DELAY_MS * attempt)
    })
}

const FIRECRAWL_MAX_ATTEMPTS = 5
const FIRECRAWL_RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504])

let activeFirecrawlScrapes = 0
const firecrawlScrapeWaiters: Array<() => void> = []

async function acquireFirecrawlScrapeSlot(
    maxConcurrency: number,
): Promise<() => void> {
    if (activeFirecrawlScrapes >= maxConcurrency) {
        await new Promise<void>((resolve) => {
            firecrawlScrapeWaiters.push(resolve)
        })
    }
    activeFirecrawlScrapes += 1

    let released = false
    return () => {
        if (released) return
        released = true
        activeFirecrawlScrapes -= 1
        firecrawlScrapeWaiters.shift()?.()
    }
}

function retryDelayMs(response: Response, attempt: number): number {
    const retryAfter = response.headers.get('retry-after')?.trim()
    if (retryAfter) {
        const retryAfterSeconds = Number(retryAfter)
        if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0) {
            return retryAfterSeconds * 1_000
        }

        const retryAt = Date.parse(retryAfter)
        if (Number.isFinite(retryAt)) {
            return Math.max(0, retryAt - Date.now())
        }
    }
    return Math.min(1_000 * 2 ** attempt, 30_000) + Math.random() * 500
}

async function discardResponseBody(response: Response): Promise<void> {
    try {
        await response.arrayBuffer()
    } catch {
        // The retry/failure path below owns reporting the Firecrawl response.
    }
}

async function wait(delayMs: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, delayMs))
}

export class PdfSourceFetchError extends Error {
    constructor(
        public readonly status: number,
        message: string,
    ) {
        super(message)
        this.name = 'PdfSourceFetchError'
    }
}

import type { PageInteractionsServiceInterface } from './types'

export class FetchPageInteractionsService implements PageInteractionsServiceInterface {
    constructor(
        private readonly deps: {
            fetch: typeof globalThis.fetch
            logger: LoggerServiceInterface
            firecrawl: {
                apiKey: string
                baseUrl: string
                maxConcurrency: number
            }
            fetchOutboundResponse: (
                url: string,
                options: OutboundRequestOptions,
            ) => Promise<Response>
        },
    ) {}

    async fetchPdfSource(params: {
        url: string
        rangeHeader: string | null
        timeoutMs: number
        maxResponseBytes: number
    }): Promise<Response> {
        const headers = new Headers({
            Accept: 'application/pdf,application/octet-stream;q=0.9,*/*;q=0.8',
        })
        if (params.rangeHeader) headers.set('Range', params.rangeHeader)

        try {
            return await this.deps.fetchOutboundResponse(params.url, {
                allowedProtocols: ['http:', 'https:'],
                headers,
                headersTimeoutMs: params.timeoutMs,
                maxResponseBytes: params.maxResponseBytes,
                timeoutMs: PDF_SOURCE_BODY_TIMEOUT_MS,
            })
        } catch (error) {
            if (error instanceof OutboundRequestBlockedError) {
                throw new PdfSourceFetchError(400, 'Blocked PDF source URL')
            }
            if (error instanceof OutboundResponseTooLargeError) {
                throw new PdfSourceFetchError(
                    413,
                    'PDF source is too large to proxy',
                )
            }
            if (error instanceof Error && error.name === 'AbortError') {
                throw new PdfSourceFetchError(
                    504,
                    'Timed out fetching PDF source',
                )
            }
            throw new PdfSourceFetchError(502, 'Failed to fetch PDF source')
        }
    }

    async fetchPublicUrlResponse(params: {
        url: string
        headers: Record<string, string>
        timeoutMs: number
        ignoreConfiguredPrivateHosts?: boolean
    }): Promise<{ response: Response; bytes: Uint8Array }> {
        for (let attempt = 1; attempt <= WEB_FETCH_MAX_ATTEMPTS; attempt += 1) {
            try {
                const result = await this.fetchPublicUrlResponseOnce(params)
                if (
                    !result.response.ok &&
                    RETRYABLE_WEB_FETCH_STATUSES.has(result.response.status) &&
                    attempt < WEB_FETCH_MAX_ATTEMPTS
                ) {
                    this.deps.logger.warn(
                        '[page-interactions] retrying public webpage fetch after retryable response',
                        {
                            attempt,
                            maxAttempts: WEB_FETCH_MAX_ATTEMPTS,
                            status: result.response.status,
                        },
                    )
                    await waitBeforeWebFetchRetry(attempt)
                    continue
                }
                return result
            } catch (error) {
                if (error instanceof WebFetchFailedError) throw error

                const failure = getWebFetchTransportFailure(error)
                if (failure.retryable && attempt < WEB_FETCH_MAX_ATTEMPTS) {
                    this.deps.logger.warn(
                        '[page-interactions] retrying public webpage fetch after transport failure',
                        {
                            attempt,
                            maxAttempts: WEB_FETCH_MAX_ATTEMPTS,
                            category: failure.category,
                            code: failure.code,
                            error: failure.description,
                        },
                    )
                    await waitBeforeWebFetchRetry(attempt)
                    continue
                }

                const codeSuffix = failure.code ? `, ${failure.code}` : ''
                throw new WebFetchFailedError(
                    `Failed to fetch public webpage after ${attempt} attempt${attempt === 1 ? '' : 's'} (${failure.category}${codeSuffix}): ${failure.description}`,
                    undefined,
                    undefined,
                    { reasonCode: getTransportFailureReason(failure) },
                )
            }
        }

        throw new WebFetchFailedError(
            'Public webpage fetch attempts were exhausted',
            undefined,
            undefined,
            { reasonCode: 'transport_error' },
        )
    }

    private async fetchPublicUrlResponseOnce(params: {
        url: string
        headers: Record<string, string>
        timeoutMs: number
        ignoreConfiguredPrivateHosts?: boolean
    }): Promise<{ response: Response; bytes: Uint8Array }> {
        const response = await this.deps.fetchOutboundResponse(params.url, {
            allowedProtocols: ['http:', 'https:'],
            headers: params.headers,
            ignoreConfiguredPrivateHosts: params.ignoreConfiguredPrivateHosts,
            maxResponseBytes: PUBLIC_URL_MAX_RESPONSE_BYTES,
            timeoutMs: params.timeoutMs,
        })
        if (!response.ok) {
            await response.body?.cancel().catch(() => undefined)
            return { response, bytes: new Uint8Array() }
        }
        return {
            response,
            bytes: new Uint8Array(await response.arrayBuffer()),
        }
    }

    fetchFeedCandidateResponse(
        feedUrl: string,
        method: 'HEAD' | 'GET',
    ): Promise<Response> {
        return this.deps.fetchOutboundResponse(feedUrl, {
            allowedProtocols: ['http:', 'https:'],
            headers: {
                accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
                'user-agent':
                    'Mozilla/5.0 (compatible; MemexBot/1.0; +https://memex.garden)',
            },
            maxResponseBytes: FEED_CANDIDATE_MAX_RESPONSE_BYTES,
            method,
            timeoutMs: FEED_CANDIDATE_TIMEOUT_MS,
        })
    }

    // Firecrawl fetches from its own network, so a destination this service
    // refuses must not be handed to it as a fallback. That includes every
    // redirect hop, so the chain is walked with the same checks a local fetch
    // gets. Other failures don't stop the submission: they are what the
    // provider is there for.
    private async assertFirecrawlDestination(url: string): Promise<void> {
        try {
            const response = await this.deps.fetchOutboundResponse(url, {
                allowedProtocols: ['http:', 'https:'],
                ignoreConfiguredPrivateHosts: true,
                timeoutMs: REDIRECT_RESOLUTION_TIMEOUT_MS,
            })
            await response.body?.cancel().catch(() => undefined)
        } catch (error) {
            if (error instanceof OutboundRequestBlockedError) throw error
        }
    }

    async fetchFirecrawlWebContent(
        url: string,
        options: { waitForMs?: number; maxAgeMs?: number } = {},
    ): Promise<FetchedPublicUrlContent> {
        const { apiKey, baseUrl, maxConcurrency } = this.deps.firecrawl
        if (!apiKey) {
            throw new WebFetchFailedError(
                'Firecrawl API key is not configured',
                undefined,
                'provider',
                { reasonCode: 'provider_unavailable' },
            )
        }

        try {
            let response: Response | null = null
            const releaseFirecrawlScrapeSlot =
                await acquireFirecrawlScrapeSlot(maxConcurrency)
            try {
                for (
                    let attempt = 0;
                    attempt < FIRECRAWL_MAX_ATTEMPTS;
                    attempt += 1
                ) {
                    response = await this.fetchFirecrawlScrape({
                        url,
                        apiKey,
                        baseUrl,
                        timeoutMs: FIRECRAWL_SCRAPE_TIMEOUT_MS,
                        ...options,
                    })
                    if (
                        response.ok ||
                        !FIRECRAWL_RETRYABLE_STATUSES.has(response.status) ||
                        attempt === FIRECRAWL_MAX_ATTEMPTS - 1
                    ) {
                        break
                    }
                    const delayMs = retryDelayMs(response, attempt)
                    this.deps.logger.warn(
                        '[page-interactions] retrying Firecrawl scrape after retryable response',
                        {
                            url,
                            status: response.status,
                            attempt: attempt + 1,
                            maxAttempts: FIRECRAWL_MAX_ATTEMPTS,
                            delayMs,
                        },
                    )
                    await discardResponseBody(response)
                    await wait(delayMs)
                }
            } finally {
                releaseFirecrawlScrapeSlot()
            }
            if (!response) {
                throw new WebFetchFailedError(
                    'Firecrawl returned no response',
                    undefined,
                    'provider',
                    { reasonCode: 'provider_failed' },
                )
            }
            if (!response.ok) {
                await discardResponseBody(response)
                throw new WebFetchFailedError(
                    `Firecrawl scrape failed with status ${response.status}`,
                    response.status,
                    'provider',
                    { reasonCode: 'provider_failed' },
                )
            }

            return await parseFirecrawlResponse(response, url)
        } catch (error) {
            if (error instanceof WebFetchFailedError) {
                throw error
            }
            throw new WebFetchFailedError(
                `Failed to scrape webpage with Firecrawl: ${error instanceof Error ? error.message : String(error)}`,
                undefined,
                'provider',
                { reasonCode: 'provider_failed' },
            )
        }
    }

    private async fetchFirecrawlScrape(params: {
        url: string
        apiKey: string
        baseUrl: string
        timeoutMs: number
        waitForMs?: number
        maxAgeMs?: number
    }): Promise<Response> {
        await this.assertFirecrawlDestination(params.url)
        return this.deps.fetch(
            `${params.baseUrl.replace(/\/$/, '')}/v2/scrape`,
            {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${params.apiKey}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    url: params.url,
                    formats: ['rawHtml'],
                    onlyMainContent: false,
                    proxy: 'auto',
                    blockAds: true,
                    removeBase64Images: true,
                    timeout: params.timeoutMs,
                    ...(params.waitForMs !== undefined
                        ? { waitFor: params.waitForMs }
                        : {}),
                    ...(params.maxAgeMs !== undefined
                        ? { maxAge: params.maxAgeMs }
                        : {}),
                }),
                signal: AbortSignal.timeout(params.timeoutMs),
            },
        )
    }

    async fetchRedirectResponse(url: string): Promise<Response> {
        const response = await this.deps.fetchOutboundResponse(url, {
            allowedProtocols: ['http:', 'https:'],
            timeoutMs: REDIRECT_RESOLUTION_TIMEOUT_MS,
        })
        await response.body?.cancel().catch(() => undefined)
        return response
    }
}
