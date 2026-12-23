import type { Effect } from "effect";

export type ImagesFetchedAsset = {
  bytes: Uint8Array;
  contentType: string;
};

/** Fetches a provider or page image. The type comes from the bytes and not from the response headers. */
export type FetchRasterImage = (
  sourceUrl: string,
  params: {
    failureMessage: string;
    headers?: Record<string, string>;
    signal?: AbortSignal;
  },
) => Promise<ImagesFetchedAsset>;

export type ImagesFetchedBase64Asset = {
  bytesBase64: string;
  mimeType: string;
};

export type ImagesFetchAttempt =
  { ok: false; status: number } | ({ ok: true } & ImagesFetchedBase64Asset);

export interface ImagesServiceInterface {
  fetchRemoteImageAsset(sourceUrl: string): Promise<ImagesFetchedAsset>;
  fetchImageProxyAsset(
    sourceUrl: string,
    signal: AbortSignal,
  ): Promise<ImagesFetchedBase64Asset>;
  tryFetchTransformedImageAsset(params: {
    sourceUrl: string;
    timeoutMs: number;
  }): Promise<ImagesFetchAttempt>;
  fetchRemoteImageForAnalysis(
    sourceUrl: string,
  ): Promise<ImagesFetchedBase64Asset>;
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
    signal?: AbortSignal;
  }): Promise<ImageRenderSourceFetchResult>;
}

export interface RemoteImageServiceInterface {
  downloadAsBase64Effect(
    url: string,
    options?: { signal?: AbortSignal },
  ): Effect.Effect<
    { bytesBase64: string; mimeType: string } | undefined,
    never
  >;
  downloadAsBase64(
    url: string,
  ): Promise<{ bytesBase64: string; mimeType: string } | undefined>;
}
