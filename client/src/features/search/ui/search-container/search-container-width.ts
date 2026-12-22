import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import { observeContainerWidth } from "./mount-layout";
import { SIDEBAR_TRANSITION_MS } from "@/features/core/ui/components/context-sidebar/types";
import { CONTAINER_WIDTH_RESIZE_DEBOUNCE_MS } from "./search-logic-constants";
import { calculateSearchResultsGridLayout } from "./grid-layout";

/** What the container width tracking reads and changes in the SearchLogic. */
export interface SearchContainerWidthContext extends Pick<
  SearchLogicCore,
  "getInputs" | "getState" | "setState"
> {
  readonly runtime: Pick<
    SearchLogicRuntime,
    | "containerElementBinding"
    | "observedContainerElement"
    | "unobserveContainerResize"
  >;
  readonly setViewMode: (viewMode: "list" | "grid") => void;
}

/** Observes the width of the search container and debounces its changes into the state. */
export function createSearchContainerWidth(ctx: SearchContainerWidthContext) {
  let pendingContainerWidth: number | null = null;

  let pendingContainerWidthTimeout: number | null = null;

  let containerWidthHoldTimeout: number | null = null;

  let containerWidthHoldTarget: number | null = null;

  const getContainerElementRef = (
    ref: { current: HTMLDivElement | null },
    isSurfaceActive: boolean | undefined,
  ) => {
    if (
      ctx.runtime.containerElementBinding == null ||
      ctx.runtime.containerElementBinding.ref !== ref ||
      ctx.runtime.containerElementBinding.isSurfaceActive !== isSurfaceActive
    ) {
      ctx.runtime.containerElementBinding = {
        ref,
        isSurfaceActive,
        callback: (element) => {
          ref.current = element;
          setObservedContainerElement(
            isSurfaceActive === false ? null : element,
          );
        },
      };
    }
    return ctx.runtime.containerElementBinding.callback;
  };

  const syncContainerResizeObserver = () => {
    ctx.runtime.unobserveContainerResize?.();
    ctx.runtime.unobserveContainerResize = null;
    clearPendingContainerWidthUpdate();

    const element = ctx.runtime.observedContainerElement;
    if (element == null) {
      return;
    }

    ctx.runtime.unobserveContainerResize = observeContainerWidth(
      element,
      (width, initial) => {
        if (initial && containerWidthHoldTarget == null) {
          setContainerWidth(width);
        } else {
          scheduleContainerWidthUpdate(width);
        }
      },
    );
  };

  const clearPendingContainerWidthUpdate = () => {
    pendingContainerWidth = null;
    endContainerWidthHold();

    if (pendingContainerWidthTimeout != null) {
      window.clearTimeout(pendingContainerWidthTimeout);
      pendingContainerWidthTimeout = null;
    }
  };

  /**
   * The docked sidebar column animates its width, so the results container
   * resizes on every frame. The final width is known when the column
   * toggles: lay the results out for it once and ignore the animated widths
   * until the observed width reaches it (or a bounded wait runs out).
   */
  const holdContainerWidthForSidebarTransition = (): void => {
    const sidebarState = ctx.getInputs().controlledFilterSidebarState;
    const element = ctx.runtime.observedContainerElement;
    const sidebarWidth = sidebarState?.width;
    if (
      sidebarState == null ||
      sidebarState.mode !== "locked" ||
      sidebarWidth == null ||
      element == null
    ) {
      return;
    }
    // A toggle during a running transition starts from the width that the
    // previous toggle aimed at, not from a width in the middle of it.
    const currentWidth =
      containerWidthHoldTarget ?? element.getBoundingClientRect().width;
    if (!Number.isFinite(currentWidth) || currentWidth <= 0) {
      return;
    }
    clearPendingContainerWidthUpdate();
    const targetWidth = sidebarState.isOpen
      ? currentWidth - sidebarWidth
      : currentWidth + sidebarWidth;
    containerWidthHoldTarget = targetWidth;
    setContainerWidth(targetWidth);
    containerWidthHoldTimeout = window.setTimeout(() => {
      endContainerWidthHold();
      const settledWidth = element.getBoundingClientRect().width;
      if (Number.isFinite(settledWidth) && settledWidth > 0) {
        setContainerWidth(settledWidth);
      }
    }, SIDEBAR_TRANSITION_MS * 3);
  };

  const endContainerWidthHold = () => {
    containerWidthHoldTarget = null;
    if (containerWidthHoldTimeout != null) {
      window.clearTimeout(containerWidthHoldTimeout);
      containerWidthHoldTimeout = null;
    }
  };

  const scheduleContainerWidthUpdate = (width: number) => {
    if (containerWidthHoldTarget != null) {
      if (Math.abs(width - containerWidthHoldTarget) > 0.5) {
        return;
      }
      endContainerWidthHold();
    }
    pendingContainerWidth = width;

    if (pendingContainerWidthTimeout != null) {
      window.clearTimeout(pendingContainerWidthTimeout);
    }

    pendingContainerWidthTimeout = window.setTimeout(() => {
      const nextWidth = pendingContainerWidth;
      pendingContainerWidth = null;
      pendingContainerWidthTimeout = null;

      if (nextWidth != null) {
        setContainerWidth(nextWidth);
      }
    }, CONTAINER_WIDTH_RESIZE_DEBOUNCE_MS);
  };

  const setContainerWidth = (containerWidth: number) => {
    if (ctx.getState().containerWidth === containerWidth) {
      return;
    }

    if (ctx.getState().viewMode === "grid") {
      const currentLayout = calculateSearchResultsGridLayout({
        containerWidth: ctx.getState().containerWidth,
        isFullWidthGrid: ctx.getInputs().isUnifiedSurface === true,
        maxColumnCount: ctx.getState().gridMaxColumnCount ?? undefined,
      });
      const nextLayout = calculateSearchResultsGridLayout({
        containerWidth,
        isFullWidthGrid: ctx.getInputs().isUnifiedSurface === true,
        maxColumnCount: ctx.getState().gridMaxColumnCount ?? undefined,
      });

      if (currentLayout.layoutSignature === nextLayout.layoutSignature) {
        return;
      }
    }

    ctx.setState({ containerWidth });
  };

  const setObservedContainerElement = (element: HTMLDivElement | null) => {
    ctx.runtime.observedContainerElement = element;
    syncContainerResizeObserver();
  };

  const setViewWidth = (width: number) => {
    if (width > 700 && ctx.getState().viewMode !== "grid") {
      ctx.setViewMode("grid");
    } else if (width < 500 && ctx.getState().viewMode !== "list") {
      ctx.setViewMode("list");
    }
  };

  return {
    getContainerElementRef,
    syncContainerResizeObserver,
    clearPendingContainerWidthUpdate,
    holdContainerWidthForSidebarTransition,
    setContainerWidth,
    setObservedContainerElement,
    setViewWidth,
  };
}

export type SearchContainerWidth = ReturnType<
  typeof createSearchContainerWidth
>;
