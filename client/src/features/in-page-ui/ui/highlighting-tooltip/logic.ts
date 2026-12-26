import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type { HighlightingTooltipLogicState } from "./floating-style-types";
export type { HighlightingTooltipLogicState } from "./floating-style-types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import {
  createMobileHotkeyDiagnosticRuntimeId,
  postMobileHotkeyDiagnostic,
} from "@/features/core/utils/mobile-hotkey-diagnostics";
import {
  registerHighlightingTooltipShortcutConsumer,
  unregisterHighlightingTooltipShortcutConsumer,
  getHighlightingTooltipShortcutConsumer,
} from "./shortcut-consumers";
import type {
  AskAISource,
  HighlightingTooltipCore,
  HighlightingTooltipDeps,
} from "./tooltip-core";
import { createTooltipPositioning } from "./tooltip-positioning";
import { createTooltipUndo } from "./tooltip-undo";
import { deleteClickedHighlight } from "./highlight-deletion";
import {
  createTooltipHighlightEffect,
  type CreateHighlightProps,
} from "./highlight-creation";
import { askAIAboutSelectionEffect } from "./tooltip-ask-ai";
import { getDefaultHighlightColor } from "../../utils/highlight-tooltip-settings";
import { bindTooltipDocumentListeners } from "./tooltip-document-listeners";
import { createInitialTooltipState } from "./tooltip-initial-state";
import { createTooltipShortcuts } from "./tooltip-shortcuts";
import {
  createTooltipSelectionEvents,
  type PdfImageSelectionEvent,
} from "./tooltip-selection-events";
import { openSidebarSearch } from "./tooltip-requests";
import {
  createTooltipVisibility,
  getLiveTextSelectionRange,
} from "./tooltip-visibility";
import {
  addCurrentPageToTooltipBlocklist,
  toggleHighlightTooltipSettingEffect,
  turnOnHighlightTooltip,
} from "./tooltip-settings-actions";
import { watchWaitingSelection } from "./tooltip-waiting-selection";
import {
  selectHighlightColor,
  selectHighlightColorByIndex,
} from "./highlight-color-selection";

export class HighlightingTooltipLogic extends Logic<
  HighlightingTooltipDeps,
  HighlightingTooltipLogicState
> {
  private readonly core: HighlightingTooltipCore = {
    deps: this.deps,
    getState: () => this.state,
    setState: (updates) => this.setState(updates),
    getSignal: () => this.signal,
    getConnectionSignal: () => this.connectionSignal,
    getInputs: () => this.currentInputs,
    executeTask: (name, task) => this.executeTask(name, task),
    getOwnerDocument: () => this.getOwnerDocument(),
    getOwnerWindow: () => this.getOwnerWindow(),
  };
  private readonly positioning = createTooltipPositioning(this.core);
  private readonly undo = createTooltipUndo(this.core);
  private readonly visibility = createTooltipVisibility(this.core);
  private readonly selectionEvents = createTooltipSelectionEvents({
    ...this.core,
    getTooltipContainer: this.positioning.getTooltipContainer,
    setTooltipState: this.positioning.setTooltipState,
    dismissTooltip: () => this.dismissTooltip(),
    takeClosedByEscape: this.visibility.takeClosedByEscape,
    clearClickedHighlightSelection:
      this.visibility.clearClickedHighlightSelection,
    clearPendingPdfImageSelection:
      this.visibility.clearPendingPdfImageSelection,
    createHighlightEffect: (props) => this.createHighlightEffect(props),
  });
  private readonly shortcuts = createTooltipShortcuts({
    ...this.core,
    getDiagnosticRuntimeId: () => this.diagnosticRuntimeId,
    toggleTooltipSettingEffect: () =>
      toggleHighlightTooltipSettingEffect({
        ...this.core,
        resetTooltipState: () => this.visibility.resetTooltipState(),
      }),
    closeTooltip: (shiftKey) => this.closeTooltip(shiftKey),
    closeTooltipByEscape: () => this.closeTooltipByEscape(),
    deleteHighlight: () => this.deleteHighlight(),
    hasUndoHistory: () => this.undo.hasHistory(),
    handleUndo: () => this.handleUndo(),
    handleRedo: () => this.handleRedo(),
    selectColorByIndex: (colorIndex) =>
      selectHighlightColorByIndex(
        { deps: this.deps, selectColor: this.selectColor },
        colorIndex,
      ),
    createHighlightEffect: (props) => this.createHighlightEffect(props),
    askAIEffect: (params) => askAIAboutSelectionEffect(this.core, params),
    openSearchWithSelection: () => openSidebarSearch(this.core),
  });
  private diagnosticRuntimeId = "";
  private unsubscribe: (() => void) | null = null;
  private isInitialized = false;
  private requestOwnerSignal = this.signal;
  private connectionRequest = new LatestRequest(this.signal);
  private connectionSignal = this.signal;
  private removeOwnerDocumentListeners: (() => void) | null = null;
  private waitingSelection: ReturnType<typeof watchWaitingSelection> | null =
    null;

  private getOwnerDocument(): Document {
    return this.currentInputs.ownerDocument ?? document;
  }

  private getOwnerWindow(): Window["window"] {
    return (
      this.currentInputs.ownerWindow?.window ??
      this.getOwnerDocument().defaultView ??
      window
    );
  }

  hasShortcutSelection = (): boolean =>
    this.state.pendingPdfImageSelectionId != null ||
    getLiveTextSelectionRange(this.getOwnerWindow()) != null;

  isShortcutDocumentFocused = (): boolean => this.getOwnerDocument().hasFocus();

  isTopLevelShortcutDocument = (): boolean =>
    this.getOwnerDocument() === document;

  constructor(deps: HighlightingTooltipDeps) {
    super({ deps, initialState: createInitialTooltipState() });
  }

  protected async onInitialize() {
    if (!this.diagnosticRuntimeId) {
      this.diagnosticRuntimeId = createMobileHotkeyDiagnosticRuntimeId(
        "highlighting-tooltip",
      );
      this.setState({
        tooltipPageUrl:
          typeof window !== "undefined" ? window.location.href : "",
      });
    }

    const signal = this.signal;
    if (signal !== this.requestOwnerSignal) {
      this.requestOwnerSignal = signal;
      this.connectionRequest = new LatestRequest(signal);
      this.positioning.renewRequests(signal);
      this.selectionEvents.renewRequest(signal);
    }

    this.connect();
  }

  connect = (): void => {
    postMobileHotkeyDiagnostic({
      stage: "tooltip-initialize-called",
      runtimeId: this.diagnosticRuntimeId,
      details: { wasInitialized: this.isInitialized },
    });
    if (this.signal.aborted || this.isInitialized) {
      return;
    }
    this.isInitialized = true;
    this.undo.forgetFlushedDeletes();
    this.connectionSignal = this.connectionRequest.start();

    registerHighlightingTooltipShortcutConsumer(
      this.currentInputs.events,
      this,
    );
    this.unsubscribe = this.listen(
      this.currentInputs.events,
      this.handleContentScriptEvent,
    );
    postMobileHotkeyDiagnostic({
      stage: "tooltip-initialized",
      runtimeId: this.diagnosticRuntimeId,
    });

    this.bindOwnerDocumentListeners();
    this.restartPositioning();
    this.waitingSelection = watchWaitingSelection(this.core, () =>
      this.handleSelection(),
    );
  };

  protected async onCleanup() {
    this.disconnect();
  }

  disconnect = (): void => {
    postMobileHotkeyDiagnostic({
      stage: "tooltip-cleanup-called",
      runtimeId: this.diagnosticRuntimeId,
      details: { wasInitialized: this.isInitialized },
    });
    if (!this.isInitialized) {
      return;
    }
    this.isInitialized = false;
    this.connectionRequest.cancel();
    this.positioning.cancelRequests();
    this.selectionEvents.cancelRequest();

    this.unsubscribe?.();
    this.unsubscribe = null;
    this.waitingSelection?.stop();
    this.waitingSelection = null;
    unregisterHighlightingTooltipShortcutConsumer(
      this.currentInputs.events,
      this,
    );

    if (this.state.pendingDeletes.length > 0) {
      this.undo.flushPendingDeletes();
    }

    postMobileHotkeyDiagnostic({
      stage: "tooltip-cleaned-up",
      runtimeId: this.diagnosticRuntimeId,
    });
    this.removeOwnerDocumentListeners?.();
    this.removeOwnerDocumentListeners = null;
    this.undo.clearUndoTimers();
    this.positioning.stop();
  };

  setTooltipContainerRef = (element: HTMLElement | null) =>
    this.positioning.setTooltipContainer(element);

  setUndoTooltipContainerRef = (element: HTMLElement | null) =>
    this.positioning.setUndoTooltipContainer(element);

  setMoreButtonRef = (element: HTMLButtonElement | null) => {
    if (this.state.moreButtonElement !== element) {
      this.setState({ moreButtonElement: element });
    }
  };

  protected onInputsChange(previous: { ownerDocument?: Document }): void {
    if (
      this.isInitialized &&
      (previous.ownerDocument ?? document) !== this.getOwnerDocument()
    ) {
      this.bindOwnerDocumentListeners();
      this.visibility.resetTooltipState();
    }
    this.restartPositioning();
  }

  private bindOwnerDocumentListeners(): void {
    this.removeOwnerDocumentListeners?.();
    this.removeOwnerDocumentListeners = bindTooltipDocumentListeners({
      ownerDocument: this.getOwnerDocument(),
      handleSelection: (event) => {
        if (event.type === "selectionchange") {
          this.waitingSelection?.handleSelectionChange();
        }
        this.handleSelection(event);
      },
      handleKeyboardShortcut: (event) =>
        this.shortcuts.handleKeyboardShortcut(event),
      handleModifierKeyUp: (event) => this.shortcuts.handleModifierKeyUp(event),
      handlePendingPdfImagePointerDown: (event) =>
        this.selectionEvents.handlePendingPdfImagePointerDown(event),
    });
  }

  private restartPositioning(): void {
    if (!this.isInitialized) {
      return;
    }
    this.positioning.restart();
  }

  toggleAutoHighlightMode = () => this.shortcuts.toggleAutoHighlightMode();

  toggleShowOnlyMyNotes = () => this.shortcuts.toggleShowOnlyMyNotes();

  requestPdfTooltipReposition = () =>
    this.positioning.requestPdfTooltipReposition();

  openMoreMenu = () => {
    this.setState({ isMoreMenuOpen: true });
  };

  closeMoreMenu = () => {
    this.setState({ isMoreMenuOpen: false });
  };

  toggleMoreMenu = () => {
    if (this.state.isMoreMenuOpen) {
      this.closeMoreMenu();
    } else {
      this.openMoreMenu();
    }
  };

  runMoreMenuAction = (action: () => void) => {
    this.closeMoreMenu();
    action();
  };

  enableHighlightTooltip = () => turnOnHighlightTooltip(this.core);

  blockHighlightTooltipOnCurrentPage = () =>
    addCurrentPageToTooltipBlocklist({
      ...this.core,
      resetTooltipState: () => this.visibility.resetTooltipState(),
    });

  handleSelection = (event?: MouseEvent | KeyboardEvent | TouchEvent | Event) =>
    this.selectionEvents.handleSelection(event);

  handleUndo = () => this.undo.handleUndo();

  handleRedo = () => this.undo.handleRedo();

  executeImmediateDelete = () => this.undo.executeImmediateDelete();

  handleContentScriptEvent = (event: ExtUIEvent) => {
    if (event.type === "highlightClicked") {
      void this.handleHighlightClick(event);
    }
    if (event.type === "pdfImageSelectionStarted") {
      this.handlePdfImageSelectionStarted(event);
    }
    if (event.type === "pdfImageSelectionMoved") {
      this.handlePdfImageSelectionMoved(event);
    }
    if (event.type === "pdfImageSelectionDismissed") {
      this.handlePdfImageSelectionDismissed(event);
    }
    if (event.type === "drawingSelectorDragStarted") {
      this.visibility.resetTooltipState();
    }
    if (event.type === "contextMenuAddHighlight") {
      this.handleContextMenuAddHighlight();
    }
    if (event.type === "contextMenuAddNote") {
      this.handleContextMenuAddNote();
    }
    if (event.type === "contextMenuAskAI") {
      this.handleContextMenuAskAI();
    }
    if (event.type === "standbyInputReplayed") {
      const { key } = event;
      if (key.type === "keyup") this.shortcuts.handleModifierKeyUp(key);
      else this.shortcuts.handleKeyboardShortcut(key);
    }
    if (event.type === "autoHighlightModeToggleRequested") {
      this.toggleAutoHighlightMode();
    }
    if (event.type === "shortcutTriggered") {
      if (
        getHighlightingTooltipShortcutConsumer(this.currentInputs.events) !==
        this
      ) {
        return;
      }
      this.handleShortcutTriggered(event);
    }
    if (event.type === "page_urlChanged") {
      this.visibility.resetTooltipState({ clearBrowserSelection: true });
    }
  };

  handlePdfImageSelectionStarted = (event: PdfImageSelectionEvent) =>
    this.selectionEvents.handlePdfImageSelectionStarted(event);

  handlePdfImageSelectionMoved = (event: PdfImageSelectionEvent) =>
    this.selectionEvents.handlePdfImageSelectionMoved(event);

  handlePdfImageSelectionDismissed = (event: { selectionId: string }) =>
    this.selectionEvents.handlePdfImageSelectionDismissed(event);

  handleHighlightClick = (event: { contentId: string }) =>
    this.selectionEvents.handleHighlightClick(event);

  setMessage = (message: string) => {
    this.setState({ message });
  };

  updateSelection = (
    selection: Selection | null,
    options: { commitAutoHighlight?: boolean } = {},
  ) => this.selectionEvents.updateSelection(selection, options);

  getDefaultColor = (): number =>
    getDefaultHighlightColor(
      this.deps.globalLogic.plugins.settings.state.settings,
    );

  toggleColorPicker = () => {
    this.setState({
      isColorPickerOpen: !this.state.isColorPickerOpen,
    });
  };

  closeColorPicker = () => {
    this.setState({ isColorPickerOpen: false });
  };

  closeTooltip = (shiftKey: boolean) => this.visibility.closeTooltip(shiftKey);

  dismissTooltip = () => this.visibility.dismissTooltip();

  closeTooltipByEscape = () => this.visibility.closeTooltipByEscape();

  selectColor = (colorId: number) =>
    selectHighlightColor(
      {
        ...this.core,
        createHighlightEffect: (props) => this.createHighlightEffect(props),
      },
      colorId,
    );

  deleteHighlight = () => deleteClickedHighlight(this.core);

  openSettings = () => {
    this.closeColorPicker();
    this.currentInputs.events.emitDetached({
      type: "sidebarOpen",
      tab: "settings",
      settingsSearchQuery: "Highlight Colors",
    });
  };

  private createHighlightEffect(
    props: CreateHighlightProps,
  ): Effect.Effect<void, unknown> {
    return createTooltipHighlightEffect(
      { ...this.core, recordHighlight: this.undo.recordHighlight },
      props,
    );
  }

  createHighlight = (props: CreateHighlightProps = {}) =>
    Effect.runPromise(this.createHighlightEffect(props));

  askAI = (params: { source?: AskAISource } = {}) =>
    Effect.runPromise(askAIAboutSelectionEffect(this.core, params));

  handleContextMenuAddHighlight = async () => {
    const selection = this.getOwnerWindow().getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      return;
    }
    await this.createHighlight();
  };

  handleContextMenuAddNote = async () => {
    const selection = this.getOwnerWindow().getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      return;
    }
    await this.createHighlight({ openEditor: true });
  };

  handleContextMenuAskAI = async () => {
    const selection = this.getOwnerWindow().getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      return;
    }
    await this.askAI({ source: "context-menu" });
  };

  handleShortcutTriggered = (event: {
    shortcutId: string;
    diagnosticTraceId?: string;
  }) => this.shortcuts.handleShortcutTriggered(event);

  openSearchWithSelection = async () => openSidebarSearch(this.core);
}
