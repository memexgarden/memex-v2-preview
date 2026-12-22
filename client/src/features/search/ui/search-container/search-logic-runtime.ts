import type { SearchStreamEvent } from "@app/common/features/cloud-functions/services/types";

/** Mutable bookkeeping of one SearchLogic instance that more than one of its modules reads or writes. The Logic owns the record. */
export interface SearchLogicRuntime {
  containerElementBinding: {
    ref: { current: HTMLDivElement | null };
    isSurfaceActive: boolean | undefined;
    callback: (element: HTMLDivElement | null) => void;
  } | null;
  observedContainerElement: HTMLDivElement | null;
  unobserveContainerResize: (() => void) | null;
  latestSearchId: number;
  activeSearchStreams: Set<AsyncIterator<SearchStreamEvent>>;
  pendingAnnotationHydrationCount: number;
  hasAnnotationHydrationError: boolean;
}

export function createSearchLogicRuntime(): SearchLogicRuntime {
  return {
    containerElementBinding: null,
    observedContainerElement: null,
    unobserveContainerResize: null,
    latestSearchId: 0,
    activeSearchStreams: new Set<AsyncIterator<SearchStreamEvent>>(),
    pendingAnnotationHydrationCount: 0,
    hasAnnotationHydrationError: false,
  };
}
