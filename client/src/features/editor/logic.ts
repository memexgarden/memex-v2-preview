import {
  countReferenceNodes,
  countRenderedReferenceNodes,
} from "./reference-node-count";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { LatestRequest } from "@app/common/features/cancellation/latest-request";
import { type Content, type Editor, type JSONContent } from "@tiptap/react";
import { exitSuggestion } from "@tiptap/suggestion";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type { ExtUIContextType, ExtUIEvent } from "@/ui-scripts/types";
import {
  normalizeDocForStorage,
  type MemexReferenceStorageAttrs,
} from "./utils/reference-storage";
import type { MemexContentEntityResolver } from "./content-entity-resolver";
import { hasFocusElsewhere } from "@/utils/has-focus-elsewhere";
import { removeVoiceProcessingPlaceholder } from "./extensions/voice-processing-placeholder-extension";
import { observeComposerSoftwareKeyboard } from "./t3-composer-keyboard";
import { executeEditorCommandRequest } from "./editor-command-runner";
import { watchReferenceDisplaySources } from "./reference-display-sources";
import type {
  EditorCommandRequest,
  EditorConfirmEditOptions,
} from "@/features/dashboard/types";
import { createContentEntityResolverFromState } from "./content-entity-resolver";
import type {
  AddMentionOptions,
  MemexEditorDependencies,
  MemexEditorLogicProps,
  MemexEditorRef,
} from "./types";
import { mentionSuggestionPluginKey } from "./suggestion-extensions";
import { trimEditorContent } from "./trim-editor-content";
import {
  createContentEntityResolverWithAdditionalEntities,
  getInitialEditorDocumentCommand,
  type InitialEditorDocumentCommand,
} from "./utils/initial-editor-document";
import { addEditorMention } from "./utils/add-editor-mention";
import {
  convertContentForInputs,
  readEditorHtml,
} from "./utils/editor-runtime-content";
import {
  insertReferenceContent,
  insertMentionFromEntity,
  insertTagReference,
  type InsertMentionParams,
  type InsertReferenceOptions,
  type InsertTagParams,
} from "./utils/insert-editor-reference";
import {
  appendHtmlContent,
  appendStructuredContent,
  appendText,
  clearEditorContent,
  insertStructuredContentAtCursor,
  setEditorContent,
} from "./utils/editor-content-edits";
import {
  insertVoicePlaceholder,
  removeVoicePlaceholder,
  replaceVoicePlaceholder,
} from "./utils/voice-placeholder";
import { isMeaningfullyEmpty } from "./utils/editor-document-content";
import {
  blurEditor,
  focusEditor,
  focusEditorEndWithoutHostScroll,
  focusEditorWithoutHostScroll,
  moveIntoEmptyParagraphAfterReference,
} from "./utils/editor-focus";
import { type EditorSelectionRange } from "./utils/editor-selection";
import {
  cacheEditorSelectionRange,
  captureCurrentSelection,
  type EditorContext,
  getCurrentLiveEditor,
  readSelectedText,
} from "./utils/live-editor";
import {
  type InsertImageParams,
  insertAndUploadImage,
  insertImageFromBase64,
  updateReferenceNodeAttrs,
} from "./utils/editor-image-upload";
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
import { waitForAnimationFrame } from "./utils/wait-for-animation-frame";

type PopupState = {
  isActive: boolean;
  query: string;
  position: { x: number; y: number };
} | null;

interface MemexEditorState {
  bootstrapEditorState: TaskState;
  bootstrapEditorError: string | null;
  isEditorReady: boolean;
  pendingEdits: boolean;
  initialContent?: Content;
  mentionState: PopupState;
  tagPickerState: PopupState;
  isInitialCommandBootstrapComplete: boolean;
  isInitialDocumentPaintReady: boolean;
}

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
  private initialDocumentCommand:
    InitialEditorDocumentCommand | null | undefined;
  private fallbackContentEntityResolver: {
    globalLogic: ExtUIContextType["globalLogic"];
    resolver: MemexContentEntityResolver;
  } | null = null;
  private initialDocumentContentEntityResolver: MemexContentEntityResolver | null =
    null;
  private pageImageDragCleanup: (() => void) | null = null;
  private notesOutsideMouseDownCleanup: (() => void) | null = null;
  private editorRefValue: MemexEditorRef | null = null;
  private lastKnownSelection: EditorSelectionRange | null = null;
  private readonly popups: Record<EditorPopup, EditorPopupInteraction> = {
    mention: { isOpen: false, hasInteracted: false },
    tagPicker: { isOpen: false, hasInteracted: false },
  };
  private readonly handleEditorSelectionUpdate = ({
    editor,
  }: {
    editor: Editor;
  }) => {
    captureCurrentSelection(this.editorContext, editor);
  };
  private readonly handleEditorBlur = ({ editor }: { editor: Editor }) => {
    captureCurrentSelection(this.editorContext, editor);
  };
  private readonly handleEditorFocus = ({ editor }: { editor: Editor }) => {
    if (this.currentInputs.context === "notes" && editor.isEditable) {
      this.deps.globalLogic.setActiveEditorId(this.currentInputs.editorId);
    }
    this.currentInputs.onFocus?.();
    moveIntoEmptyParagraphAfterReference(editor);
  };

  constructor(
    deps: MemexEditorDependencies & {
      initialInputs: MemexEditorLogicProps;
    },
  ) {
    const props = deps.initialInputs;
    const initialDocumentCommand = getInitialEditorDocumentCommand({
      globalLogic: deps.globalLogic,
      editorId: props.editorId,
    });
    const initialDocumentContentEntityResolver =
      createContentEntityResolverWithAdditionalEntities({
        resolver:
          props.contentEntityResolver ??
          createContentEntityResolverFromState(() => deps.globalLogic.state),
        contentEntities: initialDocumentCommand?.contentEntities,
      });
    const initialDocumentRuntimeContent = initialDocumentCommand
      ? convertContentForInputs({
          content: initialDocumentCommand.content,
          inputs: props,
          deps: deps,
          contentEntityResolver: initialDocumentContentEntityResolver,
        })
      : undefined;
    super({
      deps,
      initialState: {
        bootstrapEditorState: "pristine",
        bootstrapEditorError: null,
        isEditorReady: false,
        pendingEdits: false,
        initialContent: initialDocumentRuntimeContent ?? props.content,
        mentionState: null,
        tagPickerState: null,
        isInitialCommandBootstrapComplete:
          deps.globalLogic.hasPendingEditorCommands?.(props.editorId) !== true,
        isInitialDocumentPaintReady:
          countReferenceNodes(initialDocumentRuntimeContent as JSONContent) ===
          0,
      },
    });
    this.initialDocumentCommand = initialDocumentCommand;
    if (initialDocumentCommand) {
      this.initialDocumentContentEntityResolver =
        initialDocumentContentEntityResolver;
    }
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
    if (this.initialDocumentContentEntityResolver) {
      return this.initialDocumentContentEntityResolver;
    }
    this.initialDocumentContentEntityResolver =
      createContentEntityResolverWithAdditionalEntities({
        resolver: this.getContentEntityResolver(),
        contentEntities: this.getInitialDocumentCommand()?.contentEntities,
      });
    return this.initialDocumentContentEntityResolver;
  }

  getRuntimeContent(): Content | undefined {
    const content = this.currentInputs.content;
    if (!content || typeof content === "string") return content;
    return convertContentForInputs({
      content,
      inputs: this.currentInputs,
      deps: this.deps,
      contentEntityResolver: this.getContentEntityResolver(),
    });
  }

  getInitialDocumentRuntimeContent(): Content | undefined {
    const command = this.getInitialDocumentCommand();
    if (!command) return undefined;
    return convertContentForInputs({
      content: command.content,
      inputs: this.currentInputs,
      deps: this.deps,
      contentEntityResolver: this.getInitialDocumentContentEntityResolver(),
    });
  }

  getEditorInitialContent(): Content | undefined {
    return this.getInitialDocumentRuntimeContent() ?? this.getRuntimeContent();
  }

  private getInitialDocumentCommand(): InitialEditorDocumentCommand | null {
    if (this.initialDocumentCommand === undefined) {
      this.initialDocumentCommand = getInitialEditorDocumentCommand({
        globalLogic: this.deps.globalLogic,
        editorId: this.currentInputs.editorId,
      });
    }
    return this.initialDocumentCommand;
  }

  private getContentEntityResolver(): MemexContentEntityResolver {
    if (this.currentInputs.contentEntityResolver) {
      return this.currentInputs.contentEntityResolver;
    }
    if (
      !this.fallbackContentEntityResolver ||
      this.fallbackContentEntityResolver.globalLogic !== this.deps.globalLogic
    ) {
      this.fallbackContentEntityResolver = {
        globalLogic: this.deps.globalLogic,
        resolver: createContentEntityResolverFromState(
          () => this.deps.globalLogic.state,
        ),
      };
    }
    return this.fallbackContentEntityResolver.resolver;
  }

  setEditor(editor: Editor) {
    if (this.editor && this.editor !== editor) {
      this.detachEditorListeners(this.editor);
    }
    this.editor = editor;
    this.attachEditorListeners(editor);
    this.setState({ isEditorReady: true });
    this.refreshEditorFromInputs();
    this.refreshNotesOutsideMouseDownListener();
  }

  clearEditor(editorToClear?: Editor) {
    if (editorToClear && this.editor && this.editor !== editorToClear) {
      return;
    }

    const activeEditor = editorToClear ?? this.editor;
    if (activeEditor) {
      this.detachEditorListeners(activeEditor);
    }
    this.editor = null;
    this.lastKnownSelection = null;
    this.setState({ isEditorReady: false });
  }

  private attachEditorListeners(editor: Editor) {
    editor.on("selectionUpdate", this.handleEditorSelectionUpdate);
    editor.on("blur", this.handleEditorBlur);
    editor.on("focus", this.handleEditorFocus);
  }

  private detachEditorListeners(editor: Editor) {
    editor.off("selectionUpdate", this.handleEditorSelectionUpdate);
    editor.off("blur", this.handleEditorBlur);
    editor.off("focus", this.handleEditorFocus);
  }

  protected async onCleanup() {
    this.releaseEditorOwnership();
    if (this.editor) this.detachEditorListeners(this.editor);
  }

  private releaseEditorOwnership() {
    this.detachDragListeners();
    this.detachNotesOutsideMouseDownListener();
    if (this.hadActiveExternalReferenceSearch) {
      this.closeExternalReferenceSearch();
    }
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
        this.deps.globalLogic.registerEditor?.(
          this.currentInputs.editorId,
          this.getEditorRef(),
        );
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

    if (this.currentInputs.highlightQuery !== undefined) {
      const searchHighlight = editor.extensionManager.extensions.find(
        (extension) => extension.name === "searchHighlight",
      );
      if (searchHighlight) {
        searchHighlight.options.query = this.currentInputs.highlightQuery;
      }
      editor.view.dispatch(editor.state.tr);
    }
    // Tiptap emits an update on every setEditable call, which reaches
    // onContentChanged; a host that stores the content then renders again.
    const editable = !!this.currentInputs.editable;
    if (editor.isEditable !== editable) editor.setEditable(editable);

    const isActiveEditor =
      this.deps.globalLogic.state.activeEditorId ===
      this.currentInputs.editorId;
    const shouldSyncEditorContent =
      this.state.isInitialCommandBootstrapComplete &&
      this.state.bootstrapEditorState !== "running" &&
      this.currentInputs.isStreaming !== true &&
      !this.currentInputs.editable &&
      !isActiveEditor;
    if (
      shouldSyncEditorContent &&
      runtimeContent != null &&
      JSON.stringify(editor.getJSON()) !== JSON.stringify(runtimeContent)
    ) {
      editor.commands.setContent(runtimeContent);
    }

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
    const ownerDocument = wrapper?.ownerDocument;
    if (
      this.currentInputs.context !== "notes" ||
      !wrapper ||
      !editor ||
      !ownerDocument
    ) {
      return;
    }
    const onMouseDown = (event: MouseEvent) => {
      if (event.composedPath().includes(wrapper)) return;
      const selection = ownerDocument.getSelection();
      const hasEditorSelection =
        selection != null &&
        (wrapper.contains(selection.anchorNode) ||
          wrapper.contains(selection.focusNode));
      if (!editor.isFocused && !hasEditorSelection) return;
      editor.view.dom.blur();
      selection?.removeAllRanges();
    };
    ownerDocument.addEventListener("mousedown", onMouseDown, true);
    this.notesOutsideMouseDownCleanup = () =>
      ownerDocument.removeEventListener("mousedown", onMouseDown, true);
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
    if (this.editorRefValue) return this.editorRefValue;
    this.editorRefValue = {
      isReady: () => this.editor != null,
      waitUntilReady: (timeoutMs = 5000) => this.waitUntilReady(timeoutMs),
      focus: this.focus,
      focusWithoutHostScroll: this.focusWithoutHostScroll,
      focusEndWithoutHostScroll: this.focusEndWithoutHostScroll,
      getEditorJSONState: this.getEditorJSONState,
      getEditorHtmlState: () =>
        this.getEditorHtmlState(this.currentInputs.type),
      getSelectedText: this.getSelectedText,
      insertVoiceProcessingPlaceholder: this.insertVoiceProcessingPlaceholder,
      replaceVoiceProcessingPlaceholder: this.replaceVoiceProcessingPlaceholder,
      removeVoiceProcessingPlaceholder: this.removeVoiceProcessingPlaceholder,
      setContent: (content) => this.setContent(this.toRuntimeContent(content)),
      insertStructuredContentAtCursor: (content, options) =>
        this.insertStructuredContentAtCursor(
          this.toRuntimeContent(content),
          options,
        ),
      appendStructuredContent: this.appendStructuredContent,
      appendText: this.appendText,
      addMention: (mention, options) =>
        this.addMention(mention, this.currentInputs.type, options),
      appendContent: this.appendContent,
      getEditorId: this.getEditorId,
      insertImageFromBase64: this.insertImageFromBase64,
      clearContent: this.clearContent,
      confirmEdit: (options) => this.confirmEditFromRef(options),
      executeEditorCommand: this.executeEditorCommand,
      cancelEdit: () => this.onCancel(true),
      onBlur: this.onBlur,
      isEmpty: this.isEmpty,
      isFocused: () => this.editor?.isFocused === true,
      isEditable: this.isEditable,
      setAnimationEnabled: (enabled) =>
        this.editor?.commands.setAnimationEnabled(enabled),
      resetSegmentIndex: () => this.editor?.commands.resetSegmentIndex(),
    };
    return this.editorRefValue;
  }

  private async waitUntilReady(timeoutMs: number) {
    const startedAt = Date.now();
    while (this.editor == null && !this.signal.aborted) {
      if (Date.now() - startedAt >= timeoutMs) {
        throw new Error(`Editor ${this.currentInputs.editorId} is not ready`);
      }
      await new Promise<void>((resolve) => {
        const finish = () => {
          globalThis.clearTimeout(timer);
          this.signal.removeEventListener("abort", finish);
          resolve();
        };
        const timer = globalThis.setTimeout(finish, 25);
        this.signal.addEventListener("abort", finish, { once: true });
      });
    }
  }

  private toRuntimeContent(content: Content): Content {
    if (!content || typeof content === "string") return content;
    return convertContentForInputs({
      content,
      inputs: this.currentInputs,
      deps: this.deps,
      contentEntityResolver: this.getInitialDocumentContentEntityResolver(),
    });
  }

  private isAskAiDebugEnabled(): boolean {
    return (
      (
        globalThis as typeof globalThis & {
          __MEMEX_DEBUG_ASK_AI?: boolean;
        }
      ).__MEMEX_DEBUG_ASK_AI === true ||
      globalThis.localStorage?.getItem("__MEMEX_DEBUG_ASK_AI") === "true"
    );
  }

  private confirmEditFromRef(options?: EditorConfirmEditOptions) {
    if (this.isAskAiDebugEnabled()) {
      this.deps.services.logger.debug("[AskAI][memex-editor-ref] confirmEdit", {
        editorId: this.currentInputs.editorId,
      });
    }
    this.confirmEdit(options ?? true);
  }

  executeEditorCommand = async (
    request: EditorCommandRequest,
  ): Promise<boolean> => {
    const signal = this.signal;
    if (this.isAskAiDebugEnabled()) {
      this.deps.services.logger.debug(
        "[AskAI][memex-editor-ref] executeEditorCommand:start",
        {
          editorId: this.currentInputs.editorId,
          logicEditorReady: this.editor != null,
        },
      );
    }
    if (request.requireReady === true) {
      await this.waitUntilReady(request.timeoutMs ?? 5000);
    }
    const result = await executeEditorCommandRequest({
      logger: this.deps.services.logger,
      request,
      editorId: this.currentInputs.editorId,
      actions: this.currentInputs.commandActions,
      events: this.currentInputs.events,
      editor: {
        focus: this.focus,
        focusWithoutHostScroll: this.focusWithoutHostScroll,
        focusEndWithoutHostScroll: this.focusEndWithoutHostScroll,
        setContent: (content) =>
          this.setContent(this.toRuntimeContent(content)),
        appendContent: this.appendContent,
        addMention: (mention) =>
          this.addMention(mention, this.currentInputs.type),
        clearContent: this.clearContent,
        confirmEdit: (options) => this.confirmEdit(options),
        isEmpty: this.isEmpty,
      },
    });
    if (!signal.aborted && this.isAskAiDebugEnabled()) {
      this.deps.services.logger.debug(
        "[AskAI][memex-editor-ref] executeEditorCommand:result",
        {
          editorId: this.currentInputs.editorId,
          result,
        },
      );
    }
    return result;
  };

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
    if (this.isAskAiDebugEnabled()) {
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
    if (this.isAskAiDebugEnabled()) {
      this.deps.services.logger.debug("[AskAI][memex-editor] tiptap destroy", {
        editorId: this.currentInputs.editorId,
      });
    }
    this.clearEditor(editor);
    if (
      this.deps.globalLogic.getEditor?.(this.currentInputs.editorId) ===
      this.getEditorRef()
    ) {
      this.deps.globalLogic.registerEditor?.(this.currentInputs.editorId, null);
    }
  }

  private async handleCreatedEditor(editor: Editor) {
    if (this.signal.aborted) return;
    if (
      this.editor === editor &&
      this.state.isInitialCommandBootstrapComplete
    ) {
      return;
    }
    if (this.isAskAiDebugEnabled()) {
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
    this.deps.globalLogic.registerEditor?.(
      this.currentInputs.editorId,
      this.getEditorRef(),
    );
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

  private async waitForRenderedReferenceDom(
    createdEditor: Editor,
    signal: AbortSignal,
    expectedReferenceCount = countReferenceNodes(
      createdEditor.getJSON() as JSONContent,
    ),
  ) {
    if (expectedReferenceCount === 0) return;
    for (let attempts = 0; attempts < 4 && !signal.aborted; attempts++) {
      await waitForAnimationFrame(signal);
      if (
        countRenderedReferenceNodes(this.editorWrapper) >=
        expectedReferenceCount
      )
        return;
    }
  }

  private notifyInitialDisplayReady() {
    this.setState({ isInitialDocumentPaintReady: true });
    if (this.hasNotifiedInitialDisplayReady) return;
    this.hasNotifiedInitialDisplayReady = true;
    this.currentInputs.onInitialDisplayReady?.();
  }

  private async drainPendingEditorCommands(
    createdEditor: Editor,
    signal: AbortSignal,
  ) {
    const commands =
      this.deps.globalLogic.getPendingEditorCommands?.(
        this.currentInputs.editorId,
      ) ?? [];
    if (commands.length === 0) {
      await this.waitForRenderedReferenceDom(createdEditor, signal);
      await waitForAnimationFrame(signal);
      if (signal.aborted) return;
      this.notifyInitialDisplayReady();
      return;
    }
    for (const command of commands) {
      try {
        const initialCommand = this.getInitialDocumentCommand();
        const isInitial =
          initialCommand != null &&
          (command === initialCommand.command ||
            (typeof command.id === "number" &&
              command.id === initialCommand.command.id));
        if (isInitial && initialCommand) {
          await waitForAnimationFrame(signal);
          const contentCommand: EditorCommandRequest = {
            ...command,
            requireEmpty: false,
            operations: [
              {
                type: "setDocumentContent",
                content: initialCommand.content,
                contentEntities: initialCommand.contentEntities,
              },
            ],
          };
          if (
            contentCommand.operations.length > 0 &&
            !(await this.executeEditorCommand(contentCommand))
          )
            continue;
          await this.waitForRenderedReferenceDom(createdEditor, signal);
          await waitForAnimationFrame(signal);
        }
        const commandToExecute: EditorCommandRequest =
          isInitial && initialCommand
            ? {
                ...command,
                requireEmpty: false,
                operations: command.operations.filter(
                  (operation) =>
                    !initialCommand.bootstrappedOperations.includes(operation),
                ),
              }
            : command;
        if (commandToExecute.operations.length > 0) {
          if (!(await this.executeEditorCommand(commandToExecute))) continue;
          await this.waitForRenderedReferenceDom(createdEditor, signal);
          await waitForAnimationFrame(signal);
        }
        if (typeof command.id === "number") {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the command already ran, so the next editor must not run it again
          this.deps.globalLogic.acknowledgePendingEditorCommands?.(
            this.currentInputs.editorId,
            [command.id],
          );
        }
      } catch (error) {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the failure of a queued command is logged also when its editor closed
        this.deps.services.logger.error(
          "Error executing pending editor command",
          { error },
        );
      }
    }
    if (signal.aborted) return;
    this.notifyInitialDisplayReady();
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

  private setMentionState(state: PopupState) {
    this.setState({ mentionState: state });
    this.notePopupState("mention", state);
  }

  private setTagPickerState(state: PopupState) {
    this.setState({ tagPickerState: state });
    this.notePopupState("tagPicker", state);
  }

  private notePopupState(popup: EditorPopup, state: PopupState) {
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

  insertReferenceContent = (
    attrs: MemexReferenceStorageAttrs,
    editorRole: "user" | "assistant",
    options?: InsertReferenceOptions,
  ) => insertReferenceContent(this.editorContext, attrs, editorRole, options);

  insertMentionFromEntity = (params: InsertMentionParams) =>
    insertMentionFromEntity(this.editorContext, params);

  insertTagReference = (params: InsertTagParams) =>
    insertTagReference(this.editorContext, params);

  focus = (force?: boolean) => focusEditor(this.editorContext, force);

  focusWithoutHostScroll = (force?: boolean) =>
    focusEditorWithoutHostScroll(this.editorContext, force);

  focusEndWithoutHostScroll = (force?: boolean) =>
    focusEditorEndWithoutHostScroll(this.editorContext, force);

  getEditorJSONState = () => {
    const doc = this.editor?.getJSON() || {
      type: "doc",
      content: [],
    };
    return normalizeDocForStorage(doc);
  };

  getSelectedText = () => readSelectedText(this.editorContext);

  insertVoiceProcessingPlaceholder = (params: { id: string; label: string }) =>
    insertVoicePlaceholder(this.editorContext, params);

  replaceVoiceProcessingPlaceholder = (id: string, content: Content) =>
    replaceVoicePlaceholder(this.editorContext, id, content);

  removeVoiceProcessingPlaceholder = (id: string) =>
    removeVoicePlaceholder(this.editorContext, id);

  getEditorHtmlState = (editorRole?: "user" | "assistant") =>
    readEditorHtml(this.editorContext, editorRole);

  setContent = (content: Content) =>
    setEditorContent(this.editorContext, content);

  addMention = (
    mention: MemexReferenceStorageAttrs,
    editorRole?: "user" | "assistant",
    options?: AddMentionOptions,
  ) => addEditorMention(this.editorContext, mention, editorRole, options);

  appendContent = (htmlContent: string) =>
    appendHtmlContent(this.editorContext, htmlContent);

  appendStructuredContent = (content: Content) =>
    appendStructuredContent(this.editorContext, content);

  insertStructuredContentAtCursor = (
    content: Content,
    options?: { startOnNewLine?: boolean },
  ) => insertStructuredContentAtCursor(this.editorContext, content, options);

  appendText = (text: string) => appendText(this.editorContext, text);

  clearContent = () => clearEditorContent(this.editorContext);

  onBlur = () => {
    this.editor?.commands.blur();
  };

  isEmpty = () => {
    return isMeaningfullyEmpty(this.editor);
  };

  isEditable = () => {
    if (!this.editor) return false;
    return this.editor.isEditable;
  };

  getEditorId = () => this.currentInputs.editorId;

  updateReferenceNodeAttrs(
    contentId: string,
    updates: Record<string, unknown>,
  ) {
    updateReferenceNodeAttrs(this.editorContext, contentId, updates);
  }

  insertAndUploadImage = (params: InsertImageParams) =>
    insertAndUploadImage(this.editorContext, params);

  insertImageFromBase64 = (imageBase64: string) =>
    insertImageFromBase64(this.editorContext, imageBase64);

  trimEditorContent = trimEditorContent;
}
