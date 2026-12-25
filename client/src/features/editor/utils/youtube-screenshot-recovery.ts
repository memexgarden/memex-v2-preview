import { Effect } from "effect";
import { extractYoutubeIdFromUrl } from "@app/common/features/social-media/utils/youtube-url";
import type { VideoPlayer } from "../../video/types";

export interface YoutubeScreenshotRecoveryStateParams {
  referenceType?: string | null;
  youtubeId?: string;
  currentPageUrl: string;
}

export interface YoutubeScreenshotRecoveryState {
  canRetryOnCurrentPage: boolean;
  shouldOfferOpenVideo: boolean;
}

export function getYoutubeScreenshotRecoveryState(
  params: YoutubeScreenshotRecoveryStateParams,
): YoutubeScreenshotRecoveryState {
  if (params.referenceType !== "youtube-screenshot" || !params.youtubeId) {
    return {
      canRetryOnCurrentPage: false,
      shouldOfferOpenVideo: false,
    };
  }

  const currentPageYoutubeId = extractYoutubeIdFromUrl(params.currentPageUrl);
  const canRetryOnCurrentPage = currentPageYoutubeId === params.youtubeId;

  return {
    canRetryOnCurrentPage,
    shouldOfferOpenVideo: !canRetryOnCurrentPage,
  };
}

export function buildYoutubeVideoUrl(params: {
  youtubeId: string;
  startTime?: number;
}): string {
  const baseUrl = `https://www.youtube.com/watch?v=${params.youtubeId}`;
  if (params.startTime == null || Number.isNaN(params.startTime)) {
    return baseUrl;
  }

  return `${baseUrl}&t=${Math.max(0, Math.floor(params.startTime))}`;
}

export function waitForVideoFrameAtTime({
  player,
  targetTime,
  timeoutMs = 4000,
  pollIntervalMs = 50,
  timeEpsilonSeconds = 0.25,
  settleDelayMs = 250,
}: {
  player: VideoPlayer;
  targetTime: number;
  timeoutMs?: number;
  pollIntervalMs?: number;
  timeEpsilonSeconds?: number;
  settleDelayMs?: number;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const currentTime = yield* Effect.try({
        try: () => player.getCurrentTime(),
        catch: (error) => error,
      });
      if (
        currentTime != null &&
        Math.abs(currentTime - targetTime) <= timeEpsilonSeconds
      ) {
        yield* Effect.sleep(settleDelayMs);
        return;
      }
      yield* Effect.sleep(pollIntervalMs);
    }
    yield* Effect.fail(new Error("Timed out waiting for video seek to settle"));
  });
}
