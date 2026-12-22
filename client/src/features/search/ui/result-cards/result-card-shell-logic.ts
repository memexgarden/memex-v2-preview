import { loadChatGptAvailability } from "./chatgpt-availability";
import { applyQuotedTweetExpansionState } from "./logic-state";
import type {
  ResultCardLogicDependencies,
  ResultCardLogicState,
} from "./logic-state";
import { createResultCardMountState } from "./mount-state";
import { ResultCardHoverControlsPlugin } from "./result-card-hover-controls-plugin";
import { MenuCreateHandle } from "@/features/core/ui/components/responsive-menu";
import { Logic } from "@app/common/features/core/logic/logic";
import { createResultCardParts } from "./result-card-parts";

export class ResultCardShellLogic extends Logic<
  object & { initialInputs: ResultCardLogicDependencies },
  ResultCardLogicState,
  never,
  {
    hoverControls: ResultCardHoverControlsPlugin;
  }
> {
  /** Ties the card's detached `MenuTrigger` to its action menu root. */
  readonly actionMenuHandle = MenuCreateHandle();

  private mobileActionSheetOpenedAt = 0;

  setResultCardHovered = (isResultCardHovered: boolean): void => {
    this.plugins.hoverControls.setHovered(isResultCardHovered);
    if (isResultCardHovered) {
      this.parts.preloads.preloadInteractiveModules();
    }
  };

  private readonly parts = createResultCardParts({
    getState: () => this.state,
    setState: (updates) => this.setState(updates),
    commitState: (updates) => this.commitState(updates),
    getSignal: () => this.signal,
    getInputs: () => this.currentInputs,
    executeTask: (name, task) => this.executeTask(name, task),
    getMobileActionSheetOpenedAt: () => this.mobileActionSheetOpenedAt,
    setResultCardHovered: this.setResultCardHovered,
  });

  setActionMenuTriggerElement = this.parts.elements.setActionMenuTriggerElement;
  setUnsortedPillElement = this.parts.elements.setUnsortedPillElement;
  setFirstTagPillElement = this.parts.elements.setFirstTagPillElement;
  setContentElement = this.parts.elements.setContentElement;
  setTextContentElement = this.parts.elements.setTextContentElement;
  setTextBodyElement = this.parts.elements.setTextBodyElement;
  suppressUnderlyingClick = this.parts.suppression.suppressUnderlyingClick;
  closeActionMenu = this.parts.overlays.closeActionMenu;
  openTemplateEditor = this.parts.overlays.openTemplateEditor;
  closeTemplateEditor = this.parts.overlays.closeTemplateEditor;
  armActionMenu = this.parts.overlays.armActionMenu;
  handleActionMenuTriggerClick =
    this.parts.overlays.handleActionMenuTriggerClick;
  openActionMenu = this.parts.overlays.openActionMenu;
  closeMobileActionSheet = this.parts.overlays.closeMobileActionSheet;
  openMobileActionSheet = this.parts.overlays.openMobileActionSheet;
  handleMobileSheetBackdropPress =
    this.parts.overlays.handleMobileSheetBackdropPress;
  handleMobileSheetBackdropPointerDown =
    this.parts.overlays.handleMobileSheetBackdropPointerDown;
  handleMobileSheetTouchStart = this.parts.overlays.handleMobileSheetTouchStart;
  handleMobileSheetTouchMove = this.parts.overlays.handleMobileSheetTouchMove;
  handleMobileSheetTouchEnd = this.parts.overlays.handleMobileSheetTouchEnd;
  updateResolvedTagPickerTarget = this.parts.tags.updateResolvedTagPickerTarget;
  syncTagRowLayout = this.parts.tags.syncTagRowLayout;
  closeTagPicker = this.parts.tags.closeTagPicker;
  setTagPickerSurfaceElement = this.parts.tags.setTagPickerSurfaceElement;
  handleOpenTagPickerFromFooter = this.parts.tags.handleOpenTagPickerFromFooter;
  handleOpenMobileTagPicker = this.parts.tags.handleOpenMobileTagPicker;
  handleTagMenuClick = this.parts.tags.handleTagMenuClick;
  runTagAction = this.parts.tags.runTagAction;
  handleTagMouseEnter = this.parts.tags.handleTagMouseEnter;
  handleTagMouseLeave = this.parts.tags.handleTagMouseLeave;
  handleTagFilterClick = this.parts.tags.handleTagFilterClick;
  handleTagRemoveClick = this.parts.tags.handleTagRemoveClick;
  handleExpandControlKeyDown = this.parts.expansion.handleExpandControlKeyDown;
  handleCollapseControlKeyDown =
    this.parts.expansion.handleCollapseControlKeyDown;
  handleTextClick = this.parts.expansion.handleTextClick;
  handleCollapseControlClick = this.parts.expansion.handleCollapseControlClick;
  handleShrunkFooterClick = this.parts.expansion.handleShrunkFooterClick;
  prepareShrinkMeasurement = this.parts.shrink.prepareShrinkMeasurement;
  measureShrinkability = this.parts.shrink.measureShrinkability;
  measureFixedShrinkability = this.parts.shrink.measureFixedShrinkability;
  measureTextBodyShrinkability = this.parts.shrink.measureTextBodyShrinkability;
  measureAnnotationPreviewShrinkability =
    this.parts.shrink.measureAnnotationPreviewShrinkability;
  applySynchronousShrinkMeasurement =
    this.parts.shrink.applySynchronousShrinkMeasurement;
  handleCardHeightTransitionEnd =
    this.parts.shrink.handleCardHeightTransitionEnd;
  markShrinkMeasurementPending = this.parts.shrink.markShrinkMeasurementPending;
  settleNaturalCardHeight = this.parts.shrink.settleNaturalCardHeight;
  measureCurrentShrinkability = this.parts.shrink.measureCurrentShrinkability;
  handleShrinkMeasurementPending =
    this.parts.shrink.handleShrinkMeasurementPending;
  requestImageNativeFullscreenFromCard =
    this.parts.press.requestImageNativeFullscreenFromCard;
  handleCardContextMenu = this.parts.press.handleCardContextMenu;
  handleCardLongPressPointerDown =
    this.parts.press.handleCardLongPressPointerDown;
  handleCardLongPressPointerMove =
    this.parts.press.handleCardLongPressPointerMove;
  handleCardLongPressPointerEnd =
    this.parts.press.handleCardLongPressPointerEnd;
  getCardFrameRef = this.parts.drag.getCardFrameRef;
  handleDragStart = this.parts.drag.handleDragStart;
  handleCardPointerDownCapture = this.parts.drag.handleCardPointerDownCapture;
  addToChatGpt = this.parts.actions.addToChatGpt;
  openNotes = this.parts.actions.openNotes;
  toggleSelection = this.parts.actions.toggleSelection;
  addToAiChat = this.parts.actions.addToAiChat;
  saveUnsavedResult = this.parts.actions.saveUnsavedResult;
  shareResult = this.parts.actions.shareResult;
  saveResultTemplate = this.parts.actions.saveResultTemplate;
  openYoutubeTranscript = this.parts.actions.openYoutubeTranscript;
  openExternallyFromMobileSheet =
    this.parts.actions.openExternallyFromMobileSheet;
  openPrimaryFromMobileSheet = this.parts.actions.openPrimaryFromMobileSheet;
  runSelectAction = this.parts.actions.runSelectAction;
  runSaveAction = this.parts.actions.runSaveAction;
  handleCopyAction = this.parts.copy.handleCopyAction;
  setDidRunKeyboardHoverSelectAction =
    this.parts.shortcuts.setDidRunKeyboardHoverSelectAction;
  resetKeyboardHoverSelectShortcut =
    this.parts.shortcuts.resetKeyboardHoverSelectShortcut;
  handleSelectShortcutPointerDown =
    this.parts.shortcuts.handleSelectShortcutPointerDown;
  handleSelectShortcutClick = this.parts.shortcuts.handleSelectShortcutClick;
  handleHoverSelectKeyDown = this.parts.shortcuts.handleHoverSelectKeyDown;
  handleHoverSelectKeyUp = this.parts.shortcuts.handleHoverSelectKeyUp;
  handleResultCardMouseEnter = this.parts.shortcuts.handleResultCardMouseEnter;
  handleNotesShortcutPointerDown =
    this.parts.shortcuts.handleNotesShortcutPointerDown;
  handleNotesShortcutClick = this.parts.shortcuts.handleNotesShortcutClick;
  syncCardLinkUrl = this.parts.clicks.syncCardLinkUrl;
  handleCardFrameClickCapture = this.parts.clicks.handleCardFrameClickCapture;
  handleCardClick = this.parts.clicks.handleCardClick;
  handleCardDoubleClick = this.parts.clicks.handleCardDoubleClick;
  handleCardClickCapture = this.parts.clicks.handleCardClickCapture;

  constructor(deps: object & { initialInputs: ResultCardLogicDependencies }) {
    super({
      deps,
      initialState: createResultCardMountState(deps.initialInputs),
      plugins: {
        hoverControls: () => new ResultCardHoverControlsPlugin({}),
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    if (this.currentInputs.isSelected) {
      this.parts.preloads.preloadInteractiveModules();
    }
    const composer = this.currentInputs.chatgptComposer;
    if (composer == null || this.state.canAddToChatGpt) {
      return;
    }
    try {
      const canAddToChatGpt = await loadChatGptAvailability(composer);
      if (!this.signal.aborted) {
        this.setState({ canAddToChatGpt });
      }
    } catch (error) {
      console.error("Could not check the ChatGPT composer", error);
    }
  }

  protected async onCleanup(): Promise<void> {
    this.clearTransientTimeouts();
  }

  protected onInputsChange(
    previous: Readonly<ResultCardLogicDependencies>,
  ): void {
    if (!previous.isSelected && this.currentInputs.isSelected) {
      this.parts.preloads.preloadInteractiveModules();
    }
    this.commitState({});
    this.parts.expansion.collapseIfExpandControlsDisabled();
  }

  handleCardFocus = (): void => {
    this.plugins.hoverControls.mountControls();
    this.parts.preloads.preloadInteractiveModules();
  };

  private commitState(updates: Partial<ResultCardLogicState>) {
    const previousState = this.state;
    const nextUpdates = applyQuotedTweetExpansionState(
      previousState,
      updates,
      this.currentInputs,
    );
    if (Object.keys(nextUpdates).length === 0) {
      return;
    }

    const nextState = { ...previousState, ...nextUpdates };
    this.setState(nextUpdates);

    if (
      previousState.isMobileActionSheetOpen !==
      nextState.isMobileActionSheetOpen
    ) {
      this.mobileActionSheetOpenedAt = nextState.isMobileActionSheetOpen
        ? Date.now()
        : 0;
    }
  }

  private clearTransientTimeouts() {
    const { copy, suppression, shrink, expansion, press, drag } = this.parts;
    copy.clearCopyFeedbackTimeout();
    suppression.clearTimeouts();
    shrink.clearCardHeightAnimationFrame();
    expansion.clearCollapseScrollAnimationFrame();
    press.clearCardLongPressActionMenuTimeout();
    drag.cancelGestures();
  }
}
