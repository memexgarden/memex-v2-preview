import type { TaskState } from "@app/common/features/core/logic/logic";
import type { ExtUIContextType } from "@/ui-scripts/types";
import type { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-logic";
import type { getCurrentViewerYoutubeInjectionIntegration } from "@/features/content-viewer";

export interface DisplayTranscriptSegment {
  offset: string;
  text: string;
  duration: number;
}

export interface YouTubeInjectionLogicState {
  viewerIntegration: ReturnType<
    typeof getCurrentViewerYoutubeInjectionIntegration
  >;
  videoDuration: number;
  transcript: DisplayTranscriptSegment[] | null;
  loadTranscriptState: TaskState;
  loadTranscriptError: string | null;
  summarizePrompt: string;
  showSummarizeTooltip: boolean;
  showAINoteTooltip: boolean;
  showTranscript: TaskState;
  timelineSelection: number[];
  videoTime: number;
  mountPoint: HTMLElement | null;
  mobileSpeedControlAnchor: HTMLElement | null;
  playerButtonMountPoint: HTMLElement | null;
  chapterButtonMountPoint: HTMLElement | null;
  isInterfaceVisible: boolean;
  takeSnapshotLoadState: TaskState;
  takeSnapshotLoadError: string | null;
  isYoutubePage: boolean;
  hasVideoPlayer: boolean;
  hasVideoStarted: boolean;
  hasLocalSaveFeedback: boolean;
  searchTerm: string;
  playbackSpeed: number;
}

export interface YouTubeInjectionLogicDependencies extends ExtUIContextType<ContentScriptGlobalUILogic> {
  viewerActionBarMountPoint?: HTMLElement | null;
  viewerSourceUrl?: string;
}

export type YouTubeInjectionLogicDeps = Pick<
  YouTubeInjectionLogicDependencies,
  "services" | "globalLogic" | "bgModules" | "storage"
>;
export type YouTubeInjectionLogicProps = Omit<
  YouTubeInjectionLogicDependencies,
  keyof YouTubeInjectionLogicDeps | "globalState"
>;
