import { Deferred, Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { resolveMemexPublicEndpoints } from "@app/common/features/core/utils/public-endpoints";
import type {
  ImagesFetchedBase64Asset,
  ImagesServiceInterface,
} from "../services/types";
import type { FetchImageProxyInput, FetchImageProxyOutput } from "../types";

const LOCAL_EDGE_HOSTS = new Set([
  "127.0.0.1",
  "localhost",
  "0.0.0.0",
  "10.0.2.2",
]);
const IMAGE_PROXY_CACHE_MAX_ENCODED_BYTES = 32 * 1024 * 1024;
const IMAGE_PROXY_MAX_IN_FLIGHT_REQUESTS = 32;

interface FetchImageProxyLogicProps {
  images: ImagesServiceInterface;
  functionsUrl: string;
}

export class FetchImageProxyLogic extends Logic<
  FetchImageProxyLogicProps,
  Record<string, never>
> {
  private readonly imageProxyCache = new Map<
    string,
    ImagesFetchedBase64Asset & { expiresAt: number }
  >();
  private readonly inFlightImageProxyRequests = new Map<
    string,
    Deferred.Deferred<ImagesFetchedBase64Asset, unknown>
  >();

  constructor(deps: FetchImageProxyLogicProps) {
    super({ deps, initialState: {} });
  }

  execute(params: {
    input: FetchImageProxyInput;
    getApiUrl: () => string;
  }): Effect.Effect<FetchImageProxyOutput, unknown> {
    return Effect.try({
      try: () => this.resolveUrl(params.input.url, params.getApiUrl),
      catch: (error) => error,
    }).pipe(Effect.flatMap((url) => this.fetchCachedImageProxyAsset(url)));
  }

  resolveUrl(url: string, getApiUrl: () => string): string {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return url;
    }
    if (!LOCAL_EDGE_HOSTS.has(parsed.hostname.toLowerCase())) {
      return url;
    }
    const match = parsed.pathname.match(
      /\/api\/v1\/functions\/public-image(\/.*)?$/,
    );
    if (match == null) {
      return url;
    }
    return `${this.getInternalFunctionsBaseUrl(getApiUrl)}/public-image${
      match[1] ?? ""
    }${parsed.search}`;
  }

  private getInternalFunctionsBaseUrl(getApiUrl: () => string): string {
    const { functionsUrl } = this.deps;
    if (functionsUrl) return functionsUrl;
    const apiUrl = getApiUrl().trim();
    if (!apiUrl) {
      throw new Error(
        "fetch-image-proxy needs MEMEX_FUNCTIONS_URL or a public origin to reach public-image",
      );
    }
    return resolveMemexPublicEndpoints(apiUrl).functionsUrl;
  }

  private evictImageProxyCache(): void {
    let cachedBytes = 0;
    for (const entry of this.imageProxyCache.values()) {
      cachedBytes += entry.bytesBase64.length;
    }

    for (const key of this.imageProxyCache.keys()) {
      if (
        this.imageProxyCache.size <= 64 &&
        cachedBytes <= IMAGE_PROXY_CACHE_MAX_ENCODED_BYTES
      ) {
        return;
      }
      cachedBytes -= this.imageProxyCache.get(key)?.bytesBase64.length ?? 0;
      this.imageProxyCache.delete(key);
    }
  }

  private fetchCachedImageProxyAsset(
    sourceUrl: string,
  ): Effect.Effect<ImagesFetchedBase64Asset, unknown> {
    return Effect.uninterruptibleMask((restore) =>
      Effect.suspend(() => {
        const cached = this.imageProxyCache.get(sourceUrl);
        if (cached != null && cached.expiresAt > Date.now()) {
          return Effect.succeed(cloneBase64Asset(cached));
        }
        if (cached != null) {
          this.imageProxyCache.delete(sourceUrl);
        }

        const existing = this.inFlightImageProxyRequests.get(sourceUrl);
        if (existing != null) {
          return restore(Deferred.await(existing)).pipe(
            Effect.map(cloneBase64Asset),
          );
        }
        if (
          this.inFlightImageProxyRequests.size >=
          IMAGE_PROXY_MAX_IN_FLIGHT_REQUESTS
        ) {
          return Effect.fail(new Error("Image proxy is busy"));
        }

        const shared = Deferred.makeUnsafe<ImagesFetchedBase64Asset, unknown>();
        this.inFlightImageProxyRequests.set(sourceUrl, shared);
        // One download for all callers: a caller that leaves must not fail the others.
        const download = this.downloadImageProxyAsset(sourceUrl).pipe(
          Effect.onExit((exit) =>
            Effect.sync(() => {
              this.inFlightImageProxyRequests.delete(sourceUrl);
            }).pipe(Effect.andThen(Deferred.done(shared, exit))),
          ),
        );
        return Effect.forkDetach(download).pipe(
          Effect.andThen(restore(Deferred.await(shared))),
          Effect.map(cloneBase64Asset),
        );
      }),
    );
  }

  private downloadImageProxyAsset(
    sourceUrl: string,
  ): Effect.Effect<ImagesFetchedBase64Asset, unknown> {
    return Effect.acquireUseRelease(
      Effect.sync(() => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 15_000);
        return { signal: controller.signal, timeoutId };
      }),
      ({ signal }) =>
        Effect.tryPromise({
          try: () => this.deps.images.fetchImageProxyAsset(sourceUrl, signal),
          catch: (error) => error,
        }),
      ({ timeoutId }) => Effect.sync(() => clearTimeout(timeoutId)),
    ).pipe(
      Effect.tap((output) =>
        Effect.sync(() => {
          this.imageProxyCache.set(sourceUrl, {
            ...cloneBase64Asset(output),
            expiresAt: Date.now() + 30_000,
          });
          this.evictImageProxyCache();
        }),
      ),
    );
  }
}

function cloneBase64Asset(
  asset: ImagesFetchedBase64Asset,
): ImagesFetchedBase64Asset {
  return { bytesBase64: asset.bytesBase64, mimeType: asset.mimeType };
}
