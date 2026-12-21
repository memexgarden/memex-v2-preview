import type { DashboardRoute } from '@/ui-scripts/types'
import type { LocalStorageServiceInterface } from '@/features/local-storage/services/types'
import {
    type DashboardInitialActiveSidebarState,
    getDefaultDashboardActiveSidebarState,
    getDefaultDashboardSurfaceLayoutState,
    type PersistedDashboardSurfaceLayoutState,
} from '../ui/dashboard-logic'
import {
    DASHBOARD_STATE_CACHE_STORAGE_KEY,
    type DashboardFilterSidebarStateCache,
    type DashboardSearchStateCache,
    type FilterSectionKey,
    getDefaultDashboardStateCache,
    parseDashboardSearchViewMode,
    parseDashboardStateCache,
} from '../state-cache'
import type { Props } from '../types'
import type { DashboardPageLocalStorage } from '../storage/page-local-storage'
import {
    getCachedColumnSurfaceLayoutState,
    getOptionalLocalStorageItem,
    type LegacyDashboardInitialState,
    readLegacyDashboardInitialState,
    readLegacyDashboardInitialStateSync,
} from './dashboard-initial-layout'
import { hasDashboardSearchSourceSelection } from './dashboard-route-url'

/** What the dashboard needs before its first render; null while loading. */
export interface DashboardBootstrap {
    initialRoute: DashboardRoute | undefined | null
    initialActiveSidebarState: DashboardInitialActiveSidebarState | null
    initialSurfaceLayoutState: PersistedDashboardSurfaceLayoutState | null
    initialCollapsedFilterSections:
        | Record<FilterSectionKey, boolean>
        | null
        | undefined
    initialDashboardSearchState: DashboardSearchStateCache | null
    initialDashboardFilterSidebarState: DashboardFilterSidebarStateCache | null
}

export interface DashboardBootstrapParams {
    initialBootstrap: DashboardBootstrap
    shouldUsePersistedDashboardState: boolean
    dashboardSearchViewModeStorageKey: string
    effectiveInitialRoute: DashboardRoute | undefined
    explicitInitialSurfaceLayoutState: PersistedDashboardSurfaceLayoutState | null
    defaultDashboardStateCache: ReturnType<typeof getDefaultDashboardStateCache>
    context: Props['context']
}

interface PersistedDashboardBootstrapValues {
    rawDashboardStateCache: unknown
    legacyDashboardInitialState: LegacyDashboardInitialState
    persistedDashboardSearchViewMode: unknown
}

export async function loadDashboardBootstrap(
    params: DashboardBootstrapParams & {
        localStorage: LocalStorageServiceInterface
    },
): Promise<DashboardBootstrap> {
    if (!params.shouldUsePersistedDashboardState) {
        return params.initialBootstrap
    }
    const [
        rawDashboardStateCache,
        legacyDashboardInitialState,
        persistedDashboardSearchViewMode,
    ] = await Promise.all([
        getOptionalLocalStorageItem(
            params.localStorage,
            DASHBOARD_STATE_CACHE_STORAGE_KEY,
        ),
        readLegacyDashboardInitialState(params.localStorage),
        getOptionalLocalStorageItem(
            params.localStorage,
            params.dashboardSearchViewModeStorageKey,
        ),
    ])
    return resolvePersistedDashboardBootstrap(params, {
        rawDashboardStateCache,
        legacyDashboardInitialState,
        persistedDashboardSearchViewMode,
    })
}

/**
 * Reads the same state synchronously where the page's localStorage holds it,
 * so the dashboard's first render can use it. Null where the dashboard keeps
 * no persisted state or the page's localStorage does not hold it.
 */
export function readDashboardBootstrapSync(
    params: DashboardBootstrapParams & {
        storage: DashboardPageLocalStorage | null
    },
): DashboardBootstrap | null {
    if (!params.shouldUsePersistedDashboardState || params.storage == null) {
        return null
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
    })
}

function resolvePersistedDashboardBootstrap(
    params: DashboardBootstrapParams,
    values: PersistedDashboardBootstrapValues,
): DashboardBootstrap {
    const {
        rawDashboardStateCache,
        legacyDashboardInitialState,
        persistedDashboardSearchViewMode,
    } = values
    const dashboardStateCache = parseDashboardStateCache(rawDashboardStateCache)
    const rawDashboardSearch =
        rawDashboardStateCache != null &&
        typeof rawDashboardStateCache === 'object' &&
        'search' in rawDashboardStateCache &&
        rawDashboardStateCache.search != null &&
        typeof rawDashboardStateCache.search === 'object'
            ? rawDashboardStateCache.search
            : null
    const rawDashboardSearchViewMode =
        rawDashboardSearch != null && 'viewMode' in rawDashboardSearch
            ? rawDashboardSearch.viewMode
            : undefined
    const loadedDashboardSearchState = {
        ...dashboardStateCache.search,
        viewMode: parseDashboardSearchViewMode(
            persistedDashboardSearchViewMode ?? rawDashboardSearchViewMode,
        ),
    }
    const shouldInitializeDashboardSearchWithLibrary =
        params.effectiveInitialRoute === 'search' ||
        !hasDashboardSearchSourceSelection(loadedDashboardSearchState)
    const effectiveInitialDashboardSearchState =
        shouldInitializeDashboardSearchWithLibrary
            ? {
                  ...loadedDashboardSearchState,
                  selectedViewId: undefined,
                  contentScope: 'library' as const,
              }
            : loadedDashboardSearchState
    const hasDashboardStateCache =
        rawDashboardStateCache != null &&
        typeof rawDashboardStateCache === 'object'
    const cachedColumnSurfaceLayoutState = hasDashboardStateCache
        ? getCachedColumnSurfaceLayoutState(dashboardStateCache.routes)
        : legacyDashboardInitialState.surfaceLayoutState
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
          })
    return {
        initialRoute: params.effectiveInitialRoute,
        initialActiveSidebarState:
            params.context === 'sidebar'
                ? getDefaultDashboardActiveSidebarState()
                : params.effectiveInitialRoute === 'agent-chat'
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
    }
}
