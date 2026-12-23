import { Effect } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type { VideoPlayer } from "@/features/video/types";
import { extractYoutubeIdFromUrl } from "@app/common/features/social-media/utils/youtube-url";
import type { YoutubeInjectionPage } from "./youtube-injection-page";
import type { YouTubeInjectionCore } from "./youtube-injection-types";

export function isResolvedDuration(
  duration: number | undefined,
): duration is number {
  return duration != null && Number.isFinite(duration) && duration > 0;
}

/**
 * Finds the video player of the page and follows its time, duration and
 * speed. It owns the player, the id of its video and the pending seek.
 */
export function createYoutubeVideoSession(
  ctx: Pick<YouTubeInjectionCore, "deps" | "getState" | "setState"> & {
    page: Pick<YoutubeInjectionPage, "isYoutubePage" | "getSourceUrl">;
    playerSettings: {
      hasStoredSpeed: () => boolean;
      applyToPlayer: () => void;
      adoptPlayer: (player: VideoPlayer) => void;
      handleRateChange: (generation: number) => void;
    };
    getGeneration: () => number;
    isCurrentGeneration: (generation: number) => boolean;
    isCurrentYoutubeContent: () => boolean;
    checkMountPoints: () => void;
  },
) {
  let videoPlayer: VideoPlayer | null = null;
  let activeVideoId: string | null = null;
  let lastSeekTime: number | null = null;
  let lastSeekTimestamp = 0;
  let pendingJumpTime: number | null = null;
  let sessionRun = new AbortController();
  const playerSearch = new LatestRequest(() => sessionRun.signal);

  const hasCurrentVideoStarted = () => {
    const currentTime = videoPlayer?.getCurrentTime();
    return currentTime != null && currentTime > 0;
  };

  const syncVideoStartedState = () => {
    if (!hasCurrentVideoStarted() || ctx.getState().hasVideoStarted) {
      return;
    }

    ctx.setState({ hasVideoStarted: true });
  };

  const syncVideoDuration = (generation: number): boolean => {
    if (!ctx.isCurrentGeneration(generation) || !videoPlayer) {
      return false;
    }

    const duration = videoPlayer.getDuration();
    if (!isResolvedDuration(duration)) {
      return false;
    }

    if (ctx.getState().videoDuration !== duration) {
      ctx.setState({ videoDuration: duration });
    }

    return true;
  };

  const onVideoLoaded = (generation: number) => {
    if (!ctx.isCurrentGeneration(generation) || !videoPlayer) {
      return;
    }

    syncVideoDuration(generation);
    if (ctx.playerSettings.hasStoredSpeed()) {
      ctx.playerSettings.applyToPlayer();
    }
    syncVideoStartedState();
    ctx.checkMountPoints();
  };

  const onTimeUpdate = (generation: number) => {
    if (!ctx.isCurrentGeneration(generation) || !videoPlayer) {
      return;
    }

    const currentTime = videoPlayer.getCurrentTime();
    if (currentTime == null) return;

    syncVideoStartedState();

    if (lastSeekTime !== null) {
      const timeSinceSeek = Date.now() - lastSeekTimestamp;
      const isCloseToSeek = Math.abs(currentTime - lastSeekTime) < 2;

      if (timeSinceSeek < 2000 && !isCloseToSeek) {
        return;
      }
      lastSeekTime = null;
    }

    if (Math.abs(ctx.getState().videoTime - currentTime) >= 0.5) {
      ctx.setState({ videoTime: currentTime });
    }
  };

  const findVideoPlayerEffect = Effect.fnUntraced(function* (
    generation: number,
  ) {
    if (!ctx.isCurrentYoutubeContent()) {
      return;
    }

    const player = yield* Effect.tryPromise({
      try: () => ctx.deps.services.video.findFirstVideoPlayer(),
      catch: (error) => error,
    });
    if (!ctx.isCurrentGeneration(generation) || !player) {
      return;
    }

    const videoUrl = player.getVideoUrl();
    const videoId =
      (videoUrl ? extractYoutubeIdFromUrl(videoUrl) : undefined) ??
      (ctx.page.isYoutubePage()
        ? extractYoutubeIdFromUrl(ctx.page.getSourceUrl())
        : undefined);
    if (!videoId) {
      return;
    }

    if (player !== videoPlayer) {
      videoPlayer?.removeListeners();
      videoPlayer = player;
      activeVideoId = videoId;
      ctx.playerSettings.adoptPlayer(player);
      player.onLoadedMetadata(() => onVideoLoaded(generation));
      player.onDurationChange(() => {
        if (syncVideoDuration(generation)) {
          ctx.checkMountPoints();
        }
      });
      player.onTimeUpdate(() => onTimeUpdate(generation));
      player.onRateChange?.(() =>
        ctx.playerSettings.handleRateChange(generation),
      );
    } else {
      activeVideoId = videoId;
    }

    if (pendingJumpTime != null) {
      const jumpTime = pendingJumpTime;
      pendingJumpTime = null;
      jumpToTime(jumpTime);
    }

    if (!ctx.getState().hasVideoPlayer) {
      ctx.setState({ hasVideoPlayer: true });
    }

    onVideoLoaded(generation);
  });

  const run = (search: Effect.Effect<void, unknown>, signal: AbortSignal) => {
    void Effect.runPromise(search, { signal }).catch((error) => {
      if (!signal.aborted) throw error;
    });
  };

  /** Looks for the player one time. A reset stops the lookup. */
  const findVideoPlayer = (generation: number): void =>
    run(findVideoPlayerEffect(generation), sessionRun.signal);

  /** Looks for the player until it has a duration. A reset stops the search. */
  const startPlayerSearch = (generation: number): void => {
    const signal = playerSearch.start();
    if (!ctx.isCurrentYoutubeContent()) {
      return;
    }

    const search = Effect.gen(function* () {
      for (let i = 0; i < 20; i++) {
        if (!ctx.isCurrentGeneration(generation)) {
          return;
        }

        yield* findVideoPlayerEffect(generation);
        if (
          !ctx.isCurrentGeneration(generation) ||
          (videoPlayer != null && syncVideoDuration(generation))
        ) {
          return;
        }
        yield* Effect.sleep(400);
      }
    });
    run(search, signal);
  };

  const jumpToTime = (time: number) => {
    lastSeekTime = time;
    lastSeekTimestamp = Date.now();
    ctx.setState({
      videoTime: time,
      hasVideoStarted: time > 0 || ctx.getState().hasVideoStarted,
    });
    if (videoPlayer) {
      pendingJumpTime = null;
      videoPlayer.setCurrentTime(time, { preservePlayback: true });
      return;
    }

    pendingJumpTime = time;
    startPlayerSearch(ctx.getGeneration());
  };

  return {
    getPlayer: () => videoPlayer,
    getActiveVideoId: () => activeVideoId,
    isPlayerConnected: () =>
      videoPlayer != null && videoPlayer.isConnected?.() !== false,
    hasCurrentVideoStarted,
    findVideoPlayer,
    startPlayerSearch,
    jumpToTime,

    reset: () => {
      sessionRun.abort();
      sessionRun = new AbortController();
      videoPlayer?.removeListeners();
      videoPlayer = null;
      activeVideoId = null;
      lastSeekTime = null;
      lastSeekTimestamp = 0;
      pendingJumpTime = null;
    },
  };
}
