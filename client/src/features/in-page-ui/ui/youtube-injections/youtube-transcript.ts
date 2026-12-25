import { isOnboardingYoutubeUrl } from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";
import type { YoutubeVideoCache } from "./youtube-video-cache";
import type { YouTubeInjectionCore } from "./youtube-injection-types";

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
      errorCategory: "red",
      message:
        "Could not find a YouTube video on this page. Open a video and try again.",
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
