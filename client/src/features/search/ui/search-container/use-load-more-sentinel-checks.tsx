import { isLoadMoreSentinelNearVisibleArea } from "./load-more-sentinel";
import { LOAD_MORE_RESIZE_CHECK_DEBOUNCE_MS } from "./search-container-constants";
import type { getUnifiedSurfaceAndPromoFlags } from "./search-unified-surface-flags";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import { observeResize } from "@/features/core/logic/observe-resize";
import { useEffect, useRef } from "react";

type UseLoadMoreSentinelChecksInputs = Pick<
  ReturnType<typeof getUnifiedSurfaceAndPromoFlags>,
  "isSurfaceActive"
> &
  Pick<
    ReturnType<typeof useSearchComponentInnerCore>,
    "logic" | "loadMoreSentinelRef" | "scrollContainerRef" | "state"
  >;
export const useLoadMoreSentinelChecks = ({
  isSurfaceActive,
  logic,
  loadMoreSentinelRef,
  scrollContainerRef,
  state,
}: UseLoadMoreSentinelChecksInputs) => {
  const loadMoreCheckFrameRef = useRef<number | null>(null);
  const loadMoreResizeCheckTimeoutRef = useRef<number | null>(null);
  // Effect: window scroll and resize listeners and a resize observer that check the load-more sentinel position.
  useEffect(() => {
    if (!isSurfaceActive) {
      return;
    }
    const scheduleLoadMoreCheck = () => {
      if (loadMoreCheckFrameRef.current != null) {
        return;
      }
      loadMoreCheckFrameRef.current = window.requestAnimationFrame(() => {
        loadMoreCheckFrameRef.current = null;
        logic.tryTriggerLoadMore(
          isLoadMoreSentinelNearVisibleArea(
            loadMoreSentinelRef.current,
            scrollContainerRef.current,
          ),
        );
      });
    };
    const clearResizeLoadMoreCheck = () => {
      if (loadMoreResizeCheckTimeoutRef.current != null) {
        window.clearTimeout(loadMoreResizeCheckTimeoutRef.current);
        loadMoreResizeCheckTimeoutRef.current = null;
      }
    };
    const scheduleResizeLoadMoreCheck = () => {
      clearResizeLoadMoreCheck();
      loadMoreResizeCheckTimeoutRef.current = window.setTimeout(() => {
        loadMoreResizeCheckTimeoutRef.current = null;
        scheduleLoadMoreCheck();
      }, LOAD_MORE_RESIZE_CHECK_DEBOUNCE_MS);
    };
    scheduleLoadMoreCheck();
    const handleScroll = () => {
      scheduleLoadMoreCheck();
    };
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", scheduleResizeLoadMoreCheck);
    const observedElements = [
      scrollContainerRef.current,
      loadMoreSentinelRef.current,
    ].filter((element) => element != null);
    const unobserveResize = observeResize(observedElements, () => {
      scheduleResizeLoadMoreCheck();
    });
    return () => {
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", scheduleResizeLoadMoreCheck);
      unobserveResize();
      clearResizeLoadMoreCheck();
      if (loadMoreCheckFrameRef.current != null) {
        window.cancelAnimationFrame(loadMoreCheckFrameRef.current);
        loadMoreCheckFrameRef.current = null;
      }
    };
  }, [isSurfaceActive, loadMoreSentinelRef, logic, scrollContainerRef]);
  // Effect: animation frame that measures the load-more sentinel again after the load-more state changes.
  useEffect(() => {
    if (
      !isSurfaceActive ||
      !state.canLoadMore ||
      state.loadMoreState === "running"
    ) {
      return;
    }
    const scheduleLoadMoreCheck = () => {
      if (loadMoreCheckFrameRef.current != null) {
        return;
      }
      loadMoreCheckFrameRef.current = window.requestAnimationFrame(() => {
        loadMoreCheckFrameRef.current = null;
        logic.tryTriggerLoadMore(
          isLoadMoreSentinelNearVisibleArea(
            loadMoreSentinelRef.current,
            scrollContainerRef.current,
          ),
        );
      });
    };
    scheduleLoadMoreCheck();
    return () => {
      if (loadMoreCheckFrameRef.current != null) {
        window.cancelAnimationFrame(loadMoreCheckFrameRef.current);
        loadMoreCheckFrameRef.current = null;
      }
    };
  }, [
    isSurfaceActive,
    loadMoreSentinelRef,
    logic,
    scrollContainerRef,
    state.canLoadMore,
    state.loadMoreState,
  ]);
};
