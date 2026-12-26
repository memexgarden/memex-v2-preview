import { Effect, Exit } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { nextFrame } from "@/features/core/utils/next-frame";
import { isSelectorOwnedByCurrentUser } from "../../utils/highlight-ownership";
import {
  isEventInsidePdfImageSelectionSurface,
  isEventInsidePdfTooltipContext,
  isEventInsideTooltip,
  isPendingPdfImageSelectionCreationGesture,
  isSelectionEventInsideEditor,
} from "../../utils/tooltip-event-targets";
import type { HighlightingTooltipLogicState } from "./floating-style-types";
import type { CreateHighlightProps } from "./highlight-creation";
import {
  createPdfTooltipSelectionRange,
  type PdfTooltipRectResolver,
} from "./positioning";
import type { HighlightingTooltipCore } from "./tooltip-core";
import { isTooltipBlockedForCurrentPage } from "./tooltip-settings-actions";
import { getLiveTextSelectionRange } from "./tooltip-visibility";

export type PdfImageSelectionEvent = {
  selectionId: string;
  rect: DOMRectInit;
  getLiveRect?: PdfTooltipRectResolver;
  contextElement?: Element | null;
};

type TooltipSelectionContext = Pick<
  HighlightingTooltipCore,
  | "deps"
  | "getState"
  | "setState"
  | "getSignal"
  | "getConnectionSignal"
  | "getInputs"
  | "getOwnerDocument"
  | "getOwnerWindow"
> & {
  getTooltipContainer(): HTMLElement | null;
  setTooltipState(updates: Partial<HighlightingTooltipLogicState>): void;
  dismissTooltip(): void;
  takeClosedByEscape(): boolean;
  clearClickedHighlightSelection(): void;
  clearPendingPdfImageSelection(): void;
  createHighlightEffect(
    props: CreateHighlightProps,
  ): Effect.Effect<void, unknown>;
};

/**
 * Opens, moves and closes the tooltip for text selections, clicked
 * highlights and pending PDF image selections. It owns the state of the
 * pending PDF image gesture and the request of the last highlight click.
 */
export function createTooltipSelectionEvents(ctx: TooltipSelectionContext) {
  let highlightClickRequest = new LatestRequest(ctx.getSignal());
  let pendingPdfImageSelectionStartedAt = 0;
  let isPendingPdfImageSelectionPointerActive = false;

  const isPendingPdfImageSelectionInteractionEnd = (event: Event): boolean => {
    if (!isPendingPdfImageSelectionPointerActive) {
      return false;
    }

    if (event.type === "mouseup" || event.type === "touchend") {
      isPendingPdfImageSelectionPointerActive = false;
      return true;
    }

    return false;
  };

  const shouldDismissForEmptyTextSelection = (): boolean => {
    const state = ctx.getState();
    return (
      state.isOpen &&
      state.selectionRange != null &&
      !state.isAutoHighlightActive &&
      !state.clickedSelectorId &&
      !state.pendingPdfImageSelectionId &&
      !isTooltipBlockedForCurrentPage(ctx)
    );
  };

  /** Rule W: the highlight is saved also after the tooltip closes. */
  const createAutoHighlight = (range: Range): Effect.Effect<void> =>
    Effect.gen(function* () {
      const signal = ctx.getConnectionSignal();
      const creation = yield* Effect.exit(
        ctx.createHighlightEffect({
          range: range.cloneRange(),
          renderImmediately: true,
        }),
      );
      // A failed highlight already reported itself.
      if (
        Exit.isFailure(creation) ||
        signal.aborted ||
        !ctx.getState().isAutoHighlightActive
      ) {
        return;
      }

      ctx.setState({
        isOpen: true,
        selectionRange: range,
        clickedSelectorId: null,
        pendingPdfImageSelectionId: null,
        pendingPdfImageSelectionColor: null,
        isColorPickerOpen: false,
      });
    });

  /** Shows the note of the highlight, then opens the tooltip at its new place. */
  const openClickedHighlight = (
    contentId: string,
  ): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      const selectHighlight = () =>
        ctx.deps.globalLogic.plugins.highlightAnchoring.selectHighlight(
          contentId,
          ctx.getOwnerDocument(),
        );
      const highlightRange = selectHighlight();
      if (!highlightRange) {
        return;
      }

      yield* Effect.tryPromise({
        try: () =>
          ctx.getInputs().events.emit({
            type: "dashboardSelectorNoteViewRequested",
            selectorId: contentId,
          }),
        catch: (error) => error,
      });
      yield* nextFrame(ctx.getOwnerWindow());
      ctx.setTooltipState({
        isOpen: true,
        selectionRange: selectHighlight() ?? highlightRange,
        clickedSelectorId: contentId,
        canDeleteClickedSelector: isSelectorOwnedByCurrentUser(
          ctx.deps.globalLogic.state,
          contentId,
        ),
        pendingPdfImageSelectionId: null,
        pendingPdfImageSelectionColor: null,
        isColorPickerOpen: false,
      });
    });

  const updateSelection = (
    selection: Selection | null,
    options: { commitAutoHighlight?: boolean } = {},
  ) => {
    if (
      !selection ||
      selection.rangeCount === 0 ||
      selection.isCollapsed ||
      selection.toString().trim().length === 0
    ) {
      if (ctx.getState().isAutoHighlightActive) {
        ctx.setTooltipState({
          isOpen: true,
          clickedSelectorId: null,
        });
        return;
      }
      ctx.setTooltipState({
        isOpen: false,
        selectionRange: null,
        clickedSelectorId: null,
      });
      return;
    }

    const range = selection.getRangeAt(0).cloneRange();
    if (ctx.getState().isAutoHighlightActive) {
      ctx.setTooltipState({
        isOpen: true,
        selectionRange: range,
        clickedSelectorId: null,
      });
      if (options.commitAutoHighlight === true) {
        void runBoundaryEffect(createAutoHighlight(range));
      }
      return;
    }

    ctx.setTooltipState({
      isOpen: true,
      selectionRange: range,
      clickedSelectorId: null,
    });
  };

  /** Whether the pointer event must leave the pending PDF image selection open. */
  const keepsPendingPdfImageSelection = (event: Event): boolean =>
    isPendingPdfImageSelectionCreationGesture(
      pendingPdfImageSelectionStartedAt,
    ) || isEventInsidePdfTooltipContext(event, ctx.getState().selectionRange);

  return {
    updateSelection,
    renewRequest: (signal: AbortSignal) => {
      highlightClickRequest = new LatestRequest(signal);
    },
    cancelRequest: () => {
      highlightClickRequest.cancel();
    },
    handlePendingPdfImagePointerDown: (event: PointerEvent) => {
      if (!ctx.getState().pendingPdfImageSelectionId) {
        return;
      }
      if (
        isEventInsideTooltip({
          event,
          ownerWindow: ctx.getOwnerWindow(),
          tooltipContainer: ctx.getTooltipContainer(),
        })
      ) {
        return;
      }
      if (keepsPendingPdfImageSelection(event)) {
        return;
      }
      if (
        isEventInsidePdfImageSelectionSurface(
          event,
          ctx.getState().selectionRange,
        )
      ) {
        isPendingPdfImageSelectionPointerActive = true;
        return;
      }

      ctx.dismissTooltip();
    },
    handleSelection: (
      event?: MouseEvent | KeyboardEvent | TouchEvent | Event,
    ) => {
      const state = ctx.getState();
      if (isTooltipBlockedForCurrentPage(ctx)) {
        if (state.isOpen || state.selectionRange || state.clickedSelectorId) {
          ctx.setState({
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
          ownerDocument: ctx.getOwnerDocument(),
          ownerWindow: ctx.getOwnerWindow(),
        })
      ) {
        ctx.setState({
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
          ownerWindow: ctx.getOwnerWindow(),
          tooltipContainer: ctx.getTooltipContainer(),
        })
      ) {
        return;
      }

      if (
        event &&
        (event.type === "mouseup" ||
          event.type === "touchstart" ||
          event.type === "touchend") &&
        state.pendingPdfImageSelectionId
      ) {
        if (
          event.type === "touchstart" &&
          isEventInsidePdfImageSelectionSurface(event, state.selectionRange)
        ) {
          isPendingPdfImageSelectionPointerActive = true;
          return;
        }
        if (isPendingPdfImageSelectionInteractionEnd(event)) {
          return;
        }
        if (keepsPendingPdfImageSelection(event)) {
          return;
        }
        if (
          isEventInsidePdfImageSelectionSurface(event, state.selectionRange)
        ) {
          return;
        }
        ctx.dismissTooltip();
        return;
      }

      // Don't reopen tooltip on keyup if it was just closed by Escape
      if (event?.type === "keyup" && ctx.takeClosedByEscape()) {
        return;
      }

      const selection = ctx.getOwnerDocument().getSelection();

      if (
        event?.type === "selectionchange" &&
        shouldDismissForEmptyTextSelection() &&
        getLiveTextSelectionRange(ctx.getOwnerWindow()) == null
      ) {
        ctx.dismissTooltip();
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

      updateSelection(selection, {
        commitAutoHighlight:
          event?.type === "mouseup" ||
          event?.type === "touchend" ||
          event?.type === "keyup",
      });
    },
    handlePdfImageSelectionStarted: (event: PdfImageSelectionEvent) => {
      if (isTooltipBlockedForCurrentPage(ctx)) {
        return;
      }
      ctx.clearClickedHighlightSelection();
      ctx.clearPendingPdfImageSelection();
      pendingPdfImageSelectionStartedAt = Date.now();

      ctx.setTooltipState({
        isOpen: true,
        selectionRange: createPdfTooltipSelectionRange(event),
        clickedSelectorId: null,
        pendingPdfImageSelectionId: event.selectionId,
        pendingPdfImageSelectionColor: null,
        isColorPickerOpen: false,
      });
    },
    handlePdfImageSelectionMoved: (event: PdfImageSelectionEvent) => {
      if (ctx.getState().pendingPdfImageSelectionId !== event.selectionId) {
        return;
      }

      ctx.setTooltipState({
        selectionRange: createPdfTooltipSelectionRange(event),
      });
    },
    handlePdfImageSelectionDismissed: (event: { selectionId: string }) => {
      if (ctx.getState().pendingPdfImageSelectionId !== event.selectionId) {
        return;
      }

      ctx.setTooltipState({
        isOpen: false,
        selectionRange: null,
        clickedSelectorId: null,
        pendingPdfImageSelectionId: null,
        pendingPdfImageSelectionColor: null,
        isColorPickerOpen: false,
        isMoreMenuOpen: false,
      });
    },
    handleHighlightClick: async (event: {
      contentId: string;
    }): Promise<void> => {
      const signal = highlightClickRequest.start();
      if (isTooltipBlockedForCurrentPage(ctx)) {
        return;
      }
      try {
        await runBoundaryEffect(openClickedHighlight(event.contentId), {
          signal,
        });
      } catch (error) {
        if (!signal.aborted) throw error;
      }
    },
  };
}
