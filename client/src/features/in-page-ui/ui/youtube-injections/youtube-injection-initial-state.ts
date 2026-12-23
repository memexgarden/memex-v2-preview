import { getCurrentViewerYoutubeInjectionIntegration } from "@/features/core/utils/youtube-injection-integration";
import { isYoutubeInjectionPage } from "../../utils/youtube-injection-surface";
import { DEFAULT_PLAYBACK_SPEED } from "./constants";
import type {
  YouTubeInjectionLogicDeps,
  YouTubeInjectionLogicProps,
  YouTubeInjectionLogicState,
} from "./youtube-injection-types";

/** The state of a new YouTube injection session. */
export function createYouTubeInjectionInitialState(
  deps: YouTubeInjectionLogicDeps,
  props: YouTubeInjectionLogicProps,
): YouTubeInjectionLogicState {
  return {
    viewerIntegration: getCurrentViewerYoutubeInjectionIntegration(),
    videoDuration: 0,
    transcript: null,
    loadTranscriptState: "pristine",
    loadTranscriptError: null,
    summarizePrompt: "Summarise this video and include timestamps",
    showSummarizeTooltip: false,
    showAINoteTooltip: false,
    showTranscript: "pristine",
    timelineSelection: [],
    videoTime: 0,
    mountPoint: null,
    mobileSpeedControlAnchor: null,
    playerButtonMountPoint: null,
    chapterButtonMountPoint: null,
    isInterfaceVisible: true,
    takeSnapshotLoadState: "pristine",
    takeSnapshotLoadError: null,
    isYoutubePage: isYoutubeInjectionPage({
      deviceInfo: deps.globalLogic.state.deviceInfo,
      viewerSourceUrl: props.viewerSourceUrl,
    }),
    hasVideoPlayer: false,
    hasVideoStarted: false,
    hasLocalSaveFeedback: false,
    searchTerm: "",
    playbackSpeed: DEFAULT_PLAYBACK_SPEED,
  };
}
