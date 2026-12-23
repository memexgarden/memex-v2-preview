import type { HighlightingTooltipLogicState } from "./floating-style-types";

/** The state of a new HighlightingTooltipLogic. */
export function createInitialTooltipState(): HighlightingTooltipLogicState {
  return {
    reply: "",
    message: "",
    messageSendState: "pristine",
    enableTooltipState: "pristine",
    enableTooltipError: null,
    blockTooltipState: "pristine",
    blockTooltipError: null,
    deleteHighlightState: "pristine",
    deleteHighlightError: null,
    deletePendingHighlightsState: "pristine",
    deletePendingHighlightsError: null,
    flushPendingHighlightsState: "pristine",
    flushPendingHighlightsError: null,
    isOpen: false,
    selectionRange: null,
    isDisabledForSession: false,
    isColorPickerOpen: false,
    isUndoTooltipVisible: false,
    pendingDeletes: [],
    undoCountdown: 0,
    clickedSelectorId: null,
    canDeleteClickedSelector: false,
    pendingPdfImageSelectionId: null,
    pendingPdfImageSelectionColor: null,
    isAutoHighlightActive: false,
    isMoreMenuOpen: false,
    moreButtonElement: null,
    showOnlyMyNotes: false,
    tooltipFloatingStyles: {},
    pdfTooltipStyles: null,
    undoTooltipFloatingStyles: {},
    tooltipPageUrl: "",
  };
}
