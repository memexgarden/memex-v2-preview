import { arrayBufferToBase64 } from "@app/common/features/core/utils/blob-utils";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Effect } from "effect";
import { sniffRasterImageMimeType } from "~/features/core/utils/raster-image/types";
import type { SafeOutboundRequestServiceInterface } from "../../core/services/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type {
  FetchRasterImage,
  ImagesFetchedAsset,
  RemoteImageServiceInterface,
} from "./types";

const REMOTE_IMAGE_MAX_BYTES = 20 * 1024 * 1024;
const REMOTE_IMAGE_TIMEOUT_MS = 30_000;

/**
 * Fetches a provider or page image for storage. The stored type always comes
 * from the bytes, because the response headers are remote-controlled.
 */
export function fetchRemoteRasterImageEffect(
  outbound: Pick<SafeOutboundRequestServiceInterface, "fetchBytesEffect">,
  sourceUrl: string,
  params: Parameters<FetchRasterImage>[1],
): Effect.Effect<ImagesFetchedAsset, unknown> {
  return Effect.gen(function* () {
    const { status, bytes } = yield* outbound.fetchBytesEffect(sourceUrl, {
      allowedProtocols: ["http:", "https:"],
      headers: params.headers,
      maxResponseBytes: REMOTE_IMAGE_MAX_BYTES,
      timeoutMs: REMOTE_IMAGE_TIMEOUT_MS,
      ...(params.signal ? { signal: params.signal } : {}),
    });
    if (status < 200 || status >= 300) {
      return yield* Effect.fail(
        new Error(`${params.failureMessage} (status ${status})`),
      );
    }

    const contentType = sniffRasterImageMimeType(bytes);
    if (!contentType) {
      return yield* Effect.fail(
        new Error("Remote asset is not a supported raster image"),
      );
    }
    return { bytes, contentType };
  });
}

export function fetchRemoteRasterImage(
  outbound: Pick<SafeOutboundRequestServiceInterface, "fetchBytesEffect">,
  sourceUrl: string,
  params: Parameters<FetchRasterImage>[1],
): Promise<ImagesFetchedAsset> {
  return runBoundaryEffect(
    fetchRemoteRasterImageEffect(outbound, sourceUrl, params),
  );
}

export class RemoteImageService implements RemoteImageServiceInterface {
  constructor(
    private readonly deps: {
      outbound: SafeOutboundRequestServiceInterface;
      logger: LoggerServiceInterface;
    },
  ) {}

  downloadAsBase64Effect(
    url: string,
    options?: { signal?: AbortSignal },
  ): Effect.Effect<
    { bytesBase64: string; mimeType: string } | undefined,
    never
  > {
    return fetchRemoteRasterImageEffect(this.deps.outbound, url, {
      failureMessage: "Failed to fetch remote image",
      headers: { Accept: "image/webp,image/*,*/*;q=0.8" },
      ...(options?.signal ? { signal: options.signal } : {}),
    }).pipe(
      Effect.map(({ bytes, contentType }) => ({
        bytesBase64: arrayBufferToBase64(bytes),
        mimeType: contentType,
      })),
      Effect.catch((error) => {
        if (options?.signal?.aborted) return Effect.interrupt;
        this.deps.logger.error("Failed to download image", { error });
        return Effect.succeed(undefined);
      }),
    );
  }

  downloadAsBase64(
    url: string,
  ): Promise<{ bytesBase64: string; mimeType: string } | undefined> {
    return runBoundaryEffect(this.downloadAsBase64Effect(url));
  }
}
