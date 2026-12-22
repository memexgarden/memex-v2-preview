import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import type {
  EditorVoiceInputCollectionPluginInterface,
  EditorVoiceInputLogicProps,
  EditorVoiceInputPluginInterface,
} from "../../types";

interface EditorVoiceInputCollectionDependencies {
  /** The owning Logic creates each voice input, because a plugin must not construct another plugin. */
  createVoiceInput: (
    initialInputs: EditorVoiceInputLogicProps,
  ) => EditorVoiceInputPluginInterface;
}

export class EditorVoiceInputCollectionPlugin
  extends LogicPlugin<
    EditorVoiceInputCollectionDependencies,
    Record<never, never>
  >
  implements EditorVoiceInputCollectionPluginInterface
{
  private readonly controllers = new Map<
    string,
    EditorVoiceInputPluginInterface
  >();
  private readonly initializationPromises = new Map<
    EditorVoiceInputPluginInterface,
    Promise<void>
  >();
  constructor(deps: EditorVoiceInputCollectionDependencies) {
    super({
      deps,
      initialState: {},
    });
  }
  get(
    editorId: string,
    props: EditorVoiceInputLogicProps,
  ): EditorVoiceInputPluginInterface {
    let controller = this.controllers.get(editorId);
    if (!controller) {
      controller = this.deps.createVoiceInput(props);
      this.controllers.set(editorId, controller);
    }
    return controller;
  }
  updateComposerInputs(
    editorId: string,
    props: EditorVoiceInputLogicProps,
  ): void {
    const controller = this.get(editorId, props);
    controller.applyComposerInputs(props);
    void this.initializeController(controller);
  }
  cancelRecordings(): void {
    for (const controller of this.controllers.values()) {
      void controller.cancelRecording();
    }
  }
  protected async onInitialize(): Promise<void> {
    for (const controller of this.controllers.values()) {
      await this.initializeController(controller);
    }
  }
  protected async onCleanup(): Promise<void> {
    await Promise.all(
      [...this.controllers.values()].map((controller) => controller.cleanup()),
    );
    this.controllers.clear();
    this.initializationPromises.clear();
  }
  private initializeController(
    controller: EditorVoiceInputPluginInterface,
  ): Promise<void> {
    let initialization = this.initializationPromises.get(controller);
    if (!initialization) {
      initialization = controller.initialize();
      this.initializationPromises.set(controller, initialization);
    }
    return initialization;
  }
}
