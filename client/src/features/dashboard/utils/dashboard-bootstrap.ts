import { Effect } from "effect";
import type { DashboardRoute } from "@/features/core/live/ui/types";
import type { LocalStorageServiceInterface } from "@/features/local-storage/services/types";
import {
  type DashboardInitialActiveSidebarState,
  getDefaultDashboardActiveSidebarState,
  getDefaultDashboardSurfaceLayoutState,
  type PersistedDashboardSurfaceLayoutState,
} from "./dashboard-persisted-layout";
import {
  DASHBOARD_STATE_CACHE_STORAGE_KEY,
  getDashboardStateCacheForAccount,
  getDefaultDashboardStateCache,
  parseDashboardSearchViewMode,
  parseDashboardStateCache,
} from "./state-cache";
import type {
  DashboardFilterSidebarStateCache,
  DashboardSearchStateCache,
  FilterSectionKey,
} from "../types";
import type { Props } from "../types";
import type { PageLocalStorageInterface } from "../storage/types";
import {
  getCachedColumnSurfaceLayoutState,
  getOptionalLocalStorageItem,
  type LegacyDashboardInitialState,
  readLegacyDashboardInitialState,
  readLegacyDashboardInitialStateSync,
} from "./dashboard-initial-layout";
import { hasDashboardSearchSourceSelection } from "./dashboard-route-url";

/** What the dashboard needs before its first render; null while loading. */
export interface DashboardBootstrap {
  initialRoute: DashboardRoute | undefined | null;
  initialActiveSidebarState: DashboardInitialActiveSidebarState | null;
  initialSurfaceLayoutState: PersistedDashboardSurfaceLayoutState | null;
  initialCollapsedFilterSections:
    Record<FilterSectionKey, boolean> | null | undefined;
  initialDashboardSearchState: DashboardSearchStateCache | null;
  initialDashboardFilterSidebarState: DashboardFilterSidebarStateCache | null;
}

export interface DashboardBootstrapParams {
  initialBootstrap: DashboardBootstrap;
  shouldUsePersistedDashboardState: boolean;
  dashboardSearchViewModeStorageKey: string;
  effectiveInitialRoute: DashboardRoute | undefined;
  explicitInitialSurfaceLayoutState: PersistedDashboardSurfaceLayoutState | null;
  defaultDashboardStateCache: ReturnType<typeof getDefaultDashboardStateCache>;
  context: Props["context"];
}

interface PersistedDashboardBootstrapValues {
  rawDashboardStateCache: unknown;
  legacyDashboardInitialState: LegacyDashboardInitialState;
  persistedDashboardSearchViewMode: unknown;
  /** Who opens the dashboard. Undefined when the page cannot tell yet. */
  userId: string | undefined;
}

export function loadDashboardBootstrap(
  params: DashboardBootstrapParams & {
    localStorage: LocalStorageServiceInterface;
    loadUserId: () => Promise<string | undefined>;
  },
): Effect.Effect<DashboardBootstrap> {
  if (!params.shouldUsePersistedDashboardState) {
    return Effect.succeed(params.initialBootstrap);
  }
  return Effect.all(
    {
      rawDashboardStateCache: getOptionalLocalStorageItem(
        params.localStorage,
        DASHBOARD_STATE_CACHE_STORAGE_KEY,
      ),
      legacyDashboardInitialState: readLegacyDashboardInitialState(
        params.localStorage,
      ),
      persistedDashboardSearchViewMode: getOptionalLocalStorageItem(
        params.localStorage,
        params.dashboardSearchViewModeStorageKey,
      ),
      userId: Effect.tryPromise(params.loadUserId).pipe(
        // The layout still opens when the account is unknown.
        Effect.orElseSucceed(() => undefined),
      ),
    },
    { concurrency: "unbounded" },
  ).pipe(
    Effect.map((values) => resolvePersistedDashboardBootstrap(params, values)),
  );
}

/**
 * Reads the same state synchronously where the page's localStorage holds it,
 * so the dashboard's first render can use it. Null where the dashboard keeps
 * no persisted state or the page's localStorage does not hold it.
 */
export function readDashboardBootstrapSync(
  params: DashboardBootstrapParams & {
    storage: PageLocalStorageInterface | null;
    getUserId: () => string | undefined;
  },
): DashboardBootstrap | null {
  if (!params.shouldUsePersistedDashboardState || params.storage == null) {
    return null;
  }
  return resolvePersistedDashboardBootstrap(params, {
    rawDashboardStateCache: params.storage.getItem(
      DASHBOARD_STATE_CACHE_STORAGE_KEY,
    ),
    legacyDashboardInitialState: readLegacyDashboardInitialStateSync(
      params.storage,
    ),
    persistedDashboardSearchViewMode: params.storage.getItem(
      params.dashboardSearchViewModeStorageKey,
    ),
    userId: params.getUserId(),
  });
}

function resolvePersistedDashboardBootstrap(
  params: DashboardBootstrapParams,
  values: PersistedDashboardBootstrapValues,
): DashboardBootstrap {
  const {
    rawDashboardStateCache,
    legacyDashboardInitialState,
    persistedDashboardSearchViewMode,
  } = values;
  const dashboardStateCache = getDashboardStateCacheForAccount(
    parseDashboardStateCache(rawDashboardStateCache),
    values.userId,
  );
  const rawDashboardSearch =
    rawDashboardStateCache != null &&
    typeof rawDashboardStateCache === "object" &&
    "search" in rawDashboardStateCache &&
    rawDashboardStateCache.search != null &&
    typeof rawDashboardStateCache.search === "object"
      ? rawDashboardStateCache.search
      : null;
  const rawDashboardSearchViewMode =
    rawDashboardSearch != null && "viewMode" in rawDashboardSearch
      ? rawDashboardSearch.viewMode
      : undefined;
  const loadedDashboardSearchState = {
    ...dashboardStateCache.search,
    viewMode: parseDashboardSearchViewMode(
      persistedDashboardSearchViewMode ?? rawDashboardSearchViewMode,
    ),
  };
  const shouldInitializeDashboardSearchWithLibrary =
    params.effectiveInitialRoute === "search" ||
    !hasDashboardSearchSourceSelection(loadedDashboardSearchState);
  const effectiveInitialDashboardSearchState =
    shouldInitializeDashboardSearchWithLibrary
      ? {
          ...loadedDashboardSearchState,
          selectedViewId: undefined,
          contentScope: "library" as const,
        }
      : loadedDashboardSearchState;
  const hasDashboardStateCache =
    rawDashboardStateCache != null &&
    typeof rawDashboardStateCache === "object";
  const cachedColumnSurfaceLayoutState = hasDashboardStateCache
    ? getCachedColumnSurfaceLayoutState(dashboardStateCache.routes)
    : legacyDashboardInitialState.surfaceLayoutState;
  const cachedActiveSidebarState = hasDashboardStateCache
    ? {
        activeSidebarIsOpen: dashboardStateCache.activeSidebar.isOpen,
        activeSidebarMode: dashboardStateCache.activeSidebar.mode,
        activeSidebarWidth: dashboardStateCache.activeSidebar.width,
        activeSidebarPointerHasEnteredOverlay: false,
        activeSidebarShouldAnimate: false,
      }
    : (legacyDashboardInitialState.activeSidebarState ?? {
        activeSidebarIsOpen: dashboardStateCache.activeSidebar.isOpen,
        activeSidebarMode: dashboardStateCache.activeSidebar.mode,
        activeSidebarWidth: dashboardStateCache.activeSidebar.width,
        activeSidebarPointerHasEnteredOverlay: false,
        activeSidebarShouldAnimate: false,
      });
  return {
    initialRoute: params.effectiveInitialRoute,
    initialActiveSidebarState:
      params.context === "sidebar"
        ? getDefaultDashboardActiveSidebarState()
        : params.effectiveInitialRoute === "agent-chat"
          ? {
              ...cachedActiveSidebarState,
              activeSidebarIsOpen: false,
              activeSidebarPointerHasEnteredOverlay: false,
              activeSidebarShouldAnimate: false,
            }
          : cachedActiveSidebarState,
    initialSurfaceLayoutState:
      params.explicitInitialSurfaceLayoutState ??
      cachedColumnSurfaceLayoutState ??
      getDefaultDashboardSurfaceLayoutState(),
    initialCollapsedFilterSections:
      dashboardStateCache.filterSidebar.collapsedSections,
    initialDashboardSearchState: effectiveInitialDashboardSearchState,
    initialDashboardFilterSidebarState: dashboardStateCache.filterSidebar,
  };
}
