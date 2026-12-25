import type { Effect } from "effect";
import type {
  LogicPluginLifecycle,
  TaskState,
} from "@app/common/features/core/logic/logic";
import type { LogicStateStore } from "@app/common/features/core/logic/use-logic-state";
import type { AIModelSelection } from "@app/common/features/entitlements/types";
import type { MemexEditorRef } from "@/features/editor/types";
import type { GlobalUIReader } from "@/features/global-ui-state/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";

export interface VoiceCaptureSample {
  amplitude: number;
  durationMs: number;
}

export interface VoiceCaptureServiceInterface {
  hasMicrophoneAccess(): boolean;
  hasRecordingSupport(): boolean;
  start(params: {
    sampleIntervalMs: number;
    onSample: (sample: VoiceCaptureSample) => void;
    signal?: AbortSignal;
  }): Effect.Effect<void, unknown>;
  stop(): Effect.Effect<Blob, unknown>;
  release(): void;
}

export type EditorVoiceInputAction = "stop" | "rewrite" | "send";

type EditorVoiceInputProcessingStage =
  "transcribing" | "transcribing-and-cleaning";

export interface EditorVoiceInputLogicState {
  isRecording: boolean;
  isExpanded: boolean;
  samples: number[];
  durationMs: number;
  processingStage: EditorVoiceInputProcessingStage | null;
  processRecordingState: TaskState;
  processRecordingError: string | null;
  error: string | null;
  isDisabled: boolean;
}

export interface EditorVoiceInputController {
  startRecording: () => Promise<void>;
  stopRecording: (action: EditorVoiceInputAction) => Promise<void>;
  cancelRecording: () => Promise<void>;
  dismissError: () => void;
}

interface EditorVoiceInputLogicInputs {
  editorRef?: { current: MemexEditorRef | null };
  modelSelection: AIModelSelection;
  disabled?: boolean;
  onSend?: (userActionId: string) => void;
  onTranscription?: (
    result: {
      userActionId: string;
      text: string;
    },
    action: EditorVoiceInputAction,
  ) => void;
  voiceCaptureService: VoiceCaptureServiceInterface;
  mediaTranscription: ExtUIContextType["bgModules"]["mediaTranscription"];
  browserFile: ExtUIContextType["services"]["browserFile"];
  globalReader: Pick<GlobalUIReader, "handleAIProviderConnectionRequiredError">;
  bgModules: Pick<ExtUIContextType["bgModules"], "errorHandling">;
}

export type EditorVoiceInputLogicDependencies = Pick<
  EditorVoiceInputLogicInputs,
  "globalReader" | "bgModules"
>;

export type EditorVoiceInputLogicProps = Omit<
  EditorVoiceInputLogicInputs,
  keyof EditorVoiceInputLogicDependencies
>;

/** The voice input of one editor. */
export interface EditorVoiceInputPluginInterface
  extends
    LogicPluginLifecycle,
    LogicStateStore<EditorVoiceInputLogicState>,
    EditorVoiceInputController {
  applyComposerInputs(inputs: EditorVoiceInputLogicProps): void;
}

/** The voice inputs of a Logic with more than one editor. */
export interface EditorVoiceInputCollectionPluginInterface extends LogicPluginLifecycle {
  get(
    editorId: string,
    props: EditorVoiceInputLogicProps,
  ): EditorVoiceInputPluginInterface;
  updateComposerInputs(
    editorId: string,
    props: EditorVoiceInputLogicProps,
  ): void;
  cancelRecordings(): void;
}

/** Makes the voice inputs of a Logic; the composition supplies it. */
export type CreateEditorVoiceInputs = (
  deps: EditorVoiceInputLogicDependencies,
) => EditorVoiceInputCollectionPluginInterface;
