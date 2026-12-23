import { isAccountChangedError } from "@/features/core/utils/require-current-account";
import { Effect, Result } from "effect";
import {
  cacheRead,
  runCacheRead,
  startCacheRead,
  type PendingCacheRead,
} from "@/features/core/utils/cache-read";
import { isBackgroundFetchableImageUrl } from "@/features/image-support/utils/allowed-remote-image-hosts";
import type { ImageHttpServiceInterface } from "../services/types";
import type { CachedImage } from "../storage/image-support-storage";
import type { FetchImageParams } from "../logic/types";

type ImageFetch = PendingCacheRead<FetchCachedImageResult> & {
  url: string;
  cacheWrite?: Promise<void>;
};

export interface CachedImageFetcherStorage {
  getCachedImage(
    url: string,
    signal?: AbortSignal,
  ): Promise<CachedImage | null>;
  cacheImage(image: CachedImage): Promise<void>;
  deleteImage(url: string): Promise<void>;
  getOldestImages(limit: number, signal?: AbortSignal): Promise<CachedImage[]>;
  getCount(signal?: AbortSignal): Promise<number>;
}

export interface FetchCachedImageResult {
  bytesBase64: string;
  mimeType: string;
}

export interface CachedImageFetcherOptions {
  storage: CachedImageFetcherStorage;
  httpService: ImageHttpServiceInterface;
  getOwnerSignal?: () => AbortSignal;
  reportFailure?: (error: unknown) => void;
  cacheLimit?: number;
  failedFetchTtlMs?: number;
}

const DEFAULT_CACHE_LIMIT = 500;
const DEFAULT_FAILED_FETCH_TTL_MS = 30_000;
function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function getFetchKey(params: FetchImageParams): string {
  return `${params.url}::${params.maxAgeMs ?? "default"}`;
}

function isCachedImageFresh(
  cached: { fetchedAt?: number; lastAccessed: number },
  maxAgeMs?: number,
): boolean {
  if (maxAgeMs == null) {
    return true;
  }

  const fetchedAt = cached.fetchedAt ?? cached.lastAccessed;
  return Date.now() - fetchedAt <= maxAgeMs;
}

export class CachedImageFetcher {
  private readonly storage: CachedImageFetcherStorage;
  private readonly httpService: ImageHttpServiceInterface;
  private readonly cacheLimit: number;
  private readonly failedFetchTtlMs: number;
  private inFlightFetches = new Map<string, ImageFetch>();
  private invalidations = new Map<string, Promise<void>>();
  private recentFetchFailures = new Map<
    string,
    { errorMessage: string; expiresAt: number }
  >();

  constructor(private readonly options: CachedImageFetcherOptions) {
    this.storage = options.storage;
    this.httpService = options.httpService;
    this.cacheLimit = options.cacheLimit ?? DEFAULT_CACHE_LIMIT;
    this.failedFetchTtlMs =
      options.failedFetchTtlMs ?? DEFAULT_FAILED_FETCH_TTL_MS;
  }

  private pruneExpiredFetchFailures(): void {
    const now = performance.now();
    for (const [failedUrl, failure] of this.recentFetchFailures) {
      if (failure.expiresAt > now) break;
      this.recentFetchFailures.delete(failedUrl);
    }
  }

  private rememberFetchFailure(url: string, error: unknown): Error {
    const errorMessage = getErrorMessage(error);
    this.recentFetchFailures.delete(url);
    this.recentFetchFailures.set(url, {
      errorMessage,
      expiresAt: performance.now() + this.failedFetchTtlMs,
    });
    return error instanceof Error ? error : new Error(errorMessage);
  }

  private evictOldImages() {
    return Effect.gen({ self: this }, function* () {
      const count = yield* cacheRead((signal) => this.storage.getCount(signal));
      if (count < this.cacheLimit) return;
      const oldest = yield* cacheRead((signal) =>
        this.storage.getOldestImages(10, signal),
      );
      for (const image of oldest) {
        yield* cacheRead(() => this.storage.deleteImage(image.url));
      }
    });
  }

  fetchImageCached(
    params: FetchImageParams,
    viewer?: AbortSignal,
  ): Promise<FetchCachedImageResult> {
    const owner =
      this.options.getOwnerSignal?.() ?? new AbortController().signal;
    return runCacheRead(
      Effect.gen({ self: this }, function* () {
        const url = this.httpService.getFetchUrl(params.url, params.profile);
        if (!isBackgroundFetchableImageUrl(url)) {
          return yield* Effect.fail(
            new Error(
              "Background image fetch disabled for unsupported image URL",
            ),
          );
        }
        yield* this.httpService.assertCacheAccess(url);
        for (;;) {
          const invalidation = this.invalidations.get(url);
          if (!invalidation) break;
          yield* cacheRead(() => invalidation);
        }
        this.pruneExpiredFetchFailures();
        const failure = this.recentFetchFailures.get(url);
        if (!params.bypassRecentFailure && failure) {
          return yield* Effect.fail(new Error(failure.errorMessage));
        }

        const key = getFetchKey({ ...params, url });
        const existing = this.inFlightFetches.get(key);
        if (existing) return yield* cacheRead(() => existing.promise);

        const work = this.fetchAndCacheImage({
          url,
          maxAgeMs: params.maxAgeMs,
          key,
        }).pipe(
          Effect.mapError((error) => {
            if (
              this.inFlightFetches.get(key) !== read ||
              isAccountChangedError(error)
            )
              return error;
            this.options.reportFailure?.(error);
            return this.rememberFetchFailure(url, error);
          }),
        );
        const read: ImageFetch = {
          url,
          ...startCacheRead(work, owner),
        };
        this.inFlightFetches.set(key, read);
        read.promise = read.promise.finally(() => {
          if (this.inFlightFetches.get(key) === read)
            this.inFlightFetches.delete(key);
        });
        return yield* cacheRead(() => read.promise);
      }),
      viewer ?? owner,
    );
  }

  private fetchAndCacheImage({
    url,
    maxAgeMs,
    key,
  }: {
    url: string;
    maxAgeMs?: number;
    key: string;
  }) {
    return Effect.gen({ self: this }, function* () {
      const cached = yield* cacheRead((signal) =>
        this.storage.getCachedImage(url, signal),
      );
      let image = cached;
      if (!cached || !isCachedImageFresh(cached, maxAgeMs)) {
        const result = yield* Effect.result(this.httpService.fetchImage(url));
        if (Result.isSuccess(result)) {
          const now = Date.now();
          image = { url, ...result.success, fetchedAt: now, lastAccessed: now };
        } else if (isAccountChangedError(result.failure)) {
          return yield* Effect.fail(result.failure);
        } else if (!cached) {
          return yield* Effect.fail(
            new Error(
              `Failed to fetch image: ${getErrorMessage(result.failure)}`,
              { cause: result.failure },
            ),
          );
        }
      }
      if (image !== cached) yield* this.evictOldImages();
      // Recheck the account before submitting a write and before returning private bytes.
      yield* this.httpService.assertCacheAccess(url);
      const read = this.inFlightFetches.get(key);
      if (!read || !image) return yield* Effect.interrupt;
      const updated = { ...image, lastAccessed: Date.now() };
      yield* cacheRead(() => {
        read.cacheWrite = this.storage.cacheImage(updated);
        return read.cacheWrite;
      });
      yield* this.httpService.assertCacheAccess(url);
      this.recentFetchFailures.delete(url);
      return { bytesBase64: image.bytesBase64, mimeType: image.mimeType };
    });
  }

  invalidateImage(url: string): Promise<void> {
    return Effect.runPromise(
      Effect.suspend(() => {
        const urls = new Set([
          this.httpService.getFetchUrl(url),
          this.httpService.getFetchUrl(url, "thumbnail"),
        ]);
        return Effect.forEach(
          urls,
          (fetchUrl) => cacheRead(() => this.invalidateFetchUrl(fetchUrl)),
          { concurrency: "unbounded", discard: true },
        );
      }),
    );
  }

  private invalidateFetchUrl(url: string): Promise<void> {
    const existing = this.invalidations.get(url);
    if (existing) return existing;

    this.recentFetchFailures.delete(url);
    const writes: Promise<void>[] = [];
    for (const [key, fetch] of this.inFlightFetches) {
      if (fetch.url !== url) continue;
      this.inFlightFetches.delete(key);
      fetch.cancel();
      if (fetch.cacheWrite) writes.push(fetch.cacheWrite);
    }
    // A submitted IndexedDB put must finish before the delete.
    const invalidation = Effect.runPromise(
      cacheRead(() => Promise.allSettled(writes)).pipe(
        Effect.andThen(() => cacheRead(() => this.storage.deleteImage(url))),
        Effect.ensuring(
          Effect.sync(() => {
            this.invalidations.delete(url);
          }),
        ),
      ),
    );
    this.invalidations.set(url, invalidation);
    return invalidation;
  }
}
