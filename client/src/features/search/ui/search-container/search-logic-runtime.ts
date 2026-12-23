import type { Effect } from "effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { PersistedDashboardContentScope } from "./filter-sidebar-model";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";

/** Mutable bookkeeping of one SearchLogic instance that more than one of its modules reads or writes. The Logic owns the record. */
export interface SearchLogicRuntime {
  pendingEntityEvents: Array<{
    type: "entityCreated" | "entityUpdated";
    entity: ContentEntity;
  }> | null;
  libraryBrowseCursor: string | undefined;
  pendingTimeRangeSearchTimeout: ReturnType<typeof setTimeout> | null;
  latestFilterSidebarSearchRequestId: number;
  hasPendingLoadMoreRequest: boolean;
  inputsReady: boolean;
  pendingScopeRefresh: boolean;
  hasUserChangedContentScope: boolean;
  lastNonPageContentScope: PersistedDashboardContentScope;
  pendingNamedEntityFilterSearchTimeout: ReturnType<typeof setTimeout> | null;
  latestNamedEntityFilterSearchRequestId: number;
  hasLoadedNamedEntityFilterOptions: boolean;
  hasStartedDomainFilterLoad: boolean;
  pendingWebDomainFilterSearchTimeout: ReturnType<typeof setTimeout> | null;
  latestWebDomainFilterSearchRequestId: number;
  initialSearchSettled: boolean;
  userRequestedFilterDataEarly: boolean;
  warmUpSearchInFlight: boolean;
  pendingExternalAgentRequest: {
    prompt: string;
    actionLabel: string;
    userId: string | undefined;
    window: Window | null;
    /** Does the same request in Memex's own AI chat. */
    openInMemexChat: () => void;
  } | null;
  /** The run signal that `summaryRequest` belongs to. */
  summaryRequestOwner: AbortSignal;
  summaryRequest: LatestRequest;
  containerElementBinding: {
    ref: { current: HTMLDivElement | null };
    isSurfaceActive: boolean | undefined;
    callback: (element: HTMLDivElement | null) => void;
  } | null;
  observedContainerElement: HTMLDivElement | null;
  unobserveContainerResize: (() => void) | null;
  latestSearchId: number;
  activeSearchStreams: Set<Effect.Effect<void, unknown>>;
  pendingAnnotationHydrationCount: number;
  hasAnnotationHydrationError: boolean;
}

export function createSearchLogicRuntime(
  signal: AbortSignal,
): SearchLogicRuntime {
  return {
    pendingEntityEvents: null,
    libraryBrowseCursor: undefined,
    pendingTimeRangeSearchTimeout: null,
    latestFilterSidebarSearchRequestId: 0,
    hasPendingLoadMoreRequest: false,
    inputsReady: false,
    pendingScopeRefresh: false,
    hasUserChangedContentScope: false,
    lastNonPageContentScope: "library",
    pendingNamedEntityFilterSearchTimeout: null,
    latestNamedEntityFilterSearchRequestId: 0,
    hasLoadedNamedEntityFilterOptions: false,
    hasStartedDomainFilterLoad: false,
    pendingWebDomainFilterSearchTimeout: null,
    latestWebDomainFilterSearchRequestId: 0,
    initialSearchSettled: false,
    userRequestedFilterDataEarly: false,
    warmUpSearchInFlight: false,
    pendingExternalAgentRequest: null,
    summaryRequestOwner: signal,
    summaryRequest: new LatestRequest(signal),
    containerElementBinding: null,
    observedContainerElement: null,
    unobserveContainerResize: null,
    latestSearchId: 0,
    activeSearchStreams: new Set<Effect.Effect<void, unknown>>(),
    pendingAnnotationHydrationCount: 0,
    hasAnnotationHydrationError: false,
  };
}
