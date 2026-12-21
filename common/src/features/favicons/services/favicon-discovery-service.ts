import { arrayBufferToBase64 } from '@app/common/utils/blob-utils'
import { combineSignals } from '../../cancellation/combine-signals'
import type { FaviconDiscoveryServiceInterface, FaviconManifest } from './types'

interface DuckDuckGoIconResult {
    results?: Array<{ icon_url: string }>
}

const USER_AGENT = 'Mozilla/5.0 (compatible; FaviconFetcher/1.0)'
const REQUEST_TIMEOUT_MS = 3000

export type FaviconFetch = (url: string, init: RequestInit) => Promise<Response>

export class FaviconDiscoveryService implements FaviconDiscoveryServiceInterface {
    constructor(private readonly fetchFn: FaviconFetch) {}

    async fetchDuckDuckGoIconUrl(
        url: string,
        signal?: AbortSignal,
    ): Promise<string | null> {
        const response = await this.fetchFn(url, {
            headers: { 'User-Agent': USER_AGENT },
            signal: signal || AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        })
        if (!response.ok) return null

        const data = (await response.json()) as DuckDuckGoIconResult
        return data.results?.[0]?.icon_url ?? null
    }

    async fetchPageHtml(
        url: string,
        signal?: AbortSignal,
    ): Promise<string | null> {
        const response = await this.retry(
            async (signal) =>
                this.fetchFn(url, {
                    method: 'GET',
                    headers: { 'User-Agent': USER_AGENT },
                    signal,
                }),
            { signal },
        )
        if (!response?.ok) return null

        try {
            return await response.text()
        } catch {
            return null
        }
    }

    async fetchManifest(
        url: string,
        signal?: AbortSignal,
    ): Promise<FaviconManifest | null> {
        const response = await this.retry(
            async (signal) =>
                this.fetchFn(url, {
                    headers: { 'User-Agent': USER_AGENT },
                    signal,
                }),
            { signal },
        )
        if (!response?.ok) return null

        return (await response.json()) as FaviconManifest
    }

    async fetchFaviconData(
        url: string,
        options: {
            signal?: AbortSignal
            acceptKnownImageExtension: boolean
            logFailures?: boolean
        },
    ): Promise<string | null> {
        return this.retry(async (signal) => {
            const response = await this.fetchFn(url, {
                method: 'GET',
                headers: { 'User-Agent': USER_AGENT },
                signal,
            })

            if (
                response.ok &&
                ((response.headers.get('content-type')?.startsWith('image/') ??
                    false) ||
                    options.acceptKnownImageExtension)
            ) {
                return arrayBufferToBase64(await response.arrayBuffer())
            }
            return null
        }, options)
    }

    async verifyFaviconUrl(
        url: string,
        signal?: AbortSignal,
    ): Promise<boolean> {
        try {
            const response = await this.retry(
                async (signal) =>
                    this.fetchFn(url, {
                        method: 'HEAD',
                        headers: { 'User-Agent': USER_AGENT },
                        signal,
                    }),
                { signal },
            )

            return (
                Boolean(response?.ok) &&
                (response?.headers.get('content-type')?.startsWith('image/') ??
                    false)
            )
        } catch {
            return false
        }
    }

    private async retry<T>(
        fn: (signal: AbortSignal) => Promise<T>,
        options: { signal?: AbortSignal; logFailures?: boolean },
    ): Promise<T | null> {
        const maxRetries = 1
        const baseDelay = 1000
        const { signal } = options
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
            if (signal?.aborted) return null
            const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
            try {
                return await fn(
                    signal ? combineSignals(signal, timeout) : timeout,
                )
            } catch (error: unknown) {
                if (signal?.aborted) return null
                if (
                    attempt === maxRetries ||
                    (error instanceof Error && error.name === 'AbortError')
                ) {
                    if (options.logFailures !== false) {
                        console.warn(
                            `Failed after ${attempt + 1} attempts:`,
                            error,
                        )
                    }
                    return null
                }
                const delay = baseDelay * Math.pow(2, attempt)
                await new Promise((resolve) => setTimeout(resolve, delay))
            }
        }
        return null
    }
}
