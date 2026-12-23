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
    let processingPlaceholderId: string | null = null;
    try {
      const cleanup = action !== "stop";
      const userActionId = generateUUID();
      const selectedText =
        action === "rewrite" ? this.selectedTextAtRecordingStart : undefined;
      if (this.viewInputs.onTranscription == null) {
        processingPlaceholderId = `voice-processing-${userActionId}`;
        const didInsertPlaceholder =
          this.viewInputs.editorRef?.current?.insertVoiceProcessingPlaceholder({
            id: processingPlaceholderId,
            label: action === "rewrite" ? "Rewriting…" : "Transcribing…",
          }) === true;
        if (!didInsertPlaceholder) {
          throw new Error("Unable to place the voice processing indicator.");
        }
      }
      this.setState({
        processingStage: cleanup ? "transcribing-and-cleaning" : "transcribing",
        isExpanded: true,
        isDisabled: true,
      });
      // The accepted voice command must finish even if the editor closes.
      const { browserFile, mediaTranscription, modelSelection } =
        this.viewInputs;
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const audio = yield* Effect.tryPromise({
            try: () => resources.stop(),
            catch: (error) => error,
          });
          const audioBase64 = yield* blobToBase64({ blob: audio, browserFile });
          return yield* Effect.tryPromise({
            try: () =>
              mediaTranscription.processVoiceInput({
                userActionId,
                modelSelection,
                audioBase64,
                mimeType: audio.type || "audio/webm",
                cleanup,
                selectedText,
              }),
            catch: (error) => error,
          });
        }),
      );
      if (this.viewInputs.onTranscription != null) {
        this.viewInputs.onTranscription(
          {
            userActionId,
            text: result.text,
          },
          action,
        );
      } else {
        if (processingPlaceholderId == null) {
          throw new Error("Voice processing indicator is unavailable.");
        }
        const markdownContent =
          action === "rewrite"
            ? convertMarkdownToEditorContent(result.text)
            : null;
        const processedContent: Content =
          markdownContent?.length === 1 &&
          markdownContent[0].type === "paragraph"
            ? (markdownContent[0].content ?? [])
            : (markdownContent ?? {
                type: "text",
                text: result.text,
              });
        const didReplacePlaceholder =
          this.viewInputs.editorRef?.current?.replaceVoiceProcessingPlaceholder(
            processingPlaceholderId,
            processedContent,
          ) === true;
        if (!didReplacePlaceholder) {
          throw new Error("Unable to insert the processed voice text.");
        }
        processingPlaceholderId = null;
      }
      if (action === "send") {
        requestAnimationFrame(() => {
          this.viewInputs.onSend?.(userActionId);
        });
      }
    } catch (processingError) {
      const wasConnectionError =
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the recording of the user is processed to the end after cleanup, so its failure is still shown.
        this.deps.globalReader.handleAIProviderConnectionRequiredError(
          processingError,
        );
      if (!wasConnectionError) {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the recording of the user is processed to the end after cleanup, so its failure is still reported.
        this.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error: processingError,
          options: {
            context: "voice-input:process-recording",
            errorClass: "red",
          },
        });
      }
      this.setState({
        error: wasConnectionError
          ? null
          : processingError instanceof Error
            ? processingError.message
            : "Voice processing failed.",
        isExpanded: !wasConnectionError,
      });
    } finally {
      if (processingPlaceholderId != null) {
        this.viewInputs.editorRef?.current?.removeVoiceProcessingPlaceholder(
          processingPlaceholderId,
        );
      }
      this.releaseRecordingResources();
      this.selectedTextAtRecordingStart = undefined;
      const error = this.state.error;
      this.setState({
        processingStage: null,
        isExpanded: error != null,
        isDisabled: this.viewInputs.disabled === true,
      });
    }
  };
  cancelRecording = async (): Promise<void> => {
    this.releaseRecordingResources();
    this.selectedTextAtRecordingStart = undefined;
    this.setState({
      isRecording: false,
      samples: [],
      durationMs: 0,
      processingStage: null,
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
