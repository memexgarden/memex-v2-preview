import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import { LatestRequest } from "@/features/cancellation/latest-request";
import type { HighlightingTooltipLogicState } from "./floating-style-types";
export type {
  HighlightHistoryItem,
  HighlightingTooltipLogicState,
} from "./floating-style-types";
import type { ExtUIEvent } from "@/ui-scripts/types";
import { isInsideEditor } from "@/utils/editor-detection";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import {
  createMobileHotkeyDiagnosticRuntimeId,
  postMobileHotkeyDiagnostic,
} from "@/features/mobile-browser/ui/hotkey-diagnostics";
import {
  createPdfTooltipSelectionRange,
  type PdfTooltipRectResolver,
} from "./positioning";
import {
  registerHighlightingTooltipShortcutConsumer,
  unregisterHighlightingTooltipShortcutConsumer,
  getHighlightingTooltipShortcutConsumer,
} from "./shortcut-consumers";
import {
  isEventInsidePdfImageSelectionSurface,
  isEventInsidePdfTooltipContext,
  isEventInsideTooltip,
  isPendingPdfImageSelectionCreationGesture,
  isSelectionEventInsideEditor,
} from "../../utils/tooltip-event-targets";
import { isSelectorOwnedByCurrentUser } from "../../utils/highlight-ownership";
import type {
  AskAISource,
  HighlightingTooltipCore,
  HighlightingTooltipDeps,
} from "./tooltip-core";
import { createTooltipPositioning } from "./tooltip-positioning";
import { createTooltipUndo } from "./tooltip-undo";
import { deleteClickedHighlight } from "./highlight-deletion";
import {
  createTooltipHighlight,
  type CreateHighlightProps,
} from "./highlight-creation";
import { askAIAboutSelection } from "./tooltip-ask-ai";
import { getDefaultHighlightColor } from "../../utils/highlight-tooltip-settings";
import { bindTooltipDocumentListeners } from "./tooltip-document-listeners";
import { createInitialTooltipState } from "./tooltip-initial-state";
import {
  createTooltipVisibility,
  getLiveTextSelectionRange,
} from "./tooltip-visibility";
import {
  addCurrentPageToTooltipBlocklist,
  isTooltipBlockedForCurrentPage,
  toggleHighlightTooltipSetting,
  turnOnHighlightTooltip,
} from "./tooltip-settings-actions";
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
  private diagnosticRuntimeId = "";
  private unsubscribe: (() => void) | null = null;
  private isInitialized = false;
  private requestOwnerSignal = this.signal;
  private connectionRequest = new LatestRequest(this.signal);
  private connectionSignal = this.signal;
  private highlightClickRequest = new LatestRequest(this.signal);
  private removeOwnerDocumentListeners: (() => void) | null = null;
  private pendingPdfImageSelectionStartedAt = 0;
  private isPendingPdfImageSelectionPointerActive = false;
  private pressedModifierKeys = new Set<string>();
  private pendingNoSelectionHighlightShortcut: {
    modifierKey: string;
  } | null = null;
  private pendingNoSelectionAnnotationShortcut: {
    modifierKey: string;
  } | null = null;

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
      this.highlightClickRequest = new LatestRequest(signal);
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
    this.highlightClickRequest.cancel();

    this.unsubscribe?.();
    this.unsubscribe = null;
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
      handleSelection: this.handleSelection,
      handleKeyboardShortcut: (event) => this.handleKeyboardShortcut(event),
      handleModifierKeyUp: (event) => this.handleModifierKeyUp(event),
      handlePendingPdfImagePointerDown: (event) =>
        this.handlePendingPdfImagePointerDown(event),
    });
  }

  private restartPositioning(): void {
    if (!this.isInitialized) {
      return;
    }
    this.positioning.restart();
  }

  private isPageReadyForStorageOps(): boolean {
    return this.deps.globalLogic.state.pageReadyForStorageOps === true;
  }

  private toggleTooltipSetting = () =>
    toggleHighlightTooltipSetting({
      ...this.core,
      resetTooltipState: () => this.visibility.resetTooltipState(),
    });

  private getShortcutConfig(shortcutId: string) {
    const settings = this.deps.globalLogic.plugins.settings.state.settings;
    const shortcutActions =
      settings?.shortcuts.actions ?? SETTINGS_CONFIG.shortcuts.actions;

    return shortcutActions.find((action) => action.id === shortcutId)?.config;
  }

  private getShortcutPrimaryModifier(shortcutId: string): string | null {
    const shortcut = this.getShortcutConfig(shortcutId)?.shortcut;
    const modifier = shortcut?.find((part) =>
      ["alt", "ctrl", "control", "meta", "cmd", "command", "shift"].includes(
        part.toLowerCase(),
      ),
    );

    return modifier ? this.normalizeModifierKey(modifier) : null;
  }

  private normalizeModifierKey(key: string): string {
    const lowerKey = key.toLowerCase();
    if (lowerKey === "control") {
      return "ctrl";
    }
    if (lowerKey === "cmd" || lowerKey === "command") {
      return "meta";
    }
    return lowerKey;
  }

  private trackModifierKeys(event: KeyboardEvent): void {
    if (event.altKey) {
      this.pressedModifierKeys.add("alt");
    }
    if (event.ctrlKey) {
      this.pressedModifierKeys.add("ctrl");
    }
    if (event.metaKey) {
      this.pressedModifierKeys.add("meta");
    }
    if (event.shiftKey) {
      this.pressedModifierKeys.add("shift");
    }
  }

  private handleModifierKeyUp = (event: KeyboardEvent): void => {
    const modifierKey = this.normalizeModifierKey(event.key);
    if (
      modifierKey !== "alt" &&
      modifierKey !== "ctrl" &&
      modifierKey !== "meta" &&
      modifierKey !== "shift"
    ) {
      return;
    }

    this.pressedModifierKeys.delete(modifierKey);
    if (
      this.pendingNoSelectionAnnotationShortcut?.modifierKey === modifierKey
    ) {
      this.pendingNoSelectionAnnotationShortcut = null;
    }
    if (this.pendingNoSelectionHighlightShortcut?.modifierKey !== modifierKey) {
      return;
    }

    this.pendingNoSelectionHighlightShortcut = null;
    void this.toggleTooltipSetting();
  };

  toggleAutoHighlightMode = () => {
    const nextIsAutoHighlightActive = !this.state.isAutoHighlightActive;
    this.pendingNoSelectionHighlightShortcut = null;
    this.setState({
      isAutoHighlightActive: nextIsAutoHighlightActive,
      isOpen: nextIsAutoHighlightActive,
      selectionRange: this.state.selectionRange,
      clickedSelectorId: null,
      pendingPdfImageSelectionId: null,
      pendingPdfImageSelectionColor: null,
      isColorPickerOpen: false,
      isMoreMenuOpen: false,
    });
    this.currentInputs.events.emitDetached({
      type: "autoHighlightModeChanged",
      isActive: nextIsAutoHighlightActive,
    });
  };

  toggleShowOnlyMyNotes = () => {
    const nextShowOnlyMyNotes = !this.state.showOnlyMyNotes;
    this.pendingNoSelectionAnnotationShortcut = null;
    this.setState({
      showOnlyMyNotes: nextShowOnlyMyNotes,
      isMoreMenuOpen: false,
    });
    this.currentInputs.events.emitDetached({
      type: "annotationVisibilityModeChanged",
      showOnlyMyNotes: nextShowOnlyMyNotes,
    });
  };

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

  private handleNoSelectionHighlightShortcut = async (): Promise<void> => {
    const modifierKey = this.getShortcutPrimaryModifier("createHighlight");
    if (!modifierKey || !this.pressedModifierKeys.has(modifierKey)) {
      await this.toggleTooltipSetting();
      return;
    }

    if (this.pendingNoSelectionHighlightShortcut?.modifierKey === modifierKey) {
      this.toggleAutoHighlightMode();
      return;
    }

    this.pendingNoSelectionHighlightShortcut = { modifierKey };
  };

  private handleNoSelectionAnnotationShortcut = (): void => {
    const modifierKey = this.getShortcutPrimaryModifier("createAnnotation");
    if (!modifierKey || !this.pressedModifierKeys.has(modifierKey)) {
      return;
    }

    if (
      this.pendingNoSelectionAnnotationShortcut?.modifierKey === modifierKey
    ) {
      this.toggleShowOnlyMyNotes();
      return;
    }

    this.pendingNoSelectionAnnotationShortcut = { modifierKey };
  };

  private handlePendingPdfImagePointerDown = (event: PointerEvent) => {
    if (!this.state.pendingPdfImageSelectionId) {
      return;
    }
    if (
      isEventInsideTooltip({
        event,
        ownerWindow: this.getOwnerWindow(),
        tooltipContainer: this.positioning.getTooltipContainer(),
      })
    ) {
      return;
    }
    if (
      isPendingPdfImageSelectionCreationGesture(
        this.pendingPdfImageSelectionStartedAt,
      )
    ) {
      return;
    }
    if (isEventInsidePdfTooltipContext(event, this.state.selectionRange)) {
      return;
    }
    if (
      isEventInsidePdfImageSelectionSurface(event, this.state.selectionRange)
    ) {
      this.isPendingPdfImageSelectionPointerActive = true;
      return;
    }

    this.dismissTooltip();
  };

  private isPendingPdfImageSelectionInteractionEnd(event: Event): boolean {
    if (!this.isPendingPdfImageSelectionPointerActive) {
      return false;
    }

    if (event.type === "mouseup" || event.type === "touchend") {
      this.isPendingPdfImageSelectionPointerActive = false;
      return true;
    }

    return false;
  }

  handleSelection = (
    event?: MouseEvent | KeyboardEvent | TouchEvent | Event,
  ) => {
    if (isTooltipBlockedForCurrentPage(this.core)) {
      if (
        this.state.isOpen ||
        this.state.selectionRange ||
        this.state.clickedSelectorId
      ) {
        this.setState({
          isOpen: false,
          selectionRange: null,
          clickedSelectorId: null,
        });
      }
      return;
    }

    if (
      isSelectionEventInsideEditor({
        event,
        ownerDocument: this.getOwnerDocument(),
        ownerWindow: this.getOwnerWindow(),
      })
    ) {
      this.setState({
        isOpen: false,
        selectionRange: null,
        clickedSelectorId: null,
      });
      return;
    }

    if (
      event &&
      isEventInsideTooltip({
        event,
        ownerWindow: this.getOwnerWindow(),
        tooltipContainer: this.positioning.getTooltipContainer(),
      })
    ) {
      return;
    }

    if (
      event &&
      (event.type === "mouseup" ||
        event.type === "touchstart" ||
        event.type === "touchend")
    ) {
      if (this.state.pendingPdfImageSelectionId) {
        if (
          event.type === "touchstart" &&
          isEventInsidePdfImageSelectionSurface(
            event,
            this.state.selectionRange,
          )
        ) {
          this.isPendingPdfImageSelectionPointerActive = true;
          return;
        }
        if (this.isPendingPdfImageSelectionInteractionEnd(event)) {
          return;
        }
        if (
          isPendingPdfImageSelectionCreationGesture(
            this.pendingPdfImageSelectionStartedAt,
          )
        ) {
          return;
        }
        if (isEventInsidePdfTooltipContext(event, this.state.selectionRange)) {
          return;
        }
        if (
          isEventInsidePdfImageSelectionSurface(
            event,
            this.state.selectionRange,
          )
        ) {
          return;
        }
        this.dismissTooltip();
        return;
      }
    }

    // Don't reopen tooltip on keyup if it was just closed by Escape
    if (event?.type === "keyup" && this.visibility.takeClosedByEscape()) {
      return;
    }

    const selection = this.getOwnerDocument().getSelection();

    if (
      event?.type === "selectionchange" &&
      this.shouldDismissForEmptyTextSelection() &&
      getLiveTextSelectionRange(this.getOwnerWindow()) == null
    ) {
      this.dismissTooltip();
      return;
    }

    // On mobile, selectionchange fires frequently. We only want to update if there's an actual selection.
    // If it's collapsed (e.g., during a tap), we let mouseup/touchstart handle closing the tooltip
    // to avoid race conditions when clicking buttons inside the tooltip.
    if (
      event?.type === "selectionchange" &&
      (!selection || selection.isCollapsed)
    ) {
      return;
    }

    this.updateSelection(selection, {
      commitAutoHighlight:
        event?.type === "mouseup" ||
        event?.type === "touchend" ||
        event?.type === "keyup",
    });
  };

  private shouldDismissForEmptyTextSelection(): boolean {
    return (
      this.state.isOpen &&
      this.state.selectionRange != null &&
      !this.state.isAutoHighlightActive &&
      !this.state.clickedSelectorId &&
      !this.state.pendingPdfImageSelectionId &&
      !isTooltipBlockedForCurrentPage(this.core)
    );
  }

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

  handlePdfImageSelectionStarted = (event: {
    selectionId: string;
    rect: DOMRectInit;
    getLiveRect?: PdfTooltipRectResolver;
    contextElement?: Element | null;
  }) => {
    if (isTooltipBlockedForCurrentPage(this.core)) {
      return;
    }
    this.visibility.clearClickedHighlightSelection();
    this.visibility.clearPendingPdfImageSelection();
    this.pendingPdfImageSelectionStartedAt = Date.now();

    const fakeRange = createPdfTooltipSelectionRange(event);

    this.positioning.setTooltipState({
      isOpen: true,
      selectionRange: fakeRange,
      clickedSelectorId: null,
      pendingPdfImageSelectionId: event.selectionId,
      pendingPdfImageSelectionColor: null,
      isColorPickerOpen: false,
    });
  };

  handlePdfImageSelectionMoved = (event: {
    selectionId: string;
    rect: DOMRectInit;
    getLiveRect?: PdfTooltipRectResolver;
    contextElement?: Element | null;
  }) => {
    if (this.state.pendingPdfImageSelectionId !== event.selectionId) {
      return;
    }

    const fakeRange = createPdfTooltipSelectionRange(event);

    this.positioning.setTooltipState({
      selectionRange: fakeRange,
    });
  };

  handlePdfImageSelectionDismissed = (event: { selectionId: string }) => {
    if (this.state.pendingPdfImageSelectionId !== event.selectionId) {
      return;
    }

    this.positioning.setTooltipState({
      isOpen: false,
      selectionRange: null,
      clickedSelectorId: null,
      pendingPdfImageSelectionId: null,
      pendingPdfImageSelectionColor: null,
      isColorPickerOpen: false,
      isMoreMenuOpen: false,
    });
  };

  handleHighlightClick = async (event: { contentId: string }) => {
    const signal = this.highlightClickRequest.start();
    if (isTooltipBlockedForCurrentPage(this.core)) {
      return;
    }
    const { contentId } = event;
    const highlightRange =
      this.deps.globalLogic.plugins.highlightAnchoring.selectHighlight(
        contentId,
        this.getOwnerDocument(),
      );

    if (highlightRange) {
      await this.currentInputs.events.emit({
        type: "dashboardSelectorNoteViewRequested",
        selectorId: contentId,
      });
      if (signal.aborted) {
        return;
      }
      await new Promise<void>((resolve) => {
        this.getOwnerWindow().requestAnimationFrame(() => resolve());
      });
      if (signal.aborted) {
        return;
      }
      const currentHighlightRange =
        this.deps.globalLogic.plugins.highlightAnchoring.selectHighlight(
          contentId,
          this.getOwnerDocument(),
        ) ?? highlightRange;
      this.positioning.setTooltipState({
        isOpen: true,
        selectionRange: currentHighlightRange,
        clickedSelectorId: contentId,
        canDeleteClickedSelector: isSelectorOwnedByCurrentUser(
          this.deps.globalLogic.state,
          contentId,
        ),
        pendingPdfImageSelectionId: null,
        pendingPdfImageSelectionColor: null,
        isColorPickerOpen: false,
      });
    }
  };

  setMessage = (message: string) => {
    this.setState({ message });
  };

  updateSelection = (
    selection: Selection | null,
    options: { commitAutoHighlight?: boolean } = {},
  ) => {
    if (
      !selection ||
      selection.rangeCount === 0 ||
      selection.isCollapsed ||
      selection.toString().trim().length === 0
    ) {
      if (this.state.isAutoHighlightActive) {
        this.positioning.setTooltipState({
          isOpen: true,
          clickedSelectorId: null,
        });
        return;
      }
      this.positioning.setTooltipState({
        isOpen: false,
        selectionRange: null,
        clickedSelectorId: null,
      });
      return;
    }

    const range = selection.getRangeAt(0).cloneRange();
    if (this.state.isAutoHighlightActive) {
      this.positioning.setTooltipState({
        isOpen: true,
        selectionRange: range,
        clickedSelectorId: null,
      });
      if (options.commitAutoHighlight === true) {
        void this.createAutoHighlight(range);
      }
      return;
    }

    this.positioning.setTooltipState({
      isOpen: true,
      selectionRange: range,
      clickedSelectorId: null,
    });
  };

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
      { ...this.core, createHighlight: this.createHighlight },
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

  createHighlight = (props: CreateHighlightProps = {}) =>
    createTooltipHighlight(
      { ...this.core, recordHighlight: this.undo.recordHighlight },
      props,
    );

  askAI = (params: { source?: AskAISource } = {}) =>
    askAIAboutSelection(this.core, params);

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

  private handleKeyboardShortcut = (event: KeyboardEvent) => {
    this.trackModifierKeys(event);

    if (isInsideEditor(event, this.getOwnerDocument())) {
      return;
    }

    const isMac = navigator.platform.toUpperCase().indexOf("MAC") >= 0;
    const isMeta = isMac ? event.metaKey : event.ctrlKey;
    const isShift = event.shiftKey;

    if (event.key === "Escape" && !isMeta && !event.altKey && !event.ctrlKey) {
      if (this.state.isOpen || this.state.isMoreMenuOpen) {
        event.preventDefault();
        event.stopPropagation();
        if (isShift) {
          this.closeTooltip(false);
        } else {
          this.closeTooltipByEscape();
        }
      }
      return;
    }

    if (
      event.key === "Backspace" &&
      !isMeta &&
      !isShift &&
      !event.altKey &&
      this.state.clickedSelectorId &&
      this.state.canDeleteClickedSelector
    ) {
      event.preventDefault();
      event.stopPropagation();
      void this.deleteHighlight();
      return;
    }

    if (
      isMeta &&
      (event.key === "z" || event.code === "KeyZ") &&
      !isShift &&
      this.undo.hasHistory()
    ) {
      event.preventDefault();
      event.stopPropagation();
      this.handleUndo();
      return;
    }

    if (
      isMeta &&
      (event.key === "z" || event.code === "KeyZ") &&
      isShift &&
      this.state.pendingDeletes.length > 0
    ) {
      event.preventDefault();
      event.stopPropagation();
      this.handleRedo();
      return;
    }

    // With the tooltip open, 1-9 select a color for a clicked highlight
    // or a text selection without a pending PDF image selection.
    if (
      !isMeta &&
      !isShift &&
      event.key >= "1" &&
      event.key <= "9" &&
      this.state.isOpen &&
      ((this.state.selectionRange != null &&
        this.state.pendingPdfImageSelectionId == null) ||
        this.state.clickedSelectorId != null)
    ) {
      event.preventDefault();
      event.stopPropagation();
      const colorIndex = parseInt(event.key, 10) - 1;
      this.handleNumberKeyColorSelection(colorIndex);
      return;
    }
  };

  handleShortcutTriggered = async (event: {
    shortcutId: string;
    diagnosticTraceId?: string;
  }) => {
    postMobileHotkeyDiagnostic({
      stage: "tooltip-event-received",
      runtimeId: this.diagnosticRuntimeId,
      traceId: event.diagnosticTraceId,
      shortcutId: event.shortcutId,
    });
    if (!this.isPageReadyForStorageOps()) {
      return;
    }

    const { shortcutId } = event;

    switch (shortcutId) {
      case "createHighlight":
        if (
          !this.state.pendingPdfImageSelectionId &&
          !getLiveTextSelectionRange(this.getOwnerWindow())
        ) {
          await this.handleNoSelectionHighlightShortcut();
          return;
        }
        await this.createHighlight({
          diagnosticTraceId: event.diagnosticTraceId,
        });
        break;
      case "createAnnotation":
        if (
          !this.state.pendingPdfImageSelectionId &&
          !getLiveTextSelectionRange(this.getOwnerWindow())
        ) {
          this.handleNoSelectionAnnotationShortcut();
          return;
        }
        await this.createHighlight({
          openEditor: true,
          diagnosticTraceId: event.diagnosticTraceId,
        });
        break;
      case "askAI":
      case "askAi":
        await this.askAI({ source: "shortcut" });
        break;
      case "search":
        await this.openSearchWithSelection();
        break;
    }
  };

  private createAutoHighlight = async (range: Range): Promise<void> => {
    const signal = this.connectionSignal;
    const creationRange = range.cloneRange();
    await this.createHighlight({
      range: creationRange,
      renderImmediately: true,
    });

    if (signal.aborted || !this.state.isAutoHighlightActive) {
      return;
    }

    this.setState({
      isOpen: true,
      selectionRange: range,
      clickedSelectorId: null,
      pendingPdfImageSelectionId: null,
      pendingPdfImageSelectionColor: null,
      isColorPickerOpen: false,
    });
  };

  openSearchWithSelection = async () => {
    const selection = this.getOwnerWindow().getSelection();
    const range =
      selection && selection.rangeCount > 0 && !selection.isCollapsed
        ? selection.getRangeAt(0)
        : this.state.selectionRange;

    if (!range || range.collapsed) {
      this.currentInputs.events.emitDetached({
        type: "sidebarOpen",
        tab: "search",
      });
      return;
    }

    const selectedText = range.toString().trim();
    if (selection) {
      selection.removeAllRanges();
    }
    this.setState({ isOpen: false });

    this.currentInputs.events.emitDetached({
      type: "sidebarOpen",
      tab: "search",
      searchQuery: selectedText,
    });
  };

  private handleNumberKeyColorSelection = (colorIndex: number) =>
    selectHighlightColorByIndex(
      { deps: this.deps, selectColor: this.selectColor },
      colorIndex,
    );
}
