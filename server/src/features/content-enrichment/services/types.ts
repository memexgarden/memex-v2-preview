import type { Effect } from "effect";

export interface ContentEnrichmentServiceInterface {
  fetchRemoteImageAsset(params: {
    sourceUrl: string;
    failureMessage: string;
  }): Promise<RemoteImageAsset>;
  optimizeRemoteImage(params: {
    sourceUrl: string;
    storagePath: string;
    signedUploadUrl: string;
    quality: number;
    maxDimension: number;
  }): Effect.Effect<void, unknown>;
}

export type RemoteImageAsset = {
  bytes: Uint8Array;
  contentType: string;
};
