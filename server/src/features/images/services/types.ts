import type { Effect } from "effect";

export type ImagesFetchedAsset = {
  bytes: Uint8Array;
  contentType: string;
};

type FetchRasterImageInput = [
  sourceUrl: string,
  params: {
    failureMessage: string;
    headers?: Record<string, string>;
    signal?: AbortSignal;
  },
];

/** Fetches a provider or page image. The type comes from the bytes and not from the response headers. */
export type FetchRasterImage = (
  ...input: FetchRasterImageInput
) => Promise<ImagesFetchedAsset>;

/** A stop of the Effect also stops the request. */
export type FetchRasterImageEffect = (
  ...input: FetchRasterImageInput
) => Effect.Effect<ImagesFetchedAsset, unknown>;

export type ImagesFetchedBase64Asset = {
  bytesBase64: string;
  mimeType: string;
};

export type ImagesFetchAttempt =
  { ok: false; status: number } | ({ ok: true } & ImagesFetchedBase64Asset);

export interface ImagesServiceInterface {
  /** For the image enrichment and the v1 migration, which await their steps. */
  fetchRemoteImageAsset(sourceUrl: string): Promise<ImagesFetchedAsset>;
  fetchImageProxyAsset(
    sourceUrl: string,
    signal: AbortSignal,
  ): Effect.Effect<ImagesFetchedBase64Asset, unknown>;
  tryFetchTransformedImageAsset(params: {
    sourceUrl: string;
    timeoutMs: number;
  }): Effect.Effect<ImagesFetchAttempt, unknown>;
  fetchRemoteImageForAnalysis(
    sourceUrl: string,
  ): Effect.Effect<ImagesFetchedBase64Asset, unknown>;
}

/** The image Service without the Promise that the composition root adds. */
export interface DirectImagesServiceInterface extends Omit<
  ImagesServiceInterface,
  "fetchRemoteImageAsset"
> {
  fetchRemoteImageAssetEffect(
    sourceUrl: string,
  ): Effect.Effect<ImagesFetchedAsset, unknown>;
}

export type ImageRenderSourceFetchResult = {
  bytes: Buffer;
  contentType: string | null;
  etag: string | null;
  lastModified: string | null;
};

export class ImageRenderSourceFetchError extends Error {
  constructor(
    public readonly httpStatus: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ImageRenderSourceFetchError";
  }
}

export interface ImageRenderSourceServiceInterface {
  fetchSourceImage(params: {
    sourceUrl: string;
    maxBytes: number;
    timeoutMs: number;
  }): Effect.Effect<ImageRenderSourceFetchResult, ImageRenderSourceFetchError>;
}

export interface RemoteImageServiceInterface {
  downloadAsBase64Effect(
    url: string,
    options?: { signal?: AbortSignal },
  ): Effect.Effect<
    { bytesBase64: string; mimeType: string } | undefined,
    never
  >;
}
