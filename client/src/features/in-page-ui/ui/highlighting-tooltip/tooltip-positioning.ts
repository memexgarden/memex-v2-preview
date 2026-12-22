import { Effect } from "effect";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { LatestRequest } from "@/features/cancellation/latest-request";
import {
  observeSelectionPosition,
  positionSelectionUndoOverlay,
  type SelectionAnchor,
} from "@/features/core/ui/components/overlay/selection-position";
import { isNativeTouchPresentation } from "@/features/ui-environment/host-environment";
import { getClickedSelector } from "../../utils/highlight-ownership";
import { resolveCurrentContentEntity } from "./contracts";
import type {
  FloatingTooltipStyle,
  HighlightingTooltipLogicState,
} from "./floating-style-types";
import {
  computeHighlightingTooltipStylesEffect,
  createSelectionRangeVirtualElement,
  getSelectionRangeContextElement,
} from "./positioning";
import type { HighlightingTooltipCore } from "./tooltip-core";

type TooltipPositioningContext = Pick<
  HighlightingTooltipCore,
  | "deps"
  | "getState"
  | "setState"
  | "getSignal"
  | "getInputs"
  | "getOwnerDocument"
  | "getOwnerWindow"
>;

function haveSameFloatingStyles(
  current: FloatingTooltipStyle | null,
  next: FloatingTooltipStyle | null,
): boolean {
  return (
    current?.position === next?.position &&
    current?.left === next?.left &&
    current?.top === next?.top &&
    current?.bottom === next?.bottom &&
    current?.transform === next?.transform &&
    current?.maxWidth === next?.maxWidth
  );
}

/**
 * Keeps the tooltip and the undo tooltip next to their anchors. It owns the
 * container elements, the position observers and the position requests.
 */
export function createTooltipPositioning(ctx: TooltipPositioningContext) {
  let tooltipPositionRequest = new LatestRequest(ctx.getSignal());
  let undoPositionRequest = new LatestRequest(ctx.getSignal());
  let tooltipContainerRef: HTMLElement | null = null;
  let undoTooltipContainerRef: HTMLElement | null = null;
  let removeTooltipAutoUpdate: (() => void) | null = null;
  let removeUndoTooltipAutoUpdate: (() => void) | null = null;
  let removePdfTooltipListeners: (() => void) | null = null;
  let pdfTooltipAnimationFrame: number | null = null;

  const setTooltipFloatingStyles = (styles: FloatingTooltipStyle): void => {
    if (haveSameFloatingStyles(ctx.getState().tooltipFloatingStyles, styles)) {
      return;
    }
    ctx.setState({ tooltipFloatingStyles: styles });
  };

  const setPdfTooltipStyles = (styles: FloatingTooltipStyle | null): void => {
    if (haveSameFloatingStyles(ctx.getState().pdfTooltipStyles, styles)) {
      return;
    }
    ctx.setState({ pdfTooltipStyles: styles });
  };

  const setUndoTooltipFloatingStyles = (styles: FloatingTooltipStyle): void => {
    if (
      haveSameFloatingStyles(ctx.getState().undoTooltipFloatingStyles, styles)
    ) {
      return;
    }
    ctx.setState({ undoTooltipFloatingStyles: styles });
  };

  const stopTooltipPositioning = (): void => {
    tooltipPositionRequest.cancel();
    removeTooltipAutoUpdate?.();
    removeTooltipAutoUpdate = null;
    removePdfTooltipListeners?.();
    removePdfTooltipListeners = null;
    if (pdfTooltipAnimationFrame != null) {
      ctx.getOwnerWindow().cancelAnimationFrame(pdfTooltipAnimationFrame);
      pdfTooltipAnimationFrame = null;
    }
  };

  const stopUndoTooltipPositioning = (): void => {
    undoPositionRequest.cancel();
    removeUndoTooltipAutoUpdate?.();
    removeUndoTooltipAutoUpdate = null;
  };

  const updateTooltipFloatingPosition = (
    reference: SelectionAnchor,
    floatingElement: HTMLElement,
  ): void => {
    const signal = tooltipPositionRequest.start();
    if (signal.aborted) return;
    void runTask({
      name: "updateTooltipFloatingPosition",
      signal,
      deps: ctx.deps,
      task: () =>
        computeHighlightingTooltipStylesEffect({
          reference,
          floatingElement,
          selectorType: getClickedSelector({
            clickedSelectorId: ctx.getState().clickedSelectorId,
            contentEntities: ctx.deps.globalLogic.state.contentEntities,
          })?.selector_type,
          isPendingPdfImageSelection:
            ctx.getState().pendingPdfImageSelectionId != null,
          ownerWindow: ctx.getOwnerWindow(),
        }).pipe(
          Effect.tap((styles) =>
            Effect.sync(() => {
              if (!signal.aborted && floatingElement === tooltipContainerRef) {
                setTooltipFloatingStyles(styles);
              }
            }),
          ),
          Effect.asVoid,
        ),
    });
  };

  const updatePdfTooltipPosition = (reference: SelectionAnchor): void => {
    const portalRoot = ctx.getInputs().portalRoot;
    if (!portalRoot) {
      setPdfTooltipStyles(null);
      return;
    }

    const selectionRect = reference.getBoundingClientRect();
    const portalRect = portalRoot.getBoundingClientRect();
    setPdfTooltipStyles({
      position: "absolute",
      left: `${selectionRect.left - portalRect.left}px`,
      top: `${selectionRect.bottom - portalRect.top + 10}px`,
    });
  };

  const bindPdfTooltipListeners = (contextElement: Element): void => {
    const ownerWindow = ctx.getOwnerWindow();
    const scheduleUpdate = () => {
      if (pdfTooltipAnimationFrame != null) {
        return;
      }
      pdfTooltipAnimationFrame = ownerWindow.requestAnimationFrame(() => {
        pdfTooltipAnimationFrame = null;
        const selectionRange = ctx.getState().selectionRange;
        if (!selectionRange) {
          return;
        }
        updatePdfTooltipPosition(
          createSelectionRangeVirtualElement(selectionRange),
        );
      });
    };

    contextElement.addEventListener("scroll", scheduleUpdate, {
      passive: true,
    });
    ownerWindow.addEventListener("resize", scheduleUpdate);
    removePdfTooltipListeners = () => {
      contextElement.removeEventListener("scroll", scheduleUpdate);
      ownerWindow.removeEventListener("resize", scheduleUpdate);
    };
  };

  const restartTooltipPositioning = (): void => {
    stopTooltipPositioning();

    const selectionRange = ctx.getState().selectionRange;
    const floatingElement = tooltipContainerRef;
    if (!selectionRange || !floatingElement) {
      setTooltipFloatingStyles({});
      setPdfTooltipStyles(null);
      return;
    }

    const contextElement = getSelectionRangeContextElement(selectionRange);
    const currentContentEntity = resolveCurrentContentEntity(
      ctx.deps.globalLogic.state,
    );
    const isPdfTooltip =
      currentContentEntity?.type === "pdf" &&
      ctx.getInputs().portalRoot != null &&
      contextElement != null;

    if (isPdfTooltip) {
      setTooltipFloatingStyles({});
      updatePdfTooltipPosition(
        createSelectionRangeVirtualElement(selectionRange),
      );
      bindPdfTooltipListeners(contextElement);
      return;
    }

    setPdfTooltipStyles(null);
    const reference = createSelectionRangeVirtualElement(
      selectionRange,
      isNativeTouchPresentation(ctx.getOwnerWindow()),
    );
    const update = () => {
      updateTooltipFloatingPosition(reference, floatingElement);
    };
    removeTooltipAutoUpdate = observeSelectionPosition(
      reference,
      floatingElement,
      update,
      {
        ancestorScroll: true,
        elementResize: true,
        layoutShift: true,
      },
    );
    update();
  };

  const updateUndoTooltipFloatingPosition = async (
    reference: SelectionAnchor,
    floatingElement: HTMLElement,
  ): Promise<void> => {
    const signal = undoPositionRequest.start();
    const result = await positionSelectionUndoOverlay(
      reference,
      floatingElement,
    );

    if (signal.aborted || floatingElement !== undoTooltipContainerRef) {
      return;
    }

    setUndoTooltipFloatingStyles({
      position: result.strategy,
      left: 0,
      top: 0,
      transform: `translate(${result.x}px, ${result.y}px)`,
    });
  };

  const restartUndoTooltipPositioning = (): void => {
    stopUndoTooltipPositioning();

    const floatingElement = undoTooltipContainerRef;
    if (!floatingElement) {
      setUndoTooltipFloatingStyles({});
      return;
    }

    const ownerWindow = ctx.getOwnerWindow();
    const reference: SelectionAnchor = {
      contextElement: ctx.getOwnerDocument().body,
      getBoundingClientRect: () =>
        ({
          x: 20,
          y: ownerWindow.innerHeight - 70,
          top: ownerWindow.innerHeight - 70,
          left: 20,
          bottom: ownerWindow.innerHeight - 20,
          right: 220,
          width: 200,
          height: 50,
        }) as DOMRect,
    };
    const update = () => {
      void updateUndoTooltipFloatingPosition(reference, floatingElement);
    };

    removeUndoTooltipAutoUpdate = observeSelectionPosition(
      reference,
      floatingElement,
      update,
    );
    update();
  };

  return {
    getTooltipContainer: () => tooltipContainerRef,
    setTooltipContainer: (element: HTMLElement | null) => {
      if (tooltipContainerRef === element) {
        return;
      }
      tooltipContainerRef = element;
      restartTooltipPositioning();
    },
    setUndoTooltipContainer: (element: HTMLElement | null) => {
      if (undoTooltipContainerRef === element) {
        return;
      }
      undoTooltipContainerRef = element;
      restartUndoTooltipPositioning();
    },
    /** Gives the position requests a new owner signal after a restart. */
    renewRequests: (signal: AbortSignal) => {
      tooltipPositionRequest = new LatestRequest(signal);
      undoPositionRequest = new LatestRequest(signal);
    },
    cancelRequests: () => {
      tooltipPositionRequest.cancel();
      undoPositionRequest.cancel();
    },
    stop: () => {
      stopTooltipPositioning();
      stopUndoTooltipPositioning();
    },
    restart: () => {
      restartTooltipPositioning();
      restartUndoTooltipPositioning();
    },
    restartTooltipPositioning,
    requestPdfTooltipReposition: () => {
      const selectionRange = ctx.getState().selectionRange;
      if (selectionRange) {
        updatePdfTooltipPosition(
          createSelectionRangeVirtualElement(selectionRange),
        );
      }
    },
    /** Sets the tooltip state and moves the tooltip to the new anchor. */
    setTooltipState: (updates: Partial<HighlightingTooltipLogicState>) => {
      const nextUpdates =
        updates.clickedSelectorId === null &&
        updates.canDeleteClickedSelector === undefined
          ? { ...updates, canDeleteClickedSelector: false }
          : updates;
      ctx.setState({ ...nextUpdates, tooltipPageUrl: window.location.href });
      restartTooltipPositioning();
    },
  };
}
