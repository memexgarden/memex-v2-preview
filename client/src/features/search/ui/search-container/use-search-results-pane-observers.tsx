import { isEditableKeyboardTarget } from "./search-result-keyboard-targets";
import type { SearchResultsPaneProps } from "./search-results-pane-props";
import type { useSearchResultsPaneState } from "./use-search-results-pane-state";
import { observeResize } from "@/features/core/logic/observe-resize";
import { useEffect } from "react";

type UseSearchResultsPaneObserversInputs = Pick<
  SearchResultsPaneProps,
  "onClearFocusedResultSelection" | "shadowRoot"
> &
  Pick<
    ReturnType<typeof useSearchResultsPaneState>,
    "observedResultCardElement" | "needsObservedCardWidth" | "paneLogic"
  >;
export const useSearchResultsPaneObservers = ({
  onClearFocusedResultSelection,
  shadowRoot,
  observedResultCardElement,
  needsObservedCardWidth,
  paneLogic,
}: UseSearchResultsPaneObserversInputs) => {
  // Effect: resize observer that keeps the result card width bucket in step with the observed card element.
  useEffect(() => {
    const element = observedResultCardElement;
    if (!needsObservedCardWidth || element == null) {
      return;
    }
    return observeResize(element, ([entry]) => {
      if (entry == null) return;
      const measuredWidth =
        entry.borderBoxSize[0]?.inlineSize ?? entry.contentRect.width;
      if (!Number.isFinite(measuredWidth) || measuredWidth <= 0) {
        return;
      }
      const nextWidthMeasurementKey = Math.round(measuredWidth * 100) / 100;
      if (
        paneLogic.state.resultCardWidthMeasurementKey !==
        nextWidthMeasurementKey
      ) {
        paneLogic.setResultCardWidthMeasurementKey(nextWidthMeasurementKey);
      }
    });
  }, [needsObservedCardWidth, observedResultCardElement, paneLogic]);
  // A Logic method, so the cards receive the same handler on each render.
  const handleResultCardFocus = paneLogic.handleResultCardFocus;
  // Effect: document and shadow root "mousedown" and "keydown" listeners that clear the focused result.
  useEffect(() => {
    const handleDocumentMouseDown = (event: MouseEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(
          [
            ".result-card-frame",
            '[data-result-card-interactive="true"]',
            '[data-result-card-action-menu="true"]',
            "button",
            "a",
            '[role="button"]',
          ].join(","),
        ) != null
      ) {
        return;
      }
      onClearFocusedResultSelection();
    };
    const handleDocumentKeyDown = (event: KeyboardEvent) => {
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.key.length !== 1 ||
        !isEditableKeyboardTarget(event.target)
      ) {
        return;
      }
      onClearFocusedResultSelection();
    };
    const eventTargets = new Set<EventTarget>([
      document,
      ...(shadowRoot != null ? [shadowRoot] : []),
    ]);
    eventTargets.forEach((eventTarget) => {
      eventTarget.addEventListener(
        "mousedown",
        handleDocumentMouseDown as EventListener,
        true,
      );
      eventTarget.addEventListener(
        "keydown",
        handleDocumentKeyDown as EventListener,
        true,
      );
    });
    return () => {
      eventTargets.forEach((eventTarget) => {
        eventTarget.removeEventListener(
          "mousedown",
          handleDocumentMouseDown as EventListener,
          true,
        );
        eventTarget.removeEventListener(
          "keydown",
          handleDocumentKeyDown as EventListener,
          true,
        );
      });
    };
  }, [onClearFocusedResultSelection, shadowRoot]);
  return { handleResultCardFocus };
};
