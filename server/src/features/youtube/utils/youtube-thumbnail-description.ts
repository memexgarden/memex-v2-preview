import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { YoutubeContentEntity } from "@app/common/features/page-interactions/types";
import {
  extractPrimaryYoutubeVideoEntry,
  updatePrimaryYoutubeVideoEntry,
} from "@app/common/features/core/utils/social-media/youtube-media";
import { attempt } from "../../core/utils/attempt";
import { getErrorMessage } from "../../core/utils/error-message";
import { reportYoutubeEnrichmentIssue } from "./enrichment-error-reporting";

export function hasMissingYoutubeThumbnailDescription(
  metadata: Partial<YoutubeContentEntity>,
): boolean {
  const thumbnail = extractPrimaryYoutubeVideoEntry(metadata)?.thumbnail;
  return Boolean(
    thumbnail?.original_url?.trim() &&
    thumbnail.asset_id?.trim() &&
    !thumbnail.description?.trim().length,
  );
}

export function analyzeYoutubeThumbnail(params: {
  deps: FunctionHandlerDeps;
  entityId: string;
  youtubeId: string;
  metadata: Partial<YoutubeContentEntity>;
}): Effect.Effect<{
  media: YoutubeContentEntity["media"] | undefined;
  updated: boolean;
  error?: string;
}> {
  const { deps, metadata } = params;
  const unchanged = { media: metadata.media, updated: false };
  return Effect.suspend(() => {
    const thumbnail = extractPrimaryYoutubeVideoEntry(metadata)?.thumbnail;
    const sourceUrl = thumbnail?.original_url;
    if (
      !deps.services.openRouter ||
      !sourceUrl?.trim() ||
      thumbnail?.description?.trim().length
    ) {
      return Effect.succeed(unchanged);
    }

    return attempt(async (signal) =>
      deps.imageAnalysisWorkflow.analyzeRemoteImageForIndexing(
        { sourceUrl },
        { signal },
      ),
    ).pipe(
      Effect.map((description) =>
        description
          ? {
              media: updatePrimaryYoutubeVideoEntry(
                metadata,
                (currentVideo) => ({
                  type: "video",
                  ...currentVideo,
                  thumbnail: {
                    type: "image",
                    ...currentVideo?.thumbnail,
                    description,
                  },
                }),
              ),
              updated: true,
            }
          : unchanged,
      ),
      Effect.catch((error) =>
        Effect.promise(async () => {
          reportYoutubeEnrichmentIssue({
            backendSentry: deps.services.backendSentry,
            error,
            stage: "analyze-thumbnail",
            entityId: params.entityId,
            youtubeId: params.youtubeId,
            userId: deps.userId,
          });
          return {
            ...unchanged,
            error: `Failed to analyze YouTube thumbnail: ${await getErrorMessage(error)}`,
          };
        }),
      ),
    );
  });
}
