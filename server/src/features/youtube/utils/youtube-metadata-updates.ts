import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type {
  YoutubeContentEntity,
  YoutubeVideoContentType,
  YoutubeVideoLikeContentEntity,
} from "@app/common/features/page-interactions/types";
import {
  extractPrimaryYoutubeVideoEntry,
  updatePrimaryYoutubeVideoEntry,
} from "@app/common/features/core/utils/social-media/youtube-media";

export const ENRICHMENT_DONE_STATUS = "enrichment-done";

export async function updateYoutubeEntityMetadata(params: {
  deps: FunctionHandlerDeps;
  entityId: string;
  youtubeId: string;
  contentType?: YoutubeVideoContentType;
  baseMetadata: Partial<YoutubeVideoLikeContentEntity>;
  updates: Partial<YoutubeVideoLikeContentEntity>;
  markDone?: boolean;
}): Promise<void> {
  const metadataPatch: Partial<YoutubeVideoLikeContentEntity> = {
    ...params.updates,
  };

  if (Object.keys(metadataPatch).length === 0 && params.markDone === false) {
    return;
  }

  try {
    if (Object.keys(metadataPatch).length > 0) {
      await params.deps.storage.pageInteractions.patchContentEntityMetadata({
        contentEntityId: params.entityId,
        patch: metadataPatch as Record<string, unknown>,
      });
    }
    if (params.markDone !== false) {
      await params.deps.storage.pageInteractions.setContentEntityMetadataStatus(
        {
          contentEntityId: params.entityId,
          status: ENRICHMENT_DONE_STATUS,
        },
      );
    }
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !error.message.includes(
        `Content entity not found for id ${params.entityId}`,
      )
    ) {
      throw error;
    }

    const baseMetadata = { ...params.baseMetadata };
    delete (baseMetadata as Record<string, unknown>).status;
    const restoredMetadata = {
      ...baseMetadata,
      ...params.updates,
    };

    await params.deps.storage.youtube.upsertVideoContentEntity({
      id: params.entityId,
      type: params.contentType ?? "youtube",
      externalId: params.youtubeId,
      metadata: restoredMetadata as Record<string, unknown>,
      ...(params.markDone !== false
        ? { lifecycleStatus: ENRICHMENT_DONE_STATUS }
        : {}),
    });
  }
}

export async function persistYoutubeMetadataUpdates(params: {
  deps: FunctionHandlerDeps;
  entityId: string;
  youtubeId: string;
  contentType?: YoutubeVideoContentType;
  baseMetadata: Partial<YoutubeVideoLikeContentEntity>;
  pendingUpdates: Partial<YoutubeVideoLikeContentEntity>;
  markDone?: boolean;
}): Promise<boolean> {
  if (Object.keys(params.pendingUpdates).length === 0) {
    return false;
  }

  await updateYoutubeEntityMetadata({
    deps: params.deps,
    entityId: params.entityId,
    youtubeId: params.youtubeId,
    contentType: params.contentType,
    baseMetadata: params.baseMetadata,
    updates: params.pendingUpdates,
    markDone: params.markDone,
  });

  return true;
}

export function mergeYoutubeCompletionMetadata(params: {
  baseMetadata: Partial<YoutubeContentEntity>;
  overlayMetadata: Partial<YoutubeContentEntity>;
}): Partial<YoutubeContentEntity> {
  const mergedMetadata: Partial<YoutubeContentEntity> = {
    ...params.baseMetadata,
    ...params.overlayMetadata,
  };
  const baseVideo = extractPrimaryYoutubeVideoEntry(params.baseMetadata);
  const overlayVideo = extractPrimaryYoutubeVideoEntry(params.overlayMetadata);

  if (!baseVideo && !overlayVideo) {
    return mergedMetadata;
  }

  return {
    ...mergedMetadata,
    media: updatePrimaryYoutubeVideoEntry(
      {
        ...params.baseMetadata,
        media: params.baseMetadata.media ?? params.overlayMetadata.media,
      },
      (currentVideo) => ({
        type: "video",
        ...currentVideo,
        ...overlayVideo,
        thumbnail:
          currentVideo?.thumbnail != null || overlayVideo?.thumbnail != null
            ? {
                type: "image",
                ...(currentVideo?.thumbnail ?? {}),
                ...(overlayVideo?.thumbnail ?? {}),
              }
            : undefined,
        transcript:
          currentVideo?.transcript || overlayVideo?.transcript
            ? {
                ...(currentVideo?.transcript ?? {}),
                ...(overlayVideo?.transcript ?? {}),
              }
            : undefined,
        summary: currentVideo?.summary ?? overlayVideo?.summary,
        summary_data: currentVideo?.summary_data ?? overlayVideo?.summary_data,
      }),
    ),
  };
}
