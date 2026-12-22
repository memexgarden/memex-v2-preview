import { toastManager } from "@/features/core/ui/coss/toast";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { LatestRequest } from "@app/common/features/cancellation/latest-request";
import {
  formatSecondsToHHMMSS,
  parseTimestamp,
} from "@app/common/utils/format-time";
import {
  clusterTranscript,
  getTranscriptClusterDurationBounds,
} from "@app/common/features/youtube/utils/cluster-transcript";
import type { TranscriptSegment } from "@app/common/features/transcript-display/types";
import type { BackgroundModuleRemoteInterfaces } from "@/background-worker/types";
import type { FrontendLogicProps } from "@/features/core/logic/types";
import type { ExtUIContextType, ExtUIEvent } from "@/ui-scripts/types";
import {
  resolveCurrentContentEntity,
  type CachedContentEntity,
} from "@/ui-scripts/content-entity-cache";
import type { ReaderSidebarContent } from "../types";
import { resolveReaderContent } from "./reader-content";
import type { FetchTranscriptResult } from "@/features/youtube/logic/types";
import { extractPrimaryYoutubeVideoEntry } from "@app/common/features/youtube/utils/media";
import { getReaderContentKey } from "../utils/reader-content-key";
import { formatTranscriptForCopy } from "../utils/transcript-copy-format";
import { buildTranscriptSegmentSelectors } from "../utils/transcript-segment-selectors";
import {
  stopTranscriptionWatch,
  TranscriptionWatchCancelledError,
  type TranscriptionWatchHandle,
} from "./transcription-job-watch";
import {
  showPostVideoTranscript,
  type PostVideoContentTranscriptDeps,
} from "./post-video-transcript";
import { getAudioTranscriptionCostLabel } from "../utils/transcription-labels";
import type { ReaderSidebarLogicState } from "./reader-sidebar-types";
export type { ReaderSidebarLogicState } from "./reader-sidebar-types";

export interface ReaderSidebarLogicDependencies extends ExtUIContextType {
  readerContent?: ReaderSidebarContent;
}

interface ReaderSidebarLogicDeps extends FrontendLogicProps<
  never,
  never,
  "background"
> {
  api: { background: BackgroundModuleRemoteInterfaces };
  services: ReaderSidebarLogicDependencies["services"];
  globalLogic: ReaderSidebarLogicDependencies["globalLogic"];
}

type ReaderSidebarLogicInputs = Omit<
  ReaderSidebarLogicDependencies,
  "services" | "globalLogic" | "globalState" | "bgModules" | "storage"
> & {
  /** Subscribed by the component, so a change refreshes the reader content. */
  currentContentEntity?: CachedContentEntity;
};

export class ReaderSidebarLogic extends Logic<
  ReaderSidebarLogicDeps & { initialInputs: ReaderSidebarLogicInputs },
  ReaderSidebarLogicState
> {
  private videoTimePollingInterval: ReturnType<typeof setInterval> | null =
    null;
  private lastSeekTime: number | null = null;
  private lastSeekTimestamp = 0;
  private unsubscribeUIEvents: (() => void) | null = null;
  private activePageVideoElement: HTMLVideoElement | null = null;
  private contentRequest = new LatestRequest(this.signal);
  private connectionRequest = new LatestRequest(this.signal);
  private connectionSignal = this.signal;
  private videoTimeRequest = new LatestRequest(this.connectionSignal);
  private transcriptionWatch: TranscriptionWatchHandle = { cancel: null };

  constructor(
    deps: ReaderSidebarLogicDeps & {
      initialInputs: ReaderSidebarLogicInputs;
    },
  ) {
    super({
      deps,
      initialState: ((): ReaderSidebarLogicState => {
        const content = resolveReaderContent({
          ...deps,
          ...deps.initialInputs,
          globalState: deps.globalLogic.state,
        });

        return {
          content,
          contentKey: getReaderContentKey(content),
          transcript: null,
          showTranscript: "pristine",
          searchTerm: "",
          videoTime: 0,
          copyState: "pristine",
          copyError: null,
          addReferencesState: "pristine",
          addReferencesError: null,
          error: null,
          noCaptions: null,
          generateTranscriptState: "pristine",
          generateTranscriptError: null,
          transcription: null,
        };
      })(),
    });
  }

  private ready = false;

  protected onInputsChange(previous: ReaderSidebarLogicInputs): void {
    const inputs = this.currentInputs;
    if (this.ready && previous.events !== inputs.events) {
      this.subscribeToUIEvents();
    }
    if (
      previous.readerContent !== inputs.readerContent ||
      previous.currentContentEntity !== inputs.currentContentEntity ||
      previous.events !== inputs.events
    ) {
      void this.refreshReaderContent();
    }
  }

  private async refreshReaderContent(): Promise<void> {
    if (!this.ready) {
      return;
    }
    const content = resolveReaderContent({
      ...this.deps,
      ...this.currentInputs,
      globalState: this.deps.globalLogic.state,
    });
    await this.applyReaderContent(content);
  }

  protected async onInitialize(): Promise<void> {
    this.contentRequest = new LatestRequest(this.signal);
    this.connectionRequest = new LatestRequest(this.signal);
    this.connect();
    await this.applyReaderContent(
      resolveReaderContent({
        ...this.deps,
        ...this.currentInputs,
        globalState: this.deps.globalLogic.state,
      }),
    );
  }

  connect = (): void => {
    if (this.signal.aborted || this.ready) {
      return;
    }
    this.ready = true;
    this.connectionSignal = this.connectionRequest.start();
    this.videoTimeRequest = new LatestRequest(this.connectionSignal);
    this.subscribeToUIEvents();
    this.startVideoTimePolling();
    if (this.state.showTranscript === "running") {
      this.setState({ showTranscript: "pristine" });
      void this.applyReaderContent(this.state.content);
    }
  };

  private subscribeToUIEvents(): void {
    this.unsubscribeUIEvents?.();
    this.unsubscribeUIEvents = this.currentInputs.events.listen(
      this.handleUIEvent,
    );
  }

  private async applyReaderContent(content: ReaderSidebarContent | null) {
    const { content: previous, contentKey: previousKey } = this.state;
    const contentKey = getReaderContentKey(content);
    const shouldReset =
      contentKey !== previousKey ||
      (content?.type === "text" &&
        previous?.type === "text" &&
        (content.text !== previous.text ||
          content.title !== previous.title ||
          content.sourceUrl !== previous.sourceUrl));

    if (shouldReset) {
      this.contentRequest.cancel();
      stopTranscriptionWatch(this.transcriptionWatch);
      this.setState({
        content,
        contentKey,
        transcript: null,
        showTranscript: "pristine",
        searchTerm: "",
        videoTime: 0,
        copyState: "pristine",
        copyError: null,
        error: null,
        noCaptions: null,
        generateTranscriptState: "pristine",
        generateTranscriptError: null,
        transcription: null,
      });
    }

    const shouldLoad =
      content != null &&
      content.type !== "text" &&
      (shouldReset || this.state.showTranscript === "pristine");
    if (shouldReset || shouldLoad) this.startVideoTimePolling();
    if (shouldLoad) await this.loadContent(content);
  }

  protected async onCleanup() {
    this.disconnect();
  }

  disconnect = (): void => {
    this.ready = false;
    this.contentRequest.cancel();
    this.connectionRequest.cancel();
    stopTranscriptionWatch(this.transcriptionWatch);
    this.stopVideoTimePolling();
    this.activePageVideoElement = null;
    this.unsubscribeUIEvents?.();
    this.unsubscribeUIEvents = null;
  };

  setSearchTerm = (searchTerm: string) => {
    this.setState({ searchTerm });
  };

  loadContent = async (
    ...contentOverride: [] | [ReaderSidebarContent | null]
  ) => {
    const signal = this.contentRequest.start();
    const content =
      (contentOverride.length > 0
        ? contentOverride[0]
        : (this.state.content ??
          resolveReaderContent({
            ...this.deps,
            ...this.currentInputs,
            globalState: this.deps.globalLogic.state,
          }))) ?? null;
    const contentKey = getReaderContentKey(content);

    this.setState({
      content,
      contentKey,
      copyState: "pristine",
      error: null,
      noCaptions: null,
    });

    if (content == null) {
      this.setState({
        transcript: null,
        showTranscript: "pristine",
      });
      return;
    }

    if (content.type === "text") {
      this.activePageVideoElement = null;
      this.setState({ showTranscript: "success" });
      return;
    }

    this.setState({ showTranscript: "running" });

    try {
      if (
        content.type === "twitter-video-transcript" ||
        content.type === "social-video-transcript"
      ) {
        await showPostVideoTranscript(
          this.postVideoTranscriptDeps(signal),
          content,
          contentKey,
        );
      } else {
        const result =
          await this.deps.api.background.youtubeTranscripts.fetchTranscript(
            content.videoId,
            "en",
          );
        if (signal.aborted) {
          return;
        }

        if (!result) {
          this.setState({
            transcript: null,
            showTranscript: "error",
            error: "No transcript available",
          });
          return;
        }

        this.applyYoutubeTranscriptResult(result);
      }
    } catch (error) {
      if (
        signal.aborted ||
        error instanceof TranscriptionWatchCancelledError ||
        this.state.contentKey !== contentKey
      ) {
        return;
      }
      this.setState({
        transcript: null,
        showTranscript: "error",
        transcription: null,
        error:
          error instanceof Error ? error.message : "Failed to load transcript",
      });
    }
  };

  private applyYoutubeTranscriptResult(
    result: NonNullable<FetchTranscriptResult>,
  ) {
    this.deps.globalLogic.addContentEntitiesToCache([result.entity]);
    this.deps.globalLogic.setCurrentContentEntity(result.entityId);
    this.currentInputs.events.emitDetached({
      type: "contentViewerEntityUpdated",
      entity: result.entity,
    });

    if (result.transcriptStatus === "unavailable") {
      this.setState({
        transcript: [],
        showTranscript: "success",
        noCaptions: {
          costLabel: getAudioTranscriptionCostLabel(
            extractPrimaryYoutubeVideoEntry(result.entity)?.duration,
          ),
        },
      });
      return;
    }

    const clustered = clusterTranscript({
      transcript: result.transcript,
      ...getTranscriptClusterDurationBounds(result.transcript),
    });

    this.setState({
      transcript: clustered.map((segment) => ({
        offset: formatSecondsToHHMMSS(segment.offset),
        duration: segment.duration,
        text: segment.text,
      })),
      showTranscript: "success",
      noCaptions: null,
    });
  }

  /** Transcribes the audio of a YouTube video without captions; the user pays. */
  generateTranscriptFromAudio = async () => {
    const content = this.state.content;
    if (content?.type !== "youtube-transcript") {
      return;
    }
    const contentKey = this.state.contentKey;
    const signal = this.signal;

    await this.executeTask("generateTranscript", async () => {
      try {
        // Rule W: the server finishes and stores the transcript even
        // when the sidebar closes meanwhile.
        const result =
          await this.deps.api.background.youtubeTranscripts.generateTranscriptFromAudio(
            content.videoId,
            "en",
            // Transcription can take longer than the default RPC timeout.
            { timeoutMs: 0 },
          );
        if (signal.aborted || this.state.contentKey !== contentKey || !result) {
          return;
        }
        this.applyYoutubeTranscriptResult(result);
      } catch (error) {
        this.deps.api.background.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "reader-sidebar:generate-transcript-from-audio",
            errorClass: "red",
          },
        });
        throw error;
      }
    });
  };

  private postVideoTranscriptDeps(
    signal: AbortSignal,
  ): PostVideoContentTranscriptDeps {
    return {
      pageInteractions: this.deps.api.background.pageInteractions,
      errorHandling: this.deps.api.background.errorHandling,
      globalLogic: this.deps.globalLogic,
      getEvents: () => this.currentInputs.events,
      handle: this.transcriptionWatch,
      getState: () => this.state,
      setState: (patch) => this.setState(patch),
      setActivePageVideoElement: (element) => {
        this.activePageVideoElement = element;
      },
      signal,
    };
  }

  handleSegmentClick = (segment: TranscriptSegment) => {
    const selection = window.getSelection();
    if (selection && selection.toString().length > 0) {
      return;
    }

    this.jumpToTime(
      typeof segment.offset === "string"
        ? parseTimestamp(segment.offset)
        : segment.offset,
    );
  };

  addTranscriptSegmentsAsReferences = async (segments: TranscriptSegment[]) => {
    const addReferences = (async () => {
      const targetEntity = resolveCurrentContentEntity(
        this.deps.globalLogic.state,
      );
      if (targetEntity == null || segments.length === 0) {
        this.currentInputs.events.emitDetached({
          type: "showError",
          errorCategory: "yellow",
          message: "Could not add this transcript reference.",
        });
        return;
      }

      const transcript = this.state.transcript ?? [];
      const now = Date.now();
      try {
        const selectors = await buildTranscriptSegmentSelectors({
          segments,
          transcript,
          targetEntity,
          now,
        });
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user asked to add these references to the chat, so the cached selectors and the editor command go out also when the reader closed meanwhile.
        this.deps.globalLogic.addContentEntitiesToCache(selectors);
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user asked to add these references to the chat, so the cached selectors and the editor command go out also when the reader closed meanwhile.
        this.currentInputs.events.emitDetached({
          type: "editorCommandRequested",
          target: "agent-chat",
          routing: "last-active-editor",
          operations: [
            ...selectors.map((selector) => ({
              type: "insertReference" as const,
              contentEntityId: selector.id,
              contentEntity: selector,
            })),
            {
              type: "focus" as const,
              mode: "focusEndWithoutHostScroll" as const,
              force: true,
            },
          ],
        });
      } catch (error) {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the failure of the user's request to add references is shown also when the reader closed meanwhile.
        this.currentInputs.events.emitDetached({
          type: "showError",
          errorCategory: "yellow",
          message: "Could not add this transcript reference.",
        });
        throw error;
      }
    })();
    await this.executeTask("addReferences", async () => {
      await addReferences;
    });
    await addReferences;
  };

  jumpToCurrentTime = () => {
    void this.syncVideoTime();
  };

  /** Copies the selected sections, or the whole transcript when none are selected. */
  copyReaderContent = async (
    format: "markdown" | "html" | "rich-text",
    selectedSegments: TranscriptSegment[] = [],
  ) => {
    const signal = this.signal;
    await this.executeTask("copy", async () => {
      const content = this.state.content;

      try {
        if (content?.type === "text") {
          await this.deps.services.clipboard.copyText(content.text);
          return;
        }

        const transcript =
          selectedSegments.length > 0
            ? selectedSegments
            : (this.state.transcript ?? []);
        const sourceUrl =
          content?.type === "youtube-transcript"
            ? (content.sourceUrl ??
              `https://www.youtube.com/watch?v=${content.videoId}`)
            : window.location.href;
        const { markdown, html } = formatTranscriptForCopy({
          transcript,
          sourceUrl,
        });

        if (format === "rich-text") {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user asked for this copy, and no wait comes before this call on this path.
          await this.deps.services.clipboard.copyRichContent(
            { html, plainText: markdown },
            { fallbackText: markdown },
          );
        } else {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user asked for this copy, and no wait comes before this call on this path.
          await this.deps.services.clipboard.copyText(
            format === "html" ? html : markdown,
          );
        }
      } catch (error) {
        // oxlint-disable-next-line architecture/logic-signal -- diagnostic log: a failed copy is reported also when the page has closed.
        this.deps.api.background.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "reader-sidebar:copy-content",
            errorClass: "yellow",
          },
        });
        if (!signal.aborted) {
          toastManager.add({
            type: "error",
            title: "Could not copy reader content",
          });
        }
        throw error;
      }
    });
  };

  private handleUIEvent = async (event: ExtUIEvent) => {
    if (event.type !== "updateReaderSidebarContent") {
      return;
    }

    await this.applyReaderContent(
      event.readerContent ??
        resolveReaderContent({
          ...this.deps,
          ...this.currentInputs,
          globalState: this.deps.globalLogic.state,
        }),
    );
  };

  private startVideoTimePolling() {
    this.stopVideoTimePolling();
    this.videoTimePollingInterval = setInterval(() => {
      void this.syncVideoTime();
    }, 1000);
    void this.syncVideoTime();
  }

  private stopVideoTimePolling() {
    if (this.videoTimePollingInterval == null) {
      return;
    }
    clearInterval(this.videoTimePollingInterval);
    this.videoTimePollingInterval = null;
  }

  private syncVideoTime = async () => {
    const signal = this.videoTimeRequest.start();
    if (signal.aborted) {
      return;
    }
    if (
      this.state.content?.type === "twitter-video-transcript" ||
      this.state.content?.type === "social-video-transcript"
    ) {
      const currentTime = this.activePageVideoElement?.currentTime;
      if (currentTime != null) {
        this.updateVideoTime(currentTime);
      }
      return;
    }

    if (this.state.content?.type !== "youtube-transcript") {
      return;
    }

    const player = await this.deps.services.video.findFirstVideoPlayer();
    if (signal.aborted) {
      return;
    }
    const currentTime = player?.getCurrentTime();
    if (currentTime == null) {
      return;
    }

    this.updateVideoTime(currentTime);
  };

  private updateVideoTime(currentTime: number) {
    if (this.lastSeekTime !== null) {
      const timeSinceSeek = Date.now() - this.lastSeekTimestamp;
      const isCloseToSeek = Math.abs(currentTime - this.lastSeekTime) < 2;

      if (timeSinceSeek < 2000 && !isCloseToSeek) {
        return;
      }
      this.lastSeekTime = null;
    }

    if (Math.abs(this.state.videoTime - currentTime) >= 0.5) {
      this.setState({ videoTime: currentTime });
    }
  }

  private jumpToTime = async (time: number) => {
    const signal = this.connectionSignal;
    this.lastSeekTime = time;
    this.lastSeekTimestamp = Date.now();
    this.setState({ videoTime: time });

    if (
      this.state.content?.type === "twitter-video-transcript" ||
      this.state.content?.type === "social-video-transcript"
    ) {
      if (this.activePageVideoElement) {
        this.activePageVideoElement.currentTime = time;
      }
      return;
    }

    const player = await this.deps.services.video.findFirstVideoPlayer();
    if (signal.aborted) {
      return;
    }
    player?.setCurrentTime(time);
  };
}
