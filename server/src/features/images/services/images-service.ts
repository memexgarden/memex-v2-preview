import { Effect } from "effect";
import { arrayBufferToBase64 } from "@app/common/features/core/utils/blob-utils";
import type { SafeOutboundRequestServiceInterface } from "../../core/services/types";
import type { OutboundRequestOptions } from "../../core/utils/outbound-request-safety";
import { isSvgDocument } from "../utils/raster-image";
import { sniffRasterImageMimeType } from "~/features/core/utils/raster-image/types";

import type {
  DirectImagesServiceInterface,
  ImagesFetchAttempt,
  ImagesFetchedAsset,
  ImagesFetchedBase64Asset,
} from "./types";

function normalizeMimeType(value: string | null, fallback: string): string {
  return value?.split(";")[0]?.trim().toLowerCase() || fallback;
}

const IMAGE_ACCEPT_HEADER = "image/webp,image/*,*/*;q=0.8";
const REMOTE_IMAGE_OPTIONS = {
  headers: { Accept: IMAGE_ACCEPT_HEADER },
  maxResponseBytes: 20 * 1024 * 1024,
  timeoutMs: 30_000,
};
const IMAGE_PROXY_MAX_BYTES = 10 * 1024 * 1024;

function requireRasterImage(bytes: Uint8Array): Effect.Effect<string, Error> {
  const mimeType = sniffRasterImageMimeType(bytes);
  return mimeType
    ? Effect.succeed(mimeType)
    : Effect.fail(new Error("Remote asset is not a supported raster image"));
}

export class ImagesService implements DirectImagesServiceInterface {
  constructor(
    private readonly deps: {
      fetch: typeof globalThis.fetch;
      outbound: Pick<SafeOutboundRequestServiceInterface, "readResponseEffect">;
    },
  ) {}

  /** Refuses an error status before it loads the body. */
  private readPublicImage(
    sourceUrl: string,
    options: Omit<OutboundRequestOptions, "allowedProtocols">,
    toStatusError: (response: Response) => Error,
  ): Effect.Effect<ArrayBuffer, unknown> {
    return this.deps.outbound.readResponseEffect(
      sourceUrl,
      { ...options, allowedProtocols: ["http:", "https:"] },
      (response) =>
        response.ok
          ? Effect.tryPromise({
              try: () => response.arrayBuffer(),
              catch: (error) => error,
            })
          : Effect.fail(toStatusError(response)),
    );
  }

  fetchRemoteImageAssetEffect(
    sourceUrl: string,
  ): Effect.Effect<ImagesFetchedAsset, unknown> {
    return Effect.gen({ self: this }, function* () {
      const body = yield* this.readPublicImage(
        sourceUrl,
        REMOTE_IMAGE_OPTIONS,
        ({ status }) =>
          new Error(`Failed to fetch remote image asset (status ${status})`),
      );
      // SVG is reported, not stored: the V1 migration rasterizes it, and
      // deferred image storage refuses it.
      const bytes = new Uint8Array(body);
      return {
        bytes,
        contentType: isSvgDocument(bytes)
          ? "image/svg+xml"
          : yield* requireRasterImage(bytes),
      };
    });
  }

  fetchImageProxyAsset(
    sourceUrl: string,
    signal: AbortSignal,
  ): Effect.Effect<ImagesFetchedBase64Asset, unknown> {
    return Effect.gen({ self: this }, function* () {
      const body = yield* this.readPublicImage(
        sourceUrl,
        {
          maxResponseBytes: IMAGE_PROXY_MAX_BYTES,
          signal,
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36",
          },
        },
        ({ statusText }) => new Error(`Failed to fetch image: ${statusText}`),
      );
      return {
        mimeType: yield* requireRasterImage(new Uint8Array(body)),
        bytesBase64: arrayBufferToBase64(body),
      };
    });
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
    return Effect.gen({ self: this }, function* () {
      const body = yield* this.readPublicImage(
        sourceUrl,
        REMOTE_IMAGE_OPTIONS,
        ({ status }) =>
          new Error(
            `Failed to fetch remote asset for analysis (status ${status})`,
          ),
      );
      return {
        mimeType: yield* requireRasterImage(new Uint8Array(body)),
        bytesBase64: arrayBufferToBase64(body),
      };
    });
  }
}
