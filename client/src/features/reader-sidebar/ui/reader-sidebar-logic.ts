import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { parseTimestamp } from "@app/common/features/core/utils/format-time";
import type { TranscriptSegment } from "@app/common/features/transcript-display/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { FrontendLogicProps } from "@/features/core/logic/types";
import type {
  ExtUIContextType,
  ExtUIEvent,
} from "@/features/core/live/ui/types";
import type { CachedContentEntity } from "@/features/core/utils/content-entity-cache";
import type { ReaderSidebarContent } from "../types";
import { resolveReaderContent } from "./reader-content";
import type { FetchTranscriptResult } from "@/features/youtube/logic/types";
import { getReaderContentKey } from "../utils/reader-content-key";
import {
  createReaderSidebarInitialState,
  getReaderContentResetState,
  shouldResetReaderContent,
} from "../utils/reader-content-state";
import {
  addTranscriptSegmentsAsReferencesEffect,
  copyReaderContentEffect,
} from "./reader-sidebar-actions";
import {
  stopTranscriptionWatch,
  TranscriptionWatchCancelledError,
  type TranscriptionWatchHandle,
} from "./transcription-job-watch";
import {
  showPostVideoTranscript,
  type PostVideoContentTranscriptDeps,
} from "./post-video-transcript";
import { getYoutubeTranscriptState } from "../utils/youtube-transcript-state";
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
  private readonly contentRequest = new LatestRequest(
    () => this.connectionSignal,
  );
  private contentSignal = this.signal;
  private connectionRequest = new LatestRequest(this.signal);
  private connectionSignal = this.signal;
  private videoTimeRequest = new LatestRequest(this.connectionSignal);
  private seekRequest = new LatestRequest(this.connectionSignal);
  private transcriptionWatch: TranscriptionWatchHandle = { cancel: null };

  constructor(
    deps: ReaderSidebarLogicDeps & {
      initialInputs: ReaderSidebarLogicInputs;
    },
  ) {
    super({
      deps,
      initialState: createReaderSidebarInitialState(
        resolveReaderContent({
          ...deps,
          ...deps.initialInputs,
          globalState: deps.globalLogic.state,
        }),
      ),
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
      void this.refreshReaderContent(previous.events !== inputs.events);
    }
  }

  private async refreshReaderContent(ownerChanged: boolean): Promise<void> {
    if (!this.ready) {
      return;
    }
    const content = resolveReaderContent({
      ...this.deps,
      ...this.currentInputs,
      globalState: this.deps.globalLogic.state,
    });
    await this.applyReaderContent(content, ownerChanged);
  }

  protected async onInitialize(): Promise<void> {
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
    this.contentSignal = this.contentRequest.start();
    this.videoTimeRequest = new LatestRequest(this.connectionSignal);
    this.seekRequest = new LatestRequest(this.connectionSignal);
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

  private async applyReaderContent(
    content: ReaderSidebarContent | null,
    ownerChanged = false,
  ) {
    const { content: previous, contentKey: previousKey } = this.state;
    const contentKey = getReaderContentKey(content);
    const shouldReset =
      ownerChanged ||
      shouldResetReaderContent({
        content,
        contentKey,
        previous,
        previousKey,
      });

    if (shouldReset) {
      this.seekRequest.cancel();
      this.videoTimeRequest.cancel();
      this.activePageVideoElement = null;
      this.lastSeekTime = null;
      this.contentRequest.cancel();
      stopTranscriptionWatch(this.transcriptionWatch);
      this.setState(getReaderContentResetState(content, contentKey));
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
    this.contentSignal = signal;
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

    await runTask({
      name: "loadContent",
      signal,
      deps: this.deps,
      task: () => this.loadContentEffect(content, contentKey, signal),
    });
  };

  private loadContentEffect(
    content: Exclude<ReaderSidebarContent, { type: "text" }>,
    contentKey: string | null,
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (
        content.type === "twitter-video-transcript" ||
        content.type === "social-video-transcript"
      ) {
        yield* Effect.tryPromise({
          try: () =>
            showPostVideoTranscript(
              this.postVideoTranscriptDeps(signal),
              content,
              contentKey,
            ),
          catch: (error) => error,
        });
        return;
      }

      const result = yield* Effect.tryPromise({
        try: () =>
          this.deps.api.background.youtubeTranscripts.fetchTranscript(
            content.videoId,
            "en",
          ),
        catch: (error) => error,
      });
      if (signal.aborted || this.state.contentKey !== contentKey) {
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
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (
            signal.aborted ||
            error instanceof TranscriptionWatchCancelledError ||
            this.state.contentKey !== contentKey
          ) {
            return;
          }
          if (content.type === "youtube-transcript") {
            this.deps.api.background.errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "reader-sidebar:load-transcript",
                errorClass: "red",
              },
            });
          }
          this.setState({
            transcript: null,
            showTranscript: "error",
            transcription: null,
            error:
              error instanceof Error
                ? error.message
                : "Failed to load transcript",
          });
        }),
      ),
    );
  }

  private applyYoutubeTranscriptResult(
    result: NonNullable<FetchTranscriptResult>,
  ) {
    this.deps.globalLogic.addContentEntitiesToCache([result.entity]);
    this.deps.globalLogic.setCurrentContentEntity(result.entityId);
    this.currentInputs.events.emitDetached({
      type: "contentViewerEntityUpdated",
      entity: result.entity,
    });

    this.setState(getYoutubeTranscriptState(result));
  }

  /** Transcribes the audio of a YouTube video without captions; the user pays. */
  generateTranscriptFromAudio = async () => {
    const content = this.state.content;
    if (content?.type !== "youtube-transcript") {
      return;
    }
    const contentKey = this.state.contentKey;
    const signal = this.contentSignal;

    await this.executeTask("generateTranscript", () =>
      this.generateTranscriptFromAudioEffect(
        content.videoId,
        contentKey,
        signal,
      ),
    );
  };

  private generateTranscriptFromAudioEffect(
    videoId: string,
    contentKey: string | null,
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    // Rule W: the server finishes and stores the transcript even when the sidebar closes meanwhile.
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        const result = yield* Effect.tryPromise({
          try: () =>
            this.deps.api.background.youtubeTranscripts.generateTranscriptFromAudio(
              videoId,
              "en",
              // Transcription can take longer than the default RPC timeout.
              { timeoutMs: 0 },
            ),
          catch: (error) => error,
        });
        if (signal.aborted || this.state.contentKey !== contentKey || !result) {
          return;
        }
        this.applyYoutubeTranscriptResult(result);
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            this.deps.api.background.errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "reader-sidebar:generate-transcript-from-audio",
                errorClass: "red",
              },
            });
          }),
        ),
      ),
    );
  }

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
    // Rule W: each request finishes, also while an earlier one still runs.
    const addReferences = Effect.runPromise(
      addTranscriptSegmentsAsReferencesEffect({
        segments,
        transcript: this.state.transcript ?? [],
        globalLogic: this.deps.globalLogic,
        events: this.currentInputs.events,
        onError: (error) =>
          this.deps.api.background.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "reader-sidebar:add-references",
              errorClass: "yellow",
            },
          }),
      }),
    );
    await this.executeTask("addReferences", () =>
      Effect.tryPromise({ try: () => addReferences, catch: (error) => error }),
    );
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
    await this.executeTask("copy", () =>
      copyReaderContentEffect({
        format,
        selectedSegments,
        content: this.state.content,
        transcript: this.state.transcript ?? [],
        clipboard: this.deps.services.clipboard,
        errorHandling: this.deps.api.background.errorHandling,
        signal,
      }),
    );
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

    const outcome = await runTask({
      name: "syncVideoTime",
      signal,
      deps: this.deps,
      task: () => this.syncVideoTimeEffect(signal),
    });
    if (!signal.aborted && outcome.kind === "error") {
      this.stopVideoTimePolling();
      this.reportPlayerError(outcome.error);
    }
  };

  private syncVideoTimeEffect(
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const player = yield* Effect.tryPromise({
        try: () => this.deps.services.video.findFirstVideoPlayer(),
        catch: (error) => error,
      });
      if (signal.aborted || this.state.content?.type !== "youtube-transcript") {
        return;
      }
      const currentTime = player?.getCurrentTime();
      if (currentTime != null) {
        this.updateVideoTime(currentTime);
      }
    });
  }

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
    const signal = this.seekRequest.start();
    this.videoTimeRequest.cancel();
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

    const outcome = await runTask({
      name: "jumpToTime",
      signal,
      deps: this.deps,
      task: () => this.jumpToTimeEffect(time, signal),
    });
    if (!signal.aborted && outcome.kind === "error")
      this.reportPlayerError(outcome.error);
  };

  private reportPlayerError(error: unknown) {
    this.deps.api.background.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context: "reader-sidebar:video-player", errorClass: "yellow" },
    });
    this.currentInputs.events.emitDetached({
      type: "showError",
      errorCategory: "yellow",
      message: "Could not access the video player.",
    });
  }

  private jumpToTimeEffect(
    time: number,
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const player = yield* Effect.tryPromise({
        try: () => this.deps.services.video.findFirstVideoPlayer(),
        catch: (error) => error,
      });
      if (signal.aborted) {
        return;
      }
      player?.setCurrentTime(time);
    });
  }
}
