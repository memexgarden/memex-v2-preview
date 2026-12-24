import { Effect } from "effect";
import type {
  YoutubeContentEntity,
  YoutubeVideoLikeContentEntity,
} from "@app/common/features/page-interactions/types";
import type { YoutubeVideoInfo } from "@app/common/features/youtube/types";
import { extractPrimaryYoutubeVideoEntry } from "@app/common/features/core/utils/social-media/youtube-media";
import { readEffect } from "../../core/utils/read-effect";
import { reportYoutubeEnrichmentIssue } from "./enrichment-error-reporting";
import {
  buildYoutubeMediaEntries,
  getPreferredMediaEntries,
  getPreferredNumber,
  getPreferredString,
  getYoutubeThumbnailAssetId,
  hasCoreYoutubeMetadataForEnrichment,
  normalizeNonEmptyString,
  normalizePublishedAt,
  pickLargestYoutubeVideoImage,
  type YoutubeChannelInfoResult,
} from "./get-transcript-data";
import { resolveYoutubeChannelMetadata } from "./youtube-channel-metadata";
import {
  ensureYoutubeThumbnailAsset,
  type YoutubeThumbnailAssetDeps,
} from "./youtube-thumbnail-asset";
import type { YoutubeVideoMetadataOptions } from "../types";

export function readYoutubeVideoMetadata(
  deps: YoutubeThumbnailAssetDeps,
  {
    userId,
    youtubeId,
    currentEntity,
    options,
  }: {
    userId: string | null;
    youtubeId: string;
    currentEntity: Partial<YoutubeVideoLikeContentEntity>;
    options: YoutubeVideoMetadataOptions;
  },
): Effect.Effect<Partial<YoutubeContentEntity>, unknown> {
  return Effect.gen(function* () {
    const existingChannelId = normalizeNonEmptyString(currentEntity.channel_id);
    const existingChannelTitle = normalizeNonEmptyString(
      currentEntity.channel_title,
    );
    const existingChannelAvatarPath = normalizeNonEmptyString(
      currentEntity.channel_avatar_path,
    );

    const readVideoInfo: Effect.Effect<YoutubeVideoInfo | null, unknown> =
      options.initialVideoInfo !== undefined
        ? Effect.succeed(options.initialVideoInfo)
        : hasCoreYoutubeMetadataForEnrichment(currentEntity)
          ? Effect.succeed(null)
          : readEffect(() =>
              deps.services.youtubeTranscripts.fetchVideoInfo(youtubeId),
            ).pipe(
              Effect.tapError((error) =>
                Effect.sync(() => {
                  deps.services.logger.error(
                    "Failed to fetch YouTube video metadata for save hydration",
                    { error },
                  );
                  reportYoutubeEnrichmentIssue({
                    backendSentry: deps.services.backendSentry,
                    error,
                    stage: "fetch-video-info",
                    youtubeId,
                    userId,
                  });
                }),
              ),
            );
    const readChannelInfo = (
      channelId: string,
    ): Effect.Effect<YoutubeChannelInfoResult | null> =>
      readEffect(() =>
        deps.services.youtubeChannels.fetchChannelInfo(channelId),
      ).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            deps.services.logger.error(
              "Failed to fetch YouTube channel metadata",
              { error },
            );
            reportYoutubeEnrichmentIssue({
              backendSentry: deps.services.backendSentry,
              error,
              stage: "fetch-channel-info",
              youtubeId,
              userId,
              extras: { channelId },
            });
            return null;
          }),
        ),
      );
    const readChannelInfoOfVideo = (
      videoInfo: YoutubeVideoInfo | null,
    ): Effect.Effect<YoutubeChannelInfoResult | null> => {
      const derivedChannelId = normalizeNonEmptyString(videoInfo?.channel_id);
      if (!derivedChannelId) {
        return Effect.succeed(null);
      }
      if (
        derivedChannelId === existingChannelId &&
        existingChannelAvatarPath &&
        existingChannelTitle
      ) {
        return Effect.succeed(null);
      }

      const videoChannelThumbnail = pickLargestYoutubeVideoImage(
        videoInfo?.channel_thumbnail,
      );
      if (videoChannelThumbnail?.url?.trim()) {
        return Effect.succeed({
          id: derivedChannelId,
          title: videoInfo?.channel_title,
          avatarUrl: videoChannelThumbnail.url.trim(),
        });
      }
      return readChannelInfo(derivedChannelId);
    };

    // A known channel does not wait for the video that names it.
    const [videoInfo, channelInfo] =
      existingChannelId && (!existingChannelAvatarPath || !existingChannelTitle)
        ? yield* Effect.all(
            [readVideoInfo, readChannelInfo(existingChannelId)],
            {
              concurrency: "unbounded",
            },
          )
        : yield* readVideoInfo.pipe(
            Effect.flatMap((info) =>
              Effect.map(
                readChannelInfoOfVideo(info),
                (channel) => [info, channel] as const,
              ),
            ),
          );

    const metadata: Partial<YoutubeContentEntity> = {};

    if (videoInfo) {
      const existingThumbnailAssetId = normalizeNonEmptyString(
        extractPrimaryYoutubeVideoEntry(currentEntity)?.thumbnail?.asset_id,
      );
      const thumbnailContentEntityId = getYoutubeThumbnailAssetId(
        currentEntity.id,
      );
      const uploadedThumbnailAssetId =
        options.persistAssets === false
          ? undefined
          : yield* Effect.uninterruptible(
              Effect.tryPromise({
                try: () =>
                  ensureYoutubeThumbnailAsset(deps, {
                    userId,
                    youtubeId,
                    assetId:
                      thumbnailContentEntityId ??
                      existingThumbnailAssetId ??
                      "",
                    thumbnailUrl: videoInfo.thumbnail_url,
                  }),
                catch: (error) => error,
              }),
            );
      const thumbnailAssetId =
        uploadedThumbnailAssetId ?? existingThumbnailAssetId;

      metadata.title = videoInfo.title;
      metadata.description = videoInfo.description;
      metadata.published_at = normalizePublishedAt(videoInfo.publish_date);
      metadata.channel_id = normalizeNonEmptyString(videoInfo.channel_id);
      metadata.channel_title = normalizeNonEmptyString(videoInfo.channel_title);
      metadata.media = buildYoutubeMediaEntries(videoInfo, {
        thumbnailAssetId,
        existingEntity: currentEntity,
      });
    }

    const channelMetadata = yield* resolveYoutubeChannelMetadata(deps, {
      userId,
      youtubeId,
      currentEntity: {
        ...currentEntity,
        ...metadata,
      },
      initialVideoInfo: videoInfo,
      initialChannelInfo: channelInfo,
      persistAvatar: options.persistAssets !== false,
    });

    const canonicalChannelId = getPreferredString(
      channelMetadata.channel_id,
      metadata.channel_id,
      currentEntity.channel_id,
    );
    const canonicalChannelTitle = getPreferredString(
      channelMetadata.channel_title,
      metadata.channel_title,
      currentEntity.channel_title,
    );
    const canReuseCurrentAvatar =
      canonicalChannelId != null && canonicalChannelId === existingChannelId;

    return {
      title: getPreferredString(metadata.title, currentEntity.title),
      description:
        typeof metadata.description === "string"
          ? metadata.description
          : currentEntity.description,
      published_at: getPreferredNumber(
        metadata.published_at,
        currentEntity.published_at,
      ),
      media: getPreferredMediaEntries(metadata.media, currentEntity.media),
      channel_id: canonicalChannelId,
      channel_title: canonicalChannelTitle,
      channel_avatar_path: getPreferredString(
        channelMetadata.channel_avatar_path,
        canReuseCurrentAvatar ? existingChannelAvatarPath : undefined,
      ),
    };
  });
}

export async function readYoutubeCoreMetadataForSave(
  deps: YoutubeThumbnailAssetDeps,
  params: {
    userId: string | null;
    youtubeId: string;
    contentEntityId: string;
    currentEntity?: Partial<YoutubeVideoLikeContentEntity>;
  },
): Promise<Partial<YoutubeContentEntity>> {
  const videoInfo = await deps.services.youtubeTranscripts.fetchVideoInfo(
    params.youtubeId,
  );
  const title =
    normalizeNonEmptyString(videoInfo.title) ??
    normalizeNonEmptyString(params.currentEntity?.title);

  if (!title) {
    throw new Error(
      `YouTube video metadata missing a title for video ${params.youtubeId}`,
    );
  }

  const thumbnailContentEntityId = getYoutubeThumbnailAssetId(
    params.contentEntityId,
  );
  const existingThumbnailAssetId = normalizeNonEmptyString(
    extractPrimaryYoutubeVideoEntry(params.currentEntity)?.thumbnail?.asset_id,
  );
  const uploadedThumbnailAssetId = thumbnailContentEntityId
    ? await ensureYoutubeThumbnailAsset(deps, {
        userId: params.userId,
        youtubeId: params.youtubeId,
        assetId: thumbnailContentEntityId,
        thumbnailUrl: videoInfo.thumbnail_url,
      })
    : undefined;
  const thumbnailAssetId = uploadedThumbnailAssetId ?? existingThumbnailAssetId;
  const metadata: Partial<YoutubeContentEntity> = {
    title,
    description:
      videoInfo.description ?? params.currentEntity?.description ?? "",
    published_at: normalizePublishedAt(videoInfo.publish_date),
    channel_id: normalizeNonEmptyString(videoInfo.channel_id),
    channel_title: normalizeNonEmptyString(videoInfo.channel_title),
    media: buildYoutubeMediaEntries(videoInfo, {
      thumbnailAssetId,
      existingEntity: params.currentEntity,
    }),
  };
  return metadata;
}
