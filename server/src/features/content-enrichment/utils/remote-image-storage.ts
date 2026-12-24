import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { reportAsyncEnrichmentIssue } from "./error-reporting";
import {
  RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION,
  RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY,
  type RemoteImageStorageDeps,
} from "../types";

const optimizeRemoteImageViaRailway = Effect.fnUntraced(function* (params: {
  deps: RemoteImageStorageDeps;
  sourceUrl: string;
  storagePath: string;
  quality: number;
  maxDimension: number;
}): Effect.fn.Return<void, unknown> {
  const { storage, services } = params.deps;
  const signedUploadUrl = yield* attempt(() =>
    storage.contentEnrichment.createSignedImageUploadUrl(params.storagePath),
  );

  // The remote service stores the image, so this step is a write.
  yield* Effect.uninterruptible(
    attempt(() =>
      services.contentEnrichment.optimizeRemoteImage({
        sourceUrl: params.sourceUrl,
        storagePath: params.storagePath,
        signedUploadUrl,
        quality: params.quality,
        maxDimension: params.maxDimension,
      }),
    ),
  );
});

export const uploadOriginalRemoteImageEffect = Effect.fnUntraced(
  function* (params: {
    deps: RemoteImageStorageDeps;
    sourceUrl: string;
    storagePath: string;
    fetchFailureMessage: string;
  }): Effect.fn.Return<void, unknown> {
    const { storage, services } = params.deps;
    const asset = yield* attempt(() =>
      services.contentEnrichment.fetchRemoteImageAsset({
        sourceUrl: params.sourceUrl,
        failureMessage: params.fetchFailureMessage,
      }),
    );

    yield* Effect.uninterruptible(
      attempt(() =>
        storage.contentEnrichment.uploadImageAsset({
          storagePath: params.storagePath,
          bytes: asset.bytes,
          contentType: asset.contentType,
        }),
      ),
    );
  },
);

type UploadRemoteImageParams = {
  deps: RemoteImageStorageDeps;
  sourceUrl: string;
  storagePath: string;
  contentType: string;
  entityId: string;
  userId?: string;
  optimizeStage: string;
  fetchFailureMessage: string;
  quality?: number;
  maxDimension?: number;
  extras?: Record<string, string | number | boolean | null | undefined>;
};

export function uploadRemoteImageWithRailwayFallbackEffect(
  params: UploadRemoteImageParams,
): Effect.Effect<void, unknown> {
  return optimizeRemoteImageViaRailway({
    deps: params.deps,
    sourceUrl: params.sourceUrl,
    storagePath: params.storagePath,
    quality: params.quality ?? RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY,
    maxDimension:
      params.maxDimension ?? RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION,
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() =>
        reportAsyncEnrichmentIssue({
          backendSentry: params.deps.services.backendSentry,
          error,
          contentType: params.contentType,
          stage: params.optimizeStage,
          entityId: params.entityId,
          userId: params.userId,
          extras: {
            sourceUrl: params.sourceUrl,
            storagePath: params.storagePath,
            ...params.extras,
          },
        }),
      ).pipe(Effect.andThen(uploadOriginalRemoteImageEffect(params))),
    ),
  );
}

/** The Promise contract of the media and video workflows. */
export function uploadRemoteImageWithRailwayFallback(
  params: UploadRemoteImageParams,
): Promise<void> {
  return runBoundaryEffect(uploadRemoteImageWithRailwayFallbackEffect(params));
}
