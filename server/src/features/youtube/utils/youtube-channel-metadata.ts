import { Effect } from "effect";
import type {
  YoutubeContentEntity,
  YoutubeVideoLikeContentEntity,
} from "@app/common/features/page-interactions/types";
import type { YoutubeVideoInfo } from "@app/common/features/youtube/types";
import { readEffect } from "../../core/utils/read-effect";
import { reportYoutubeEnrichmentIssue } from "./enrichment-error-reporting";
import {
  getYoutubeChannelAvatarAssetPath,
  normalizeNonEmptyString,
} from "./get-transcript-data";
import type { YoutubeTranscriptDataDeps } from "../types";

type YoutubeChannelMetadataDeps = {
  services: Pick<
    YoutubeTranscriptDataDeps["services"],
    | "backendSentry"
    | "logger"
    | "youtube"
    | "youtubeChannels"
    | "youtubeTranscripts"
  >;
  storage: Pick<YoutubeTranscriptDataDeps["storage"], "youtube">;
};

function uploadYoutubeChannelAvatar(
  deps: YoutubeChannelMetadataDeps,
  params: {
    channelId: string;
    avatarUrl: string;
  },
): Effect.Effect<string | undefined> {
  return Effect.gen(function* () {
    const avatar = yield* readEffect(async (signal) =>
      deps.services.youtube.fetchChannelAvatar(params.avatarUrl, signal),
    ).pipe(Effect.timeout("10 seconds"));
    return yield* Effect.uninterruptible(
      Effect.tryPromise({
        try: async () => {
          const assetPath = getYoutubeChannelAvatarAssetPath(params.channelId);
          await deps.storage.youtube.uploadImageAsset({
            assetPath,
            bytes: avatar.bytes,
            contentType: avatar.contentType,
          });
          return assetPath;
        },
        catch: (error) => error,
      }),
    );
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        deps.services.logger.error("Failed to upload YouTube channel avatar", {
          error,
        });
        return undefined;
      }),
    ),
  );
}

export function resolveYoutubeChannelMetadata(
  deps: YoutubeChannelMetadataDeps,
  params: {
    userId: string | null;
    youtubeId: string;
    currentEntity: Partial<YoutubeVideoLikeContentEntity>;
    initialVideoInfo?: YoutubeVideoInfo | null;
    initialChannelInfo?: {
      id?: string;
      title?: string;
      avatarUrl?: string;
    } | null;
    persistAvatar?: boolean;
  },
): Effect.Effect<Partial<YoutubeContentEntity>, unknown> {
  return Effect.gen(function* () {
    let channelId = normalizeNonEmptyString(params.currentEntity.channel_id);
    let channelTitle = normalizeNonEmptyString(
      params.currentEntity.channel_title,
    );
    let channelAvatarPath = normalizeNonEmptyString(
      params.currentEntity.channel_avatar_path,
    );
    let videoInfo = params.initialVideoInfo ?? null;
    const initialChannelInfo = params.initialChannelInfo ?? null;

    if (!channelId || !channelTitle) {
      if (!videoInfo) {
        videoInfo = yield* readEffect(() =>
          deps.services.youtubeTranscripts.fetchVideoInfo(params.youtubeId),
        ).pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              deps.services.logger.error(
                "Failed to fetch YouTube video metadata for channel enrichment",
                { error },
              );
              reportYoutubeEnrichmentIssue({
                backendSentry: deps.services.backendSentry,
                error,
                stage: "fetch-video-info",
                youtubeId: params.youtubeId,
                userId: params.userId,
              });
              return null;
            }),
          ),
        );
      }

      channelId ??= normalizeNonEmptyString(videoInfo?.channel_id);
      channelTitle ??= normalizeNonEmptyString(videoInfo?.channel_title);
    }

    if (channelId && (!channelAvatarPath || !channelTitle)) {
      const requestedChannelId = channelId;
      yield* Effect.gen(function* () {
        const channelInfo =
          initialChannelInfo ??
          (yield* readEffect(() =>
            deps.services.youtubeChannels.fetchChannelInfo(requestedChannelId),
          ));

        channelTitle ??= normalizeNonEmptyString(channelInfo.title);

        const { avatarUrl } = channelInfo;
        if (params.persistAvatar !== false && !channelAvatarPath && avatarUrl) {
          channelAvatarPath = yield* uploadYoutubeChannelAvatar(deps, {
            channelId: requestedChannelId,
            avatarUrl,
          });
        }
      }).pipe(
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
              youtubeId: params.youtubeId,
              userId: params.userId,
              extras: { channelId: requestedChannelId },
            });
          }),
        ),
      );
    }

    const updates: Partial<YoutubeContentEntity> = {};

    if (channelId && channelId !== params.currentEntity.channel_id) {
      updates.channel_id = channelId;
    }
    if (channelTitle && channelTitle !== params.currentEntity.channel_title) {
      updates.channel_title = channelTitle;
    }
    if (
      channelAvatarPath &&
      channelAvatarPath !== params.currentEntity.channel_avatar_path
    ) {
      updates.channel_avatar_path = channelAvatarPath;
    }

    return updates;
  });
}
