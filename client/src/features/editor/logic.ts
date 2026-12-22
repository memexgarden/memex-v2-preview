import { Logic } from "@app/common/features/core/logic/logic";
import { LatestRequest } from "@app/common/features/cancellation/latest-request";
import { type Content, type Editor } from "@tiptap/react";
import { exitSuggestion } from "@tiptap/suggestion";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type { ExtUIEvent } from "@/ui-scripts/types";
import type { MemexContentEntityResolver } from "./content-entity-resolver";
import { hasFocusElsewhere } from "@/utils/has-focus-elsewhere";
import { observeComposerSoftwareKeyboard } from "./t3-composer-keyboard";
import { watchReferenceDisplaySources } from "./reference-display-sources";
import type {
  EditorCommandRequest,
  EditorConfirmEditOptions,
} from "@/features/dashboard/types";
import { createContentEntityResolverFromState } from "./content-entity-resolver";
import type {
  EditorPopupState,
  MemexEditorDependencies,
  MemexEditorLogicProps,
  MemexEditorRef,
  MemexEditorState,
} from "./types";
import { mentionSuggestionPluginKey } from "./suggestion-extensions";
import { createEditorActions } from "./utils/editor-actions";
import { isAskAiDebugEnabled } from "./utils/ask-ai-debug";
import { runPendingEditorCommands } from "./utils/editor-bootstrap";
import { runEditorCommand } from "./utils/editor-commands";
import { createEditorRef } from "./utils/editor-ref";
import { showInputsInEditor } from "./utils/editor-input-sync";
import { blurEditorOnOutsideMouseDown } from "./utils/outside-mouse-down";
import { trimEditorContent } from "./trim-editor-content";
import {
  createInitialEditorState,
  readInitialEditorDocument,
  type InitialEditorDocumentCommand,
} from "./utils/initial-editor-document";
import { convertContentForInputs } from "./utils/editor-runtime-content";
import { blurEditor } from "./utils/editor-focus";
import { type EditorSelectionRange } from "./utils/editor-selection";
import {
  cacheEditorSelectionRange,
  type EditorContext,
  getCurrentLiveEditor,
} from "./utils/live-editor";
import { listenToEditorSelection } from "./utils/editor-listeners";
import { listenToPageImageDrags } from "./utils/page-image-drags";
import {
  type EditorPopup,
  type EditorPopupInteraction,
  handleEditorKeydown,
} from "./utils/editor-keydown";
import { createEditorOptions } from "./utils/editor-options";
import {
  deleteCachedMentionTrigger,
  insertSelectedMention,
  insertSelectedTag,
  type SelectedMention,
} from "./utils/selected-suggestion";

export class MemexEditorLogic extends Logic<
  MemexEditorDependencies & { initialInputs: MemexEditorLogicProps },
  MemexEditorState
> {
  editor: Editor | null = null;
  /** How the editor operations read this Logic. The state stays here. */
  private readonly editorContext: EditorContext = {
    getEditor: () => this.editor,
    deps: this.deps,
    getSignal: () => this.signal,
    getInputs: () => this.currentInputs,
    getLastKnownSelection: () => this.lastKnownSelection,
    setLastKnownSelection: (selection) => {
      this.lastKnownSelection = selection;
    },
    toRuntimeContent: (content) => this.toRuntimeContent(content),
    registerCleanup: (cleanup) => this.registerCleanup(cleanup),
  };
  private readonly actions = createEditorActions(this.editorContext);
  hasInitialized = false;
  private editorWrapper: HTMLDivElement | null = null;
  private softwareKeyboard: ReturnType<
    typeof observeComposerSoftwareKeyboard
  > | null = null;
  private pendingCreatedEditor: Editor | null = null;
  private isMounted = false;
  private draggedPageImageUrl: string | null = null;
  private autoFocusTarget: Editor | null = null;
  private readonly editorBootstrapRequests = new LatestRequest(this.signal);
  private editorBootstrapPromise: Promise<void> | undefined;
  private hasNotifiedInitialDisplayReady = false;
  private hadActiveExternalReferenceSearch = false;
  private readonly initialDocumentCommand: InitialEditorDocumentCommand | null;
  private readonly fallbackContentEntityResolver =
    createContentEntityResolverFromState(() => this.deps.globalLogic.state);
  private initialDocumentContentEntityResolver: MemexContentEntityResolver | null;
  private editorListenersCleanup: (() => void) | null = null;
  private pageImageDragCleanup: (() => void) | null = null;
  private notesOutsideMouseDownCleanup: (() => void) | null = null;
  private editorRefValue: MemexEditorRef | null = null;
  private lastKnownSelection: EditorSelectionRange | null = null;
  private readonly popups: Record<EditorPopup, EditorPopupInteraction> = {
    mention: { isOpen: false, hasInteracted: false },
    tagPicker: { isOpen: false, hasInteracted: false },
  };
  constructor(
    deps: MemexEditorDependencies & {
      initialInputs: MemexEditorLogicProps;
    },
  ) {
    const props = deps.initialInputs;
    const initialDocument = readInitialEditorDocument({ deps, inputs: props });
    super({
      deps,
      initialState: createInitialEditorState({
        deps,
        inputs: props,
        initialDocument,
      }),
    });
    this.initialDocumentCommand = initialDocument?.command ?? null;
    this.initialDocumentContentEntityResolver =
      initialDocument?.contentEntityResolver ?? null;
  }

  protected async onInitialize() {
    this.softwareKeyboard = observeComposerSoftwareKeyboard(
      typeof window === "undefined" ? undefined : window,
    );
    this.registerCleanup(this.softwareKeyboard.dispose);
    this.registerCleanup(
      watchReferenceDisplaySources({
        globalLogic: this.deps.globalLogic,
        getContent: () => this.currentInputs.content,
        isReadOnly: () => !this.currentInputs.editable,
        onChange: () => {
          if (!this.signal.aborted) this.refreshEditorFromInputs();
        },
      }),
    );
    if (!this.hasInitialized && this.currentInputs.events) {
      this.hasInitialized = true;
      this.listen(this.currentInputs.events, (event: ExtUIEvent) => {
        if (
          event.type === "mentionStart" &&
          event.editorInstanceId === this.currentInputs.editorId
        ) {
          cacheEditorSelectionRange(this.editorContext, event.range);
          this.openMentionPopup(event.query, event.position);
        } else if (
          event.type === "mentionClose" &&
          event.editorInstanceId === this.currentInputs.editorId
        ) {
          this.closeMentionPopup();
        } else if (
          event.type === "tagPickerStart" &&
          event.editorInstanceId === this.currentInputs.editorId
        ) {
          this.openTagPickerPopup(event.query, event.position);
        } else if (
          event.type === "tagPickerClose" &&
          event.editorInstanceId === this.currentInputs.editorId
        ) {
          this.closeTagPickerPopup();
        }
      });
    }
  }

  setInitialState(content: Content) {
    if (JSON.stringify(this.state.initialContent) === JSON.stringify(content)) {
      return;
    }
    this.setState({ initialContent: content });
  }

  getInitialDocumentContentEntityResolver(): MemexContentEntityResolver {
    this.initialDocumentContentEntityResolver ??=
      this.getContentEntityResolver();
    return this.initialDocumentContentEntityResolver;
  }

  getRuntimeContent(): Content | undefined {
    return this.convertContent(this.currentInputs.content, () =>
      this.getContentEntityResolver(),
    );
  }

  getInitialDocumentRuntimeContent(): Content | undefined {
    const command = this.initialDocumentCommand;
    return command ? this.toRuntimeContent(command.content) : undefined;
  }

  getEditorInitialContent(): Content | undefined {
    return this.getInitialDocumentRuntimeContent() ?? this.getRuntimeContent();
  }

  private toRuntimeContent(content: Content): Content {
    return this.convertContent(content, () =>
      this.getInitialDocumentContentEntityResolver(),
    );
  }

  private convertContent<T extends Content | undefined>(
    content: T,
    getContentEntityResolver: () => MemexContentEntityResolver,
  ): T | Content {
    if (!content || typeof content === "string") return content;
    return convertContentForInputs({
      content,
      inputs: this.currentInputs,
      deps: this.deps,
      contentEntityResolver: getContentEntityResolver(),
    });
  }

  private getContentEntityResolver(): MemexContentEntityResolver {
    return (
      this.currentInputs.contentEntityResolver ??
      this.fallbackContentEntityResolver
    );
  }

  setEditor(editor: Editor) {
    this.stopEditorListeners();
    this.editor = editor;
    this.editorListenersCleanup = listenToEditorSelection(
      this.editorContext,
      editor,
    );
    this.setState({ isEditorReady: true });
    this.refreshEditorFromInputs();
    this.refreshNotesOutsideMouseDownListener();
  }

  clearEditor(editorToClear?: Editor) {
    if (editorToClear && this.editor && this.editor !== editorToClear) {
      return;
    }

    this.stopEditorListeners();
    this.editor = null;
    this.lastKnownSelection = null;
    this.setState({ isEditorReady: false });
  }

  protected async onCleanup() {
    this.releaseEditorOwnership();
    this.stopEditorListeners();
  }

  private stopEditorListeners() {
    this.editorListenersCleanup?.();
    this.editorListenersCleanup = null;
  }

  private releaseEditorOwnership() {
    this.detachDragListeners();
    this.detachNotesOutsideMouseDownListener();
    if (this.hadActiveExternalReferenceSearch) {
      this.closeExternalReferenceSearch();
    }
    this.unregisterEditorRef();
  }

  private registerEditorRef() {
    this.deps.globalLogic.registerEditor?.(
      this.currentInputs.editorId,
      this.getEditorRef(),
    );
  }

  private unregisterEditorRef() {
    if (
      this.deps.globalLogic.getEditor?.(this.currentInputs.editorId) ===
      this.getEditorRef()
    ) {
      this.deps.globalLogic.registerEditor?.(this.currentInputs.editorId, null);
    }
  }

  setEditorWrapper = (wrapper: HTMLDivElement | null) => {
    this.editorWrapper = wrapper;
    this.isMounted = wrapper != null;
    if (wrapper) {
      this.attachDragListeners();
      this.refreshNotesOutsideMouseDownListener();
      if (this.editor) {
        this.registerEditorRef();
      }
      const pendingEditor = this.pendingCreatedEditor;
      if (pendingEditor) {
        this.pendingCreatedEditor = null;
        void this.handleCreatedEditor(pendingEditor);
      }
    } else {
      this.releaseEditorOwnership();
    }
  };

  refreshEditorFromInputs() {
    const editor = getCurrentLiveEditor(this.editorContext);
    const runtimeContent = this.getRuntimeContent();
    if (runtimeContent != null) {
      this.setInitialState(runtimeContent);
    }
    if (!editor) return;

    showInputsInEditor(this.editorContext, {
      editor,
      runtimeContent,
      canReplaceContent:
        this.state.isInitialCommandBootstrapComplete &&
        this.state.bootstrapEditorState !== "running",
    });

    if (!this.currentInputs.focusWhenReady) {
      this.autoFocusTarget = null;
    } else if (this.autoFocusTarget !== editor) {
      this.autoFocusTarget = editor;
      if (!(this.currentInputs.keepOtherFocus && hasFocusElsewhere())) {
        this.focusWithoutHostScroll(true);
      }
    }
    this.refreshNotesOutsideMouseDownListener();
  }

  private refreshNotesOutsideMouseDownListener() {
    this.detachNotesOutsideMouseDownListener();
    const wrapper = this.editorWrapper;
    const editor = getCurrentLiveEditor(this.editorContext);
    if (this.currentInputs.context !== "notes" || !wrapper || !editor) return;
    this.notesOutsideMouseDownCleanup = blurEditorOnOutsideMouseDown({
      wrapper,
      editor,
    });
  }

  private detachNotesOutsideMouseDownListener() {
    this.notesOutsideMouseDownCleanup?.();
    this.notesOutsideMouseDownCleanup = null;
  }

  private readonly forgetDraggedPageImage = () => {
    this.draggedPageImageUrl = null;
  };

  private attachDragListeners() {
    this.pageImageDragCleanup ??= listenToPageImageDrags((imageUrl) => {
      this.draggedPageImageUrl = imageUrl;
    });
  }

  private detachDragListeners() {
    this.pageImageDragCleanup?.();
    this.pageImageDragCleanup = null;
  }

  getEditorRef(): MemexEditorRef {
    this.editorRefValue ??= createEditorRef(this.editorContext, this.actions, {
      confirmEdit: (options) => this.confirmEditFromRef(options),
      cancelEdit: () => this.onCancel(true),
      executeEditorCommand: this.executeEditorCommand,
    });
    return this.editorRefValue;
  }

  private confirmEditFromRef(options?: EditorConfirmEditOptions) {
    if (isAskAiDebugEnabled()) {
      this.deps.services.logger.debug("[AskAI][memex-editor-ref] confirmEdit", {
        editorId: this.currentInputs.editorId,
      });
    }
    this.confirmEdit(options ?? true);
  }

  executeEditorCommand = (request: EditorCommandRequest): Promise<boolean> =>
    runEditorCommand(this.editorContext, {
      request,
      actions: this.actions,
      confirmEdit: (options) => this.confirmEdit(options),
    });

  getEditorOptions(props = this.currentInputs) {
    return createEditorOptions(this.editorContext, {
      props,
      content: this.getEditorInitialContent(),
      onCreate: (editor) => this.handleTiptapCreate(editor),
      onKeydown: this.handleCentralizedKeydown,
      getContentEntityResolver: () => this.getContentEntityResolver(),
      getDraggedPageImageUrl: () => this.draggedPageImageUrl,
      onImageDropEnd: this.forgetDraggedPageImage,
    });
  }

  private handleTiptapCreate(editor: Editor) {
    if (isAskAiDebugEnabled()) {
      this.deps.services.logger.debug("[AskAI][memex-editor] tiptap onCreate", {
        editorId: this.currentInputs.editorId,
        hasMounted: this.isMounted,
      });
    }
    (editor as Editor & { editorId: string }).editorId =
      this.currentInputs.editorId;
    editor.on("destroy", () => this.handleTiptapDestroy(editor));
    if (this.isMounted) {
      void this.handleCreatedEditor(editor);
    } else {
      this.pendingCreatedEditor = editor;
    }
  }

  private handleTiptapDestroy(editor: Editor) {
    if (isAskAiDebugEnabled()) {
      this.deps.services.logger.debug("[AskAI][memex-editor] tiptap destroy", {
        editorId: this.currentInputs.editorId,
      });
    }
    this.clearEditor(editor);
    this.unregisterEditorRef();
  }

  private async handleCreatedEditor(editor: Editor) {
    if (this.signal.aborted) return;
    if (
      this.editor === editor &&
      this.state.isInitialCommandBootstrapComplete
    ) {
      return;
    }
    if (isAskAiDebugEnabled()) {
      this.deps.services.logger.debug(
        "[AskAI][memex-editor] handleCreatedEditor:start",
        {
          editorId: this.currentInputs.editorId,
        },
      );
    }
    const signal = this.editorBootstrapRequests.start();
    if (this.editorBootstrapPromise) {
      await this.editorBootstrapPromise;
    }
    if (signal.aborted) return;
    this.setEditor(editor);
    this.registerEditorRef();
    this.editorBootstrapPromise = this.executeTask(
      "bootstrapEditor",
      async () => {
        try {
          await this.drainPendingEditorCommands(editor, signal);
        } finally {
          if (!signal.aborted) {
            this.setState({
              isInitialCommandBootstrapComplete: true,
            });
            this.currentInputs.onEditorReady?.(editor);
          }
        }
      },
    );
    await this.editorBootstrapPromise;
  }

  private notifyInitialDisplayReady() {
    this.setState({ isInitialDocumentPaintReady: true });
    if (this.hasNotifiedInitialDisplayReady) return;
    this.hasNotifiedInitialDisplayReady = true;
    this.currentInputs.onInitialDisplayReady?.();
  }

  private drainPendingEditorCommands(editor: Editor, signal: AbortSignal) {
    return runPendingEditorCommands(this.editorContext, {
      editor,
      signal,
      initialCommand: this.initialDocumentCommand,
      getEditorWrapper: () => this.editorWrapper,
      executeCommand: this.executeEditorCommand,
      onDisplayReady: () => this.notifyInitialDisplayReady(),
    });
  }

  handleMentionSelect = (params: SelectedMention) => {
    const editor = getCurrentLiveEditor(this.editorContext);
    if (!editor) return;
    this.closeMentionPopup();
    insertSelectedMention(this.editorContext, editor, params);
  };

  handleTagPickerSelect = async (tag: TagEntity) => {
    const editor = getCurrentLiveEditor(this.editorContext);
    if (!editor) return;
    this.closeTagPickerPopup();
    insertSelectedTag(this.editorContext, editor, tag);
  };

  closeMentionPopupAndEmit = () => {
    this.closeMentionPopup();
    this.currentInputs.events?.emitDetached({
      type: "mentionClose",
      editorInstanceId: this.currentInputs.editorId,
    });
  };

  closeTagPickerPopupAndEmit = () => {
    this.closeTagPickerPopup();
    this.currentInputs.events?.emitDetached({
      type: "tagPickerClose",
      editorInstanceId: this.currentInputs.editorId,
    });
  };

  confirmEdit(externalOrOptions?: boolean | EditorConfirmEditOptions) {
    const external = externalOrOptions === true;
    const options =
      typeof externalOrOptions === "object" ? externalOrOptions : undefined;
    blurEditor(this.editor);
    if (!external) {
      this.currentInputs.onConfirm(options);
    }
  }
  onCancel(external?: boolean) {
    blurEditor(this.editor);
    if (!external) {
      this.currentInputs.onCancel();
    }
    if (!this.state.initialContent) return;
    this.editor?.commands.setContent(this.state.initialContent);
  }

  consumeCachedMentionTriggerRange() {
    deleteCachedMentionTrigger(this.editorContext);
  }

  openMentionPopup(query: string, position: { x: number; y: number }) {
    this.setMentionState({
      isActive: true,
      query,
      position,
    });
    this.openExternalReferenceSearch();
  }

  closeMentionPopup() {
    this.setMentionState(null);
  }

  private openExternalReferenceSearch() {
    if (
      !this.currentInputs.onReferenceSearchStateChange ||
      this.hadActiveExternalReferenceSearch ||
      !this.state.mentionState?.isActive
    ) {
      return;
    }
    this.hadActiveExternalReferenceSearch = true;
    this.currentInputs.onReferenceSearchStateChange({
      editorId: this.currentInputs.editorId,
      onClose: this.closeExternalReferenceSearchFromOverlay,
    });
    const editor = getCurrentLiveEditor(this.editorContext);
    if (editor) exitSuggestion(editor.view, mentionSuggestionPluginKey);
    this.consumeCachedMentionTriggerRange();
  }

  closeExternalReferenceSearch = () => {
    this.hadActiveExternalReferenceSearch = false;
    this.currentInputs.onReferenceSearchStateChange?.(null);
  };

  private closeExternalReferenceSearchFromOverlay = () => {
    this.closeMentionPopupAndEmit();
    this.closeExternalReferenceSearch();
  };

  openTagPickerPopup(query: string, position: { x: number; y: number }) {
    this.setTagPickerState({
      isActive: true,
      query,
      position,
    });
  }

  closeTagPickerPopup() {
    this.setTagPickerState(null);
  }

  private setMentionState(state: EditorPopupState) {
    this.setState({ mentionState: state });
    this.notePopupState("mention", state);
  }

  private setTagPickerState(state: EditorPopupState) {
    this.setState({ tagPickerState: state });
    this.notePopupState("tagPicker", state);
  }

  private notePopupState(popup: EditorPopup, state: EditorPopupState) {
    this.popups[popup].isOpen = state?.isActive || false;
    if (!state?.isActive) this.popups[popup].hasInteracted = false;
  }

  handleCentralizedKeydown = (event: KeyboardEvent): boolean =>
    handleEditorKeydown(this.editorContext, {
      event,
      popups: this.popups,
      onPopupInteraction: (popup) => {
        this.popups[popup].hasInteracted = true;
      },
      isSoftwareKeyboardOpen: () => this.softwareKeyboard?.isOpen() === true,
      confirmEdit: (options) => this.confirmEdit(options),
    });

  insertReferenceContent = this.actions.insertReferenceContent;
  insertMentionFromEntity = this.actions.insertMentionFromEntity;
  insertTagReference = this.actions.insertTagReference;
  focus = this.actions.focus;
  focusWithoutHostScroll = this.actions.focusWithoutHostScroll;
  focusEndWithoutHostScroll = this.actions.focusEndWithoutHostScroll;
  getEditorJSONState = this.actions.getEditorJSONState;
  getSelectedText = this.actions.getSelectedText;
  insertVoiceProcessingPlaceholder =
    this.actions.insertVoiceProcessingPlaceholder;
  replaceVoiceProcessingPlaceholder =
    this.actions.replaceVoiceProcessingPlaceholder;
  removeVoiceProcessingPlaceholder =
    this.actions.removeVoiceProcessingPlaceholder;
  getEditorHtmlState = this.actions.getEditorHtmlState;
  setContent = this.actions.setContent;
  addMention = this.actions.addMention;
  appendContent = this.actions.appendContent;
  appendStructuredContent = this.actions.appendStructuredContent;
  insertStructuredContentAtCursor =
    this.actions.insertStructuredContentAtCursor;
  appendText = this.actions.appendText;
  clearContent = this.actions.clearContent;
  onBlur = this.actions.onBlur;
  isEmpty = this.actions.isEmpty;
  isEditable = this.actions.isEditable;
  getEditorId = this.actions.getEditorId;
  updateReferenceNodeAttrs = this.actions.updateReferenceNodeAttrs;
  insertAndUploadImage = this.actions.insertAndUploadImage;
  insertImageFromBase64 = this.actions.insertImageFromBase64;
  trimEditorContent = trimEditorContent;
}
