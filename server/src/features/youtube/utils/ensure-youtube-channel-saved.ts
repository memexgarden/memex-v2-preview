import { Effect } from "effect";
import type { YoutubeVideoInfo } from "@app/common/features/youtube/types";
import type {
  YoutubeChannelImage,
  YoutubeContentEntity,
} from "@app/common/features/page-interactions/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt } from "../../core/utils/attempt";

function pickLargestYoutubeChannelImage(
  images: YoutubeVideoInfo["channel_thumbnail"],
): YoutubeChannelImage | undefined {
  if (!Array.isArray(images) || images.length === 0) {
    return undefined;
  }

  return [...images].sort((left, right) => {
    const widthDiff = (right.width ?? 0) - (left.width ?? 0);
    if (widthDiff !== 0) {
      return widthDiff;
    }

    return (right.height ?? 0) - (left.height ?? 0);
  })[0];
}

/** Gives whether it saved a new channel. */
export function ensureYoutubeChannelSaved(params: {
  deps: FunctionHandlerDeps;
  metadata: Partial<YoutubeContentEntity>;
  videoInfo?: YoutubeVideoInfo | null;
}): Effect.Effect<boolean, unknown> {
  const { deps, metadata, videoInfo } = params;
  const channelId = metadata.channel_id?.trim();
  if (!channelId) return Effect.succeed(false);

  return Effect.gen(function* () {
    const existingChannel = yield* attempt(async () =>
      deps.storage.pageInteractions.getContentEntityByExternalId(
        channelId,
        deps.userId ?? "",
      ),
    );
    if (existingChannel?.type === "youtubeChannel") return false;

    const channelAvatar = pickLargestYoutubeChannelImage(
      videoInfo?.channel_thumbnail,
    );
    const channelTitle = metadata.channel_title?.trim();
    const saved = yield* Effect.uninterruptible(
      attempt(async () =>
        deps.sharingRuntimeWorkflow.saveContentEntity(
          {
            data: {
              type: "youtubeChannel",
              external_id: channelId,
              url: `https://www.youtube.com/channel/${channelId}`,
              ...(channelTitle ? { title: channelTitle } : {}),
              ...(channelAvatar ? { avatar: [channelAvatar] } : {}),
            },
            skipUserLibrary: true,
            skipBilling: true,
          },
          deps,
        ),
      ),
    );
    return saved.isNew;
  });
}
