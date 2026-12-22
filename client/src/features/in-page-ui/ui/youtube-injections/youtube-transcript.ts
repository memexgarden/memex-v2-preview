import { isOnboardingYoutubeUrl } from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";
import { formatSecondsToHHMMSS } from "@app/common/features/core/utils/format-time";
import { clusterTranscript } from "@app/common/features/core/utils/social-media/cluster-transcript";
import type { YoutubeVideoCache } from "./youtube-video-cache";
import type {
  DisplayTranscriptSegment,
  YouTubeInjectionCore,
} from "./youtube-injection-types";

type TranscriptContext = Pick<
  YouTubeInjectionCore,
  "deps" | "getState" | "setState" | "getSignal" | "executeTask"
> & {
  videoCache: Pick<YoutubeVideoCache, "getVideoMetadata">;
};

/** Loads the transcript of the current video into the state. */
export async function fetchYoutubeTranscript(ctx: TranscriptContext) {
  const videoId = ctx.videoCache.getVideoMetadata()?.videoId;
  if (!videoId) return;

  const signal = ctx.getSignal();
  let taskFailure: { error: unknown } | undefined;
  await ctx.executeTask("loadTranscript", async () => {
    try {
      const result =
        await ctx.deps.bgModules.youtubeTranscripts.fetchTranscript(
          videoId,
          "en", // Default to English for now
        );
      if (signal.aborted) {
        return;
      }
      const transcript = result?.transcript;
      if (transcript) {
        const clustered = clusterTranscript({
          transcript,
          minDuration: 25,
          maxDuration: 40,
        });

        const grouped: DisplayTranscriptSegment[] = clustered.map((seg) => ({
          offset: formatSecondsToHHMMSS(seg.offset),
          duration: seg.duration,
          text: seg.text,
        }));

        ctx.setState({
          transcript: grouped,
          showTranscript: "success",
          loadTranscriptState: "success",
        });
      } else {
        ctx.setState({
          showTranscript: "error",
          loadTranscriptState: "success",
        });
      }
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      taskFailure = { error };
      throw error;
    }
  });
  if (taskFailure) throw taskFailure.error;
}

/** Shows the transcript, and loads it the first time. */
export async function toggleYoutubeTranscript(ctx: TranscriptContext) {
  const state = ctx.getState();
  if (
    state.showTranscript === "pristine" &&
    state.loadTranscriptState !== "running"
  ) {
    ctx.setState({ showTranscript: "running" });
    await fetchYoutubeTranscript(ctx);
  } else if (state.showTranscript !== "pristine") {
    ctx.setState({
      showTranscript: "pristine",
    });
  }
}

/** Opens the transcript of the current video in the sidebar. */
export function openYoutubeTranscriptInSidebar(
  ctx: Pick<YouTubeInjectionCore, "getInputs"> & {
    videoCache: Pick<YoutubeVideoCache, "getVideoMetadata">;
  },
) {
  const { events } = ctx.getInputs();
  const videoMetadata = ctx.videoCache.getVideoMetadata();
  const videoId = videoMetadata?.videoId;

  if (!videoId) {
    events.emitDetached({
      type: "showError",
      errorCategory: "yellow",
      message: "No YouTube video found for transcript",
    });
    return;
  }

  events.emitDetached({
    type: "sidebarOpen",
    route: "transcript",
    mode: "sidebar",
    forceOpen: true,
    readerContent: {
      type: "youtube-transcript",
      videoId,
      sourceUrl: videoMetadata.videoUrl,
      title: videoMetadata.videoTitle,
    },
  });
  if (isOnboardingYoutubeUrl(videoMetadata.videoUrl)) {
    events.emitDetached({
      type: "onboarding_completeSubsteps",
      substepIds: ["show-transcript-youtube"],
    });
  }
}
