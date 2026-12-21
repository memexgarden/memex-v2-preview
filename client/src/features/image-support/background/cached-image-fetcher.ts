import { isBackgroundFetchableImageUrl } from '../allowed-remote-image-hosts'
import type { ImageHttpServiceInterface } from '../services/types'
import type { CachedImage } from '../storage/image-support-storage'
import type { FetchImageParams } from './types'

type ImageFetch = {
    key: string
    url: string
    result: Promise<FetchCachedImageResult>
    cacheWrite?: Promise<void>
}

export interface CachedImageFetcherStorage {
    getCachedImage(url: string): Promise<CachedImage | null>
    cacheImage(image: CachedImage): Promise<void>
    deleteImage(url: string): Promise<void>
    getOldestImages(limit: number): Promise<CachedImage[]>
    getCount(): Promise<number>
}

export interface FetchCachedImageResult {
    bytesBase64: string
    mimeType: string
}

export interface CachedImageFetcherOptions {
    storage: CachedImageFetcherStorage
    httpService: ImageHttpServiceInterface
    cacheLimit?: number
    failedFetchTtlMs?: number
}

const DEFAULT_CACHE_LIMIT = 500
const DEFAULT_FAILED_FETCH_TTL_MS = 30_000
function getErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function getFetchKey(params: FetchImageParams): string {
    return `${params.url}::${params.maxAgeMs ?? 'default'}`
}

function isCachedImageFresh(
    cached: { fetchedAt?: number; lastAccessed: number },
    maxAgeMs?: number,
): boolean {
    if (maxAgeMs == null) {
        return true
    }

    const fetchedAt = cached.fetchedAt ?? cached.lastAccessed
    return Date.now() - fetchedAt <= maxAgeMs
}

export class CachedImageFetcher {
    private readonly storage: CachedImageFetcherStorage
    private readonly httpService: ImageHttpServiceInterface
    private readonly cacheLimit: number
    private readonly failedFetchTtlMs: number
    private inFlightFetches = new Map<string, ImageFetch>()
    private invalidations = new Map<string, Promise<void>>()
    private recentFetchFailures = new Map<
        string,
        { errorMessage: string; expiresAt: number }
    >()

    constructor(options: CachedImageFetcherOptions) {
        this.storage = options.storage
        this.httpService = options.httpService
        this.cacheLimit = options.cacheLimit ?? DEFAULT_CACHE_LIMIT
        this.failedFetchTtlMs =
            options.failedFetchTtlMs ?? DEFAULT_FAILED_FETCH_TTL_MS
    }

    private pruneExpiredFetchFailures(): void {
        const now = performance.now()
        for (const [failedUrl, failure] of this.recentFetchFailures) {
            if (failure.expiresAt > now) break
            this.recentFetchFailures.delete(failedUrl)
        }
    }

    private rememberFetchFailure(url: string, error: unknown): Error {
        const errorMessage = getErrorMessage(error)
        this.recentFetchFailures.delete(url)
        this.recentFetchFailures.set(url, {
            errorMessage,
            expiresAt: performance.now() + this.failedFetchTtlMs,
        })
        return error instanceof Error ? error : new Error(errorMessage)
    }

    private async evictOldImages(): Promise<void> {
        const count = await this.storage.getCount()
        if (count >= this.cacheLimit) {
            const oldestImages = await this.storage.getOldestImages(10)
            for (const image of oldestImages) {
                await this.storage.deleteImage(image.url)
            }
        }
    }

    private saveCachedImage(fetch: ImageFetch, image: CachedImage) {
        if (this.inFlightFetches.get(fetch.key) !== fetch) return
        fetch.cacheWrite = this.storage.cacheImage(image)
        return fetch.cacheWrite
    }

    async fetchImageCached(
        params: FetchImageParams,
    ): Promise<FetchCachedImageResult> {
        const fetchParams = {
            ...params,
            url: this.httpService.getFetchUrl(params.url, params.profile),
        }
        if (!isBackgroundFetchableImageUrl(fetchParams.url)) {
            throw new Error(
                'Background image fetch disabled for unsupported image URL',
            )
        }
        await this.httpService.assertCacheAccess(fetchParams.url)

        let invalidation = this.invalidations.get(fetchParams.url)
        while (invalidation) {
            await invalidation
            invalidation = this.invalidations.get(fetchParams.url)
        }

        this.pruneExpiredFetchFailures()
        const recentFailure = fetchParams.bypassRecentFailure
            ? undefined
            : this.recentFetchFailures.get(fetchParams.url)?.errorMessage
        if (recentFailure) {
            throw new Error(recentFailure)
        }

        const fetchKey = getFetchKey(fetchParams)
        const existingFetch = this.inFlightFetches.get(fetchKey)
        if (existingFetch) {
            return existingFetch.result
        }

        const fetch: ImageFetch = {
            key: fetchKey,
            url: fetchParams.url,
            result: Promise.resolve().then(() =>
                this.fetchAndCacheImage(fetchParams, fetch),
            ),
        }
        this.inFlightFetches.set(fetchKey, fetch)
        return fetch.result
    }

    private async fetchAndCacheImage(
        fetchParams: FetchImageParams,
        fetch: ImageFetch,
    ): Promise<FetchCachedImageResult> {
        try {
            const cached = await this.storage.getCachedImage(fetch.url)
            if (cached && isCachedImageFresh(cached, fetchParams.maxAgeMs)) {
                await this.saveCachedImage(fetch, {
                    ...cached,
                    lastAccessed: Date.now(),
                })
                return {
                    bytesBase64: cached.bytesBase64,
                    mimeType: cached.mimeType,
                }
            }

            let fetchedImage: FetchCachedImageResult
            try {
                fetchedImage = await this.httpService.fetchImage(
                    fetchParams.url,
                )
            } catch (error) {
                if (cached) {
                    await this.saveCachedImage(fetch, {
                        ...cached,
                        lastAccessed: Date.now(),
                    })
                    return {
                        bytesBase64: cached.bytesBase64,
                        mimeType: cached.mimeType,
                    }
                }

                throw new Error(
                    `Failed to fetch image: ${getErrorMessage(error)}`,
                )
            }

            if (this.inFlightFetches.get(fetch.key) === fetch) {
                await this.evictOldImages()
                const now = Date.now()
                await this.saveCachedImage(fetch, {
                    url: fetchParams.url,
                    ...fetchedImage,
                    lastAccessed: now,
                    fetchedAt: now,
                })
                if (this.inFlightFetches.get(fetch.key) === fetch) {
                    this.recentFetchFailures.delete(fetchParams.url)
                }
            }
            return fetchedImage
        } catch (error) {
            if (this.inFlightFetches.get(fetch.key) === fetch) {
                throw this.rememberFetchFailure(fetchParams.url, error)
            }
            throw error
        } finally {
            if (this.inFlightFetches.get(fetch.key) === fetch) {
                this.inFlightFetches.delete(fetch.key)
            }
        }
    }

    async invalidateImage(url: string): Promise<void> {
        const fetchUrls = new Set([
            this.httpService.getFetchUrl(url),
            this.httpService.getFetchUrl(url, 'thumbnail'),
        ])
        await Promise.all(
            [...fetchUrls].map((fetchUrl) => this.invalidateFetchUrl(fetchUrl)),
        )
    }

    private invalidateFetchUrl(url: string): Promise<void> {
        const existing = this.invalidations.get(url)
        if (existing) return existing

        this.recentFetchFailures.delete(url)
        const writes: Promise<void>[] = []
        for (const [key, fetch] of this.inFlightFetches) {
            if (fetch.url !== url) continue
            this.inFlightFetches.delete(key)
            if (fetch.cacheWrite) writes.push(fetch.cacheWrite)
        }
        const invalidation = Promise.allSettled(writes)
            .then(() => this.storage.deleteImage(url))
            .finally(() => this.invalidations.delete(url))
        this.invalidations.set(url, invalidation)
        return invalidation
    }
}
