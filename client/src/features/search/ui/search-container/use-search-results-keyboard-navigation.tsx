import { SEARCH_RESULTS_NAVIGATION_KEYS } from "./search-container-constants";
import { isResultNavigationKeyboardExcludedTarget } from "./search-result-keyboard-targets";
import type { getUnifiedSurfaceAndPromoFlags } from "./search-unified-surface-flags";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import { useEffect, useRef } from "react";

type UseSearchResultsKeyboardNavigationInputs = Pick<
  ReturnType<typeof getUnifiedSurfaceAndPromoFlags>,
  "isSurfaceActive"
> &
  Pick<
    ReturnType<typeof useSearchComponentInnerCore>,
    "state" | "innerViewLogic" | "logic" | "setNavigationScrollRequest"
  >;
export const useSearchResultsKeyboardNavigation = ({
  isSurfaceActive,
  state,
  innerViewLogic,
  logic,
  setNavigationScrollRequest,
}: UseSearchResultsKeyboardNavigationInputs) => {
  const navigationScrollRequestKeyRef = useRef<number>(0);
  // Effect: window "keydown" listener for keyboard navigation through the results.
  useEffect(() => {
    if (!isSurfaceActive) {
      return;
    }
    const handleResultNavigationKeyDown = (event: KeyboardEvent) => {
      if (
        state.selectedIndex == null ||
        !SEARCH_RESULTS_NAVIGATION_KEYS.has(event.key) ||
        isResultNavigationKeyboardExcludedTarget(event.target)
      ) {
        return;
      }
      if (event.key === "Enter" && innerViewLogic.isEditingAnnotation()) {
        return;
      }
      if (
        event.key === "Enter" &&
        innerViewLogic.startEditingAnnotationFromKeyboard(
          logic.getSelectedNavigableResultId(),
        )
      ) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        return;
      }
      const handled = logic.handleKeyboardEvent(event);
      if (handled === true) {
        if (
          event.key === "ArrowUp" ||
          event.key === "ArrowDown" ||
          event.key === "ArrowLeft" ||
          event.key === "ArrowRight"
        ) {
          navigationScrollRequestKeyRef.current += 1;
          setNavigationScrollRequest({
            key: navigationScrollRequestKeyRef.current,
            previousSelectedIndex: state.selectedIndex,
          });
        }
        event.stopImmediatePropagation();
      }
    };
    window.addEventListener("keydown", handleResultNavigationKeyDown, true);
    return () => {
      window.removeEventListener(
        "keydown",
        handleResultNavigationKeyDown,
        true,
      );
    };
  }, [
    innerViewLogic,
    isSurfaceActive,
    logic,
    setNavigationScrollRequest,
    state.selectedIndex,
  ]);
};
