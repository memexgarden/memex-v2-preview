import { Cause, Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { blobToBase64 } from "@/features/core/utils/blob-utils.browser";
import { parseTimestamp } from "@app/common/features/core/utils/format-time";
import type { CSContextType } from "@/features/core/live/content-script/types";
import type { TranscriptSegment } from "@app/common/features/transcript-display/types";
import type { VideoMetadata } from "@app/common/features/media-transcription/types";

interface TranscriptRequest {
  videoElement: HTMLVideoElement;
  videoMetadata: VideoMetadata;
  videoIdentifiers: string[];
  signal: AbortSignal;
}

interface TranscriptionSource {
  audioBase64: string | null;
  audioUrl: string | null;
}

function areStringArraysEqual(
  left: string[] | undefined,
  right: string[] | undefined,
): boolean {
  if (left === right) {
    return true;
  }
  if (!left || !right || left.length !== right.length) {
    return false;
  }
  return left.every((value, index) => value === right[index]);
}

export interface VideoTranscriptSidebarLogicState {
  transcript: TranscriptSegment[] | null;
  loadState: TaskState;
  loadError: string | null;
  searchTerm: string;
  videoTime: number;
}

export interface VideoTranscriptSidebarLogicDependencies extends CSContextType {
  videoElement?: HTMLVideoElement;
  videoMetadata?: VideoMetadata;
  videoIdentifiers?: string[];
}

type VideoTranscriptSidebarInputs = Omit<
  VideoTranscriptSidebarLogicDependencies,
  "services" | "globalLogic" | "bgModules" | "storage"
>;

export class VideoTranscriptSidebarLogic extends Logic<
  Pick<
    VideoTranscriptSidebarLogicDependencies,
    "services" | "globalLogic" | "bgModules" | "storage"
  > & {
    initialInputs: VideoTranscriptSidebarInputs;
  },
  VideoTranscriptSidebarLogicState
> {
  constructor(
    deps: Pick<
      VideoTranscriptSidebarLogicDependencies,
      "services" | "globalLogic" | "bgModules" | "storage"
    > & {
      initialInputs: VideoTranscriptSidebarInputs;
    },
  ) {
    super({
      deps,
      initialState: {
        transcript: null,
        loadState: "pristine",
        loadError: null,
        searchTerm: "",
        videoTime: 0,
      },
    });
  }

  private lastSeekTime: number | null = null;
  private lastSeekTimestamp: number = 0;
  private subscribedVideo: HTMLVideoElement | undefined;
  private transcriptRequest = new LatestRequest(this.signal);

  private onTimeUpdate = () => {
    if (this.currentInputs.videoElement) {
      const currentTime = this.currentInputs.videoElement.currentTime;

      if (this.lastSeekTime !== null) {
        const timeSinceSeek = Date.now() - this.lastSeekTimestamp;
        const isCloseToSeek = Math.abs(currentTime - this.lastSeekTime) < 2;

        if (timeSinceSeek < 2000 && !isCloseToSeek) {
          return;
        }
        this.lastSeekTime = null;
      }

      this.setState({ videoTime: currentTime });
    }
  };

  disconnectVideo = (): void => {
    this.transcriptRequest.cancel();
    this.subscribedVideo?.removeEventListener("timeupdate", this.onTimeUpdate);
    this.subscribedVideo = undefined;
    this.lastSeekTime = null;
  };

  protected async onInitialize() {
    this.transcriptRequest = new LatestRequest(this.signal);
    this.bindVideo();
  }

  protected onInputsChange(previous: VideoTranscriptSidebarInputs): void {
    if (previous.videoElement !== this.currentInputs.videoElement) {
      this.bindVideo();
      return;
    }

    if (!this.hasTranscriptSource(this.currentInputs)) {
      this.clearTranscriptState();
      return;
    }

    const hadSource = this.hasTranscriptSource(previous);
    const identifiersChanged = !areStringArraysEqual(
      previous.videoIdentifiers,
      this.currentInputs.videoIdentifiers,
    );
    if (!hadSource || identifiersChanged) {
      void this.loadTranscript();
    }
  }

  protected async onCleanup() {
    this.disconnectVideo();
  }

  setSearchTerm = (searchTerm: string) => {
    this.setState({ searchTerm });
  };

  loadTranscript = async () => {
    const { videoElement, videoIdentifiers } = this.currentInputs;
    const videoMetadata = this.currentInputs.videoMetadata;

    if (!videoElement || !videoMetadata || !videoIdentifiers?.length) {
      return;
    }

    // Ensure metadata is complete
    const requestMetadata: VideoMetadata = {
      ...videoMetadata,
      duration:
        videoMetadata.duration && !isNaN(videoMetadata.duration)
          ? videoMetadata.duration
          : videoElement.duration,
      page_url: videoMetadata.page_url || window.location.href,
      page_title: videoMetadata.page_title || document.title,
    };

    const requestSignal = this.transcriptRequest.start();
    if (requestSignal.aborted || this.signal.aborted) {
      return;
    }
    this.setState({
      transcript: null,
      loadState: "running",
      loadError: null,
    });

    const outcome = await runTask({
      name: "loadTranscript",
      signal: requestSignal,
      deps: this.deps,
      task: () =>
        this.readTranscript({
          videoElement,
          videoMetadata: requestMetadata,
          videoIdentifiers,
          signal: requestSignal,
        }).pipe(
          Effect.map((transcript) => {
            if (!requestSignal.aborted) {
              this.setState({ transcript, loadState: "success" });
            }
          }),
        ),
    });

    if (
      requestSignal.aborted ||
      this.signal.aborted ||
      outcome.kind === "interrupted" ||
      outcome.kind === "success"
    ) {
      return;
    }

    const error =
      outcome.kind === "error" ? outcome.error : new Error(outcome.message);
    this.setState({
      loadState: "error",
      loadError:
        error instanceof Error ? error.message : "Failed to load transcript",
    });
  };

  private reportLoadFailure(error: unknown): void {
    this.deps.services.logger.error("Failed to load video transcript", {
      error,
    });
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "VideoTranscriptSidebarLogic.loadTranscript",
        errorClass: "red",
      },
    });
  }

  handleSegmentClick = (segment: TranscriptSegment) => {
    const { videoElement } = this.currentInputs;
    if (videoElement) {
      const time = parseTimestamp(segment.offset as string);
      this.lastSeekTime = time;
      this.lastSeekTimestamp = Date.now();
      this.setState({ videoTime: time });
      videoElement.currentTime = time;
    }
  };

  private hasTranscriptSource(inputs: VideoTranscriptSidebarInputs): boolean {
    return Boolean(
      inputs.videoElement &&
      inputs.videoMetadata &&
      inputs.videoIdentifiers?.length,
    );
  }

  private clearTranscriptState(): void {
    this.transcriptRequest.cancel();
    if (
      this.state.transcript !== null ||
      this.state.loadState !== "pristine" ||
      this.state.loadError !== null
    ) {
      this.setState({
        transcript: null,
        loadState: "pristine",
        loadError: null,
      });
    }
  }

  private readTranscript(
    request: TranscriptRequest,
  ): Effect.Effect<TranscriptSegment[], unknown> {
    const { signal, videoIdentifiers, videoMetadata } = request;
    return Effect.gen({ self: this }, function* () {
      const prepared = yield* this.prepareTranscript(request).pipe(
        Effect.tapCause((cause) =>
          Effect.sync(() => {
            if (!signal.aborted) this.reportLoadFailure(Cause.squash(cause));
          }),
        ),
      );
      if ("transcript" in prepared) return prepared.transcript;
      return yield* this.submitTranscription({
        ...prepared,
        videoIdentifiers,
        videoMetadata,
      });
    });
  }

  private prepareTranscript({
    videoElement,
    videoMetadata,
    videoIdentifiers,
    signal,
  }: TranscriptRequest): Effect.Effect<
    { transcript: TranscriptSegment[] } | TranscriptionSource,
    unknown
  > {
    return Effect.gen({ self: this }, function* () {
      const { mediaTranscription } = this.deps.bgModules;
      const { audioExtraction, browserFile } = this.deps.services;
      const existing = yield* Effect.tryPromise({
        try: () =>
          mediaTranscription.findExistingTranscription(videoIdentifiers, {
            signal,
          }),
        catch: (error) => error,
      });
      if (existing) return { transcript: existing.transcript };
      if (signal.aborted) return yield* Effect.interrupt;

      const audioUrl = yield* audioExtraction.getServerTranscriptionUrl(
        videoElement,
        videoMetadata,
      );
      let audioBase64: string | null = null;
      if (audioUrl == null) {
        const { audioBlob } = yield* audioExtraction.extractAudioFromVideo(
          videoElement,
          { signal },
        );
        audioBase64 = yield* blobToBase64({
          blob: audioBlob,
          browserFile,
          signal,
        });
      }

      return { audioBase64, audioUrl };
    });
  }

  /**
   * Rule W: once submitted, the transcription belongs to the background worker.
   * Its failure is reported also after the view closes.
   */
  private submitTranscription({
    audioBase64,
    audioUrl,
    videoIdentifiers,
    videoMetadata,
  }: TranscriptionSource &
    Pick<
      TranscriptRequest,
      "videoIdentifiers" | "videoMetadata"
    >): Effect.Effect<TranscriptSegment[], unknown> {
    const { mediaTranscription } = this.deps.bgModules;
    return Effect.uninterruptible(
      Effect.tryPromise({
        try: () =>
          mediaTranscription.transcribeMedia(
            audioBase64,
            videoMetadata,
            videoIdentifiers,
            audioUrl ?? undefined,
          ),
        catch: (error) => error,
      }).pipe(
        Effect.map((result) => result.transcript),
        Effect.tapCause((cause) =>
          Effect.sync(() => this.reportLoadFailure(Cause.squash(cause))),
        ),
      ),
    );
  }

  private bindVideo(): void {
    this.disconnectVideo();
    const { videoElement } = this.currentInputs;
    this.subscribedVideo = videoElement;
    if (videoElement) {
      videoElement.addEventListener("timeupdate", this.onTimeUpdate, {
        signal: this.signal,
      });
    }
    if (this.hasTranscriptSource(this.currentInputs)) {
      void this.loadTranscript();
    } else {
      this.clearTranscriptState();
    }
  }
}
