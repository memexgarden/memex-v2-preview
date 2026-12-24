import { Effect } from "effect";
import { readEffect } from "../../core/utils/read-effect";
import { reportYoutubeEnrichmentIssue } from "./enrichment-error-reporting";
import {
  getPreferredString,
  getYoutubeThumbnailAssetId,
  getYoutubeThumbnailAssetPath,
} from "./get-transcript-data";
import type { YoutubeTranscriptDataDeps } from "../types";

export type YoutubeThumbnailAssetDeps = Pick<
  YoutubeTranscriptDataDeps,
  "db" | "services" | "storage" | "uploadRemoteImageWithRailwayFallback"
>;

function uploadYoutubeThumbnailAsset(
  deps: YoutubeThumbnailAssetDeps,
  params: {
    userId: string | null;
    assetId: string;
    thumbnailUrl: string;
  },
): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(
    Effect.tryPromise({
      try: async () =>
        deps.uploadRemoteImageWithRailwayFallback({
          deps: deps,
          sourceUrl: params.thumbnailUrl,
          storagePath: `images/${getYoutubeThumbnailAssetPath(params.assetId)}`,
          contentType: "youtube",
          entityId: params.assetId,
          userId: params.userId ?? undefined,
          optimizeStage: "optimize-youtube-thumbnail",
          fetchFailureMessage: "Failed to fetch YouTube thumbnail",
          extras: {
            assetId: params.assetId,
          },
        }),
      catch: (error) => error,
    }),
  );
}

export function ensureYoutubeThumbnailAsset(
  deps: YoutubeThumbnailAssetDeps,
  params: {
    userId: string | null;
    youtubeId: string;
    assetId: string;
    thumbnailUrl?: string;
  },
): Effect.Effect<string | undefined> {
  const thumbnailUrl = getPreferredString(params.thumbnailUrl);
  const assetId = getYoutubeThumbnailAssetId(params.assetId);
  if (!thumbnailUrl || !assetId) {
    return Effect.succeed(undefined);
  }

  return Effect.gen(function* () {
    const alreadyStored = yield* readEffect(async () =>
      deps.storage.youtube.hasImageAsset(getYoutubeThumbnailAssetPath(assetId)),
    );
    if (!alreadyStored) {
      yield* uploadYoutubeThumbnailAsset(deps, {
        userId: params.userId,
        assetId,
        thumbnailUrl,
      });
    }
    return assetId;
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        deps.services.logger.error("Failed to upload YouTube thumbnail asset", {
          error,
        });
        reportYoutubeEnrichmentIssue({
          backendSentry: deps.services.backendSentry,
          error,
          stage: "upload-thumbnail",
          youtubeId: params.youtubeId,
          userId: params.userId,
          extras: {
            assetId,
          },
        });
        return undefined;
      }),
    ),
  );
}
