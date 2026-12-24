import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type {
  EditorVoiceInputLogicDependencies,
  EditorVoiceInputLogicProps,
  EditorVoiceInputLogicState,
  EditorVoiceInputPluginInterface,
} from "../types";
import type * as VoiceInputModule from "./editor-voice-input";

interface VoiceRecordingState {
  startRecordingState: TaskState;
  startRecordingError: string | null;
  controller: EditorVoiceInputPluginInterface | null;
  recording: EditorVoiceInputLogicState | null;
  footer: typeof VoiceInputModule.EditorVoiceInputFooter | null;
}

type VoiceRecordingDeps = Pick<ExtUIContextType, "bgModules"> &
  EditorVoiceInputLogicDependencies & {
    initialInputs: EditorVoiceInputLogicProps;
  };

const idle: VoiceRecordingState = {
  startRecordingState: "pristine",
  startRecordingError: null,
  controller: null,
  recording: null,
  footer: null,
};

export class LazyVoiceRecordingLogic extends Logic<
  VoiceRecordingDeps,
  VoiceRecordingState
> {
  constructor(deps: VoiceRecordingDeps) {
    super({ deps, initialState: idle });
  }

  protected async onInitialize(): Promise<void> {
    this.setState(idle);
  }

  protected onInputsChange(): void {
    this.state.controller?.applyComposerInputs(this.currentInputs);
  }

  startRecording = (): Promise<void> =>
    this.executeTask("startRecording", () => this.startRecordingEffect());

  private startRecordingEffect(): Effect.Effect<void, Error> {
    const signal = this.signal;
    return Effect.gen({ self: this }, function* () {
      let controller = this.state.controller;
      if (!controller) {
        const module = yield* Effect.tryPromise({
          try: () => import("./editor-voice-input"),
          catch: (error) => error,
        });
        if (signal.aborted) return;
        const created = yield* Effect.try({
          try: () => this.createController(module),
          catch: (error) => error,
        });
        yield* Effect.tryPromise({
          try: () => created.initialize(),
          catch: (error) => error,
        });
        controller = created;
      }
      const recorder = controller;
      yield* Effect.tryPromise({
        try: () => recorder.startRecording(),
        catch: (error) => error,
      });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          this.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "annotation:start-recording",
              errorClass: "red",
            },
          });
        }),
      ),
      Effect.mapError((error) =>
        error instanceof Error
          ? error
          : new Error("Unable to start recording."),
      ),
    );
  }

  private createController(
    module: typeof VoiceInputModule,
  ): EditorVoiceInputPluginInterface {
    const controller = new module.EditorVoiceInputPlugin({
      globalReader: this.deps.globalReader,
      bgModules: this.deps.bgModules,
      initialInputs: this.currentInputs,
    });
    this.registerCleanup(
      controller.subscribe(() =>
        this.setState({ recording: controller.state }),
      ),
    );
    this.setState({
      controller,
      recording: controller.state,
      footer: module.EditorVoiceInputFooter,
    });
    return controller;
  }

  protected async onCleanup(): Promise<void> {
    await this.state.controller?.cleanup();
  }
}
