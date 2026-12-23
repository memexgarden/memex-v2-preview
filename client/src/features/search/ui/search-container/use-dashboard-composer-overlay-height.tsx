import { DASHBOARD_SEARCH_COMPOSER_OVERLAY_HEIGHT_PX } from "./layout";
import type { SearchComponentInnerProps } from "./search-component-props";
import type { getUnifiedSurfaceAndPromoFlags } from "./search-unified-surface-flags";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import { observeResize } from "@/features/core/logic/observe-resize";
import { useEffect } from "react";

type UseDashboardComposerOverlayHeightInputs = {
  props: SearchComponentInnerProps;
} & Pick<
  ReturnType<typeof getUnifiedSurfaceAndPromoFlags>,
  "shouldUseDashboardSearchComposerOverlay"
> &
  Pick<
    ReturnType<typeof useSearchComponentInnerCore>,
    "externalUnifiedComposerMountRef" | "innerViewLogic"
  >;
export const useDashboardComposerOverlayHeight = ({
  props,
  shouldUseDashboardSearchComposerOverlay,
  externalUnifiedComposerMountRef,
  innerViewLogic,
}: UseDashboardComposerOverlayHeightInputs) => {
  // Effect: resize observer that keeps the composer overlay height in step with the external composer element; the default height returns when the overlay stops.
  useEffect(() => {
    if (
      !shouldUseDashboardSearchComposerOverlay ||
      props.externalUnifiedComposerHost == null
    ) {
      return;
    }
    const element = externalUnifiedComposerMountRef.current;
    if (element == null) {
      return;
    }
    let frameId: number | null = null;
    const updateOverlayHeight = () => {
      const measuredHeight = Math.ceil(
        Math.max(
          element.getBoundingClientRect().height,
          element.scrollHeight,
          DASHBOARD_SEARCH_COMPOSER_OVERLAY_HEIGHT_PX,
        ),
      );
      innerViewLogic.setDashboardSearchComposerOverlayHeight(measuredHeight);
    };
    const scheduleOverlayHeightUpdate = () => {
      if (frameId != null) {
        window.cancelAnimationFrame(frameId);
      }
      frameId = window.requestAnimationFrame(() => {
        frameId = null;
        updateOverlayHeight();
      });
    };
    updateOverlayHeight();
    const unobserveResize = observeResize(element, scheduleOverlayHeightUpdate);
    return () => {
      if (frameId != null) {
        window.cancelAnimationFrame(frameId);
      }
      unobserveResize();
      innerViewLogic.setDashboardSearchComposerOverlayHeight(
        DASHBOARD_SEARCH_COMPOSER_OVERLAY_HEIGHT_PX,
      );
    };
  }, [
    innerViewLogic,
    props.externalUnifiedComposerHost,
    shouldUseDashboardSearchComposerOverlay,
    externalUnifiedComposerMountRef,
  ]);
};
