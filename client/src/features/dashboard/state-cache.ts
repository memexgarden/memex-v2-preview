import type { ContentType } from '@app/common/features/page-interactions/types'
import type { DashboardRoute } from '@/ui-scripts/types'
import type { ColumnType, DashboardSidebarMode } from './ui/dashboard-logic'
import type { SearchBackgroundContentInput } from '@/features/search/logic/types'

export const DASHBOARD_STATE_CACHE_STORAGE_KEY = 'dashboard-state-cache-v1'
export const DASHBOARD_BOOT_SEARCH_STORAGE_KEY = 'dashboard-boot-search-v1'

/** The last dashboard search request, which the boot script sends again. */
export type DashboardBootSearchRecord = {
    version: 1
    userId: string
    params: SearchBackgroundContentInput
}

export function parseDashboardBootSearchRecord(
    value: unknown,
): DashboardBootSearchRecord | null {
    if (!value || typeof value !== 'object') {
        return null
    }

    const candidate = value as Partial<
        Record<keyof DashboardBootSearchRecord, unknown>
    >
    if (
        candidate.version !== 1 ||
        typeof candidate.userId !== 'string' ||
        candidate.userId.length === 0 ||
        !candidate.params ||
        typeof candidate.params !== 'object' ||
        Array.isArray(candidate.params)
    ) {
        return null
    }

    return {
        version: 1,
        userId: candidate.userId,
        params: candidate.params as SearchBackgroundContentInput,
    }
}

const DASHBOARD_STATE_CACHE_VERSION = 1

const DASHBOARD_ROUTES: DashboardRoute[] = [
    'search',
    'agent-chat',
    'notes',
    'transcript',
    'settings',
]

const DASHBOARD_COLUMN_ROUTES: ColumnType[] = ['search', 'agent-chat']

const CONTENT_TYPES = new Set<ContentType>([
    'web',
    'pdf',
    'youtube',
    'youtubeChannel',
    'twitter',
    'twitterProfile',
    'substackPublication',
    'instagram',
    'tiktok',
    'facebook',
    'linkedin',
    'pinterest',
    'reddit',
    'subreddit',
    'book',
    'audiobook',
    'chatgpt',
    'claude',
    'annotation',
    'image',
    'transcribedMedia',
    'selector',
    'chatThread',
])

const FILTER_SECTION_KEYS: FilterSectionKey[] = [
    'relevance',
    'sort',
    'favorites',
    'views',
    'viewMode',
    'searchTerms',
    'timeRange',
    'contentTypes',
    'domains',
    'namedEntities',
    'tags',
]

const FILTER_SIDEBAR_GROUP_KEYS: FilterSidebarGroupKey[] = [
    'library',
    'filters',
]

const RELATIVE_TIME_RANGES: SearchFilterRelativeTimeRange[] = [
    'all-time',
    'today',
    'last-48h',
    'last-30d',
    'last-week',
    'last-month',
    'last-year',
]

const TAG_FILTER_MATCH_MODES: TagFilterMatchMode[] = [
    'all',
    'any',
    'notAll',
    'notAny',
]

export type DashboardSearchMode = 'lexical' | 'hybrid'
export type DashboardSearchDepthMode = 'fast' | 'thorough'
export type DashboardSearchViewMode = 'list' | 'grid'
export type FilterSectionKey =
    | 'relevance'
    | 'sort'
    | 'favorites'
    | 'views'
    | 'viewMode'
    | 'searchTerms'
    | 'timeRange'
    | 'contentTypes'
    | 'domains'
    | 'namedEntities'
    | 'tags'
export type FilterSidebarGroupKey = 'library' | 'filters'
export type SearchFilterRelativeTimeRange =
    | 'all-time'
    | 'today'
    | 'last-48h'
    | 'last-30d'
    | 'last-week'
    | 'last-month'
    | 'last-year'
    | `last-${number}-${'days' | 'weeks' | 'months'}`
export type TagFilterMatchMode = 'all' | 'any' | 'notAll' | 'notAny'
export type DashboardContentScope = 'library' | 'views' | 'all'
export type DashboardFilterSidebarMode = 'locked' | 'overlay'

export type DashboardRouteStateCache = {
    openRoutes: DashboardRoute[]
    focusedRoute: DashboardRoute
    sideColumnWidthPercent: number | null
}

export type DashboardSearchFiltersCache = {
    startDate?: number
    endDate?: number
    relativeTimeRange: SearchFilterRelativeTimeRange
    contentTypes: ContentType[]
    excludedContentTypes: ContentType[]
    selectedTagIds: string[]
    tagFilterMode: TagFilterMatchMode
}

export type DashboardSearchStateCache = {
    query: string
    searchMode: DashboardSearchMode
    searchDepthMode: DashboardSearchDepthMode
    viewMode: DashboardSearchViewMode
    /** The grid column limit, so the first render lays out the grid with it; null for automatic. */
    gridMaxColumnCount: number | null
    selectedViewId?: string
    contentScope: DashboardContentScope
    filters: DashboardSearchFiltersCache
}

export type DashboardFilterSidebarStateCache = {
    isOpen: boolean
    mode: DashboardFilterSidebarMode
    collapsedGroups: Record<FilterSidebarGroupKey, boolean> | null
    collapsedSections: Record<FilterSectionKey, boolean> | null
}

export type DashboardActiveSidebarStateCache = {
    isOpen: boolean
    mode: DashboardSidebarMode
    width: number
}

export type DashboardStateCacheV1 = {
    version: 1
    routes: DashboardRouteStateCache
    activeSidebar: DashboardActiveSidebarStateCache
    filterSidebar: DashboardFilterSidebarStateCache
    search: DashboardSearchStateCache
}

export type DashboardStateCachePatch = {
    routes?: Partial<DashboardRouteStateCache>
    activeSidebar?: Partial<DashboardActiveSidebarStateCache>
    filterSidebar?: Partial<DashboardFilterSidebarStateCache>
    search?: Partial<
        Omit<DashboardSearchStateCache, 'filters'> & {
            filters: Partial<DashboardSearchFiltersCache>
        }
    >
}

export function getDefaultDashboardStateCache(): DashboardStateCacheV1 {
    return {
        version: DASHBOARD_STATE_CACHE_VERSION,
        routes: {
            openRoutes: ['search'],
            focusedRoute: 'search',
            sideColumnWidthPercent: null,
        },
        activeSidebar: {
            isOpen: true,
            mode: 'locked',
            width: 280,
        },
        filterSidebar: {
            isOpen: false,
            mode: 'locked',
            collapsedGroups: null,
            collapsedSections: null,
        },
        search: {
            query: '',
            searchMode: 'lexical',
            searchDepthMode: 'thorough',
            viewMode: 'grid',
            gridMaxColumnCount: null,
            selectedViewId: undefined,
            contentScope: 'library',
            filters: {
                startDate: undefined,
                endDate: undefined,
                relativeTimeRange: 'all-time',
                contentTypes: [],
                excludedContentTypes: [],
                selectedTagIds: [],
                tagFilterMode: 'any',
            },
        },
    }
}

export function parseDashboardStateCache(
    value: unknown,
): DashboardStateCacheV1 {
    const defaults = getDefaultDashboardStateCache()
    if (!value || typeof value !== 'object') {
        return defaults
    }

    const candidate = value as Partial<DashboardStateCacheV1>
    const routes = parseRouteState(candidate.routes, defaults.routes)
    const search = parseSearchState(candidate.search, defaults.search)
    const shouldUseDefaultSearchScope =
        !hasPersistedDashboardRouteSelection(candidate.routes) &&
        !hasPersistedDashboardSearchSourceSelection(search)

    return {
        version: DASHBOARD_STATE_CACHE_VERSION,
        routes,
        activeSidebar: parseActiveSidebarState(
            candidate.activeSidebar,
            defaults.activeSidebar,
        ),
        filterSidebar: parseFilterSidebarState(
            candidate.filterSidebar,
            defaults.filterSidebar,
        ),
        search: shouldUseDefaultSearchScope
            ? {
                  ...search,
                  selectedViewId: undefined,
                  contentScope: 'library',
              }
            : search,
    }
}

function normalizeDashboardRoute(value: unknown): DashboardRoute | null {
    if (value === 'ai-chat' || value === 'agent-chat') {
        return 'agent-chat'
    }

    return isDashboardRoute(value) ? value : null
}

export function normalizeDashboardOpenRoutes(value: unknown): DashboardRoute[] {
    if (!Array.isArray(value)) {
        return ['search']
    }

    const routes = Array.from(
        new Set(
            value
                .map((item) => normalizeDashboardRoute(item))
                .filter((item): item is DashboardRoute => item != null),
        ),
    ) as DashboardRoute[]

    if (routes.length === 0) {
        return ['search']
    }

    if (routes.length === 1) {
        return routes
    }

    const firstTwoRoutes = routes.slice(0, 2)
    if (firstTwoRoutes.every(isDashboardColumnRoute)) {
        return firstTwoRoutes
    }

    return [firstTwoRoutes[0]]
}

function hasPersistedDashboardRouteSelection(value: unknown): boolean {
    if (!value || typeof value !== 'object') {
        return false
    }

    const candidate = value as Partial<DashboardRouteStateCache>
    return (
        Array.isArray(candidate.openRoutes) &&
        candidate.openRoutes.some(
            (route) => normalizeDashboardRoute(route) != null,
        )
    )
}

function hasPersistedDashboardSearchSourceSelection(
    search: DashboardSearchStateCache,
): boolean {
    return search.selectedViewId != null || search.contentScope !== 'library'
}

export function mergeDashboardStateCachePatch(
    current: DashboardStateCacheV1,
    patch: DashboardStateCachePatch,
): DashboardStateCacheV1 {
    return {
        ...current,
        routes:
            patch.routes == null
                ? current.routes
                : {
                      ...current.routes,
                      ...patch.routes,
                  },
        activeSidebar:
            patch.activeSidebar == null
                ? current.activeSidebar
                : {
                      ...current.activeSidebar,
                      ...patch.activeSidebar,
                  },
        filterSidebar:
            patch.filterSidebar == null
                ? current.filterSidebar
                : {
                      ...current.filterSidebar,
                      ...patch.filterSidebar,
                  },
        search:
            patch.search == null
                ? current.search
                : {
                      ...current.search,
                      ...patch.search,
                      filters:
                          patch.search.filters == null
                              ? current.search.filters
                              : {
                                    ...current.search.filters,
                                    ...patch.search.filters,
                                },
                  },
    }
}

function parseRouteState(
    value: unknown,
    defaults: DashboardRouteStateCache,
): DashboardRouteStateCache {
    if (!value || typeof value !== 'object') {
        return defaults
    }

    const candidate = value as Partial<DashboardRouteStateCache>
    const openRoutes = normalizeDashboardOpenRoutes(candidate.openRoutes)
    const candidateFocusedRoute = normalizeDashboardRoute(
        candidate.focusedRoute,
    )
    const focusedRoute =
        candidateFocusedRoute != null &&
        openRoutes.includes(candidateFocusedRoute)
            ? candidateFocusedRoute
            : openRoutes[0]
    const sideColumnWidthPercent =
        typeof candidate.sideColumnWidthPercent === 'number' &&
        Number.isFinite(candidate.sideColumnWidthPercent) &&
        candidate.sideColumnWidthPercent > 0 &&
        candidate.sideColumnWidthPercent < 1
            ? candidate.sideColumnWidthPercent
            : null

    return {
        openRoutes,
        focusedRoute,
        sideColumnWidthPercent,
    }
}

function parseActiveSidebarState(
    value: unknown,
    defaults: DashboardActiveSidebarStateCache,
): DashboardActiveSidebarStateCache {
    if (!value || typeof value !== 'object') {
        return defaults
    }

    const candidate = value as Partial<DashboardActiveSidebarStateCache>
    return {
        isOpen: candidate.isOpen === true,
        mode: isDashboardSidebarMode(candidate.mode)
            ? candidate.mode
            : 'locked',
        width:
            typeof candidate.width === 'number' &&
            Number.isFinite(candidate.width)
                ? Math.min(480, Math.max(240, candidate.width))
                : defaults.width,
    }
}

function parseFilterSidebarState(
    value: unknown,
    defaults: DashboardFilterSidebarStateCache,
): DashboardFilterSidebarStateCache {
    if (!value || typeof value !== 'object') {
        return defaults
    }

    const candidate = value as Partial<DashboardFilterSidebarStateCache>
    return {
        isOpen: candidate.isOpen === true,
        mode: isDashboardFilterSidebarMode(candidate.mode)
            ? candidate.mode
            : defaults.mode,
        collapsedGroups: parseCollapsedGroups(candidate.collapsedGroups),
        collapsedSections: parseCollapsedSections(candidate.collapsedSections),
    }
}

function parseSearchState(
    value: unknown,
    defaults: DashboardSearchStateCache,
): DashboardSearchStateCache {
    if (!value || typeof value !== 'object') {
        return defaults
    }

    const candidate = value as Partial<
        Omit<DashboardSearchStateCache, 'searchMode'> & {
            searchMode?: unknown
        }
    >
    const selectedViewId =
        typeof candidate.selectedViewId === 'string' &&
        candidate.selectedViewId.trim().length > 0
            ? candidate.selectedViewId
            : undefined

    return {
        query: typeof candidate.query === 'string' ? candidate.query : '',
        searchMode: parseDashboardSearchMode(candidate.searchMode),
        searchDepthMode: 'thorough',
        viewMode: parseDashboardSearchViewMode(candidate.viewMode),
        gridMaxColumnCount:
            typeof candidate.gridMaxColumnCount === 'number' &&
            Number.isInteger(candidate.gridMaxColumnCount) &&
            candidate.gridMaxColumnCount > 0
                ? candidate.gridMaxColumnCount
                : null,
        selectedViewId,
        contentScope: isDashboardContentScope(candidate.contentScope)
            ? candidate.contentScope
            : 'library',
        filters: parseSearchFilters(candidate.filters, defaults.filters),
    }
}

function parseSearchFilters(
    value: unknown,
    defaults: DashboardSearchFiltersCache,
): DashboardSearchFiltersCache {
    if (!value || typeof value !== 'object') {
        return defaults
    }

    const candidate = value as Partial<DashboardSearchFiltersCache>
    const startDate = parseOptionalTimestamp(candidate.startDate)
    const endDate = parseOptionalTimestamp(candidate.endDate)

    return {
        startDate,
        endDate,
        relativeTimeRange: isSearchFilterRelativeTimeRange(
            candidate.relativeTimeRange,
        )
            ? candidate.relativeTimeRange
            : 'all-time',
        contentTypes: parseContentTypes(candidate.contentTypes),
        excludedContentTypes: parseContentTypes(candidate.excludedContentTypes),
        selectedTagIds: parseStringArray(candidate.selectedTagIds),
        tagFilterMode: TAG_FILTER_MATCH_MODES.includes(
            candidate.tagFilterMode as TagFilterMatchMode,
        )
            ? (candidate.tagFilterMode as TagFilterMatchMode)
            : defaults.tagFilterMode,
    }
}

function parseCollapsedSections(
    value: unknown,
): Record<FilterSectionKey, boolean> | null {
    if (!value || typeof value !== 'object') {
        return null
    }

    const candidate = value as Partial<Record<FilterSectionKey, unknown>>
    const sections = {} as Record<FilterSectionKey, boolean>
    for (const key of FILTER_SECTION_KEYS) {
        sections[key] = candidate[key] === true
    }

    return sections
}

function parseCollapsedGroups(
    value: unknown,
): Record<FilterSidebarGroupKey, boolean> | null {
    if (!value || typeof value !== 'object') {
        return null
    }

    const candidate = value as Partial<Record<FilterSidebarGroupKey, unknown>>
    const groups = {} as Record<FilterSidebarGroupKey, boolean>
    for (const key of FILTER_SIDEBAR_GROUP_KEYS) {
        groups[key] = candidate[key] === true
    }

    return groups
}

function parseContentTypes(value: unknown): ContentType[] {
    return parseStringArray(value).filter((item): item is ContentType =>
        CONTENT_TYPES.has(item as ContentType),
    )
}

function parseStringArray(value: unknown): string[] {
    if (!Array.isArray(value)) {
        return []
    }

    return Array.from(
        new Set(
            value.filter(
                (item): item is string =>
                    typeof item === 'string' && item.trim().length > 0,
            ),
        ),
    )
}

function parseOptionalTimestamp(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value)
        ? value
        : undefined
}

function isDashboardRoute(value: unknown): value is DashboardRoute {
    return DASHBOARD_ROUTES.includes(value as DashboardRoute)
}

function isDashboardColumnRoute(value: DashboardRoute): value is ColumnType {
    return DASHBOARD_COLUMN_ROUTES.includes(value as ColumnType)
}

function isDashboardSidebarMode(value: unknown): value is DashboardSidebarMode {
    return value === 'locked' || value === 'overlay'
}

function isDashboardFilterSidebarMode(
    value: unknown,
): value is DashboardFilterSidebarMode {
    return value === 'locked' || value === 'overlay'
}

function parseDashboardSearchMode(value: unknown): DashboardSearchMode {
    if (value === 'lexical' || value === 'text') {
        return 'lexical'
    }
    if (value === 'hybrid' || value === 'ai') {
        return 'hybrid'
    }
    return 'lexical'
}

export function parseDashboardSearchViewMode(
    value: unknown,
): DashboardSearchViewMode {
    return value === 'list' ? 'list' : 'grid'
}

function isDashboardContentScope(
    value: unknown,
): value is DashboardContentScope {
    return value === 'library' || value === 'views' || value === 'all'
}

function isSearchFilterRelativeTimeRange(
    value: unknown,
): value is SearchFilterRelativeTimeRange {
    return (
        RELATIVE_TIME_RANGES.includes(value as SearchFilterRelativeTimeRange) ||
        (typeof value === 'string' &&
            /^last-[1-9]\d*-(days|weeks|months)$/.test(value))
    )
}
