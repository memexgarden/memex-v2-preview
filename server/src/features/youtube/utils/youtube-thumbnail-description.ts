import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { YoutubeContentEntity } from "@app/common/features/page-interactions/types";
import {
  extractPrimaryYoutubeVideoEntry,
  updatePrimaryYoutubeVideoEntry,
} from "@app/common/features/core/utils/social-media/youtube-media";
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

export async function analyzeYoutubeThumbnail(params: {
  deps: FunctionHandlerDeps;
  entityId: string;
  youtubeId: string;
  metadata: Partial<YoutubeContentEntity>;
}): Promise<{
  media: YoutubeContentEntity["media"] | undefined;
  updated: boolean;
  error?: string;
}> {
  const thumbnail = extractPrimaryYoutubeVideoEntry(params.metadata)?.thumbnail;
  if (
    !params.deps.services.openRouter ||
    !thumbnail?.original_url?.trim() ||
    thumbnail.description?.trim().length
  ) {
    return {
      media: params.metadata.media,
      updated: false,
    };
  }

  try {
    const description =
      await params.deps.imageAnalysisWorkflow.analyzeRemoteImageForIndexing({
        sourceUrl: thumbnail.original_url,
      });
    if (!description) {
      return {
        media: params.metadata.media,
        updated: false,
      };
    }

    return {
      media: updatePrimaryYoutubeVideoEntry(
        params.metadata,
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
    };
  } catch (error) {
    reportYoutubeEnrichmentIssue({
      backendSentry: params.deps.services.backendSentry,
      error,
      stage: "analyze-thumbnail",
      entityId: params.entityId,
      youtubeId: params.youtubeId,
      userId: params.deps.userId,
    });
    return {
      media: params.metadata.media,
      updated: false,
      error: `Failed to analyze YouTube thumbnail: ${await getErrorMessage(error)}`,
    };
  }
}
