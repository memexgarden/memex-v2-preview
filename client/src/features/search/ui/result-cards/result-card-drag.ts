import type { SearchResultEntity } from "../search-container/logic";
import { populateResultCardDragTransfer } from "./card-drag-start";
import {
  getEventClientPoint,
  isResultCardDragExcludedTarget,
  isResultCardDragHandleTarget,
  isResultCardInteractiveTarget,
} from "./card-event-targets";
import type {
  CardDragEvent as DragEvent,
  CardMouseEvent as MouseEvent,
  CardPointerEvent as PointerEvent,
} from "./shell-event-types";
import type { ExtUIContextType } from "@/ui-scripts/types";
import type {
  ContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type { ResultTemplateSettings } from "@app/common/features/result-templates";
import type { ResultCardCore } from "./result-card-core";
import type { ResultCardElements } from "./result-card-elements";
import type { ResultCardPreloads } from "./result-card-preloads";
import type { ResultCardClickSuppression } from "./result-card-click-suppression";

export interface ResultCardDragContext extends Pick<
  ResultCardCore,
  "getInputs" | "getState"
> {
  readonly elements: Pick<ResultCardElements, "cardRef">;
  readonly preloads: Pick<
    ResultCardPreloads,
    "preloadInteractiveModules" | "reportInteractivePreloadError"
  >;
  readonly suppression: Pick<
    ResultCardClickSuppression,
    "armNextCardClickSuppression"
  >;
}

/** Decides which gestures on a result card drag it and which select its text. */
export function createResultCardDrag(ctx: ResultCardDragContext) {
  let cardFrameBinding: {
    onFrameElementChange:
      ((element: HTMLDivElement | null) => void) | undefined;
    callback: (element: HTMLDivElement | null) => void;
  } | null = null;
  let cardDragGateElement: HTMLDivElement | null = null;
  let restoreCardDraggable: (() => void) | null = null;
  let pendingSelectableContentGestureCleanup: (() => void) | null = null;

  const getCardFrameRef = (
    onFrameElementChange?: (element: HTMLDivElement | null) => void,
  ) => {
    if (
      cardFrameBinding == null ||
      cardFrameBinding.onFrameElementChange !== onFrameElementChange
    ) {
      cardFrameBinding = {
        onFrameElementChange,
        callback: (element) => {
          setCardElement(element);
          onFrameElementChange?.(element);
        },
      };
    }
    return cardFrameBinding.callback;
  };

  const setCardElement = (element: HTMLDivElement | null) => {
    restoreCardDraggable?.();
    if (cardDragGateElement != null) {
      delete cardDragGateElement.dataset.resultCardSelectableContentGesture;
      cardDragGateElement.removeEventListener(
        "pointerdown",
        handleNativeCardDragGate,
        true,
      );
      cardDragGateElement.removeEventListener(
        "mousedown",
        handleNativeCardDragGate,
        true,
      );
    }

    ctx.elements.cardRef.current = element;
    cardDragGateElement = element;

    if (element != null) {
      element.addEventListener("pointerdown", handleNativeCardDragGate, true);
      element.addEventListener("mousedown", handleNativeCardDragGate, true);
    }
  };

  const handleDragStart = (
    event: DragEvent<HTMLDivElement>,
    params: {
      disableActions?: boolean;
      entity: SearchResultEntity;
      isObsidianHostedSurface: boolean;
      transferInput: {
        userId: string | undefined;
        tagEntitiesById: Record<string, TagEntity>;
        contentEntitiesById: Record<string, ContentEntity>;
        referencesByContentEntityId: ExtUIContextType["globalState"]["referencesByContentEntityId"];
        resultTemplateSettings: ResultTemplateSettings;
      };
    },
  ) => {
    if (params.disableActions || ctx.getState().isTagPickerOpen) {
      return;
    }

    if (isResultCardDragExcludedTarget(event.target)) {
      event.preventDefault();
      return;
    }

    populateResultCardDragTransfer({
      event,
      entity: params.entity,
      isObsidianHostedSurface: params.isObsidianHostedSurface,
      runtimeConfig: ctx.getInputs().runtimeConfig,
      transferInput: params.transferInput,
      onPreloadError: (error) => {
        ctx.preloads.reportInteractivePreloadError(
          error,
          "result-card:preload-transfer",
        );
      },
    });
  };

  const handleNativeCardDragGate = (event: Event) => {
    const cardElement = ctx.elements.cardRef.current;
    if (cardElement == null) {
      return;
    }

    trackSelectableContentGesture(event);

    const canDrag = cardElement.dataset.resultCardCanDrag === "true";
    const isDragHandle = isResultCardDragHandleTarget(event.target);
    if (
      !canDrag ||
      (!isDragHandle && isResultCardDragExcludedTarget(event.target))
    ) {
      cardElement.draggable = false;
      return;
    }

    enableCardDragForGesture(cardElement);
  };

  const handleCardPointerDownCapture = (
    event: MouseEvent<HTMLDivElement> | PointerEvent<HTMLDivElement>,
    params: { canDrag: boolean },
  ) => {
    ctx.preloads.preloadInteractiveModules();
    const cardElement = event.currentTarget;
    trackSelectableContentGesture(event.nativeEvent);
    if (!params.canDrag) {
      cardElement.draggable = false;
      return;
    }

    const isDragHandle = isResultCardDragHandleTarget(event.target);
    if (
      !isDragHandle &&
      isResultCardInteractiveTarget(event.target as HTMLElement | null)
    ) {
      cardElement.draggable = false;
      return;
    }

    if (!isDragHandle && isResultCardDragExcludedTarget(event.target)) {
      cardElement.draggable = false;
      return;
    }

    enableCardDragForGesture(cardElement);
  };

  const enableCardDragForGesture = (cardElement: HTMLDivElement): void => {
    restoreCardDraggable?.();
    cardElement.draggable = true;
    const restoreDraggable = () => {
      cardElement.draggable = false;
      restoreCardDraggable = null;
      window.removeEventListener("mouseup", restoreDraggable);
      window.removeEventListener("pointerup", restoreDraggable);
      window.removeEventListener("pointercancel", restoreDraggable);
      window.removeEventListener("dragend", restoreDraggable);
    };

    restoreCardDraggable = restoreDraggable;
    window.addEventListener("mouseup", restoreDraggable);
    window.addEventListener("pointerup", restoreDraggable);
    window.addEventListener("pointercancel", restoreDraggable);
    window.addEventListener("dragend", restoreDraggable);
  };

  const trackSelectableContentGesture = (event: Event) => {
    if (
      isResultCardDragHandleTarget(event.target) ||
      !isResultCardDragExcludedTarget(event.target)
    ) {
      return;
    }

    const startPoint = getEventClientPoint(event);
    if (startPoint == null) {
      return;
    }

    pendingSelectableContentGestureCleanup?.();
    const cardElement = ctx.elements.cardRef.current;
    if (cardElement != null) {
      cardElement.dataset.resultCardSelectableContentGesture = "true";
    }

    let didMoveEnoughToSelect = false;
    const handleMove = (moveEvent: Event) => {
      const currentPoint = getEventClientPoint(moveEvent);
      if (currentPoint == null) {
        return;
      }

      if (
        Math.abs(currentPoint.x - startPoint.x) > 3 ||
        Math.abs(currentPoint.y - startPoint.y) > 3
      ) {
        didMoveEnoughToSelect = true;
      }
    };
    const handleEnd = () => {
      cleanup();
      if (didMoveEnoughToSelect) {
        ctx.suppression.armNextCardClickSuppression(500);
      }
    };
    const cleanup = () => {
      window.removeEventListener("mousemove", handleMove, true);
      window.removeEventListener("pointermove", handleMove, true);
      window.removeEventListener("mouseup", handleEnd, true);
      window.removeEventListener("pointerup", handleEnd, true);
      window.removeEventListener("pointercancel", cleanup, true);
      if (cardElement != null) {
        delete cardElement.dataset.resultCardSelectableContentGesture;
      }
      pendingSelectableContentGestureCleanup = null;
    };

    pendingSelectableContentGestureCleanup = cleanup;
    window.addEventListener("mousemove", handleMove, true);
    window.addEventListener("pointermove", handleMove, true);
    window.addEventListener("mouseup", handleEnd, true);
    window.addEventListener("pointerup", handleEnd, true);
    window.addEventListener("pointercancel", cleanup, true);
  };

  /** Ends the gestures that wait for the end of a drag or a selection. */
  const cancelGestures = () => {
    restoreCardDraggable?.();
    pendingSelectableContentGestureCleanup?.();
    pendingSelectableContentGestureCleanup = null;
  };

  return {
    getCardFrameRef,
    handleDragStart,
    handleCardPointerDownCapture,
    cancelGestures,
  };
}

export type ResultCardDrag = ReturnType<typeof createResultCardDrag>;
