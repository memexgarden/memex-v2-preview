import {
  preloadFilterSidebarModule,
  scheduleAfterIdle,
} from "./filter-sidebar-slot";
import { FilterSidebarWarmMountLogic } from "./filter-sidebar-warm-mount-logic";
import { loadSearchResultCardsModule } from "./prepaint-text-height";
import type { getDashboardLayoutFlags } from "./search-dashboard-layout-flags";
import type { getUnifiedSurfaceAndPromoFlags } from "./search-unified-surface-flags";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import { useLogic } from "@/features/core/logic/use-logic";
import { startTransition, useEffect } from "react";

type UseFilterSidebarWarmMountInputs = Pick<
  ReturnType<typeof useSearchComponentInnerCore>,
  "state" | "shouldHideSearchChrome" | "logic"
> &
  Pick<ReturnType<typeof getUnifiedSurfaceAndPromoFlags>, "isSurfaceActive"> &
  Pick<
    ReturnType<typeof getDashboardLayoutFlags>,
    "effectiveIsFiltersOpen" | "isMobilePhoneDashboard"
  >;
export const useFilterSidebarWarmMount = ({
  state,
  shouldHideSearchChrome,
  logic,
  isSurfaceActive,
  effectiveIsFiltersOpen,
  isMobilePhoneDashboard,
}: UseFilterSidebarWarmMountInputs) => {
  const {
    logic: filterSidebarWarmMountLogic,
    state: filterSidebarWarmMountState,
  } = useLogic({
    LogicClass: FilterSidebarWarmMountLogic,
    deps: { storage: {}, services: {}, api: {} },
  });
  const shouldWarmMountFilterSidebar =
    filterSidebarWarmMountState.shouldWarmMountFilterSidebar;
  const hasInitialSearchStarted = state.loadState !== "pristine";
  // Effect: starts loading the result card module immediately when the surface becomes active.
  useEffect(() => {
    if (!isSurfaceActive) {
      return;
    }
    void loadSearchResultCardsModule().catch(() => undefined);
  }, [isSurfaceActive]);
  // Effect: animation frame and idle callbacks that preload and warm-mount the lazy filter sidebar in parallel once first paint, result cards, and initial search dispatch are underway, or latch it mounted once opened.
  useEffect(() => {
    if (shouldWarmMountFilterSidebar || shouldHideSearchChrome) {
      return;
    }
    if (
      !effectiveIsFiltersOpen &&
      (!isSurfaceActive || !hasInitialSearchStarted || isMobilePhoneDashboard)
    ) {
      return;
    }
    let cancelled = false;
    let cancelPreloadIdle: (() => void) | null = null;
    let cancelMountIdle: (() => void) | null = null;
    const frameId = window.requestAnimationFrame(() => {
      if (effectiveIsFiltersOpen) {
        if (!cancelled) {
          filterSidebarWarmMountLogic.markWarmMounted();
        }
        return;
      }
      void loadSearchResultCardsModule()
        .finally(() => {
          if (cancelled) {
            return;
          }
          cancelPreloadIdle = scheduleAfterIdle(() => {
            void preloadFilterSidebarModule()
              .then(() => {
                if (cancelled) {
                  return;
                }
                cancelMountIdle = scheduleAfterIdle(() => {
                  if (cancelled) {
                    return;
                  }
                  startTransition(() => {
                    filterSidebarWarmMountLogic.markWarmMounted();
                  });
                });
              })
              .catch(() => undefined);
          });
        })
        .catch(logic.reportResultCardsPreloadFailure);
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frameId);
      cancelPreloadIdle?.();
      cancelMountIdle?.();
    };
  }, [
    effectiveIsFiltersOpen,
    filterSidebarWarmMountLogic,
    hasInitialSearchStarted,
    isMobilePhoneDashboard,
    isSurfaceActive,
    logic,
    shouldHideSearchChrome,
    shouldWarmMountFilterSidebar,
  ]);
  return { shouldWarmMountFilterSidebar };
};
