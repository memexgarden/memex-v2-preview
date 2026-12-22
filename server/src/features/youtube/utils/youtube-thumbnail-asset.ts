import type { YoutubeTranscriptDataDeps } from "./youtube-transcript-data-helpers";
import { reportYoutubeEnrichmentIssue } from "./enrichment-error-reporting";
import {
  getPreferredString,
  getYoutubeThumbnailAssetId,
  getYoutubeThumbnailAssetPath,
} from "./get-transcript-data";

export type YoutubeThumbnailAssetDeps = Pick<
  YoutubeTranscriptDataDeps,
  "db" | "services" | "storage" | "uploadRemoteImageWithRailwayFallback"
>;

async function hasStoredYoutubeThumbnailAsset(
  deps: Pick<YoutubeThumbnailAssetDeps, "storage">,
  params: {
    assetId: string;
  },
): Promise<boolean> {
  return deps.storage.youtube.hasImageAsset(
    getYoutubeThumbnailAssetPath(params.assetId),
  );
}

async function uploadYoutubeThumbnailAsset(
  deps: YoutubeThumbnailAssetDeps,
  params: {
    userId: string | null;
    assetId: string;
    thumbnailUrl: string;
  },
): Promise<void> {
  await deps.uploadRemoteImageWithRailwayFallback({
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
  });
}

export async function ensureYoutubeThumbnailAsset(
  deps: YoutubeThumbnailAssetDeps,
  params: {
    userId: string | null;
    youtubeId: string;
    assetId: string;
    thumbnailUrl?: string;
  },
): Promise<string | undefined> {
  const thumbnailUrl = getPreferredString(params.thumbnailUrl);
  if (!thumbnailUrl) {
    return undefined;
  }

  const assetId = getYoutubeThumbnailAssetId(params.assetId);
  if (!assetId) {
    return undefined;
  }

  try {
    const alreadyStored = await hasStoredYoutubeThumbnailAsset(deps, {
      assetId,
    });

    if (!alreadyStored) {
      await uploadYoutubeThumbnailAsset(deps, {
        userId: params.userId,
        assetId,
        thumbnailUrl,
      });
    }

    return assetId;
  } catch (error) {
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
  }
}
