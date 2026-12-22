import { focusSearchOnActivation } from "./mount-layout";
import type { SearchComponentInnerProps } from "./search-component-props";
import type { getDashboardLayoutFlags } from "./search-dashboard-layout-flags";
import type { getUnifiedSurfaceAndPromoFlags } from "./search-unified-surface-flags";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import { focusElementWithoutScroll } from "@/features/core/utils/focus-element-without-scroll";
import { hasFocusElsewhere } from "@/features/core/utils/has-focus-elsewhere";
import { useEffect } from "react";

type UseSearchInputFocusEffectsInputs = {
  props: SearchComponentInnerProps;
} & Pick<
  ReturnType<typeof getUnifiedSurfaceAndPromoFlags>,
  | "isSurfaceActive"
  | "showUnifiedFooter"
  | "isUnifiedComposerActive"
  | "useSearchComposerEditor"
> &
  Pick<
    ReturnType<typeof getDashboardLayoutFlags>,
    | "shouldAutoFocusSearchInput"
    | "shouldDeferStartupFocus"
    | "isAutomaticDashboardFocusRequest"
    | "isMobilePhoneDashboard"
  > &
  Pick<
    ReturnType<typeof useSearchComponentInnerCore>,
    "state" | "dashboardTopBarInputRef" | "searchComposerEditorRef" | "inputRef"
  >;
export const useSearchInputFocusEffects = ({
  props,
  isSurfaceActive,
  showUnifiedFooter,
  isUnifiedComposerActive,
  useSearchComposerEditor,
  shouldAutoFocusSearchInput,
  shouldDeferStartupFocus,
  isAutomaticDashboardFocusRequest,
  isMobilePhoneDashboard,
  state,
  dashboardTopBarInputRef,
  searchComposerEditorRef,
  inputRef,
}: UseSearchInputFocusEffectsInputs) => {
  // Effect: focus of the search input when the surface becomes active.
  useEffect(() => {
    if (
      isSurfaceActive &&
      shouldAutoFocusSearchInput &&
      (!shouldDeferStartupFocus ||
        (state.hasPaintedFirstResults && !hasFocusElsewhere())) &&
      (!showUnifiedFooter || isUnifiedComposerActive)
    ) {
      focusSearchOnActivation(
        dashboardTopBarInputRef.current,
        useSearchComposerEditor ? searchComposerEditorRef.current : null,
        useSearchComposerEditor ? null : inputRef.current,
      );
    }
  }, [
    isSurfaceActive,
    isUnifiedComposerActive,
    showUnifiedFooter,
    shouldAutoFocusSearchInput,
    shouldDeferStartupFocus,
    state.hasPaintedFirstResults,
    useSearchComposerEditor,
    inputRef,
    searchComposerEditorRef,
    dashboardTopBarInputRef,
  ]);
  // Effect: timers that focus the search input again after the surface and its layout settle.
  useEffect(() => {
    if (
      !isSurfaceActive ||
      !shouldAutoFocusSearchInput ||
      shouldDeferStartupFocus ||
      (showUnifiedFooter && !isUnifiedComposerActive)
    ) {
      return;
    }
    const focus = () => {
      // The search input is focused already, or the person moved on
      // (for example into a tag picker that just opened).
      if (hasFocusElsewhere()) return;
      if (dashboardTopBarInputRef.current) {
        focusElementWithoutScroll(dashboardTopBarInputRef.current, {
          revealWithinContainers: true,
        });
        return;
      }
      if (useSearchComposerEditor) {
        searchComposerEditorRef.current?.focusWithoutHostScroll();
        return;
      }
      if (inputRef.current) {
        focusElementWithoutScroll(inputRef.current, {
          revealWithinContainers: true,
        });
      }
    };
    const timeouts = [
      setTimeout(focus, 100),
      setTimeout(focus, 500),
      setTimeout(focus, 900),
    ];
    return () => timeouts.forEach(clearTimeout);
  }, [
    isUnifiedComposerActive,
    isSurfaceActive,
    showUnifiedFooter,
    shouldAutoFocusSearchInput,
    shouldDeferStartupFocus,
    useSearchComposerEditor,
    inputRef,
    searchComposerEditorRef,
    dashboardTopBarInputRef,
  ]);
  // Effect: animation frame and timers that focus the search input when the parent requests it.
  useEffect(() => {
    if (
      props.focusSearchInputRequestKey == null ||
      !isSurfaceActive ||
      isAutomaticDashboardFocusRequest
    ) {
      return;
    }
    const focus = () => {
      if (dashboardTopBarInputRef.current) {
        focusElementWithoutScroll(dashboardTopBarInputRef.current, {
          revealWithinContainers: true,
        });
        return;
      }
      if (useSearchComposerEditor) {
        searchComposerEditorRef.current?.focusWithoutHostScroll(true);
        return;
      }
      if (inputRef.current) {
        focusElementWithoutScroll(inputRef.current, {
          revealWithinContainers: true,
        });
      }
    };
    const focusedAtRequest =
      typeof document === "undefined" ? null : document.activeElement;
    // A retry only covers an input that was not ready yet; once the
    // person moved focus (for example into a menu), it leaves it there.
    const retry = () => {
      if (hasFocusElsewhere() && document.activeElement !== focusedAtRequest) {
        return;
      }
      focus();
    };
    const animationFrame = requestAnimationFrame(focus);
    const timeouts = [setTimeout(retry, 100), setTimeout(retry, 300)];
    return () => {
      cancelAnimationFrame(animationFrame);
      timeouts.forEach(clearTimeout);
    };
  }, [
    isSurfaceActive,
    isAutomaticDashboardFocusRequest,
    props.focusSearchInputRequestKey,
    useSearchComposerEditor,
    inputRef,
    searchComposerEditorRef,
    dashboardTopBarInputRef,
  ]);
  // Effect: animation frame that focuses the top bar input when the mobile search expands.
  useEffect(() => {
    if (
      !isMobilePhoneDashboard ||
      state.dashboardMobileSearchState !== "expanded"
    ) {
      return;
    }
    const animationFrame = requestAnimationFrame(() => {
      if (dashboardTopBarInputRef.current) {
        focusElementWithoutScroll(dashboardTopBarInputRef.current, {
          revealWithinContainers: true,
        });
      }
    });
    return () => cancelAnimationFrame(animationFrame);
  }, [
    dashboardTopBarInputRef,
    isMobilePhoneDashboard,
    state.dashboardMobileSearchState,
  ]);
};
