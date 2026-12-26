import { isSelectionEventInsideEditor } from "../../utils/tooltip-event-targets";
import type { HighlightingTooltipCore } from "./tooltip-core";

type TooltipVisibilityContext = Pick<
  HighlightingTooltipCore,
  | "deps"
  | "getState"
  | "setState"
  | "getInputs"
  | "getOwnerDocument"
  | "getOwnerWindow"
>;

/** The text selection of the window, or null when it has no text. */
export function getLiveTextSelectionRange(
  ownerWindow: Window["window"],
): Range | null {
  const selection = ownerWindow.getSelection();
  if (
    !selection ||
    selection.rangeCount === 0 ||
    selection.isCollapsed ||
    selection.toString().trim().length === 0
  ) {
    return null;
  }

  const range = selection.getRangeAt(0);
  return range.collapsed ? null : range;
}

/**
 * A copy of the selected range. Both move in the same way when a highlight
 * splits the page text, so closeUsedSelection can still compare them.
 */
export function copySelectedRange(selection: Selection | null): Range | null {
  return selection && selection.rangeCount > 0
    ? selection.getRangeAt(0).cloneRange()
    : null;
}

/**
 * Clears the selection that a finished action used and closes its toolbar. A
 * selection that the person made during the action stays, with its toolbar.
 */
export function closeUsedSelection(
  ctx: Pick<HighlightingTooltipCore, "setState" | "getOwnerWindow">,
  usedRange: Range | null,
): void {
  const selection = ctx.getOwnerWindow().getSelection();
  const range = getLiveTextSelectionRange(ctx.getOwnerWindow());
  const isUsedRange =
    range?.startContainer === usedRange?.startContainer &&
    range?.startOffset === usedRange?.startOffset &&
    range?.endContainer === usedRange?.endContainer &&
    range?.endOffset === usedRange?.endOffset;
  if (range && !isUsedRange) {
    return;
  }
  selection?.removeAllRanges();
  ctx.setState({ isOpen: false, clickedSelectorId: null });
}

/**
 * Closes and resets the tooltip. It owns the flag that stops the tooltip from
 * opening again on the keyup of the Escape key that closed it.
 */
export function createTooltipVisibility(ctx: TooltipVisibilityContext) {
  let wasJustClosedByEscape = false;

  const clearClickedHighlightSelection = (): void => {
    const { clickedSelectorId } = ctx.getState();
    if (!clickedSelectorId) {
      return;
    }
    ctx.deps.globalLogic.plugins.highlightAnchoring.clearHighlightSelection(
      clickedSelectorId,
    );
  };

  const clearPendingPdfImageSelection = (): void => {
    const selectionId = ctx.getState().pendingPdfImageSelectionId;
    if (!selectionId) {
      return;
    }
    ctx.getInputs().events.emitDetached({
      type: "pdfImageSelectionDismissed",
      selectionId,
    });
  };

  const dismissTooltip = () => {
    clearClickedHighlightSelection();
    clearPendingPdfImageSelection();
    ctx.setState({
      isOpen: false,
      selectionRange: null,
      clickedSelectorId: null,
      pendingPdfImageSelectionId: null,
      pendingPdfImageSelectionColor: null,
      isColorPickerOpen: false,
      isMoreMenuOpen: false,
    });
  };

  return {
    clearClickedHighlightSelection,
    clearPendingPdfImageSelection,
    dismissTooltip,
    resetTooltipState: (options: { clearBrowserSelection?: boolean } = {}) => {
      clearClickedHighlightSelection();
      clearPendingPdfImageSelection();
      if (options.clearBrowserSelection) {
        const selection = ctx.getOwnerWindow().getSelection();
        if (
          selection &&
          selection.rangeCount > 0 &&
          !isSelectionEventInsideEditor({
            ownerDocument: ctx.getOwnerDocument(),
            ownerWindow: ctx.getOwnerWindow(),
          })
        ) {
          selection.removeAllRanges();
        }
      }

      ctx.setState({
        isOpen: false,
        selectionRange: null,
        clickedSelectorId: null,
        pendingPdfImageSelectionId: null,
        pendingPdfImageSelectionColor: null,
        isColorPickerOpen: false,
        isMoreMenuOpen: false,
      });
    },
    closeTooltip: (shiftKey: boolean) => {
      clearClickedHighlightSelection();
      clearPendingPdfImageSelection();
      if (shiftKey) {
        ctx.getInputs().events.emitDetached({
          type: "sidebarOpen",
          tab: "settings",
          settingsSearchQuery: "block",
        });
      }
      ctx.setState({
        isOpen: false,
        selectionRange: null,
        clickedSelectorId: null,
        pendingPdfImageSelectionId: null,
        pendingPdfImageSelectionColor: null,
        isDisabledForSession: true,
        isColorPickerOpen: false,
        isMoreMenuOpen: false,
      });
    },
    closeTooltipByEscape: () => {
      wasJustClosedByEscape = true;
      dismissTooltip();
    },
    /** Whether an Escape key closed the tooltip; the next call returns false. */
    takeClosedByEscape: (): boolean => {
      const closedByEscape = wasJustClosedByEscape;
      wasJustClosedByEscape = false;
      return closedByEscape;
    },
  };
}
