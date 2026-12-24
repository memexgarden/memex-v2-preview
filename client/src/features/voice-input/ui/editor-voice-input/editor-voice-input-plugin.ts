import { Effect } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runTask } from "@app/common/features/core/logic/logic-task";
import type { Content } from "@tiptap/react";
import type {
  EditorVoiceInputAction,
  EditorVoiceInputLogicDependencies,
  EditorVoiceInputLogicProps,
  EditorVoiceInputLogicState,
  EditorVoiceInputPluginInterface,
  VoiceCaptureServiceInterface,
} from "../../types";
import { VoiceCaptureBusyError } from "../../utils/voice-capture-busy-error";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import { convertMarkdownToEditorContent } from "@app/common/features/core/utils/ai/markdown-to-editor-content";
import { blobToBase64 } from "@/features/core/utils/blob-utils.browser";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
const VOICE_WAVEFORM_MAX_SAMPLES = 360;
const VOICE_WAVEFORM_SAMPLE_INTERVAL_MS = 80;
export class EditorVoiceInputPlugin
  extends LogicPlugin<
    EditorVoiceInputLogicDependencies & {
      initialInputs: EditorVoiceInputLogicProps;
    },
    EditorVoiceInputLogicState
  >
  implements EditorVoiceInputPluginInterface
{
  // Owners that create this Logic without a hook set these inputs directly.
  private composerInputs: Readonly<EditorVoiceInputLogicProps> | null = null;

  private selectedTextAtRecordingStart: string | undefined;
  private recordingResources: VoiceCaptureServiceInterface | undefined;
  private recordingRequest: LatestRequest | undefined;
  /** The processing that owns the shown state. A cancel removes it. */
  private currentProcessingId: string | undefined;
  constructor(
    deps: EditorVoiceInputLogicDependencies & {
      initialInputs: EditorVoiceInputLogicProps;
    },
  ) {
    const props = deps.initialInputs;
    super({
      deps,
      initialState: {
        isRecording: false,
        isExpanded: false,
        samples: [],
        durationMs: 0,
        processingStage: null,
        processRecordingState: "pristine",
        processRecordingError: null,
        error: null,
        isDisabled: props.disabled === true,
      },
    });
  }
  private get viewInputs(): Readonly<EditorVoiceInputLogicProps> {
    return this.composerInputs ?? this.currentInputs;
  }
  protected onInputsChange(): void {
    this.updateDisabledState();
  }
  applyComposerInputs(inputs: EditorVoiceInputLogicProps): void {
    if (this.signal.aborted) return;
    this.composerInputs = inputs;
    this.updateDisabledState();
  }
  private updateDisabledState(): void {
    const isDisabled =
      this.viewInputs.disabled === true || this.state.processingStage != null;
    if (this.state.isDisabled !== isDisabled) {
      this.setState({
        isDisabled,
      });
    }
  }
  protected async onCleanup(): Promise<void> {
    this.releaseRecordingResources();
  }
  startRecording = async (): Promise<void> => {
    if (
      this.viewInputs.disabled === true ||
      this.state.isRecording ||
      this.state.processingStage != null ||
      this.recordingRequest != null
    ) {
      return;
    }
    const recordingResources = this.viewInputs.voiceCaptureService;
    if (
      !recordingResources.hasMicrophoneAccess() ||
      !recordingResources.hasRecordingSupport()
    ) {
      this.setState({
        error: "Audio recording is unavailable in this browser.",
        isExpanded: true,
      });
      return;
    }
    const start = new LatestRequest(this.signal);
    this.recordingRequest = start;
    const signal = start.start();
    try {
      const selectedText = this.viewInputs.editorRef?.current
        ?.getSelectedText()
        .trim();
      this.selectedTextAtRecordingStart = selectedText || undefined;
      this.setState({
        samples: [],
        durationMs: 0,
      });
      const outcome = await runTask({
        name: "startRecording",
        signal,
        deps: this.deps,
        task: () =>
          recordingResources
            .start({
              signal,
              sampleIntervalMs: VOICE_WAVEFORM_SAMPLE_INTERVAL_MS,
              onSample: ({ amplitude, durationMs }) => {
                if (signal.aborted) return;
                this.setState({
                  samples: [
                    ...this.state.samples.slice(
                      -(VOICE_WAVEFORM_MAX_SAMPLES - 1),
                    ),
                    amplitude,
                  ],
                  durationMs,
                });
              },
            })
            .pipe(
              Effect.map(() => {
                this.recordingResources = recordingResources;
              }),
            ),
      });
      if (signal.aborted || outcome.kind === "interrupted") return;
      if (outcome.kind === "error") throw outcome.error;
      if (outcome.kind === "defect") throw new Error(outcome.message);
      this.setState({
        error: null,
        isRecording: true,
        isExpanded: true,
      });
    } catch (recordingError) {
      if (signal.aborted) return;
      if (!(recordingError instanceof VoiceCaptureBusyError)) {
        this.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error: recordingError,
          options: {
            context: "voice-input:start-recording",
            errorClass: "red",
          },
        });
      }
      this.setState({
        error:
          recordingError instanceof Error
            ? recordingError.message
            : "Unable to start recording.",
        isExpanded: true,
      });
    } finally {
      if (this.recordingRequest === start && !this.recordingResources) {
        start.cancel();
        this.recordingRequest = undefined;
      }
    }
  };
  stopRecording = async (action: EditorVoiceInputAction): Promise<void> => {
    const resources = this.recordingResources;
    if (!this.state.isRecording || resources == null) {
      return;
    }
    this.setState({
      isRecording: false,
      samples: [],
      durationMs: 0,
    });
    const userActionId = generateUUID();
    this.currentProcessingId = userActionId;
    await this.executeTask("processRecording", () =>
      this.processRecording({ action, resources, userActionId }),
    );
  };
  /**
   * Rule W: the accepted voice command finishes and reports its failure, also
   * after the editor closes.
   */
  private processRecording({
    action,
    resources,
    userActionId,
  }: {
    action: EditorVoiceInputAction;
    resources: VoiceCaptureServiceInterface;
    userActionId: string;
  }): Effect.Effect<void> {
    const placeholder: { id: string | null } = { id: null };
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        yield* Effect.try({
          try: () => this.showProcessing(action, userActionId, placeholder),
          catch: (error) => error,
        });
        const text = yield* this.transcribe(action, userActionId, resources);
        yield* Effect.try({
          try: () =>
            this.deliverText({ action, userActionId, text, placeholder }),
          catch: (error) => error,
        });
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => this.showProcessingFailure(error, userActionId)),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            if (placeholder.id != null) {
              this.viewInputs.editorRef?.current?.removeVoiceProcessingPlaceholder(
                placeholder.id,
              );
            }
            // A newer recording owns the microphone and the state.
            if (this.currentProcessingId !== userActionId) return;
            this.currentProcessingId = undefined;
            this.releaseRecordingResources();
            this.selectedTextAtRecordingStart = undefined;
            this.setState({
              processingStage: null,
              isExpanded: this.state.error != null,
              isDisabled: this.viewInputs.disabled === true,
            });
          }),
        ),
        Effect.tapDefect((defect) =>
          Effect.sync(() => this.reportProcessingFailure(defect)),
        ),
      ),
    );
  }
  private showProcessing(
    action: EditorVoiceInputAction,
    userActionId: string,
    placeholder: { id: string | null },
  ): void {
    if (this.viewInputs.onTranscription == null) {
      placeholder.id = `voice-processing-${userActionId}`;
      const didInsertPlaceholder =
        this.viewInputs.editorRef?.current?.insertVoiceProcessingPlaceholder({
          id: placeholder.id,
          label: action === "rewrite" ? "Rewriting…" : "Transcribing…",
        }) === true;
      if (!didInsertPlaceholder) {
        throw new Error("Unable to place the voice processing indicator.");
      }
    }
    this.setState({
      processingStage:
        action === "stop" ? "transcribing" : "transcribing-and-cleaning",
      isExpanded: true,
      isDisabled: true,
    });
  }
  private transcribe(
    action: EditorVoiceInputAction,
    userActionId: string,
    resources: VoiceCaptureServiceInterface,
  ): Effect.Effect<string, unknown> {
    const { browserFile, mediaTranscription, modelSelection } = this.viewInputs;
    const selectedText =
      action === "rewrite" ? this.selectedTextAtRecordingStart : undefined;
    return Effect.gen({ self: this }, function* () {
      const audio = yield* Effect.tryPromise({
        try: () => resources.stop(),
        catch: (error) => error,
      }).pipe(
        // The recording is complete, so another editor can use the microphone
        // while the server still works.
        Effect.ensuring(
          Effect.sync(() => {
            if (this.currentProcessingId === userActionId) {
              this.releaseRecordingResources();
            }
          }),
        ),
      );
      const audioBase64 = yield* blobToBase64({ blob: audio, browserFile });
      const { text } = yield* Effect.tryPromise({
        try: () =>
          mediaTranscription.processVoiceInput({
            userActionId,
            modelSelection,
            audioBase64,
            mimeType: audio.type || "audio/webm",
            cleanup: action !== "stop",
            selectedText,
          }),
        catch: (error) => error,
      });
      return text;
    });
  }
  private deliverText({
    action,
    userActionId,
    text,
    placeholder,
  }: {
    action: EditorVoiceInputAction;
    userActionId: string;
    text: string;
    placeholder: { id: string | null };
  }): void {
    if (this.viewInputs.onTranscription != null) {
      this.viewInputs.onTranscription({ userActionId, text }, action);
    } else {
      if (placeholder.id == null) {
        throw new Error("Voice processing indicator is unavailable.");
      }
      const markdownContent =
        action === "rewrite" ? convertMarkdownToEditorContent(text) : null;
      const processedContent: Content =
        markdownContent?.length === 1 && markdownContent[0].type === "paragraph"
          ? (markdownContent[0].content ?? [])
          : (markdownContent ?? { type: "text", text });
      const didReplacePlaceholder =
        this.viewInputs.editorRef?.current?.replaceVoiceProcessingPlaceholder(
          placeholder.id,
          processedContent,
        ) === true;
      if (!didReplacePlaceholder) {
        throw new Error("Unable to insert the processed voice text.");
      }
      placeholder.id = null;
    }
    if (action === "send") {
      requestAnimationFrame(() => {
        this.viewInputs.onSend?.(userActionId);
      });
    }
  }
  private reportProcessingFailure(error: unknown): void {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context: "voice-input:process-recording", errorClass: "red" },
    });
  }
  private showProcessingFailure(
    processingError: unknown,
    userActionId: string,
  ): void {
    const wasConnectionError =
      this.deps.globalReader.handleAIProviderConnectionRequiredError(
        processingError,
      );
    if (!wasConnectionError) this.reportProcessingFailure(processingError);
    if (this.currentProcessingId !== userActionId) return;
    this.setState({
      error: wasConnectionError
        ? null
        : processingError instanceof Error
          ? processingError.message
          : "Voice processing failed.",
      isExpanded: !wasConnectionError,
    });
  }
  cancelRecording = async (): Promise<void> => {
    this.currentProcessingId = undefined;
    this.releaseRecordingResources();
    this.selectedTextAtRecordingStart = undefined;
    this.setState({
      isRecording: false,
      samples: [],
      durationMs: 0,
      processingStage: null,
      // The next recording can then run while the server still answers.
      processRecordingState: "pristine",
      processRecordingError: null,
      isExpanded: this.state.error != null,
      isDisabled: this.viewInputs.disabled === true,
    });
  };
  dismissError = (): void => {
    this.setState({
      error: null,
      isExpanded: false,
    });
  };
  private releaseRecordingResources(): void {
    this.recordingRequest?.cancel();
    this.recordingRequest = undefined;
    const resources = this.recordingResources;
    this.recordingResources = undefined;
    resources?.release();
  }
}
