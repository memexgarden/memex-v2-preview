import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendLogicProps } from "../../core/logic/types";
import type {
  RumbleChannelContentEntity,
  RumbleContentEntity,
} from "@app/common/features/page-interactions/types";
import {
  buildRumbleVideoExternalId,
  getRumbleChannelPathFromUrl,
} from "@app/common/features/social-media/utils/rumble-url";

import type { RumbleVideoData } from "../types";
import { toRumbleChannelEntity } from "~/features/core/utils/to-rumble-channel-entity";

type RumbleSaveLogicDeps = BackendLogicProps<never, "rumble">;

export class RumbleSaveLogic extends Logic<
  RumbleSaveLogicDeps,
  Record<string, never>
> {
  constructor(deps: RumbleSaveLogicDeps) {
    super({ deps, initialState: {} });
  }

  getRumbleVideoSaveData(params: {
    incoming: Partial<RumbleContentEntity>;
  }): Effect.Effect<Partial<RumbleContentEntity>, unknown> {
    const videoUrl = params.incoming.url?.trim();
    if (!videoUrl) {
      return Effect.fail(new Error("Rumble video URL is required"));
    }
    return Effect.map(this.deps.services.rumble.fetchVideo(videoUrl), (video) =>
      this.toRumbleVideo(params.incoming, video),
    );
  }

  private toRumbleVideo(
    incoming: Partial<RumbleContentEntity>,
    video: RumbleVideoData,
  ): Partial<RumbleContentEntity> {
    const hasTranscript = video.transcript.length > 0;
    return {
      ...incoming,
      type: "rumble",
      external_id: buildRumbleVideoExternalId(video.videoId),
      url: video.url,
      title: video.title,
      ...(video.description ? { description: video.description } : {}),
      ...(video.authorName ? { author_name: video.authorName } : {}),
      ...(video.authorUrl ? { author_url: video.authorUrl } : {}),
      media: [
        {
          type: "video",
          original_url: video.url,
          ...(video.durationSeconds != null
            ? { duration: video.durationSeconds }
            : {}),
          ...(video.thumbnailUrl
            ? {
                thumbnail: {
                  type: "image",
                  original_url: video.thumbnailUrl,
                },
              }
            : {}),
          ...(hasTranscript
            ? {
                transcript: {
                  [video.transcriptLanguage]: video.transcript,
                },
              }
            : {}),
          transcript_status: hasTranscript ? "available" : "unavailable",
        },
      ],
    };
  }

  getRumbleChannelSaveData(params: {
    incoming: Partial<RumbleChannelContentEntity>;
  }): Effect.Effect<Partial<RumbleChannelContentEntity>, unknown> {
    const channelUrl = params.incoming.url?.trim();
    if (!channelUrl || !getRumbleChannelPathFromUrl(channelUrl)) {
      return Effect.fail(new Error("Rumble channel URL is required"));
    }

    return Effect.map(
      this.deps.services.rumble.fetchChannel(channelUrl),
      (channel) => ({ ...params.incoming, ...toRumbleChannelEntity(channel) }),
    );
  }
}

export type RumbleSaveWorkflow = Pick<
  RumbleSaveLogic,
  "getRumbleVideoSaveData" | "getRumbleChannelSaveData"
>;
