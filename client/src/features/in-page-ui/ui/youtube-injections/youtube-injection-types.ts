import type { Effect } from "effect";
import type {
  LogicInputs,
  TaskName,
  TaskState,
} from "@app/common/features/core/logic/logic";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { ContentScriptGlobalUILogic } from "@/features/global-ui-state/types";
import type { getCurrentViewerYoutubeInjectionIntegration } from "@/features/core/utils/youtube-injection-integration";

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

interface YouTubeInjectionLogicDependencies extends ExtUIContextType<ContentScriptGlobalUILogic> {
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

/** The deps that the YouTubeInjectionLogic receives. */
export type YouTubeInjectionDeps = YouTubeInjectionLogicDeps & {
  initialInputs: YouTubeInjectionLogicProps;
};

/**
 * The parts of the YouTubeInjectionLogic that its modules use. The Logic owns
 * the state, the signal and the inputs; each module picks only the parts it
 * calls.
 */
export interface YouTubeInjectionCore {
  readonly deps: YouTubeInjectionDeps;
  getState(): Readonly<YouTubeInjectionLogicState>;
  setState(updates: Partial<YouTubeInjectionLogicState>): void;
  /** The signal of the current run. A restart replaces it. */
  getSignal(): AbortSignal;
  getInputs(): LogicInputs<YouTubeInjectionDeps>;
  executeTask<E>(
    name: TaskName<YouTubeInjectionLogicState>,
    task: () => Promise<void> | Effect.Effect<void, E>,
  ): Promise<void>;
}
