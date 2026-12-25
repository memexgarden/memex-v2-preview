import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { VideoMediaEntry } from "@app/common/features/page-interactions/types";
import { getTwitterBroadcastId } from "@app/common/features/core/utils/social-media/twitter-broadcasts";
import type { BackendLogicProps } from "../../core/handlers/types";
import { attemptSync } from "../../core/utils/attempt";
import type { TwitterBroadcast } from "../types";
import { hasTwitterVideoTranscript } from "../utils/has-twitter-video-transcript";

type TwitterBroadcastLogicProps = BackendLogicProps<never, "twitter">;

/** The video with the audio of its finished broadcast. */
function toReplay(
  video: VideoMediaEntry,
  broadcastId: string,
  broadcast: TwitterBroadcast,
): VideoMediaEntry {
  if (!["ended", "timed_out"].includes(broadcast.state.toLowerCase())) {
    throw new Error(
      `X broadcast ${broadcastId} has not finished. Retry when its replay is available.`,
    );
  }
  if (!broadcast.availableForReplay) {
    throw new Error(`X broadcast ${broadcastId} has no replay available`);
  }
  const playbackUrl = new URL(broadcast.playbackUrl);
  if (
    playbackUrl.protocol !== "https:" ||
    !playbackUrl.pathname.endsWith(".m3u8") ||
    playbackUrl.pathname.includes("/geoblocked/")
  ) {
    throw new Error(
      `X broadcast ${broadcastId} did not provide an accessible HLS replay`,
    );
  }
  return {
    ...video,
    audio_url: broadcast.playbackUrl,
    ...(broadcast.duration != null ? { duration: broadcast.duration } : {}),
  };
}

export class TwitterBroadcastLogic extends Logic<
  TwitterBroadcastLogicProps,
  Record<string, never>
> {
  constructor(deps: TwitterBroadcastLogicProps) {
    super({ deps, initialState: {} });
  }

  resolveReplay(
    video: VideoMediaEntry,
  ): Effect.Effect<VideoMediaEntry, unknown> {
    const broadcastId = getTwitterBroadcastId(video.original_url);
    if (!broadcastId || hasTwitterVideoTranscript(video)) {
      return Effect.succeed(video);
    }
    return this.deps.services.twitter
      .fetchBroadcast(broadcastId)
      .pipe(
        Effect.flatMap((broadcast) =>
          attemptSync(() => toReplay(video, broadcastId, broadcast)),
        ),
      );
  }
}
