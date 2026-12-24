import { Effect } from "effect";
import { arrayBufferToBase64 } from "@app/common/features/core/utils/blob-utils";
import type { SafeOutboundRequestServiceInterface } from "../../core/services/types";
import { isSvgDocument } from "../utils/raster-image";
import { sniffRasterImageMimeType } from "~/features/core/utils/raster-image/types";

import type {
  ImagesFetchAttempt,
  ImagesFetchedAsset,
  ImagesFetchedBase64Asset,
  ImagesServiceInterface,
} from "./types";

function normalizeMimeType(value: string | null, fallback: string): string {
  return value?.split(";")[0]?.trim().toLowerCase() || fallback;
}

const IMAGE_ACCEPT_HEADER = "image/webp,image/*,*/*;q=0.8";
const REMOTE_IMAGE_MAX_BYTES = 20 * 1024 * 1024;
const REMOTE_IMAGE_TIMEOUT_MS = 30_000;
const IMAGE_PROXY_MAX_BYTES = 10 * 1024 * 1024;
function requireRasterImage(bytes: Uint8Array): string {
  const mimeType = sniffRasterImageMimeType(bytes);
  if (!mimeType) {
    throw new Error("Remote asset is not a supported raster image");
  }
  return mimeType;
}

export class ImagesService implements ImagesServiceInterface {
  constructor(
    private readonly deps: {
      fetch: typeof globalThis.fetch;
      outbound: Pick<
        SafeOutboundRequestServiceInterface,
        "fetchResponse" | "fetchResponseEffect"
      >;
    },
  ) {}

  private fetchPublicImageResponse(
    sourceUrl: string,
    options: { maxResponseBytes: number; signal?: AbortSignal },
  ): Promise<Response> {
    return this.deps.outbound.fetchResponse(sourceUrl, {
      ...options,
      allowedProtocols: ["http:", "https:"],
      headers: { Accept: IMAGE_ACCEPT_HEADER },
      timeoutMs: REMOTE_IMAGE_TIMEOUT_MS,
    });
  }

  async fetchRemoteImageAsset(sourceUrl: string): Promise<ImagesFetchedAsset> {
    const response = await this.fetchPublicImageResponse(sourceUrl, {
      maxResponseBytes: REMOTE_IMAGE_MAX_BYTES,
    });
    if (!response.ok) {
      throw new Error(
        `Failed to fetch remote image asset (status ${response.status})`,
      );
    }

    // SVG is reported, not stored: the V1 migration rasterizes it, and
    // deferred image storage refuses it.
    const bytes = new Uint8Array(await response.arrayBuffer());
    return {
      bytes,
      contentType: isSvgDocument(bytes)
        ? "image/svg+xml"
        : requireRasterImage(bytes),
    };
  }

  async fetchImageProxyAsset(
    sourceUrl: string,
    signal: AbortSignal,
  ): Promise<ImagesFetchedBase64Asset> {
    const response = await this.deps.outbound.fetchResponse(sourceUrl, {
      allowedProtocols: ["http:", "https:"],
      maxResponseBytes: IMAGE_PROXY_MAX_BYTES,
      signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36",
      },
    });
    if (!response.ok) {
      throw new Error(`Failed to fetch image: ${response.statusText}`);
    }

    const bytes = await response.arrayBuffer();
    return {
      mimeType: requireRasterImage(new Uint8Array(bytes)),
      bytesBase64: arrayBufferToBase64(bytes),
    };
  }

  tryFetchTransformedImageAsset(params: {
    sourceUrl: string;
    timeoutMs: number;
  }): Effect.Effect<ImagesFetchAttempt, unknown> {
    return Effect.tryPromise({
      try: async (signal) => {
        const response = await this.deps.fetch(params.sourceUrl, {
          headers: { Accept: IMAGE_ACCEPT_HEADER },
          signal: AbortSignal.any([
            signal,
            AbortSignal.timeout(params.timeoutMs),
          ]),
        });
        if (!response.ok) {
          return { ok: false, status: response.status };
        }

        return {
          ok: true,
          bytesBase64: arrayBufferToBase64(await response.arrayBuffer()),
          mimeType: normalizeMimeType(
            response.headers.get("content-type"),
            "image/webp",
          ),
        };
      },
      catch: (error) => error,
    });
  }

  fetchRemoteImageForAnalysis(
    sourceUrl: string,
  ): Effect.Effect<ImagesFetchedBase64Asset, unknown> {
    return Effect.acquireUseRelease(
      Effect.sync(() => new AbortController()),
      (request) =>
        Effect.gen({ self: this }, function* () {
          const response = yield* this.deps.outbound.fetchResponseEffect(
            sourceUrl,
            {
              allowedProtocols: ["http:", "https:"],
              headers: { Accept: IMAGE_ACCEPT_HEADER },
              maxResponseBytes: REMOTE_IMAGE_MAX_BYTES,
              timeoutMs: REMOTE_IMAGE_TIMEOUT_MS,
              signal: request.signal,
            },
          );
          if (!response.ok) {
            return yield* Effect.fail(
              new Error(
                `Failed to fetch remote asset for analysis (status ${response.status})`,
              ),
            );
          }
          const bytes = new Uint8Array(
            yield* Effect.tryPromise({
              try: () => response.arrayBuffer(),
              catch: (error) => error,
            }),
          );
          const mimeType = yield* Effect.try({
            try: () => requireRasterImage(bytes),
            catch: (error) => error,
          });
          return { mimeType, bytesBase64: arrayBufferToBase64(bytes) };
        }),
      // The signal also stops a body that nobody reads to its end.
      (request) => Effect.sync(() => request.abort()),
    );
  }
}
