import { DomHost } from '@/features/core/logic/dom-host'
import { ConfirmationDialogLogic } from '@/features/core/ui/components/confirmation-dialog'
import {
    SearchFilterFoldingLogic,
    type SearchFilterFoldingState,
} from './filter-folding-logic'
import { Effect } from 'effect'
import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import { runTask } from '@app/common/features/core/logic/logic-task'
import {
    areGridNavigationItemsEqual,
    areStringArraysEqual,
} from './navigation-equality'
import { LatestRequest } from '@/features/cancellation/latest-request'
import type { ResolvedDashboardFilterSidebarMode } from '../search-filter-sidebar'
import { getAnnotationTitle } from '../utils/safe-content'
import {
    dispatchMobileSharedImports,
    getMobileSharedItemsFromPayload,
    isHttpUrl,
    MOBILE_SHARE_EVENT_NAME,
    MOBILE_SHARE_WINDOW_KEY,
    normalizeMobileSharedItem,
    parsePersistedMobileSharePayload,
    type MobileSharedPayloadItem,
} from './mobile-share'
import { createEmptySearchResultsRelatedContent } from '../../utils/enrich-search-results-related-content'
import {
    AnnotationEntity,
    ContentEntity,
    PageEntity,
    TweetContentEntity,
    RedditContentEntity,
    TranscribedMediaContentEntity,
    ContentType,
    TagEntity,
    FailedUrlInboxEntry,
    SearchResultNotePresenceByContentEntityId,
    ContentReferences,
    SelectorEntity,
    getContentEntityReferenceIds,
    toContentEntityReferences,
} from '@app/common/features/page-interactions/types'
import { isUuidString } from '@app/common/features/page-interactions/id-policy'
import { hydrateCompactTagEntities } from '@app/common/features/page-interactions/utils/compact-tag'
import { isMemexDashboardPage } from '@/utils/memex-url-utils'
import {
    getContentEntityIdentityIds,
    resolveCurrentContentEntity,
    type CachedContentEntity,
} from '@/ui-scripts/content-entity-cache'
import {
    DEFAULT_SEARCH_LIMIT,
    DEEP_SEARCH_RERANK_WINDOW,
} from '@app/common/features/search/logic/constants'
import type { SearchBackgroundContentInput } from '@/features/search/logic/types'
import {
    listenForDashboardSearchWarmUp,
    recordDashboardSearchActivity,
} from '@/features/search/utils/dashboard-search-warm-up'
import { DEFAULT_SEARCH_RELEVANCE_THRESHOLD } from '@/features/search/utils/stream-search-request'
import type {
    NamedEntityFeedbackType,
    NamedEntityFilterCursor,
    NamedEntityFilterOption,
    NamedEntityFilterOptionsPage,
} from '@app/common/features/named-entities/types'
import {
    getSearchResultPageSize,
    shouldEnableSearchRerank,
} from '@app/common/features/search/utils'
import {
    extractSnippetsFromChunkMatches,
    extractSnippetsFromText,
} from '../../utils'
import { isFetchTransportError } from '@/utils/is-fetch-transport-error'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { preloadResultCardModulesInBackground } from '@/ui-scripts/lazy-ui-modules'
import type {
    NotesListSourceContext,
    NotesSidebarSection,
} from '@/features/notes-list/types'
import { normalizeUrl } from '@app/common/utils/url-utils/normalize'
import { observeContainerWidth } from './mount-layout'
import {
    applyDashboardUrlImportEvent,
    buildPendingSearchResultsFromEntries,
    removePendingSearchEntryResults,
} from './pending-search-entry-results'
import type { SearchResultEntity } from '../../types'
export type { SearchResultEntity } from '../../types'
import type {
    SearchContentMeta,
    SearchChunkMatchContextsByResultId,
    SearchChunkContextsByResultId,
    SearchStreamEvent,
    ReferencesByResultId,
} from '@app/common/features/cloud-functions/services/types'
import type {
    SharedSearchScopeDefinition,
    GetSharedSearchScopeOutput,
    SharedSearchLinkListItem,
    VisitedSharedLinkListItem,
} from '@app/common/features/sharing/types'
import {
    getDashboardLoadBenchmark,
    timeDashboardLoad,
} from '@/utils/dashboard-load-benchmark'
import { copyTextToClipboard } from '@/utils/clipboard'
import type {
    DashboardOrientation,
    DashboardViewType,
} from '@/features/dashboard/utils/get-dashboard-view-state'
import type { TwitterBotDashboardViewerState } from '@/features/twitter-bot/utils/dashboard-viewer'
import { normalizeErrorMessage } from '../utils/normalize-error-message'
import {
    getResultTemplateSetting,
    isResultTemplateContentType,
} from '@app/common/features/result-templates'
import {
    calculateSearchResultsGridLayout,
    clampSearchResultsGridColumnCount,
    parsePersistedGridColumnCount,
} from './grid-layout'
export {
    SEARCH_RESULTS_GRID_BREAKPOINT_OFFSET_PX,
    SEARCH_RESULTS_GRID_GAP_PX,
    SEARCH_RESULTS_GRID_HORIZONTAL_PADDING_PX,
    SEARCH_RESULTS_GRID_MAX_CARD_WIDTH_PX,
    SEARCH_RESULTS_GRID_MAX_COLUMNS,
    SEARCH_RESULTS_GRID_MIN_CARD_WIDTH_PX,
    SEARCH_RESULTS_GRID_MIN_COLUMNS,
    SEARCH_RESULTS_LIST_CARD_MAX_WIDTH_PX,
    calculateSearchResultsGridLayout,
    clampSearchResultsGridColumnCount,
    type SearchResultsGridLayout,
} from './grid-layout'
import {
    annotateSearchResultEffect,
    createExtensionPageOpener,
    getSearchResultEntityUrl,
    getSearchResultLinkUrl,
    openSearchResult,
    openUrlInMobileBrowser,
    shouldOpenResultInMobileBrowser,
    type OpenSearchResultContext,
} from './open-search-result'
import { getMemexUrl } from '@/utils/memex-url-utils'
import { buildInvitePath } from '@/features/sharing/utils/invite-url'
import { buildSharedSearchPath } from '@app/common/features/sharing/shared-link-url'
import { SIDEBAR_TRANSITION_MS } from '@/features/context-sidebar/ui/transition'
import { buildTwitterClaimOAuthRedirectUrl } from './preview-promos'
import { dispatchOptimisticSharedNavigation } from '@/features/sharing/ui/optimistic-shared-navigation'
import type { SearchSelectionController } from './selection-controller'
import type {
    ViewExpression,
    ViewEntity,
    ViewListItem,
} from '@app/common/features/views/types'
import {
    type DashboardFilterSidebarStateCache,
    type DashboardSearchStateCache,
} from '@/features/dashboard/state-cache'
import { getCurrentLocationSearch } from '@/features/search/ui/result-cards/utils/mobile-open'
import { DASHBOARD_SEARCH_VIEW_MODE_STORAGE_KEY } from '../../storage'
import {
    buildExternalAgentLaunchUrl,
    buildMemexAskHandoffPrompt,
    buildMemexContentHandoffPrompt,
    type ExternalAgentLaunchTarget,
} from '@/features/external-agent-handoff/logic'
import type { AiProviderConnectionSummary } from '@app/common/features/ai-runtime/providers'
import type {
    AgentPluginId,
    AgentPluginLaunchContext,
} from '@/features/external-agent-handoff/ui/agent-plugin-setup/logic'
import {
    getLegacyReferenceContentIds,
    buildDirectReplyNotesStack,
} from './annotation-result-logic'
import { getImportableWebUrls } from './web-url-import'
import {
    SearchPerformanceTracker,
    type CommittedSearchResults,
} from './search-performance-tracker'
import type { SearchPerformanceTrigger } from '@app/common/features/search/performance-types'
import { waitForNextPaint } from '@/utils/wait-for-next-paint'
import {
    DEFAULT_TAG_FILTER_MATCH_MODE,
    getNextTagFilterMatchMode,
} from './tag-filter-match-mode'
import type { TagFilterMatchMode } from './tag-filter-match-mode'
import {
    getEffectiveContentTypes,
    getEffectiveContentTypesForLocalUiFiltering,
    areAllFilterableContentTypesExcluded,
    buildPostViewFilterScopeExpression,
} from './filter-scope-expression'
import { DEFAULT_DASHBOARD_EXCLUDED_CONTENT_TYPES } from './filter-scope-expression'
import {
    getDashboardContentScopeSources,
    isPersistedDashboardContentScope,
    DEFAULT_COLLAPSED_FILTER_SECTIONS,
    DEFAULT_COLLAPSED_FILTER_GROUPS,
    getDashboardViewFilterScope,
    getCollapsedFilterSectionsForSelectedView,
    getRelativeSearchFilterTimeRange,
} from './filter-sidebar-model'
import type {
    FilterSectionKey,
    FilterSidebarGroupKey,
    SearchFilterRelativeTimeRange,
    DashboardContentScope,
    PersistedDashboardContentScope,
    DashboardViewFilterScope,
} from './filter-sidebar-model'
// Tests import these from this module.
export { SearchAnnotationResultLogic } from './annotation-result-logic'
export { buildSearchFilterScopeExpression } from './filter-scope-expression'
export {
    DEFAULT_COLLAPSED_FILTER_GROUPS,
    DEFAULT_COLLAPSED_FILTER_SECTIONS,
} from './filter-sidebar-model'
export type { FilterSectionKey } from './filter-sidebar-model'

const PENDING_IMAGE_UPLOAD_DISPLAY_CONTEXTS = new Set(['dashboard', 'sidebar'])
export { DEFAULT_SEARCH_RELEVANCE_THRESHOLD }
export { DASHBOARD_SEARCH_VIEW_MODE_STORAGE_KEY }
const SHOULD_LOG_SEARCH_DEBUG = import.meta.env?.MODE === 'development'
export const DASHBOARD_FILTER_SIDEBAR_FOLDING_STATE_STORAGE_KEY =
    'dashboard-search-filter-sidebar-folding-state'

function logSearchDebug(label: string, payload: unknown): void {
    if (!SHOULD_LOG_SEARCH_DEBUG) {
        return
    }

    // oxlint-disable-next-line no-console
    console.log(`[Memex search debug] ${label}`, payload)
}

type KeyboardEventLike = Pick<
    KeyboardEvent,
    'key' | 'preventDefault' | 'stopPropagation'
> &
    Partial<
        Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'shiftKey' | 'timeStamp'>
    >

type InitialSharedSearchState = Pick<
    SearchLogicState,
    | 'query'
    | 'startDate'
    | 'endDate'
    | 'contentTypes'
    | 'excludedContentTypes'
    | 'selectedTagIds'
    | 'tagFilterMode'
    | 'sortBy'
>

function getDefaultDashboardExcludedContentTypes(): ContentType[] {
    return [...DEFAULT_DASHBOARD_EXCLUDED_CONTENT_TYPES]
}

function getInitialExcludedContentTypes(params: {
    sharedState?: InitialSharedSearchState
    dashboardSearchState: DashboardSearchStateCache | null
    initialContentTypes: ContentType[]
    useDefaultDashboardExclusions: boolean
}): ContentType[] {
    if (params.sharedState) {
        return []
    }

    const cachedExcludedContentTypes =
        params.dashboardSearchState?.filters.excludedContentTypes
    if (cachedExcludedContentTypes == null) {
        return params.useDefaultDashboardExclusions
            ? getDefaultDashboardExcludedContentTypes()
            : []
    }

    const hasCachedContentTypeFilters =
        params.initialContentTypes.length > 0 ||
        cachedExcludedContentTypes.length > 0

    if (!hasCachedContentTypeFilters) {
        return params.useDefaultDashboardExclusions
            ? getDefaultDashboardExcludedContentTypes()
            : []
    }

    return cachedExcludedContentTypes
}

function isResultCardViewMode(
    value: unknown,
): value is SearchLogicState['viewMode'] {
    return value === 'list' || value === 'grid'
}

function isDashboardFilterSidebarMode(
    value: unknown,
): value is DashboardFilterSidebarMode {
    return value === 'locked' || value === 'overlay'
}

export type SearchSnippet = string | { text: string; offset: number }

export interface ResultUIState {
    hoveringTagId?: string | null
    isTagPickerOpen?: boolean
    isImageLoading?: boolean
}

export interface SearchLogicEvents {
    type: 'stateChanged'
    state: SearchLogicState
}

export interface SearchLogicState {
    query: string
    draftQuery: string
    hasComposerHostConnection: boolean
    dashboardMobileSearchState: 'vanilla' | 'expanded' | 'collapsed'
    searchMode: 'lexical' | 'hybrid'
    activeSearchSessionId?: string
    activeSearchNextOffset?: number
    /** Id of the latest new (non-pagination) search that rendered results; the view scrolls to the top when it changes. */
    resultsScrollResetSearchId: number
    /** The results pane painted the outcome of its first search. The search input takes focus after that paint, as focusing recalculates styles. */
    hasPaintedFirstResults: boolean
    searchDepthMode: 'fast' | 'thorough'
    filteredResults: SearchResultEntity[]
    visibleResultIds: string[]
    snippets: Record<string, SearchSnippet[]>
    selectedIndex?: number
    loadState: TaskState
    errorMessage: string | null
    searchQualityWarning?: SearchContentMeta['searchQualityWarning']
    searchPaginationWarning?: SearchContentMeta['searchPaginationWarning']
    initLoadState: TaskState
    initLoadError: string | null
    loadMoreState: TaskState
    canLoadMore: boolean
    isVectorSearchRequired: boolean
    relevanceThreshold: number
    startDate?: number
    endDate?: number
    relativeTimeRange: SearchFilterRelativeTimeRange
    contentTypes: ContentType[]
    excludedContentTypes: ContentType[]
    selectedTagIds: string[]
    selectedNamedEntityIds: string[]
    selectedDomains: string[]
    domainFilterQuery: string
    domainFilterOptions: string[]
    domainFilterHasMore: boolean
    domainFiltersLoadState: TaskState
    domainFiltersLoadError: string | null
    namedEntityFilterQuery: string
    namedEntityFilterOptions: NamedEntityFilterOption[]
    namedEntityFilterHasMore: boolean
    namedEntityFilterCursor?: NamedEntityFilterCursor
    loadMoreNamedEntityFiltersState: TaskState
    loadMoreNamedEntityFiltersError: string | null
    tagFilterMode: TagFilterMatchMode
    sortBy?: 'date-asc' | 'date-desc'
    selectedContentIds: string[]
    lastClickedIndex?: number
    isSelectionViewActive: boolean
    viewMode: 'list' | 'grid'
    gridNavigationItems: SearchResultGridNavigationItem[]
    notesContentViewId?: string
    notesContentViewStack: string[]
    initialNotesSidebarSection?: NotesSidebarSection
    notesSourceContextByContentEntityId: Record<string, NotesListSourceContext>
    isMultiSelectActionMenuOpen: boolean
    isMultiSelectTagPickerOpen: boolean
    isFiltersOpen: boolean
    dashboardFilterSidebarMode: DashboardFilterSidebarMode
    failedUrlInboxEntries: FailedUrlInboxEntry[]
    deletingFailedUrlInboxEntryIds: string[]
    isFailedUrlInboxPopoverOpen: boolean
    annotationHydrationState: 'idle' | 'running' | 'success' | 'partial-error'
    searchResultNotePresenceByContentEntityId: SearchResultNotePresenceByContentEntityId
    browsePendingTagNamesByContentEntityId: Record<string, true>
    browseReferenceStateByContentEntityId: Record<
        string,
        'running' | 'partial-error'
    >
    searchResultReferencesByContentEntityId: NonNullable<
        ContentReferences['referencesByContentEntityId']
    >
    isShareModalOpen: boolean
    isExternalAgentConnectionGateOpen: boolean
    externalAgentConnectionGateProvider: AgentPluginId | null
    isExternalAgentConnectionGateSubscriptionConnected: boolean
    shareCreationState: TaskState
    shareUrl?: string
    shareCreationError: string | null
    sharedLinks: SharedSearchLinkListItem[]
    sharedLinksLoadState: TaskState
    sharedLinksLoadError: string | null
    deletingSharedResourceId: string | null
    shareTitle: string
    shareDescription: string
    visitedSharedLinks: VisitedSharedLinkListItem[]
    visitedSharedLinksLoadState: TaskState
    visitedSharedLinksLoadError: string | null
    pendingVisitedSharedResourceId: string | null
    deletingVisitedSharedResourceId: string | null
    editingVisitedSharedResourceId: string | null
    visitedLinkAliasDraft: string
    savingVisitedSharedResourceId: string | null
    claimTwitterAccountState: TaskState
    claimTwitterAccountError: string | null
    isSharedContentTypesLocked: boolean
    isSharedEndDateLocked: boolean
    isSharedQueryLocked: boolean
    isSharedSortLocked: boolean
    isSharedStartDateLocked: boolean
    isSharedTagsLocked: boolean
    availableViews: ViewListItem[]
    selectedViewId?: string
    selectedContentScope: DashboardContentScope
    selectedViewScope?: DashboardViewFilterScope
    viewTimeRangeErrorMessage: string | null
    selectedReferenceMode: 'chunk' | 'summary'
    selectSummaryState: TaskState
    selectSummaryError: string | null
    copySelectedResultsState: TaskState
    copySelectedResultsError: string | null
    composerConnectionState: TaskState
    composerConnectionError: string | null
    failedUrlInboxLoadState: TaskState
    failedUrlInboxLoadError: string | null
    urlImportAnnouncement: string
    readMobileShareState: TaskState
    readMobileShareError: string | null
    removeMobileShareState: TaskState
    removeMobileShareError: string | null
    annotateResultState: TaskState
    annotateResultError: string | null
    resultPreviewMode: 'chunks' | 'original-content'
    containerWidth: number
    gridMaxColumnCount: number | null
    dragSelection?: {
        start: { x: number; y: number }
        current: { x: number; y: number }
        mode: 'append' | 'replace' | 'remove'
        initialSelectedIds: string[]
    }
}

export type SearchResultGridNavigationItem = {
    resultId: string
    navigationIndex: number
    virtualIndex: number
    lane: number
    start: number
    end: number
    center: number
}

type SearchFilterStateUpdates = Partial<
    Pick<
        SearchLogicState,
        | 'query'
        | 'draftQuery'
        | 'selectedIndex'
        | 'isVectorSearchRequired'
        | 'relevanceThreshold'
        | 'startDate'
        | 'endDate'
        | 'relativeTimeRange'
        | 'contentTypes'
        | 'excludedContentTypes'
        | 'selectedTagIds'
        | 'selectedNamedEntityIds'
        | 'selectedDomains'
        | 'domainFilterQuery'
        | 'domainFilterOptions'
        | 'domainFilterHasMore'
        | 'domainFiltersLoadState'
        | 'domainFiltersLoadError'
        | 'namedEntityFilterQuery'
        | 'namedEntityFilterOptions'
        | 'namedEntityFilterHasMore'
        | 'namedEntityFilterCursor'
        | 'loadMoreNamedEntityFiltersState'
        | 'loadMoreNamedEntityFiltersError'
        | 'tagFilterMode'
        | 'sortBy'
        | 'selectedViewId'
        | 'selectedContentScope'
        | 'selectedViewScope'
        | 'viewTimeRangeErrorMessage'
    >
>

type SearchFilterCommitStateUpdates = SearchFilterStateUpdates &
    Partial<
        Pick<SearchLogicState, 'isFiltersOpen'> & {
            collapsedFilterGroups: SearchFilterFoldingState['collapsedGroups']
            collapsedFilterSections: SearchFilterFoldingState['collapsedSections']
        }
    >

type SearchFilterSearchMode = 'deferred' | 'debounced' | 'none'

export type DashboardFilterSidebarMode = 'locked' | 'overlay'

export type SearchLogicGlobalStateDependencies = Pick<
    ExtUIContextType['globalState'],
    'hasAuthSession' | 'visitedSharedLinks'
>

export interface SearchNotesViewState {
    contentEntityId: string
    title?: string
    initialEditNoteId?: string
    canNavigateBack?: boolean
}

/** Requests, seeds and change callbacks a parent passes to the search component. */
export interface SearchLogicRequestInputs {
    initialSearchDefinition?: SharedSearchScopeDefinition
    externalSearchDefinitionSeed?: {
        id: number
        definition: SharedSearchScopeDefinition
    } | null
    onSearchDefinitionChange?: (definition: SharedSearchScopeDefinition) => void
    onImportSharedImages?: (
        files: File[],
        expectedUserId?: string,
    ) => Promise<void>
    dashboardViewportWidth?: number
    onViewModeChange?: (viewMode: 'list' | 'grid') => void
    externalQuerySeed?: {
        id: number
        query: string
    } | null
    externalFilterSidebarHoverOpenRequestKey?: number
    externalFilterSidebarToggleRequestKey?: number
    controlledFilterSidebarState?: {
        isOpen: boolean
        mode: ResolvedDashboardFilterSidebarMode
        /** Width of the docked column; the results container shrinks by it when the column opens. */
        width?: number
        onToggleOpen: () => void
        onMouseLeave?: () => void
    }
    onNotesViewStateChange?: (state: SearchNotesViewState | null) => void
    externalHideNotesKey?: number
}

/** Values the search component derives during render for the Logic. */
export interface SearchLogicRenderInputs {
    availableViews?: ViewListItem[]
    contentEntities?: Record<string, ContentEntity>
}

export interface SearchLogicDependencies
    extends Omit<ExtUIContextType, 'globalState'>, SearchLogicRequestInputs {
    globalState: SearchLogicGlobalStateDependencies
    onEscape?: () => void
    onSelect?: (entity: SearchResultEntity) => void
    onFiltersToggle?: (isOpen: boolean) => void
    dashboardOrientation?: DashboardOrientation
    dashboardViewType?: DashboardViewType
    displayContext?: 'overlay-select' | 'dashboard' | 'sidebar'
    hideSearchChrome?: boolean
    editorInstanceId?: string
    showReferenceSearchSyntheticResults?: boolean
    showReferenceSearchCurrentPageResult?: boolean
    initialQuery?: string
    initialSelectedDashboardViewId?: string
    defaultSearchContentScope?: 'page'
    pageScopeContentEntityId?: string
    isDirectViewRoute?: boolean
    sharedSearchScope?: GetSharedSearchScopeOutput
    sharedSearchToken?: string
    position?: { x: number; y: number }
    twitterBotDashboardViewer?: TwitterBotDashboardViewerState
    selectionController?: SearchSelectionController
    isUnifiedSurface?: boolean
    initialContainerWidth?: number
    initialCollapsedFilterSections?: Record<FilterSectionKey, boolean>
    initialDashboardSearchState?: DashboardSearchStateCache
    initialDashboardFilterSidebarState?: DashboardFilterSidebarStateCache
    persistDashboardViewMode?: boolean
    persistDashboardResultViewMode?: boolean
    persistDashboardSearchQuery?: boolean
    onRequestModeChange?: (request: { nextMode: 'ask'; query: string }) => void
    onOpenNotes?: (
        contentEntityId: string,
        sourceContext?: NotesListSourceContext,
        initialSidebarSection?: NotesSidebarSection,
    ) => void
    relatedContentTypes?: ContentType[]
    contentEntitySet?: {
        key?: string
        ids: string[]
        updateMode?: 'reload' | 'patch'
    }
    contentEntitySetLoadState?: TaskState
    contentEntitySetEntityReadinessKey?: string
    initialDashboardSourceFilter?: {
        type: 'view'
        view: ViewEntity
    }
}

const TIME_RANGE_SEARCH_DEBOUNCE_MS = 1000
export const DASHBOARD_FULLSCREEN_FILTER_MAX_WIDTH_PX = 550
const NAMED_ENTITY_FILTER_SEARCH_DEBOUNCE_MS = 250
const NAMED_ENTITY_FILTER_SEARCH_MIN_LENGTH = 2
const CONTAINER_WIDTH_RESIZE_DEBOUNCE_MS = 30

export const isRenderableSearchResultEntity = (
    entity: ContentEntity,
): boolean => entity.type !== 'image' || !entity.is_reference

const isPersistedContentEntity = (
    entity: CachedContentEntity | ContentEntity,
): entity is ContentEntity =>
    entity.type !== 'annotation' || typeof entity.text === 'string'

const getSearchResultContentEntityId = (entity: SearchResultEntity): string =>
    entity.id

export type SearchQuerySubmissionResult = 'submitted' | 'imported-urls'

export const buildSharedSearchDefinitionFromState = (params: {
    query: string
    selectedTagIds: string[]
    tagFilterMode: 'all' | 'any' | 'notAll' | 'notAny'
    contentTypes: ContentType[]
    startDate?: number
    endDate?: number
    sortBy?: 'date-asc' | 'date-desc'
}): SharedSearchScopeDefinition => {
    const canShareTagIds =
        params.tagFilterMode === 'all' || params.tagFilterMode === 'any'
    return {
        query: params.query.trim() || undefined,
        tag_ids:
            canShareTagIds && params.selectedTagIds.length
                ? params.selectedTagIds
                : undefined,
        tagMatchStrategy:
            params.selectedTagIds.length && params.tagFilterMode === 'all'
                ? 'AND'
                : params.selectedTagIds.length && params.tagFilterMode === 'any'
                  ? 'OR'
                  : undefined,
        contentTypes: params.contentTypes.length
            ? params.contentTypes
            : undefined,
        timeRange:
            params.startDate != null || params.endDate != null
                ? {
                      start: params.startDate,
                      end: params.endDate,
                  }
                : undefined,
        sortBy: params.sortBy,
    }
}

export const getSearchCurrentSharedDefinition = (
    state: Pick<
        SearchLogicState,
        | 'query'
        | 'selectedTagIds'
        | 'tagFilterMode'
        | 'contentTypes'
        | 'excludedContentTypes'
        | 'startDate'
        | 'endDate'
        | 'sortBy'
    >,
): SharedSearchScopeDefinition =>
    buildSharedSearchDefinitionFromState({
        query: state.query,
        selectedTagIds: state.selectedTagIds,
        tagFilterMode: state.tagFilterMode,
        contentTypes: getEffectiveContentTypes({
            contentTypes: state.contentTypes,
            excludedContentTypes: state.excludedContentTypes,
        }),
        startDate: state.startDate,
        endDate: state.endDate,
        sortBy: state.sortBy,
    })

export const getSearchEntityTitle = (entity: ContentEntity): string => {
    if (entity.type === 'annotation') {
        return getAnnotationTitle(entity as AnnotationEntity)
    }
    if (
        entity.type === 'web' ||
        entity.type === 'substack' ||
        entity.type === 'pdf' ||
        entity.type === 'youtube' ||
        entity.type === 'youtubeShorts'
    ) {
        return (entity as PageEntity).title || (entity as PageEntity).url
    }
    if (entity.type === 'twitter' || entity.type === 'reddit') {
        return (entity as TweetContentEntity | RedditContentEntity).text
    }
    if (entity.type === 'twitterProfile') {
        return (
            entity.author_name ||
            entity.description ||
            entity.author_handle ||
            entity.id
        )
    }
    if (entity.type === 'youtubeChannel') {
        return entity.title || entity.description || entity.id
    }
    return entity.id
}

export type SearchLogicIdentityDependencies = Pick<
    SearchLogicDependencies,
    'services' | 'bgModules' | 'globalLogic'
>
/** The global cache fields the result list reads. */
export type SearchResultsGlobalState = Pick<
    SearchLogicIdentityDependencies['globalLogic']['state'],
    'pendingSearchEntries' | 'currentContentEntity'
> & {
    contentEntities: Readonly<
        SearchLogicIdentityDependencies['globalLogic']['state']['contentEntities']
    >
}
export type SearchLogicProps = Omit<
    SearchLogicDependencies,
    keyof SearchLogicIdentityDependencies
> &
    SearchLogicRenderInputs

export class SearchLogic extends Logic<
    SearchLogicIdentityDependencies & { initialInputs: SearchLogicProps },
    SearchLogicState,
    SearchLogicEvents,
    {
        confirmation: ConfirmationDialogLogic
        filterFolding: SearchFilterFoldingLogic
    }
> {
    private inputsReady = false
    private pendingScopeRefresh = false
    /** A view deep link whose view was not in the views list yet; selected once the views arrive. */
    private unresolvedDashboardViewDeepLinkId: string | undefined
    private containerElementBinding: {
        ref: { current: HTMLDivElement | null }
        isSurfaceActive: boolean | undefined
        callback: (element: HTMLDivElement | null) => void
    } | null = null

    getContainerElementRef(
        ref: { current: HTMLDivElement | null },
        isSurfaceActive: boolean | undefined,
    ) {
        if (
            this.containerElementBinding == null ||
            this.containerElementBinding.ref !== ref ||
            this.containerElementBinding.isSurfaceActive !== isSurfaceActive
        ) {
            this.containerElementBinding = {
                ref,
                isSurfaceActive,
                callback: (element) => {
                    ref.current = element
                    this.setObservedContainerElement(
                        isSurfaceActive === false ? null : element,
                    )
                },
            }
        }
        return this.containerElementBinding.callback
    }

    constructor(
        deps: SearchLogicIdentityDependencies & {
            initialInputs: SearchLogicProps
        },
    ) {
        super({
            deps,
            initialState: SearchLogic.createInitialState({
                ...deps,
                ...deps.initialInputs,
            }),
            plugins: {
                confirmation: () => new ConfirmationDialogLogic({}),
                // Start with My Library, Filters, and Search Terms open.
                // The other sections start collapsed.
                filterFolding: () =>
                    new SearchFilterFoldingLogic({
                        initialCollapsedGroups: DEFAULT_COLLAPSED_FILTER_GROUPS,
                        initialCollapsedSections:
                            DEFAULT_COLLAPSED_FILTER_SECTIONS,
                    }),
            },
        })
        const initialScope = this.state.selectedContentScope
        this.lastNonPageContentScope = isPersistedDashboardContentScope(
            initialScope,
        )
            ? initialScope
            : (SearchLogic.getInitialDashboardSearchState({
                  ...deps,
                  ...deps.initialInputs,
              })?.contentScope ?? 'library')
    }

    private lastNonPageContentScope: PersistedDashboardContentScope = 'library'
    private hasUserChangedContentScope = false

    private observedContainerElement: HTMLDivElement | null = null
    private unobserveContainerResize: (() => void) | null = null
    private pendingContainerWidth: number | null = null
    private pendingContainerWidthTimeout: number | null = null
    private containerWidthHoldTimeout: number | null = null
    private containerWidthHoldTarget: number | null = null
    private pendingExternalAgentRequest: {
        prompt: string
        actionLabel: string
        userId: string | undefined
        window: Window | null
    } | null = null

    private getPendingMobileSharePayload = async (): Promise<
        string | null | undefined
    > => {
        const signal = this.signal
        let payload: string | null | undefined
        const readPromise = this.pendingMobileShareRead.then(async () => {
            if (signal.aborted) return
            await this.executeTask('readMobileShare', async () => {
                try {
                    payload =
                        await this.deps.bgModules.searchPersistence.getPendingMobileSharePayload()
                } catch (error) {
                    this.deps.bgModules.errorHandling.events.emitDetached({
                        type: 'captureError',
                        error,
                        options: {
                            context: 'search:read-mobile-share',
                            errorClass: 'yellow',
                        },
                    })
                    if (!signal.aborted) {
                        this.currentInputs.events.emitDetached({
                            type: 'showError',
                            errorCategory: 'yellow',
                            message: 'Could not read the pending share.',
                        })
                    }
                    throw error
                }
            })
        })
        this.pendingMobileShareRead = readPromise
        await readPromise
        return signal.aborted ? undefined : payload
    }

    removePendingMobileSharePayload = async (): Promise<void> => {
        let failure: { error: unknown } | undefined
        const removePromise = this.pendingMobileShareRemoval.then(async () => {
            const removal =
                this.deps.bgModules.searchPersistence.removePendingMobileSharePayload()
            await this.executeTask('removeMobileShare', async () => {
                await removal
            })
            try {
                await removal
            } catch (error) {
                failure = { error }
            }
        })
        this.pendingMobileShareRemoval = removePromise
        await removePromise
        if (failure != null) {
            throw failure.error
        }
    }

    private getSelectionState(state = this.state, props = this.currentInputs) {
        if (props.selectionController != null) {
            return props.selectionController.getStateSnapshot()
        }

        return {
            selectedContentIds: state.selectedContentIds,
            selectedContentIdSet: new Set(state.selectedContentIds),
            lastClickedIndex: state.lastClickedIndex,
            isSelectionViewActive: state.isSelectionViewActive,
        }
    }

    private static getInitialDashboardSearchState(
        input: SearchLogicDependencies,
    ): DashboardSearchStateCache | null {
        if (
            input.displayContext !== 'dashboard' ||
            input.sharedSearchScope != null
        ) {
            return null
        }

        return input.initialDashboardSearchState ?? null
    }

    private static getInitialSelectedDashboardViewId(
        input: SearchLogicDependencies,
    ): string | undefined {
        if (input.initialDashboardSourceFilter?.type === 'view') {
            return input.initialDashboardSourceFilter.view.id
        }

        if (
            input.defaultSearchContentScope === 'page' &&
            input.initialSelectedDashboardViewId == null &&
            (input.pageScopeContentEntityId?.trim().length ?? 0) > 0
        ) {
            return undefined
        }

        return (
            input.initialSelectedDashboardViewId ??
            SearchLogic.getInitialDashboardSearchState(input)?.selectedViewId
        )
    }

    private reportDashboardPreferenceSaveFailure = (error: unknown): void => {
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: 'search-dashboard-preferences-save-failed',
                errorClass: 'yellow',
            },
        })
        this.currentInputs.events.emitDetached({
            type: 'showError',
            errorCategory: 'yellow',
            message: 'Could not save your search preferences.',
        })
    }

    reportResultCardsPreloadFailure = (error: unknown): void => {
        if (this.signal.aborted) {
            return
        }
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: 'search-results:preload-result-cards',
                errorClass: 'yellow',
            },
        })
        this.currentInputs.events.emitDetached({
            type: 'showError',
            errorCategory: 'yellow',
            message: 'Could not load the search result cards.',
        })
    }

    private persistDashboardSearchState() {
        if (this.currentInputs.displayContext !== 'dashboard') {
            return
        }

        if (this.currentInputs.persistDashboardViewMode === false) {
            if (this.currentInputs.persistDashboardSearchQuery !== true) {
                return
            }

            void this.deps.bgModules.dashboard
                .persistStateCachePatch({
                    search: { query: this.state.query },
                })
                .catch(this.reportDashboardPreferenceSaveFailure)
            return
        }

        const persistedContentScope = isPersistedDashboardContentScope(
            this.state.selectedContentScope,
        )
            ? this.state.selectedContentScope
            : undefined

        void this.deps.bgModules.dashboard
            .persistStateCachePatch({
                search: {
                    query: this.state.query,
                    searchMode: this.state.searchMode,
                    searchDepthMode: this.state.searchDepthMode,
                    viewMode: this.state.viewMode,
                    selectedViewId: this.state.selectedViewId,
                    ...(persistedContentScope != null
                        ? { contentScope: persistedContentScope }
                        : {}),
                    filters: {
                        startDate: this.state.startDate,
                        endDate: this.state.endDate,
                        relativeTimeRange: this.state.relativeTimeRange,
                        contentTypes: this.state.contentTypes,
                        excludedContentTypes: this.state.excludedContentTypes,
                        selectedTagIds: this.state.selectedTagIds,
                        tagFilterMode: this.state.tagFilterMode,
                    },
                },
            })
            .catch(this.reportDashboardPreferenceSaveFailure)
    }

    /**
     * Saves the request for the boot script to send on the next load, or
     * null when it cannot be replayed as it is: other surfaces, shared and
     * Twitter-bot scopes, and filters resolved at request time.
     */
    private persistBootSearchParams(params: SearchBackgroundContentInput) {
        // Only the main dashboard search owns the record; other search
        // surfaces must not overwrite it.
        if (
            this.currentInputs.displayContext !== 'dashboard' ||
            this.currentInputs.persistDashboardViewMode === false
        ) {
            return
        }
        const canReplay =
            this.currentInputs.sharedSearchScope == null &&
            this.getTwitterBotDashboardTid() == null &&
            this.state.relativeTimeRange === 'all-time' &&
            params.namedEntityIds == null &&
            params.contentEntityIds == null &&
            params.dateFrom == null &&
            params.dateTo == null

        // Replay with the normal first-request policy, not a one-off refresh.
        // Each search has its own request id.
        const replayParams = { ...params }
        delete replayParams.reuseSearchSession
        delete replayParams.searchRequestId

        void this.deps.bgModules.dashboard
            .persistBootSearchParams(canReplay ? replayParams : null)
            .catch((error: unknown) => {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'search-boot-params-persist-failed',
                        errorClass: 'yellow',
                    },
                })
            })
    }

    /** Keeps the grid column limit in the dashboard state cache, which the dashboard reads before its first render. */
    private persistDashboardGridMaxColumnCount(gridMaxColumnCount: number) {
        void this.deps.bgModules.dashboard
            .persistStateCachePatch({ search: { gridMaxColumnCount } })
            .catch((error: unknown) => {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context:
                            'search-grid-column-count-cache-persist-failed',
                        errorClass: 'yellow',
                    },
                })
            })
    }

    private shouldPersistDashboardResultViewMode(): boolean {
        return (
            this.currentInputs.displayContext === 'dashboard' &&
            (this.currentInputs.persistDashboardResultViewMode ??
                this.currentInputs.persistDashboardViewMode) !== false
        )
    }

    private persistDashboardFilterSidebarState() {
        if (
            this.currentInputs.displayContext !== 'dashboard' ||
            this.currentInputs.persistDashboardViewMode === false
        ) {
            return
        }

        void this.deps.bgModules.dashboard
            .persistStateCachePatch({
                filterSidebar: {
                    isOpen: this.state.isFiltersOpen,
                    mode: this.state.dashboardFilterSidebarMode,
                    collapsedGroups:
                        this.plugins.filterFolding.state.collapsedGroups,
                    collapsedSections:
                        this.plugins.filterFolding.state.collapsedSections,
                },
            })
            .catch(this.reportDashboardPreferenceSaveFailure)
    }

    private resetSelectionState(options?: { persist?: boolean }) {
        if (this.currentInputs.selectionController != null) {
            this.currentInputs.selectionController.clearSelection(options)
            return
        }

        this.setState({
            selectedContentIds: [],
            lastClickedIndex: undefined,
            isSelectionViewActive: false,
        })

        if (options?.persist !== false) {
            void this.deps.bgModules.searchPersistence.setSelectedContentIds([])
        }
    }

    private setSelectionViewActive(isSelectionViewActive: boolean) {
        if (this.currentInputs.selectionController != null) {
            this.currentInputs.selectionController.setSelectionViewActive(
                isSelectionViewActive,
            )
            return
        }

        this.setState({ isSelectionViewActive })
    }

    private getTwitterBotDashboardTid(): string | undefined {
        return this.currentInputs.twitterBotDashboardViewer?.status === 'active'
            ? this.currentInputs.twitterBotDashboardViewer.twitterHandle
            : undefined
    }

    private syncContainerResizeObserver() {
        this.unobserveContainerResize?.()
        this.unobserveContainerResize = null
        this.clearPendingContainerWidthUpdate()

        const element = this.observedContainerElement
        if (element == null) {
            return
        }

        this.unobserveContainerResize = observeContainerWidth(
            element,
            (width, initial) => {
                if (initial && this.containerWidthHoldTarget == null) {
                    this.setContainerWidth(width)
                } else {
                    this.scheduleContainerWidthUpdate(width)
                }
            },
        )
    }

    private clearPendingContainerWidthUpdate() {
        this.pendingContainerWidth = null
        this.endContainerWidthHold()

        if (this.pendingContainerWidthTimeout != null) {
            window.clearTimeout(this.pendingContainerWidthTimeout)
            this.pendingContainerWidthTimeout = null
        }
    }

    /**
     * The docked sidebar column animates its width, so the results container
     * resizes on every frame. The final width is known when the column
     * toggles: lay the results out for it once and ignore the animated widths
     * until the observed width reaches it (or a bounded wait runs out).
     */
    private holdContainerWidthForSidebarTransition(): void {
        const sidebarState = this.currentInputs.controlledFilterSidebarState
        const element = this.observedContainerElement
        const sidebarWidth = sidebarState?.width
        if (
            sidebarState == null ||
            sidebarState.mode !== 'locked' ||
            sidebarWidth == null ||
            element == null
        ) {
            return
        }
        // A toggle during a running transition starts from the width that the
        // previous toggle aimed at, not from a width in the middle of it.
        const currentWidth =
            this.containerWidthHoldTarget ??
            element.getBoundingClientRect().width
        if (!Number.isFinite(currentWidth) || currentWidth <= 0) {
            return
        }
        this.clearPendingContainerWidthUpdate()
        const targetWidth = sidebarState.isOpen
            ? currentWidth - sidebarWidth
            : currentWidth + sidebarWidth
        this.containerWidthHoldTarget = targetWidth
        this.setContainerWidth(targetWidth)
        this.containerWidthHoldTimeout = window.setTimeout(() => {
            this.endContainerWidthHold()
            const settledWidth = element.getBoundingClientRect().width
            if (Number.isFinite(settledWidth) && settledWidth > 0) {
                this.setContainerWidth(settledWidth)
            }
        }, SIDEBAR_TRANSITION_MS * 3)
    }

    private endContainerWidthHold() {
        this.containerWidthHoldTarget = null
        if (this.containerWidthHoldTimeout != null) {
            window.clearTimeout(this.containerWidthHoldTimeout)
            this.containerWidthHoldTimeout = null
        }
    }

    private scheduleContainerWidthUpdate(width: number) {
        if (this.containerWidthHoldTarget != null) {
            if (Math.abs(width - this.containerWidthHoldTarget) > 0.5) {
                return
            }
            this.endContainerWidthHold()
        }
        this.pendingContainerWidth = width

        if (this.pendingContainerWidthTimeout != null) {
            window.clearTimeout(this.pendingContainerWidthTimeout)
        }

        this.pendingContainerWidthTimeout = window.setTimeout(() => {
            const nextWidth = this.pendingContainerWidth
            this.pendingContainerWidth = null
            this.pendingContainerWidthTimeout = null

            if (nextWidth != null) {
                this.setContainerWidth(nextWidth)
            }
        }, CONTAINER_WIDTH_RESIZE_DEBOUNCE_MS)
    }

    private static getSharedScopeDefinition(
        input: SearchLogicDependencies,
    ): SharedSearchScopeDefinition | undefined {
        return input.sharedSearchScope?.definition
    }

    private static isSharedSearchMode(input: SearchLogicDependencies): boolean {
        return input.sharedSearchScope != null
    }

    private static getInitialSharedSearchState(
        input: SearchLogicDependencies,
    ): InitialSharedSearchState | undefined {
        const definition = SearchLogic.getSharedScopeDefinition(input)
        if (!definition) {
            return undefined
        }

        return {
            query: definition.query ?? '',
            startDate: definition.timeRange?.start,
            endDate: definition.timeRange?.end,
            contentTypes:
                definition.contentTypes?.map((type) => type as ContentType) ??
                [],
            excludedContentTypes: [],
            selectedTagIds: definition.tag_ids ?? [],
            tagFilterMode:
                definition.tagMatchStrategy === 'AND' ? 'all' : 'any',
            sortBy: definition.sortBy,
        }
    }

    private static getSharedLockState(
        input: SearchLogicDependencies,
    ): Pick<
        SearchLogicState,
        | 'isSharedContentTypesLocked'
        | 'isSharedEndDateLocked'
        | 'isSharedQueryLocked'
        | 'isSharedSortLocked'
        | 'isSharedStartDateLocked'
        | 'isSharedTagsLocked'
    > {
        const definition = SearchLogic.getSharedScopeDefinition(input)

        return {
            isSharedContentTypesLocked: false,
            isSharedEndDateLocked: definition?.timeRange?.end != null,
            isSharedQueryLocked: SearchLogic.isSharedSearchMode(input),
            isSharedSortLocked: definition?.sortBy != null,
            isSharedStartDateLocked: definition?.timeRange?.start != null,
            isSharedTagsLocked: Boolean(definition?.tag_ids?.length),
        }
    }

    private mapSearchDefinitionToState(
        definition: SharedSearchScopeDefinition,
    ): Pick<
        SearchLogicState,
        | 'query'
        | 'draftQuery'
        | 'startDate'
        | 'endDate'
        | 'contentTypes'
        | 'excludedContentTypes'
        | 'selectedTagIds'
        | 'tagFilterMode'
        | 'sortBy'
    > {
        const query = definition.query ?? ''

        return {
            query,
            draftQuery: query,
            startDate: definition.timeRange?.start,
            endDate: definition.timeRange?.end,
            contentTypes:
                definition.contentTypes?.map((type) => type as ContentType) ??
                [],
            excludedContentTypes: [],
            selectedTagIds: definition.tag_ids ?? [],
            tagFilterMode:
                definition.tagMatchStrategy === 'AND' ? 'all' : 'any',
            sortBy: definition.sortBy,
        }
    }

    private withTwitterBotDashboardTid<T extends object>(
        params: T,
    ): T & { twitterBotDashboardTid?: string } {
        const twitterBotDashboardTid = this.getTwitterBotDashboardTid()
        return twitterBotDashboardTid
            ? {
                  ...params,
                  twitterBotDashboardTid,
              }
            : params
    }

    private getActivePageScopeContentEntityId(): string | undefined {
        if (this.state.selectedContentScope !== 'page') {
            return undefined
        }
        const trimmed = this.currentInputs.pageScopeContentEntityId?.trim()
        return trimmed ? trimmed : undefined
    }

    private getAllContentSearchSourceParams():
        | {
              viewIds?: string[]
              includeUserLibrary?: boolean
          }
        | undefined {
        if (this.state.selectedViewId) {
            return undefined
        }

        if (this.state.selectedContentScope === 'page') {
            return { includeUserLibrary: false }
        }

        const selectedSources = getDashboardContentScopeSources(
            this.state.selectedContentScope,
        )
        const sourceParams: {
            viewIds?: string[]
            includeUserLibrary?: boolean
        } = {}
        if (selectedSources.includes('library')) {
            sourceParams.includeUserLibrary = true
        }
        if (selectedSources.includes('views')) {
            const viewIds = this.state.availableViews
                .map((view) => view.id.trim())
                .filter((viewId) => viewId.length > 0)
            if (viewIds.length > 0) {
                sourceParams.viewIds = viewIds
            }
        }
        return Object.keys(sourceParams).length > 0 ? sourceParams : undefined
    }

    private hasExplicitEmptyDashboardSourceFilter(): boolean {
        if (this.state.selectedViewId) {
            return false
        }

        if (this.state.selectedContentScope === 'page') {
            return this.getActivePageScopeContentEntityId() == null
        }

        const selectedSources = getDashboardContentScopeSources(
            this.state.selectedContentScope,
        )
        if (selectedSources.includes('library')) {
            return false
        }

        const hasAvailableViews = this.state.availableViews.length > 0
        const hasSelectedViews =
            selectedSources.includes('views') && hasAvailableViews

        return !hasSelectedViews
    }

    private static resolveCachedScopedContentEntityByAnyId(
        input: SearchLogicDependencies,
        id: string,
    ): ContentEntity | undefined {
        const cachedEntities = input.globalLogic.state.contentEntities
        const direct = cachedEntities[id]
        if (direct) {
            return direct as ContentEntity
        }

        return Object.values(cachedEntities).find((entity) => {
            const runtimeEntity = entity as ContentEntity & {
                content_id?: string
                contentEntityId?: string
                userLibraryId?: string
            }

            return (
                runtimeEntity.id === id ||
                runtimeEntity.content_id === id ||
                runtimeEntity.contentEntityId === id ||
                runtimeEntity.userLibraryId === id
            )
        }) as ContentEntity | undefined
    }

    private static getScopedContentEntitySetCacheSnapshot(
        input: SearchLogicDependencies,
        params: Pick<
            SearchLogicState,
            | 'contentTypes'
            | 'excludedContentTypes'
            | 'selectedTagIds'
            | 'tagFilterMode'
            | 'startDate'
            | 'endDate'
            | 'sortBy'
        >,
    ): { entities: ContentEntity[]; hasAllEntities: boolean } {
        const scopedContentEntityIds = input.contentEntitySet?.ids
        if (!scopedContentEntityIds) {
            return { entities: [], hasAllEntities: false }
        }

        const contentTypes = new Set(
            getEffectiveContentTypesForLocalUiFiltering(params),
        )
        const selectedTagIds = new Set(params.selectedTagIds)
        const seenIds = new Set<string>()
        const entities: ContentEntity[] = []

        for (const id of scopedContentEntityIds) {
            const entity = SearchLogic.resolveCachedScopedContentEntityByAnyId(
                input,
                id,
            )
            if (!entity) {
                return { entities, hasAllEntities: false }
            }
            if (seenIds.has(entity.id)) {
                continue
            }
            seenIds.add(entity.id)
            entities.push(entity)
        }

        const filteredEntities = entities.filter((entity) => {
            if (contentTypes.size > 0 && !contentTypes.has(entity.type)) {
                return false
            }

            if (selectedTagIds.size > 0) {
                const entityTagIds = new Set(entity.tag_ids ?? [])
                const selectedTagIdList = [...selectedTagIds]
                const hasAnySelectedTag = selectedTagIdList.some((tagId) =>
                    entityTagIds.has(tagId),
                )
                const hasAllSelectedTags = selectedTagIdList.every((tagId) =>
                    entityTagIds.has(tagId),
                )
                const isTagMatch =
                    params.tagFilterMode === 'all'
                        ? hasAllSelectedTags
                        : params.tagFilterMode === 'any'
                          ? hasAnySelectedTag
                          : params.tagFilterMode === 'notAll'
                            ? !hasAllSelectedTags
                            : !hasAnySelectedTag

                if (!isTagMatch) {
                    return false
                }
            }

            const entityTime = new Date(entity.created_at).getTime()
            if (
                Number.isFinite(entityTime) &&
                ((params.startDate != null && entityTime < params.startDate) ||
                    (params.endDate != null && entityTime > params.endDate))
            ) {
                return false
            }

            return true
        })

        if (params.sortBy == null) {
            return { entities: filteredEntities, hasAllEntities: true }
        }

        return {
            entities: [...filteredEntities].sort((a, b) => {
                const aTime = new Date(a.created_at).getTime()
                const bTime = new Date(b.created_at).getTime()
                const normalizedATime = Number.isFinite(aTime) ? aTime : 0
                const normalizedBTime = Number.isFinite(bTime) ? bTime : 0
                return params.sortBy === 'date-asc'
                    ? normalizedATime - normalizedBTime
                    : normalizedBTime - normalizedATime
            }),
            hasAllEntities: true,
        }
    }

    private static getInitialScopedContentEntitySetState(
        input: SearchLogicDependencies,
        params: Pick<
            SearchLogicState,
            | 'query'
            | 'contentTypes'
            | 'excludedContentTypes'
            | 'selectedTagIds'
            | 'tagFilterMode'
            | 'startDate'
            | 'endDate'
            | 'sortBy'
        >,
    ): Pick<
        SearchLogicState,
        | 'filteredResults'
        | 'snippets'
        | 'visibleResultIds'
        | 'loadState'
        | 'canLoadMore'
        | 'annotationHydrationState'
        | 'searchResultReferencesByContentEntityId'
    > | null {
        const scopedContentEntityIds = input.contentEntitySet?.ids
        if (!scopedContentEntityIds || params.query.trim().length > 0) {
            return null
        }
        if (scopedContentEntityIds.length === 0) {
            return {
                filteredResults: [],
                visibleResultIds: [],
                snippets: {},
                loadState: 'success',
                canLoadMore: false,
                annotationHydrationState: 'success',
                searchResultReferencesByContentEntityId: {},
            }
        }

        const snapshot = SearchLogic.getScopedContentEntitySetCacheSnapshot(
            input,
            params,
        )
        if (!snapshot.hasAllEntities) {
            return null
        }

        const filteredResults = snapshot.entities
            .slice(0, DEFAULT_SEARCH_LIMIT)
            .filter(isRenderableSearchResultEntity) as SearchResultEntity[]
        const scopedReferences =
            SearchLogic.getScopedContentEntityReferencesFromCache(
                input,
                filteredResults,
            )

        return {
            filteredResults,
            visibleResultIds: filteredResults.map((result) => result.id),
            snippets: {},
            loadState: 'success',
            canLoadMore: snapshot.entities.length > DEFAULT_SEARCH_LIMIT,
            annotationHydrationState: scopedReferences.hasAllReferences
                ? 'success'
                : 'partial-error',
            searchResultReferencesByContentEntityId:
                scopedReferences.referencesByContentEntityId,
        }
    }

    private static createInitialState(
        input: SearchLogicDependencies,
    ): SearchLogicState {
        const sharedState = SearchLogic.getInitialSharedSearchState(input)
        const dashboardSearchState =
            SearchLogic.getInitialDashboardSearchState(input)
        const initialDashboardSourceFilter = input.initialDashboardSourceFilter
        const initialQuery =
            sharedState?.query ?? dashboardSearchState?.query ?? ''
        const initialRelativeTimeRange = sharedState
            ? 'all-time'
            : (dashboardSearchState?.filters.relativeTimeRange ?? 'all-time')
        const resolvedInitialRelativeTimeRange =
            getRelativeSearchFilterTimeRange(initialRelativeTimeRange)
        const initialStartDate =
            sharedState?.startDate ??
            (initialRelativeTimeRange === 'all-time'
                ? dashboardSearchState?.filters.startDate
                : resolvedInitialRelativeTimeRange.start)
        const initialEndDate =
            sharedState?.endDate ??
            (initialRelativeTimeRange === 'all-time'
                ? dashboardSearchState?.filters.endDate
                : resolvedInitialRelativeTimeRange.end)
        const initialContentTypes =
            sharedState?.contentTypes ??
            dashboardSearchState?.filters.contentTypes ??
            []
        const initialSelectedTagIds =
            sharedState?.selectedTagIds ??
            dashboardSearchState?.filters.selectedTagIds ??
            []
        const initialTagFilterMode =
            sharedState?.tagFilterMode ??
            dashboardSearchState?.filters.tagFilterMode ??
            DEFAULT_TAG_FILTER_MATCH_MODE
        const initialSortBy = sharedState?.sortBy
        const initialSearchMode = sharedState
            ? 'lexical'
            : (dashboardSearchState?.searchMode ?? 'lexical')
        const initialViewMode =
            dashboardSearchState?.viewMode ??
            (input.displayContext === 'dashboard' ? 'grid' : 'list')
        const initialExcludedContentTypes = getInitialExcludedContentTypes({
            sharedState,
            dashboardSearchState,
            initialContentTypes,
            useDefaultDashboardExclusions:
                input.displayContext === 'dashboard' &&
                input.contentEntitySet == null,
        })
        const initialSelectedDashboardViewId =
            SearchLogic.getInitialSelectedDashboardViewId(input)
        const initialScopedState =
            SearchLogic.getInitialScopedContentEntitySetState(input, {
                query: initialQuery,
                contentTypes: initialContentTypes,
                excludedContentTypes: initialExcludedContentTypes,
                selectedTagIds: initialSelectedTagIds,
                tagFilterMode: initialTagFilterMode,
                startDate: initialStartDate,
                endDate: initialEndDate,
                sortBy: initialSortBy,
            })
        const shouldStartWithScopedContentEntitySetPending =
            input.contentEntitySetLoadState === 'running' ||
            (initialQuery.trim().length === 0 &&
                (input.contentEntitySet?.ids.length ?? 0) > 0 &&
                initialScopedState == null)

        return {
            query: initialQuery,
            draftQuery: initialQuery,
            hasComposerHostConnection: false,
            dashboardMobileSearchState: 'vanilla',
            searchMode: initialSearchMode,
            activeSearchSessionId: undefined,
            activeSearchNextOffset: undefined,
            resultsScrollResetSearchId: 0,
            hasPaintedFirstResults: false,
            searchDepthMode: 'thorough',
            filteredResults: shouldStartWithScopedContentEntitySetPending
                ? []
                : (initialScopedState?.filteredResults ?? []),
            visibleResultIds: [],
            snippets: shouldStartWithScopedContentEntitySetPending
                ? {}
                : (initialScopedState?.snippets ?? {}),
            loadState: shouldStartWithScopedContentEntitySetPending
                ? 'running'
                : (initialScopedState?.loadState ?? 'pristine'),
            errorMessage: null,
            searchQualityWarning: undefined,
            searchPaginationWarning: undefined,
            initLoadState: 'pristine',
            initLoadError: null,
            loadMoreState: 'pristine',
            canLoadMore: shouldStartWithScopedContentEntitySetPending
                ? false
                : (initialScopedState?.canLoadMore ?? false),
            selectedIndex: undefined,
            isVectorSearchRequired: false,
            relevanceThreshold: DEFAULT_SEARCH_RELEVANCE_THRESHOLD,
            startDate: initialStartDate,
            endDate: initialEndDate,
            relativeTimeRange: initialRelativeTimeRange,
            contentTypes: initialContentTypes,
            excludedContentTypes: initialExcludedContentTypes,
            selectedTagIds: initialSelectedTagIds,
            selectedNamedEntityIds: [],
            selectedDomains: [],
            domainFilterQuery: '',
            domainFilterOptions: [],
            domainFilterHasMore: false,
            domainFiltersLoadState: input.sharedSearchScope
                ? 'success'
                : 'pristine',
            domainFiltersLoadError: null,
            namedEntityFilterQuery: '',
            namedEntityFilterOptions: [],
            namedEntityFilterHasMore: false,
            namedEntityFilterCursor: undefined,
            loadMoreNamedEntityFiltersState: 'pristine',
            loadMoreNamedEntityFiltersError: null,
            tagFilterMode: initialTagFilterMode,
            sortBy: initialSortBy,
            selectedContentIds: [],
            lastClickedIndex: undefined,
            isSelectionViewActive: false,
            viewMode: initialViewMode,
            gridNavigationItems: [],
            notesContentViewStack: [],
            initialNotesSidebarSection: undefined,
            notesSourceContextByContentEntityId: {},
            isMultiSelectActionMenuOpen: false,
            isMultiSelectTagPickerOpen: false,
            isFiltersOpen: false,
            dashboardFilterSidebarMode:
                input.initialDashboardFilterSidebarState?.mode ?? 'locked',
            failedUrlInboxEntries: [],
            deletingFailedUrlInboxEntryIds: [],
            isFailedUrlInboxPopoverOpen: false,
            annotationHydrationState:
                shouldStartWithScopedContentEntitySetPending
                    ? 'idle'
                    : (initialScopedState?.annotationHydrationState ?? 'idle'),
            searchResultNotePresenceByContentEntityId: {},
            browsePendingTagNamesByContentEntityId: {},
            browseReferenceStateByContentEntityId: {},
            searchResultReferencesByContentEntityId:
                shouldStartWithScopedContentEntitySetPending
                    ? {}
                    : (initialScopedState?.searchResultReferencesByContentEntityId ??
                      {}),
            isShareModalOpen: false,
            isExternalAgentConnectionGateOpen: false,
            externalAgentConnectionGateProvider: null,
            isExternalAgentConnectionGateSubscriptionConnected: false,
            shareCreationState: 'pristine',
            shareUrl: undefined,
            shareCreationError: null,
            sharedLinks: [],
            sharedLinksLoadState: 'success',
            sharedLinksLoadError: null,
            deletingSharedResourceId: null,
            shareTitle: '',
            shareDescription: '',
            visitedSharedLinks: input.globalState.visitedSharedLinks ?? [],
            visitedSharedLinksLoadState: 'success',
            visitedSharedLinksLoadError: null,
            pendingVisitedSharedResourceId: null,
            deletingVisitedSharedResourceId: null,
            editingVisitedSharedResourceId: null,
            visitedLinkAliasDraft: '',
            savingVisitedSharedResourceId: null,
            claimTwitterAccountState: 'pristine',
            claimTwitterAccountError: null,
            ...SearchLogic.getSharedLockState(input),
            availableViews: input.globalLogic.plugins.views.state.views ?? [],
            selectedViewId: initialSelectedDashboardViewId,
            selectedContentScope:
                initialDashboardSourceFilter?.type === 'view'
                    ? 'views'
                    : input.defaultSearchContentScope === 'page' &&
                        initialSelectedDashboardViewId == null &&
                        (input.pageScopeContentEntityId?.trim().length ?? 0) > 0
                      ? 'page'
                      : (dashboardSearchState?.contentScope ?? 'library'),
            selectedViewScope:
                initialDashboardSourceFilter?.type === 'view'
                    ? getDashboardViewFilterScope(
                          initialDashboardSourceFilter.view,
                      )
                    : undefined,
            viewTimeRangeErrorMessage: null,
            selectedReferenceMode: 'chunk',
            selectSummaryState: 'pristine',
            selectSummaryError: null,
            copySelectedResultsState: 'pristine',
            copySelectedResultsError: null,
            composerConnectionState: 'pristine',
            composerConnectionError: null,
            failedUrlInboxLoadState: 'pristine',
            failedUrlInboxLoadError: null,
            urlImportAnnouncement: '',
            readMobileShareState: 'pristine',
            readMobileShareError: null,
            removeMobileShareState: 'pristine',
            removeMobileShareError: null,
            annotateResultState: 'pristine',
            annotateResultError: null,
            resultPreviewMode: 'original-content',
            containerWidth:
                typeof input.initialContainerWidth === 'number' &&
                Number.isFinite(input.initialContainerWidth) &&
                input.initialContainerWidth >= 0
                    ? input.initialContainerWidth
                    : 800,
            gridMaxColumnCount: parsePersistedGridColumnCount(
                dashboardSearchState?.gridMaxColumnCount,
            ),
            dragSelection: undefined,
        }
    }

    protected onInputsChange(previous: Readonly<SearchLogicProps>): void {
        if (this.shouldRefreshSearchInputs(previous, this.currentInputs)) {
            this.pendingScopeRefresh = true
        }
        this.refreshChangedSearchScope()
        this.reactToChangedInputs(previous)
    }

    private initialInputsApplied = false
    private lastAppliedSearchDefinition: string | null = null
    private lastAppliedSearchDefinitionSeedId: number | null = null
    private lastAppliedQuerySeed: SearchLogicProps['externalQuerySeed'] = null
    private lastFilterSidebarHoverOpenRequestKey: number | undefined
    private lastFilterSidebarToggleRequestKey: number | undefined
    private lastHideNotesKey: number | undefined
    private lastEmittedViewMode: {
        viewMode: SearchLogicState['viewMode']
        callback: SearchLogicProps['onViewModeChange']
    } | null = null
    private lastEmittedSearchDefinition: string | null = null
    private lastEmittedNotesViewState: {
        callback: SearchLogicProps['onNotesViewStateChange']
        key: string
    } | null = null
    private lastProcessedSharedImportKey: string | null = null
    private lastNotesViewContentEntity: unknown = undefined
    private hasPendingLoadMoreRequest = false
    private isPullRefreshLoadPending = false
    private lastObservedLoadMoreState: Pick<
        SearchLogicState,
        'canLoadMore' | 'loadMoreState'
    > | null = null

    /** Mount-time handling of the inputs that `reactToChangedInputs` follows. */
    private applyInitialInputs(): void {
        this.initialInputsApplied = true
        const inputs = this.currentInputs
        this.lastFilterSidebarHoverOpenRequestKey =
            inputs.externalFilterSidebarHoverOpenRequestKey
        this.lastFilterSidebarToggleRequestKey =
            inputs.externalFilterSidebarToggleRequestKey
        this.lastHideNotesKey = inputs.externalHideNotesKey
        this.registerCleanup(this.subscribe(() => this.notifyStateObservers()))
        this.registerCleanup(
            this.subscribe(this.loadNamedEntityFilterOptionsWhenVisible),
        )
        this.registerCleanup(
            this.plugins.filterFolding.subscribe(
                this.loadNamedEntityFilterOptionsWhenVisible,
            ),
        )
        // Initial session hydration does not replace an established account.
        let previousUserId = this.deps.globalLogic.state.user?.id ?? null
        let previousHasAuthSession =
            this.deps.globalLogic.state.hasAuthSession ?? null
        this.registerCleanup(
            this.deps.globalLogic.subscribe(() => {
                const nextUserId = this.deps.globalLogic.state.user?.id ?? null
                const nextHasAuthSession =
                    this.deps.globalLogic.state.hasAuthSession ?? null
                const userChanged =
                    (previousUserId !== null &&
                        nextUserId !== previousUserId) ||
                    (previousHasAuthSession === true &&
                        nextHasAuthSession === false) ||
                    (previousHasAuthSession === false &&
                        (nextHasAuthSession === true ||
                            (previousUserId === null && nextUserId !== null)))
                previousUserId = nextUserId
                previousHasAuthSession = nextHasAuthSession
                if (userChanged) {
                    this.summaryRequest.cancel()
                    if (this.state.selectSummaryState === 'running') {
                        this.setState({
                            selectSummaryState: 'pristine',
                            selectSummaryError: null,
                        })
                    }
                }
                // The notes view title comes from the cached entity, so a cache
                // write that replaces that entity notifies the observers again.
                const contentEntityId = this.state.notesContentViewId
                if (
                    contentEntityId != null &&
                    this.deps.globalLogic.state.contentEntities[
                        contentEntityId
                    ] !== this.lastNotesViewContentEntity
                ) {
                    this.notifyStateObservers()
                }
            }),
        )
        this.syncAvailableViews(inputs.availableViews ?? [])
        this.patchScopedContentEntitySetIfNeeded()
        if (inputs.initialQuery !== undefined) {
            this.setQuery(inputs.initialQuery)
        }
        this.applyInitialSearchDefinition()
        this.applyExternalSearchDefinitionSeed()
        this.notifyStateObservers()
        this.applyExternalQuerySeed()
        void this.consumeMobileSharedUrls()
        const handleMobileShare = () => {
            void this.consumeMobileSharedUrls()
        }
        window.addEventListener(MOBILE_SHARE_EVENT_NAME, handleMobileShare)
        this.registerCleanup(() =>
            window.removeEventListener(
                MOBILE_SHARE_EVENT_NAME,
                handleMobileShare,
            ),
        )
    }

    private warmUpSearchInFlight = false

    private triggerDashboardSearchWarmUp = async (): Promise<void> => {
        const signal = this.signal
        if (
            signal.aborted ||
            this.warmUpSearchInFlight ||
            this.currentInputs.displayContext !== 'dashboard'
        ) {
            return
        }
        if (typeof this.deps.bgModules.search.warmUpSearch !== 'function') {
            return
        }
        this.warmUpSearchInFlight = true
        try {
            await this.deps.bgModules.search.warmUpSearch()
            if (signal.aborted) {
                return
            }
        } catch (error) {
            if (signal.aborted) {
                return
            }
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'search-dashboard-warm-up-failed',
                    errorClass: 'yellow',
                },
            })
        } finally {
            this.warmUpSearchInFlight = false
        }
    }

    private reactToChangedInputs(previous: Readonly<SearchLogicProps>): void {
        // Changes before initialization are covered by `applyInitialInputs`.
        if (!this.initialInputsApplied) {
            return
        }
        const inputs = this.currentInputs
        if (
            previous.controlledFilterSidebarState != null &&
            previous.controlledFilterSidebarState.isOpen !==
                inputs.controlledFilterSidebarState?.isOpen
        ) {
            this.holdContainerWidthForSidebarTransition()
            if (inputs.controlledFilterSidebarState?.isOpen === true) {
                this.releaseDeferredFilterSidebarData()
            }
        }
        if (previous.availableViews !== inputs.availableViews) {
            this.syncAvailableViews(inputs.availableViews ?? [])
        }
        if (
            previous.contentEntitySet?.key !== inputs.contentEntitySet?.key ||
            previous.contentEntitySet?.updateMode !==
                inputs.contentEntitySet?.updateMode ||
            previous.contentEntitySet?.ids.join('\0') !==
                inputs.contentEntitySet?.ids.join('\0') ||
            previous.contentEntitySetLoadState !==
                inputs.contentEntitySetLoadState ||
            previous.contentEntitySetEntityReadinessKey !==
                inputs.contentEntitySetEntityReadinessKey
        ) {
            this.patchScopedContentEntitySetIfNeeded()
        }
        this.applyFilterSidebarRequests()
        if (previous.initialQuery !== inputs.initialQuery) {
            if (inputs.initialQuery !== undefined) {
                this.setQuery(inputs.initialQuery)
            }
        }
        if (
            previous.initialSearchDefinition !== inputs.initialSearchDefinition
        ) {
            this.applyInitialSearchDefinition()
        }
        this.applyExternalSearchDefinitionSeed()
        this.handlePageContentScopeChange(previous)
        this.notifyStateObservers()
        this.applyExternalQuerySeed()
        this.applyHideNotesRequest()
    }

    private handlePageContentScopeChange(
        previous: Readonly<SearchLogicProps>,
    ): void {
        const previousPageId =
            previous.pageScopeContentEntityId?.trim() || undefined
        const nextPageId =
            this.currentInputs.pageScopeContentEntityId?.trim() || undefined
        const previousDefaultScope = previous.defaultSearchContentScope
        const nextDefaultScope = this.currentInputs.defaultSearchContentScope

        if (
            previousPageId === nextPageId &&
            previousDefaultScope === nextDefaultScope
        ) {
            return
        }

        if (this.state.selectedContentScope === 'page') {
            if (nextPageId == null) {
                this.setState({
                    selectedContentScope: this.lastNonPageContentScope,
                })
                void this.loadContent()
            } else if (nextPageId !== previousPageId) {
                void this.loadContent()
            }
            return
        }

        if (
            nextDefaultScope === 'page' &&
            !this.hasUserChangedContentScope &&
            this.state.selectedViewId == null &&
            nextPageId != null
        ) {
            this.setState({
                selectedContentScope: 'page',
            })
            void this.loadContent()
        }
    }

    private patchScopedContentEntitySetIfNeeded(): void {
        if (this.currentInputs.contentEntitySet?.updateMode !== 'patch') {
            return
        }
        void this.patchScopedContentEntitySetFromCache().catch(() => undefined)
    }

    private isDashboardFilterSidebarLocked(): boolean {
        const inputs = this.currentInputs
        if (inputs.displayContext !== 'dashboard') {
            return false
        }
        const dashboardViewType = inputs.dashboardViewType ?? 'desktop'
        const isSingleColumnDashboard =
            dashboardViewType === 'mobilePhone' ||
            (dashboardViewType === 'mobileTablet' &&
                inputs.dashboardOrientation === 'portrait')
        const availableWidth =
            inputs.dashboardViewportWidth == null
                ? this.state.containerWidth
                : Math.min(
                      inputs.dashboardViewportWidth,
                      this.state.containerWidth,
                  )
        if (
            isSingleColumnDashboard ||
            availableWidth < DASHBOARD_FULLSCREEN_FILTER_MAX_WIDTH_PX
        ) {
            return false
        }
        return this.state.dashboardFilterSidebarMode === 'locked'
    }

    private applyFilterSidebarRequests(): void {
        const inputs = this.currentInputs
        const hoverOpenRequestKey =
            inputs.externalFilterSidebarHoverOpenRequestKey
        if (
            hoverOpenRequestKey != null &&
            this.lastFilterSidebarHoverOpenRequestKey !== hoverOpenRequestKey
        ) {
            this.lastFilterSidebarHoverOpenRequestKey = hoverOpenRequestKey
            if (
                inputs.controlledFilterSidebarState == null &&
                !this.isDashboardFilterSidebarLocked()
            ) {
                this.openFilters()
            }
        }
        const toggleRequestKey = inputs.externalFilterSidebarToggleRequestKey
        if (
            toggleRequestKey != null &&
            this.lastFilterSidebarToggleRequestKey !== toggleRequestKey
        ) {
            this.lastFilterSidebarToggleRequestKey = toggleRequestKey
            if (
                inputs.controlledFilterSidebarState == null &&
                this.isDashboardFilterSidebarLocked()
            ) {
                this.toggleFilters()
            }
        }
    }

    private applyInitialSearchDefinition(): void {
        const definition = this.currentInputs.initialSearchDefinition
        if (definition == null) {
            return
        }
        const serializedDefinition = JSON.stringify(definition)
        if (this.lastAppliedSearchDefinition === serializedDefinition) {
            return
        }
        this.lastAppliedSearchDefinition = serializedDefinition
        void this.setSearchDefinition(definition)
    }

    private applyExternalSearchDefinitionSeed(): void {
        const seed = this.currentInputs.externalSearchDefinitionSeed
        if (
            seed == null ||
            this.lastAppliedSearchDefinitionSeedId === seed.id
        ) {
            return
        }
        this.lastAppliedSearchDefinitionSeedId = seed.id
        void this.setSearchDefinition(seed.definition)
    }

    private applyExternalQuerySeed(): void {
        const seed = this.currentInputs.externalQuerySeed
        if (seed == null || this.lastAppliedQuerySeed === seed) {
            return
        }
        this.lastAppliedQuerySeed = seed
        this.setQuery(seed.query)
    }

    private applyHideNotesRequest(): void {
        const hideNotesKey = this.currentInputs.externalHideNotesKey
        if (hideNotesKey == null) {
            return
        }
        if (this.lastHideNotesKey == null) {
            this.lastHideNotesKey = hideNotesKey
            return
        }
        if (this.lastHideNotesKey !== hideNotesKey) {
            this.lastHideNotesKey = hideNotesKey
            this.hideNotes()
        }
    }

    /**
     * Tells the parent about state it follows: the view mode, the shareable
     * search definition and the inline notes view. Runs after each state
     * change and when the callbacks or the entities change.
     */
    private notifyStateObservers(): void {
        const inputs = this.currentInputs
        const state = this.state
        if (
            this.lastObservedLoadMoreState?.canLoadMore !== state.canLoadMore ||
            this.lastObservedLoadMoreState.loadMoreState !== state.loadMoreState
        ) {
            this.lastObservedLoadMoreState = {
                canLoadMore: state.canLoadMore,
                loadMoreState: state.loadMoreState,
            }
            if (state.loadMoreState !== 'running') {
                this.hasPendingLoadMoreRequest = false
            }
        }
        if (
            this.lastEmittedViewMode?.viewMode !== state.viewMode ||
            this.lastEmittedViewMode.callback !== inputs.onViewModeChange
        ) {
            this.lastEmittedViewMode = {
                viewMode: state.viewMode,
                callback: inputs.onViewModeChange,
            }
            inputs.onViewModeChange?.(state.viewMode)
        }
        if (inputs.onSearchDefinitionChange != null) {
            const definition = getSearchCurrentSharedDefinition(state)
            const serializedDefinition = JSON.stringify(definition)
            if (this.lastEmittedSearchDefinition !== serializedDefinition) {
                this.lastEmittedSearchDefinition = serializedDefinition
                inputs.onSearchDefinitionChange(definition)
            }
        }
        const onNotesViewStateChange = inputs.onNotesViewStateChange
        if (onNotesViewStateChange != null) {
            const contentEntityId = state.notesContentViewId
            const contentEntity =
                contentEntityId != null
                    ? this.deps.globalLogic.state.contentEntities[
                          contentEntityId
                      ]
                    : undefined
            this.lastNotesViewContentEntity = contentEntity
            const notesViewState: SearchNotesViewState | null =
                contentEntityId == null
                    ? null
                    : {
                          contentEntityId,
                          title:
                              contentEntity != null
                                  ? getSearchEntityTitle(contentEntity)
                                  : undefined,
                          canNavigateBack:
                              state.notesContentViewStack.length > 1,
                      }
            const key = JSON.stringify(notesViewState)
            if (
                this.lastEmittedNotesViewState?.callback !==
                    onNotesViewStateChange ||
                this.lastEmittedNotesViewState.key !== key
            ) {
                this.lastEmittedNotesViewState = {
                    callback: onNotesViewStateChange,
                    key,
                }
                onNotesViewStateChange(notesViewState)
            }
        }
    }

    /** Imports what the mobile share sheet left in the URL, window or storage. */
    consumeMobileSharedUrls = async (): Promise<void> => {
        const query = new URLSearchParams(window.location.search)
        const shareNonce = query.get('mobile_share_nonce')?.trim() ?? ''
        const sharedItems = query
            .getAll('dataUrl')
            .map((value) => normalizeMobileSharedItem(value))
            .filter((item): item is MobileSharedPayloadItem => item != null)
        let persistedShareUrl: string | undefined
        let persistedShareNonce: string | undefined
        const pushSharedItem = (item: MobileSharedPayloadItem) => {
            if (
                !sharedItems.some(
                    (existingItem) =>
                        existingItem.kind === item.kind &&
                        ('id' in item
                            ? 'id' in existingItem &&
                              existingItem.id === item.id
                            : 'value' in existingItem &&
                              existingItem.placeholderId ===
                                  item.placeholderId &&
                              existingItem.recipientUserId ===
                                  item.recipientUserId &&
                              existingItem.value === item.value),
                )
            ) {
                sharedItems.push(item)
            }
        }
        const globalPayload = (window as unknown as Record<string, unknown>)[
            MOBILE_SHARE_WINDOW_KEY
        ]
        getMobileSharedItemsFromPayload(globalPayload).forEach(pushSharedItem)
        const rawPayload = await this.getPendingMobileSharePayload()
        if (this.signal.aborted) return
        if (rawPayload) {
            const parsed = parsePersistedMobileSharePayload(rawPayload)
            if (typeof parsed === 'string') {
                persistedShareUrl = parsed.trim()
            } else if (parsed != null && typeof parsed === 'object') {
                const parsedPayload = parsed as {
                    items?: unknown
                    url?: unknown
                    nonce?: unknown
                }
                persistedShareUrl =
                    typeof parsedPayload.url === 'string'
                        ? parsedPayload.url.trim()
                        : undefined
                persistedShareNonce =
                    typeof parsedPayload.nonce === 'string'
                        ? parsedPayload.nonce.trim()
                        : undefined
            }
            getMobileSharedItemsFromPayload(parsed).forEach(pushSharedItem)
            if (persistedShareUrl && isHttpUrl(persistedShareUrl)) {
                pushSharedItem({
                    kind: 'url',
                    value: persistedShareUrl,
                })
            }
        }
        if (sharedItems.length === 0) {
            return
        }
        const importKey = `${shareNonce || persistedShareNonce || ''}::${sharedItems
            .map((item) =>
                'id' in item
                    ? `${item.kind}:${item.id}`
                    : [
                          item.kind,
                          item.placeholderId ?? '',
                          item.recipientUserId ?? '',
                          'fileName' in item ? (item.fileName ?? '') : '',
                          item.value.slice(0, 64),
                          item.value.length,
                      ].join(':'),
            )
            .join('|')}`
        if (this.lastProcessedSharedImportKey === importKey) {
            return
        }
        this.lastProcessedSharedImportKey = importKey
        let recipientBeforeProfileLoad: string | undefined
        const { user, hasAuthSession } = this.deps.globalLogic.state
        if (
            user == null &&
            hasAuthSession !== false &&
            sharedItems.some(
                (item) => 'recipientUserId' in item && item.recipientUserId,
            )
        ) {
            try {
                recipientBeforeProfileLoad = (
                    await this.deps.bgModules.auth.getCurrentAuthUser()
                )?.uid
            } catch (error) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'search:check-mobile-share-recipient',
                        errorClass: 'yellow',
                    },
                })
            }
            if (this.signal.aborted) return
        }
        const inputs = this.currentInputs
        void dispatchMobileSharedImports({
            items: sharedItems,
            importSharedUrl: (url, expectedUserId) =>
                this.importSharedUrl(url, [], expectedUserId),
            importSharedImages: inputs.onImportSharedImages,
            importSharedImagePlaceholder: (item) => {
                inputs.events.emitDetached({
                    type: 'dashboardMobileImageFetchStarted',
                    tempId: item.id,
                    fileName: item.fileName,
                    createdAt: Date.now(),
                })
            },
            finishSharedImagePlaceholder: (id) => {
                inputs.events.emitDetached({
                    type: 'dashboardMobileImageFetchFinished',
                    tempId: id,
                })
            },
            getCurrentUserId: () => {
                const { user, hasAuthSession } = this.deps.globalLogic.state
                if (this.signal.aborted || hasAuthSession === false) {
                    return undefined
                }
                return user?.id ?? recipientBeforeProfileLoad
            },
            onSharedImageCancelled: () => {
                if (this.signal.aborted) return
                inputs.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'yellow',
                    message:
                        'Your account or server changed. Share the image again.',
                })
            },
        }).catch((error) => {
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'search:import-mobile-share',
                    errorClass: 'yellow',
                },
            })
            if (this.signal.aborted) return
            inputs.events.emitDetached({
                type: 'showError',
                errorCategory: 'yellow',
                message: normalizeErrorMessage(
                    error,
                    'Could not import the share.',
                ),
            })
        })
        query.delete('dataUrl')
        query.delete('mobile_share_nonce')
        Reflect.deleteProperty(
            window as unknown as Record<string, unknown>,
            MOBILE_SHARE_WINDOW_KEY,
        )
        if (rawPayload !== undefined) {
            await this.removePendingMobileSharePayload()
        }
        const nextSearch = query.toString()
        const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`
        window.history.replaceState(window.history.state, '', nextUrl)
    }

    /**
     * Loads the next page when the load-more sentinel is near the visible area
     * and no load is running. The results view measures the sentinel.
     */
    tryTriggerLoadMore = (isNearLoadMoreThreshold: boolean): void => {
        if (!isNearLoadMoreThreshold) {
            this.hasPendingLoadMoreRequest = false
            return
        }
        if (
            this.hasPendingLoadMoreRequest ||
            this.state.loadState === 'running' ||
            this.state.loadMoreState === 'running' ||
            !this.state.canLoadMore
        ) {
            return
        }
        this.hasPendingLoadMoreRequest = true
        void this.loadMore()
    }

    clearPendingLoadMoreRequest = (): void => {
        this.hasPendingLoadMoreRequest = false
    }

    /** Reloads the results after the mobile pull-to-refresh gesture. */
    refreshContentFromPullGesture = (): void => {
        if (
            this.state.loadState === 'running' ||
            this.isPullRefreshLoadPending
        ) {
            return
        }
        this.isPullRefreshLoadPending = true
        void this.loadContent({
            reuseSearchSession: false,
            performance: 'refresh',
        })
            .catch(() => undefined)
            .finally(() => {
                this.isPullRefreshLoadPending = false
            })
    }

    private refreshChangedSearchScope(): void {
        if (!this.inputsReady || !this.pendingScopeRefresh) {
            return
        }
        this.pendingScopeRefresh = false
        this.syncStateToCurrentSharedScope()
        const pendingDashboardViewId = this.getPendingDashboardViewDeepLinkId()
        if (pendingDashboardViewId != null) {
            this.setState({ loadState: 'running' })
            const signal = this.signal
            void (async () => {
                await this.resolveInitialDashboardView(pendingDashboardViewId)
                if (signal.aborted) {
                    return
                }
                await this.loadContent({ performance: 'page-load' })
            })()
        } else {
            void this.loadContent({ performance: 'page-load' })
        }
        if (this.initialSearchSettled) {
            this.runPostSearchSecondaryLoads({
                includeDashboardViews: pendingDashboardViewId == null,
                forceDomainsReload: true,
            })
        } else {
            this.schedulePostInitialSearchLoads({
                includeDashboardViews: pendingDashboardViewId == null,
            })
        }
    }

    private schedulePostInitialSearchLoads(options: {
        includeDashboardViews: boolean
    }): void {
        if (this.initialSearchSettled) {
            this.runPostSearchSecondaryLoads(options)
            return
        }
        this.pendingPostInitialSearchLoads = {
            includeDashboardViews:
                (this.pendingPostInitialSearchLoads?.includeDashboardViews ??
                    false) ||
                options.includeDashboardViews,
        }
    }

    private runPostSearchSecondaryLoads(options: {
        includeDashboardViews: boolean
        forceDomainsReload?: boolean
    }): void {
        if (this.signal.aborted) {
            return
        }
        this.requestNamedEntityFilterOptions()
        if (options.forceDomainsReload || !this.hasStartedDomainFilterLoad) {
            void this.loadWebDomainFilterOptions('')
        }
        if (this.shouldLoadFailedUrlInboxEntries()) {
            void this.loadFailedUrlInboxEntries()
        }
        if (options.includeDashboardViews) {
            void this.loadDashboardViews({ searchMode: 'none' })
        }
    }

    /**
     * Releases secondary dashboard requests (boot bundle, views, domains,
     * named entities, failed-links inbox) once the initial search stream's
     * `complete` event or failure has settled. Safe to call multiple times.
     */
    private markInitialSearchSettled(): void {
        if (this.initialSearchSettled) {
            return
        }
        this.initialSearchSettled = true
        this.deps.globalLogic.releaseDeferredBootBundle?.()
        if (!this.pendingPostInitialSearchLoads || this.signal.aborted) {
            return
        }
        const pending = this.pendingPostInitialSearchLoads
        this.pendingPostInitialSearchLoads = null
        this.runPostSearchSecondaryLoads(pending)
    }

    /**
     * Loads filter sidebar data immediately when the user opens filters or
     * interacts with a filter section before the initial search settles.
     */
    private releaseDeferredFilterSidebarData(): void {
        this.userRequestedFilterDataEarly = true
        this.deps.globalLogic.releaseDeferredBootBundle?.()
        if (
            !this.hasStartedDomainFilterLoad &&
            !this.currentInputs.sharedSearchScope
        ) {
            void this.loadWebDomainFilterOptions('')
        }
        if (!this.hasLoadedNamedEntityFilterOptions) {
            this.requestNamedEntityFilterOptions()
        } else {
            this.loadNamedEntityFilterOptionsWhenVisible()
        }
        if (this.currentInputs.displayContext === 'dashboard') {
            void this.loadDashboardViews({ searchMode: 'none' })
        }
    }

    private shouldRefreshSearchInputs(
        oldDeps: Readonly<SearchLogicProps>,
        newDeps: Readonly<SearchLogicProps>,
    ): boolean {
        const scopedContentEntitySetChanged =
            oldDeps.contentEntitySet?.key !== newDeps.contentEntitySet?.key ||
            oldDeps.contentEntitySet?.ids.join(':') !==
                newDeps.contentEntitySet?.ids.join(':') ||
            oldDeps.contentEntitySetLoadState !==
                newDeps.contentEntitySetLoadState ||
            oldDeps.contentEntitySetEntityReadinessKey !==
                newDeps.contentEntitySetEntityReadinessKey

        return (
            oldDeps.sharedSearchScope?.sharedResourceId !==
                newDeps.sharedSearchScope?.sharedResourceId ||
            oldDeps.sharedSearchToken !== newDeps.sharedSearchToken ||
            oldDeps.initialSelectedDashboardViewId !==
                newDeps.initialSelectedDashboardViewId ||
            (scopedContentEntitySetChanged &&
                newDeps.contentEntitySet?.updateMode !== 'patch')
        )
    }

    syncAvailableViews = (availableViews: ViewListItem[]) => {
        if (this.state.availableViews === availableViews) {
            return
        }

        const hadEmptyViewsScope =
            this.initialSearchSettled &&
            this.currentInputs.displayContext === 'dashboard' &&
            this.state.selectedContentScope === 'views' &&
            this.hasExplicitEmptyDashboardSourceFilter()
        this.setState({ availableViews })
        this.applyUnresolvedDashboardViewDeepLink(availableViews)

        if (
            hadEmptyViewsScope &&
            this.state.selectedViewId == null &&
            !this.hasExplicitEmptyDashboardSourceFilter()
        ) {
            void this.loadContent({ performance: 'filter-change' }).catch(
                (error: unknown) => {
                    if (this.signal.aborted) {
                        return
                    }
                    this.deps.bgModules.errorHandling.events.emitDetached({
                        type: 'captureError',
                        error,
                        options: {
                            context: 'search-load-available-views-failed',
                            errorClass: 'yellow',
                        },
                    })
                },
            )
        }
    }

    /**
     * The deep link was resolved before the user's views were loaded, so the
     * first results are the library's. Selects the view and searches again.
     */
    private applyUnresolvedDashboardViewDeepLink(views: ViewListItem[]): void {
        const viewId = this.unresolvedDashboardViewDeepLinkId
        if (viewId == null) {
            return
        }
        const view = views.find((item) => item.id === viewId)
        if (view == null) {
            return
        }
        this.unresolvedDashboardViewDeepLinkId = undefined
        void this.selectDashboardView(view.id, { view })
    }

    private syncStateToCurrentSharedScope() {
        const sharedState = SearchLogic.getInitialSharedSearchState({
            ...this.deps,
            ...this.currentInputs,
        })
        this.resetSelectionState({ persist: false })

        if (!sharedState) {
            return
        }

        this.setState({
            query: sharedState.query,
            draftQuery: sharedState.query,
            searchMode: 'lexical',
            searchDepthMode: 'thorough',
            selectedIndex: undefined,
            isVectorSearchRequired: false,
            relevanceThreshold: DEFAULT_SEARCH_RELEVANCE_THRESHOLD,
            startDate: sharedState.startDate,
            endDate: sharedState.endDate,
            relativeTimeRange: 'all-time',
            contentTypes: sharedState.contentTypes,
            excludedContentTypes: [],
            selectedTagIds: sharedState.selectedTagIds,
            tagFilterMode: sharedState.tagFilterMode,
            sortBy: sharedState.sortBy,
            canLoadMore: false,
            ...SearchLogic.getSharedLockState({
                ...this.deps,
                ...this.currentInputs,
            }),
        })
    }

    private loadFailedUrlInboxEntries = async (): Promise<void> => {
        const signal = this.signal
        const loadPromise = this.pendingFailedUrlInboxLoad.then(async () => {
            if (signal.aborted) {
                return
            }
            const load = this.fetchFailedUrlInboxEntries(signal)
            // The task records the failure in state, where the toolbar shows it.
            await this.executeTask('failedUrlInboxLoad', () => load)
            await load.catch((error: unknown) => {
                if (signal.aborted) {
                    return
                }
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'search-failed-url-inbox-load-failed',
                        errorClass: 'yellow',
                    },
                })
            })
        })
        this.pendingFailedUrlInboxLoad = loadPromise
        await loadPromise
    }

    private async fetchFailedUrlInboxEntries(
        signal: AbortSignal,
    ): Promise<void> {
        const failedUrlInboxEntries =
            await this.deps.bgModules.pageInteractions.listFailedUrlInboxEntries()
        if (signal.aborted) {
            return
        }

        const legacyShareKeyEntries = failedUrlInboxEntries.filter(
            (entry) =>
                entry.url === 'memexShareKey' ||
                entry.normalized_url === 'mobileappsharekey',
        )
        if (legacyShareKeyEntries.length > 0) {
            await Promise.allSettled(
                legacyShareKeyEntries.map((entry) =>
                    this.deps.bgModules.pageInteractions.deleteFailedUrlInboxEntry(
                        { id: entry.id },
                    ),
                ),
            )
            if (signal.aborted) {
                return
            }
        }

        this.setState({
            failedUrlInboxEntries: failedUrlInboxEntries.filter(
                (entry) =>
                    entry.url !== 'memexShareKey' &&
                    entry.normalized_url !== 'mobileappsharekey',
            ),
        })
    }

    private getSelectedNamedEntityFilterOptions(): NamedEntityFilterOption[] {
        if (this.state.selectedNamedEntityIds.length === 0) {
            return []
        }

        const selectedIds = new Set(this.state.selectedNamedEntityIds)
        return this.state.namedEntityFilterOptions.filter((option) =>
            selectedIds.has(option.id),
        )
    }

    private mergeSelectedNamedEntityFilterOptions(
        options: NamedEntityFilterOption[],
    ): NamedEntityFilterOption[] {
        const optionMap = new Map(
            options.map((option) => [option.id, option] as const),
        )
        for (const selectedOption of this.getSelectedNamedEntityFilterOptions()) {
            if (!optionMap.has(selectedOption.id)) {
                optionMap.set(selectedOption.id, selectedOption)
            }
        }
        return [...optionMap.values()]
    }

    /**
     * Marks the named entity options stale and loads them only if their
     * filter section is visible; otherwise they load when it opens.
     */
    private requestNamedEntityFilterOptions(): void {
        this.namedEntityFilterOptionsStale = true
        this.loadNamedEntityFilterOptionsWhenVisible()
    }

    private loadNamedEntityFilterOptionsWhenVisible = (): void => {
        const { collapsedGroups, collapsedSections } =
            this.plugins.filterFolding.state
        const isFiltersOpen =
            this.currentInputs.controlledFilterSidebarState?.isOpen ??
            this.state.isFiltersOpen
        if (
            !this.namedEntityFilterOptionsStale ||
            (!this.initialSearchSettled &&
                !this.userRequestedFilterDataEarly) ||
            !isFiltersOpen ||
            collapsedGroups.filters ||
            collapsedSections.namedEntities
        ) {
            return
        }
        this.namedEntityFilterOptionsStale = false
        void this.loadNamedEntityFilterOptions({ query: '' })
    }

    private loadNamedEntityFilterOptions = async (params: {
        query: string
        cursor?: NamedEntityFilterCursor
        append?: boolean
    }): Promise<void> => {
        const signal = this.signal
        if (signal.aborted || this.currentInputs.sharedSearchScope) {
            return
        }
        const getNamedEntityFilterOptions =
            this.deps.bgModules.search.getNamedEntityFilterOptions
        if (typeof getNamedEntityFilterOptions !== 'function') {
            return
        }

        const requestId = ++this.latestNamedEntityFilterSearchRequestId
        let page: NamedEntityFilterOptionsPage
        try {
            page = await getNamedEntityFilterOptions({
                query: params.query,
                limit: 50,
                cursor: params.cursor,
            })
        } catch (error) {
            if (signal.aborted) {
                return
            }
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'search-named-entity-filter-options-load-failed',
                    errorClass: 'yellow',
                },
            })
            if (requestId !== this.latestNamedEntityFilterSearchRequestId) {
                return
            }
            if (params.append) {
                throw error
            }
            this.currentInputs.events.emitDetached({
                type: 'showError',
                errorCategory: 'yellow',
                message: 'Could not load named entities',
            })
            return
        }
        if (
            signal.aborted ||
            requestId !== this.latestNamedEntityFilterSearchRequestId
        ) {
            return
        }
        this.hasLoadedNamedEntityFilterOptions = true

        const nextOptions = params.append
            ? this.mergeNamedEntityFilterOptions([
                  ...this.state.namedEntityFilterOptions,
                  ...page.options,
              ])
            : this.mergeSelectedNamedEntityFilterOptions(page.options)

        this.setState({
            namedEntityFilterOptions: nextOptions,
            namedEntityFilterHasMore: page.hasMore,
            namedEntityFilterCursor: page.nextCursor,
        })
    }

    private mergeNamedEntityFilterOptions(
        options: NamedEntityFilterOption[],
    ): NamedEntityFilterOption[] {
        return [
            ...new Map(options.map((option) => [option.id, option])).values(),
        ]
    }

    private scheduleNamedEntityFilterSearch(query: string): void {
        if (this.pendingNamedEntityFilterSearchTimeout != null) {
            clearTimeout(this.pendingNamedEntityFilterSearchTimeout)
        }

        this.pendingNamedEntityFilterSearchTimeout = setTimeout(() => {
            this.pendingNamedEntityFilterSearchTimeout = null
            void this.loadNamedEntityFilterOptions({ query })
        }, NAMED_ENTITY_FILTER_SEARCH_DEBOUNCE_MS)
    }

    private loadWebDomainFilterOptions = async (
        query: string,
        append = false,
    ): Promise<void> => {
        const signal = this.signal
        if (signal.aborted || this.currentInputs.sharedSearchScope) {
            return
        }
        this.hasStartedDomainFilterLoad = true
        const requestId = ++this.latestWebDomainFilterSearchRequestId
        const offset = append ? this.state.domainFilterOptions.length : 0
        const pageSize = 50
        this.setState({
            domainFiltersLoadState: 'running',
            domainFiltersLoadError: null,
        })
        let options: string[]
        try {
            options =
                await this.deps.bgModules.search.getWebDomainFilterOptions({
                    query,
                    limit: pageSize + 1,
                    offset,
                })
        } catch (error) {
            if (signal.aborted) {
                return
            }
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'search-domain-filter-options-load-failed',
                    errorClass: 'yellow',
                },
            })
            if (requestId === this.latestWebDomainFilterSearchRequestId) {
                this.setState({
                    domainFiltersLoadState: 'error',
                    domainFiltersLoadError: 'Could not load domains',
                })
                this.currentInputs.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'red',
                    message: 'Could not load domains',
                })
            }
            return
        }
        if (
            signal.aborted ||
            requestId !== this.latestWebDomainFilterSearchRequestId
        ) {
            return
        }
        this.setState({
            domainFilterOptions: append
                ? [
                      ...this.state.domainFilterOptions,
                      ...options.slice(0, pageSize),
                  ]
                : options.slice(0, pageSize),
            domainFilterHasMore: options.length > pageSize,
            domainFiltersLoadState: 'success',
        })
    }

    loadMoreDomainFilters = async (): Promise<void> => {
        if (
            !this.state.domainFilterHasMore ||
            this.state.domainFiltersLoadState === 'running' ||
            this.state.domainFiltersLoadState === 'pristine'
        ) {
            return
        }
        await this.loadWebDomainFilterOptions(
            this.state.domainFilterQuery.trim(),
            true,
        )
    }

    setDomainFilterQuery = (query: string) => {
        this.hasStartedDomainFilterLoad = true
        this.latestWebDomainFilterSearchRequestId += 1
        const normalizedQuery = query.trim().toLowerCase()
        this.setState({
            domainFilterQuery: query,
            domainFilterHasMore: false,
            domainFiltersLoadState: 'running',
            domainFiltersLoadError: null,
            domainFilterOptions: this.state.domainFilterOptions.filter(
                (domain) => domain.includes(normalizedQuery),
            ),
        })
        if (this.pendingWebDomainFilterSearchTimeout != null) {
            clearTimeout(this.pendingWebDomainFilterSearchTimeout)
        }
        this.pendingWebDomainFilterSearchTimeout = setTimeout(() => {
            this.pendingWebDomainFilterSearchTimeout = null
            void this.loadWebDomainFilterOptions(query.trim())
        }, 200)
    }

    toggleDomainFilter = async (domain: string) => {
        await this.applySearchFilterUpdates({
            selectedDomains: this.state.selectedDomains.includes(domain)
                ? this.state.selectedDomains.filter(
                      (selected) => selected !== domain,
                  )
                : [...this.state.selectedDomains, domain],
        })
    }

    private shouldLoadFailedUrlInboxEntries(): boolean {
        return (
            this.currentInputs.displayContext === 'dashboard' &&
            this.currentInputs.hideSearchChrome !== true
        )
    }

    private getPendingDashboardViewDeepLinkId(): string | undefined {
        if (
            this.currentInputs.displayContext !== 'dashboard' ||
            this.currentInputs.isDirectViewRoute === true
        ) {
            return undefined
        }
        return this.currentInputs.initialSelectedDashboardViewId
    }

    private resolveInitialDashboardView = async (
        viewId: string,
    ): Promise<void> => {
        const signal = this.signal
        const viewsPlugin = this.deps.globalLogic.plugins?.views
        let views = viewsPlugin?.state.views ?? this.state.availableViews ?? []
        let matchedView = views.find((item) => item.id === viewId)

        if (
            matchedView == null &&
            typeof viewsPlugin?.loadViewsIntoCache === 'function'
        ) {
            const wasAlreadyLoaded = viewsPlugin.state.loadState === 'success'
            try {
                const output = await viewsPlugin.loadViewsIntoCache({
                    force: wasAlreadyLoaded,
                })
                if (signal.aborted) {
                    return
                }
                views = output.views
                matchedView = views.find((item) => item.id === viewId)
            } catch {
                if (signal.aborted) {
                    return
                }
                views = viewsPlugin.state.views ?? views
                matchedView = views.find((item) => item.id === viewId)
            }
        }

        if (signal.aborted) {
            return
        }

        this.setState({ availableViews: views })

        if (matchedView != null) {
            this.unresolvedDashboardViewDeepLinkId = undefined
            await this.selectDashboardView(matchedView.id, {
                view: matchedView,
                searchMode: 'none',
            })
            return
        }

        this.unresolvedDashboardViewDeepLinkId = viewId

        if (this.state.selectedViewId === viewId) {
            this.setState({
                selectedViewId: undefined,
                selectedViewScope: undefined,
                selectedContentScope: 'library',
                viewTimeRangeErrorMessage: null,
            })
        }
    }

    private loadDashboardViews = async (
        options: { searchMode?: SearchFilterSearchMode } = {},
    ): Promise<void> => {
        const signal = this.signal
        if (this.currentInputs.displayContext !== 'dashboard') {
            return
        }
        const dashboardSearchState = SearchLogic.getInitialDashboardSearchState(
            { ...this.deps, ...this.currentInputs },
        )
        const initialSelectedDashboardViewId =
            SearchLogic.getInitialSelectedDashboardViewId({
                ...this.deps,
                ...this.currentInputs,
            })

        this.syncAvailableViews(this.deps.globalLogic.plugins.views.state.views)

        if (
            initialSelectedDashboardViewId &&
            (this.state.selectedViewId !== initialSelectedDashboardViewId ||
                this.state.selectedViewScope == null)
        ) {
            await this.selectDashboardView(initialSelectedDashboardViewId, {
                searchMode: options.searchMode,
            })
            if (signal.aborted) {
                return
            }
            if (dashboardSearchState?.selectedViewId != null) {
                await this.applyDashboardSearchCacheOverrides(
                    dashboardSearchState,
                    {
                        searchMode: options.searchMode,
                    },
                )
            }
        }
    }

    private async applyDashboardSearchCacheOverrides(
        dashboardSearchState: DashboardSearchStateCache,
        options: { searchMode?: SearchFilterSearchMode } = {},
    ): Promise<void> {
        const query = dashboardSearchState.query
        const isVectorSearchRequired =
            dashboardSearchState.searchMode === 'hybrid' && query.trim() !== ''

        this.setState({
            searchMode: dashboardSearchState.searchMode,
            searchDepthMode: 'thorough',
        })
        await this.applySearchFilterUpdates(
            {
                query,
                draftQuery: query,
                selectedIndex: undefined,
                isVectorSearchRequired,
                startDate: dashboardSearchState.filters.startDate,
                endDate: dashboardSearchState.filters.endDate,
                relativeTimeRange:
                    dashboardSearchState.filters.relativeTimeRange,
                contentTypes: dashboardSearchState.filters.contentTypes,
                excludedContentTypes:
                    dashboardSearchState.filters.excludedContentTypes,
                selectedTagIds: dashboardSearchState.filters.selectedTagIds,
                tagFilterMode: dashboardSearchState.filters.tagFilterMode,
            },
            {
                searchMode: options.searchMode,
            },
        )
    }

    private async loadInitialUiState(): Promise<boolean> {
        const signal = this.signal
        let didInitialize = false
        await this.executeTask('initLoad', async () => {
            try {
                const shouldForceClosedOnMobileDashboard =
                    this.currentInputs.displayContext === 'dashboard' &&
                    this.currentInputs.dashboardViewType === 'mobilePhone'
                const [
                    _selectionInit,
                    isFiltersOpen,
                    persistedDashboardViewMode,
                    persistedGridMaxColumnCount,
                    persistedDashboardFilterSidebarMode,
                    persistedSelectedContentIds,
                ] = await Promise.all([
                    this.currentInputs.selectionController?.initializeFromStorage() ??
                        Promise.resolve(),
                    this.currentInputs.displayContext === 'dashboard'
                        ? Promise.resolve(
                              this.currentInputs
                                  .initialDashboardFilterSidebarState?.isOpen,
                          )
                        : this.deps.bgModules.settings.getLocalSetting(
                              'isSearchFiltersOpen',
                          ),
                    this.shouldPersistDashboardResultViewMode()
                        ? this.deps.bgModules.dashboard.getPersistedValue(
                              DASHBOARD_SEARCH_VIEW_MODE_STORAGE_KEY,
                          )
                        : Promise.resolve(null),
                    this.deps.bgModules.searchPersistence.getGridMaxColumnCount(),
                    this.currentInputs.displayContext === 'dashboard'
                        ? Promise.resolve(
                              this.currentInputs
                                  .initialDashboardFilterSidebarState?.mode,
                          )
                        : Promise.resolve(null),
                    !this.currentInputs.selectionController
                        ? this.deps.bgModules.searchPersistence.getSelectedContentIds()
                        : Promise.resolve(null),
                ])
                if (signal.aborted) {
                    return
                }

                if (
                    !this.currentInputs.selectionController &&
                    Array.isArray(persistedSelectedContentIds)
                ) {
                    this.setState({
                        selectedContentIds: persistedSelectedContentIds,
                    })
                }

                if (
                    !shouldForceClosedOnMobileDashboard &&
                    typeof isFiltersOpen === 'boolean'
                ) {
                    this.notifyFiltersOpenChange(isFiltersOpen)
                    this.setState({ isFiltersOpen })
                }

                if (
                    this.currentInputs.displayContext === 'dashboard' &&
                    this.currentInputs.persistDashboardViewMode !== false &&
                    isResultCardViewMode(persistedDashboardViewMode)
                ) {
                    this.setState({
                        viewMode: persistedDashboardViewMode,
                    })
                }

                const gridMaxColumnCount = parsePersistedGridColumnCount(
                    persistedGridMaxColumnCount,
                )
                if (
                    gridMaxColumnCount != null &&
                    gridMaxColumnCount !== this.state.gridMaxColumnCount
                ) {
                    this.setState({ gridMaxColumnCount })
                    // The dashboard's copy was missing or out of date, so the
                    // next first render takes this one.
                    if (
                        this.currentInputs.displayContext === 'dashboard' &&
                        this.currentInputs.persistDashboardViewMode !== false &&
                        this.currentInputs.initialDashboardSearchState != null
                    ) {
                        this.persistDashboardGridMaxColumnCount(
                            gridMaxColumnCount,
                        )
                    }
                }

                if (this.currentInputs.displayContext === 'dashboard') {
                    this.setState({
                        dashboardFilterSidebarMode:
                            isDashboardFilterSidebarMode(
                                persistedDashboardFilterSidebarMode,
                            )
                                ? persistedDashboardFilterSidebarMode
                                : 'locked',
                    })
                }
                didInitialize = true
            } catch (error) {
                if (signal.aborted) {
                    return
                }
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'search-initial-preferences-load-failed',
                        errorClass: 'yellow',
                    },
                })
                this.currentInputs.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'yellow',
                    message: 'Could not load your search preferences.',
                })
                throw error
            }
        })
        return didInitialize && !signal.aborted
    }

    private pendingEntityEvents: Array<{
        type: 'entityCreated' | 'entityUpdated'
        entity: ContentEntity
    }> | null = null

    /**
     * Loads the note presence of the shown results that changed on another
     * touchpoint or on the server. Without ids every shown result reloads,
     * its entity included; with ids the global logic already reloads those.
     */
    private refreshResultsChangedElsewhere(
        entityIds: Set<string> | null,
    ): void {
        const signal = this.signal
        const results = this.state.filteredResults.filter(
            (result) =>
                !result.isFake &&
                (entityIds == null || entityIds.has(result.id)),
        )
        if (results.length === 0) {
            return
        }
        const searchId = this.latestSearchId
        void Promise.all([
            this.deps.bgModules.search.loadSearchResultNotePresence({
                results,
            }),
            entityIds == null
                ? this.deps.globalLogic.refreshContentEntities(
                      results.map((result) => result.id),
                  )
                : undefined,
        ])
            .then(([notePresence]) => {
                if (signal.aborted || searchId !== this.latestSearchId) {
                    return
                }
                this.setState({
                    searchResultNotePresenceByContentEntityId: {
                        ...this.state.searchResultNotePresenceByContentEntityId,
                        ...notePresence,
                    },
                })
            })
            .catch((error: unknown) => {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'search-results:refresh-changed-elsewhere',
                        errorClass: 'yellow',
                    },
                })
            })
    }

    private applyEntityEvent = (event: {
        type: 'entityCreated' | 'entityUpdated'
        entity: ContentEntity
    }): void => {
        if (event.type === 'entityCreated') {
            const shouldMergePendingPdfImport =
                this.currentInputs.displayContext === 'dashboard' &&
                event.entity.type === 'pdf' &&
                this.state.filteredResults.some(
                    (result) =>
                        result.fakeType === 'pending-pdf-import' &&
                        result.pendingPdfImport?.status === 'uploading',
                )
            const nextResults = shouldMergePendingPdfImport
                ? this.mergeUpdatedEntityIntoResults(event.entity)
                : this.mergeCreatedEntityIntoResults(event.entity)
            if (nextResults !== this.state.filteredResults) {
                this.setState({ filteredResults: nextResults })
            }
            this.removePendingSearchEntriesForResultIds(
                nextResults.map((result) => result.id),
            )
        } else {
            const nextResults = this.mergeUpdatedEntityIntoResults(event.entity)
            if (nextResults !== this.state.filteredResults) {
                this.setState({ filteredResults: nextResults })
            }
        }
    }

    protected async onInitialize(): Promise<void> {
        const signal = this.signal
        if (this.summaryRequestOwner !== signal) {
            this.summaryRequestOwner = signal
            this.summaryRequest = new LatestRequest(signal)
            this.setState({
                savingVisitedSharedResourceId: null,
                deletingVisitedSharedResourceId: null,
                ...(this.state.selectSummaryState === 'running'
                    ? {
                          selectSummaryState: 'pristine' as const,
                          selectSummaryError: null,
                      }
                    : {}),
            })
        }
        this.applyInitialInputs()
        // The element's ref is not set again when this Logic restarts.
        this.syncContainerResizeObserver()
        const benchmark = getDashboardLoadBenchmark()
        benchmark?.mark('search-logic:initialize:start')

        const composerConnection = this.executeTask(
            'composerConnection',
            async () => {
                try {
                    const hasComposerHostConnection =
                        await this.deps.bgModules.chatgptComposer.hasHostConnection()
                    this.setState({ hasComposerHostConnection })
                } catch (error) {
                    this.deps.services.logger.error(
                        'Failed to load composer host connection',
                        { error },
                    )
                    throw error
                }
            },
        )

        this.pendingScopeRefresh = false
        this.syncStateToCurrentSharedScope()

        // Results can remain visible when UI preference initialization fails.
        // Register saves before that work so a failure cannot leave the list unsubscribed.
        this.listen(this.currentInputs.events, (event) => {
            if (event.type === 'contentEntitiesChanged') {
                this.refreshResultsChangedElsewhere(new Set(event.entityIds))
                return
            }
            if (event.type === 'contentEntitiesResyncRequired') {
                this.refreshResultsChangedElsewhere(null)
                return
            }
            // A replayed save leaves its failed save in a new state, which
            // the list read at page load does not show.
            if (event.type === 'queuedSavesReplayed') {
                if (this.shouldLoadFailedUrlInboxEntries()) {
                    void this.loadFailedUrlInboxEntries()
                }
                return
            }
            if (
                event.type !== 'entityCreated' &&
                event.type !== 'entityUpdated'
            ) {
                return
            }

            this.pendingEntityEvents?.push(event)
            this.applyEntityEvent(event)
        })
        this.inputsReady = true

        const pendingDashboardViewId = this.getPendingDashboardViewDeepLinkId()
        if (pendingDashboardViewId != null) {
            this.setState({ loadState: 'running' })
        }
        // A browse can run entirely outside Qdrant. Start warming before
        // that stream records activity and throttles focus events.
        if (this.currentInputs.displayContext === 'dashboard') {
            this.registerCleanup(
                listenForDashboardSearchWarmUp(
                    () =>
                        this.warmUpSearchInFlight ||
                        this.activeSearchStreams.size > 0 ||
                        this.currentInputs.sharedSearchScope != null ||
                        this.getTwitterBotDashboardTid() != null,
                    this.triggerDashboardSearchWarmUp,
                ),
            )
        }
        const initialContentLoad = timeDashboardLoad(
            'search-logic:load-content',
            async () => {
                if (pendingDashboardViewId != null) {
                    await this.resolveInitialDashboardView(
                        pendingDashboardViewId,
                    )
                    if (signal.aborted) {
                        return
                    }
                }
                await this.loadContent({ performance: 'page-load' })
            },
        ).catch((error: unknown) => {
            // loadContent already recorded loadState: 'error' and errorMessage.
            // Keep onInitialize alive so the user can retry and secondary loads
            // (views, domains, inbox) still run after an initial search failure.
            if (!signal.aborted) {
                this.markInitialSearchSettled()
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'search-initial-load-failed',
                        errorClass: 'yellow',
                    },
                })
            }
        })
        const initialUiStateLoad = timeDashboardLoad(
            'search-logic:init-ui-state',
            () => this.loadInitialUiState(),
        )

        const [, didInitializeUiState] = await Promise.all([
            initialContentLoad,
            initialUiStateLoad,
        ])
        if (!didInitializeUiState || signal.aborted) {
            return
        }
        this.schedulePostInitialSearchLoads({ includeDashboardViews: true })
        benchmark?.mark('search-logic:initialize:post-bootstrap')

        if (
            this.currentInputs.displayContext === 'overlay-select' &&
            this.currentInputs.editorInstanceId
        ) {
            this.listen(this.currentInputs.events, (event) => {
                if (
                    event.type === 'mentionKeyDown' &&
                    event.editorInstanceId ===
                        this.currentInputs.editorInstanceId
                ) {
                    this.handleKeyboardEvent({
                        key: event.key,
                    } as React.KeyboardEvent<HTMLInputElement>)
                }
            })
        }
        this.listen(this.currentInputs.events, (event) => {
            if (
                event.type === 'dashboardImageUploadStarted' &&
                this.currentInputs.displayContext != null &&
                PENDING_IMAGE_UPLOAD_DISPLAY_CONTEXTS.has(
                    this.currentInputs.displayContext,
                )
            ) {
                this.setState({
                    filteredResults: this.upsertPendingImageUploadResult({
                        id: event.tempId,
                        type: 'image',
                        description: event.fileName,
                        created_at: event.createdAt,
                        updated_at: event.createdAt,
                        isFake: true,
                        fakeType: 'pending-image-upload',
                        renderKey: event.tempId,
                        pendingImageUpload: {
                            tempId: event.tempId,
                            contentEntityId: event.contentEntityId,
                            previewUrl: event.previewUrl,
                            fileName: event.fileName,
                            progress: event.progress,
                            status: 'uploading',
                        },
                    } as SearchResultEntity),
                })
            }
            if (
                event.type === 'dashboardMobileImageFetchStarted' &&
                this.currentInputs.displayContext === 'dashboard'
            ) {
                const createdAt = event.createdAt
                this.setState({
                    filteredResults: this.upsertPendingMobileImageFetchResult({
                        id: event.tempId,
                        type: 'image',
                        description: event.fileName || 'Shared image',
                        created_at: createdAt,
                        updated_at: createdAt,
                        isFake: true,
                        fakeType: 'pending-search-entry',
                        renderKey: event.tempId,
                        pendingSearchEntryLoadState: 'running',
                        pendingSearchEntryDisplay: 'placeholder',
                    } as SearchResultEntity),
                })
            }
            if (
                event.type === 'dashboardMobileImageFetchFinished' &&
                this.currentInputs.displayContext === 'dashboard'
            ) {
                this.removePendingSearchEntryResult({
                    id: event.tempId,
                })
            }
            if (
                event.type === 'dashboardImageUploadProgress' &&
                this.currentInputs.displayContext != null &&
                PENDING_IMAGE_UPLOAD_DISPLAY_CONTEXTS.has(
                    this.currentInputs.displayContext,
                )
            ) {
                this.updatePendingImageUploadResult(event.tempId, (result) => ({
                    ...result,
                    pendingImageUpload: result.pendingImageUpload
                        ? {
                              ...result.pendingImageUpload,
                              progress: Math.max(
                                  result.pendingImageUpload.progress,
                                  event.progress,
                              ),
                          }
                        : result.pendingImageUpload,
                }))
            }
            if (
                event.type === 'dashboardImageUploadProcessing' &&
                this.currentInputs.displayContext != null &&
                PENDING_IMAGE_UPLOAD_DISPLAY_CONTEXTS.has(
                    this.currentInputs.displayContext,
                )
            ) {
                this.updatePendingImageUploadResult(event.tempId, (result) => ({
                    ...result,
                    pendingImageUpload: result.pendingImageUpload
                        ? {
                              ...result.pendingImageUpload,
                              progress: 1,
                              status: 'processing',
                              errorMessage: undefined,
                          }
                        : result.pendingImageUpload,
                }))
            }
            if (
                event.type === 'dashboardImageUploadCompleted' &&
                this.currentInputs.displayContext != null &&
                PENDING_IMAGE_UPLOAD_DISPLAY_CONTEXTS.has(
                    this.currentInputs.displayContext,
                )
            ) {
                this.updatePendingImageUploadResult(event.tempId, (result) => ({
                    ...result,
                    isFake: false,
                    fakeType: undefined,
                    pendingImageUpload: result.pendingImageUpload
                        ? {
                              ...result.pendingImageUpload,
                              progress: 1,
                              status: 'complete',
                              errorMessage: undefined,
                          }
                        : result.pendingImageUpload,
                }))
            }
            if (
                event.type === 'dashboardImageUploadCancelled' &&
                this.currentInputs.displayContext != null &&
                PENDING_IMAGE_UPLOAD_DISPLAY_CONTEXTS.has(
                    this.currentInputs.displayContext,
                )
            ) {
                this.setState({
                    filteredResults: this.state.filteredResults.filter(
                        (result) =>
                            result.fakeType !== 'pending-image-upload' ||
                            result.pendingImageUpload?.tempId !== event.tempId,
                    ),
                })
            }
            if (
                event.type === 'dashboardImageUploadFailed' &&
                this.currentInputs.displayContext != null &&
                PENDING_IMAGE_UPLOAD_DISPLAY_CONTEXTS.has(
                    this.currentInputs.displayContext,
                )
            ) {
                this.updatePendingImageUploadResult(event.tempId, (result) => ({
                    ...result,
                    pendingImageUpload: result.pendingImageUpload
                        ? {
                              ...result.pendingImageUpload,
                              progress: 1,
                              status: 'failed',
                              errorMessage: event.errorMessage,
                          }
                        : result.pendingImageUpload,
                }))
            }
            if (
                event.type === 'dashboardPdfImportStarted' &&
                this.currentInputs.displayContext === 'dashboard'
            ) {
                this.setState({
                    filteredResults: this.upsertPendingPdfImportResult({
                        id: event.tempId,
                        type: 'pdf',
                        title: '',
                        url: '',
                        created_at: event.createdAt,
                        updated_at: event.createdAt,
                        status: 'running',
                        isFake: true,
                        fakeType: 'pending-pdf-import',
                        renderKey: event.tempId,
                        pendingPdfImport: {
                            tempId: event.tempId,
                            fileName: event.fileName,
                            status: 'uploading',
                        },
                    } as SearchResultEntity),
                })
            }
            if (
                event.type === 'dashboardPdfImportMetadataReady' &&
                this.currentInputs.displayContext === 'dashboard'
            ) {
                this.updatePendingPdfImportResult(event.tempId, (result) => ({
                    ...result,
                    ...(typeof event.metadata.title === 'string'
                        ? { title: event.metadata.title }
                        : {}),
                    updated_at: Date.now(),
                }))
            }
            if (
                event.type === 'dashboardPdfImportCompleted' &&
                this.currentInputs.displayContext === 'dashboard'
            ) {
                const pendingIndex = this.state.filteredResults.findIndex(
                    (result) =>
                        result.fakeType === 'pending-pdf-import' &&
                        result.pendingPdfImport?.tempId === event.tempId,
                )
                if (pendingIndex === -1) {
                    return
                }

                const pendingResult = this.state.filteredResults[
                    pendingIndex
                ] as SearchResultEntity
                const mergedEntity: SearchResultEntity = {
                    ...(event.entity as SearchResultEntity),
                    ...(pendingResult.renderKey != null
                        ? { renderKey: pendingResult.renderKey }
                        : {}),
                    isFake: false,
                    fakeType: undefined,
                    pendingPdfImport: {
                        tempId: event.tempId,
                        fileName:
                            pendingResult.pendingPdfImport?.fileName ?? '',
                        status: 'complete',
                    },
                }

                const dedupedResults = this.state.filteredResults.filter(
                    (result, index) =>
                        index === pendingIndex || result.id !== event.entity.id,
                )
                const nextPendingIndex = dedupedResults.findIndex(
                    (result) =>
                        result.fakeType === 'pending-pdf-import' &&
                        result.pendingPdfImport?.tempId === event.tempId,
                )
                if (nextPendingIndex === -1) {
                    return
                }

                const nextResults = [...dedupedResults]
                nextResults[nextPendingIndex] = mergedEntity
                this.setState({
                    filteredResults: nextResults,
                })
            }
            if (
                event.type === 'dashboardPdfImportFailed' &&
                this.currentInputs.displayContext === 'dashboard'
            ) {
                this.updatePendingPdfImportResult(event.tempId, (result) => ({
                    ...result,
                    title:
                        ('title' in result && typeof result.title === 'string'
                            ? result.title
                            : '') ||
                        result.pendingPdfImport?.fileName ||
                        '',
                    status: 'failed',
                    pendingPdfImport: result.pendingPdfImport
                        ? {
                              ...result.pendingPdfImport,
                              status: 'failed',
                              errorMessage: event.errorMessage,
                          }
                        : {
                              tempId: event.tempId,
                              fileName: '',
                              status: 'failed',
                              errorMessage: event.errorMessage,
                          },
                }))
            }
            if (this.currentInputs.displayContext === 'dashboard') {
                const urlImportPatch = applyDashboardUrlImportEvent({
                    event,
                    filteredResults: this.state.filteredResults,
                    query: this.state.query,
                    scopedContentEntityIds:
                        this.currentInputs.contentEntitySet?.ids,
                })
                if (urlImportPatch != null) {
                    this.setState(urlImportPatch)
                }
            }
            if (event.type === 'sidebarClose') {
                this.notifyFiltersOpenChange(false)
                this.setState({
                    isFiltersOpen: false,
                })
            }
        })
        benchmark?.mark('search-logic:initialize:done')
        await composerConnection
    }

    async toggleSelectionView() {
        const selectionState =
            this.currentInputs.selectionController?.toggleSelectionView() ??
            (() => {
                const isNowActive = !this.state.isSelectionViewActive
                this.setState({
                    isSelectionViewActive: isNowActive,
                })
                return {
                    ...this.getSelectionState(),
                    isSelectionViewActive: isNowActive,
                }
            })()

        if (
            selectionState.isSelectionViewActive &&
            selectionState.selectedContentIds.length > 0
        ) {
            const cachedEntities = this.deps.globalLogic.state.contentEntities
            const missingIds = selectionState.selectedContentIds.filter(
                (id) => !cachedEntities[id],
            )

            if (missingIds.length > 0) {
                const signal = this.signal
                const searchIdBefore = this.latestSearchId
                this.setState({ loadState: 'running' })
                try {
                    const entities =
                        await this.deps.bgModules.pageInteractions.getContentEntities(
                            {
                                contentIds: missingIds,
                            },
                        )
                    if (signal.aborted) {
                        return
                    }
                    this.deps.globalLogic.addContentEntitiesToCache(entities)

                    if (searchIdBefore === this.latestSearchId) {
                        this.setState({
                            loadState: 'success',
                            errorMessage: null,
                        })
                    }
                } catch (e) {
                    if (searchIdBefore === this.latestSearchId) {
                        this.setState({
                            loadState: 'error',
                            errorMessage: normalizeErrorMessage(
                                e,
                                'Search failed',
                            ),
                        })
                    }
                    throw e
                }
            }
        }
    }

    async showSelectionView() {
        if (this.getSelectionState().isSelectionViewActive) {
            return
        }

        await this.toggleSelectionView()
    }

    toggleSelection = (
        contentId: string,
        options?: { index?: number; mode?: 'append' | 'replace' | 'remove' },
    ) => {
        if (this.currentInputs.selectionController != null) {
            this.currentInputs.selectionController.toggleSelection(
                contentId,
                options,
            )
            return
        }

        const currentSelectedIds = this.state.selectedContentIds
        let nextSelectedContentIds: string[]

        if (options?.mode === 'replace') {
            nextSelectedContentIds = [contentId]
        } else if (options?.mode === 'remove') {
            nextSelectedContentIds = currentSelectedIds.filter(
                (id) => id !== contentId,
            )
        } else if (options?.mode === 'append') {
            nextSelectedContentIds = currentSelectedIds.includes(contentId)
                ? currentSelectedIds
                : [...currentSelectedIds, contentId]
        } else {
            const idIndex = currentSelectedIds.indexOf(contentId)
            if (idIndex === -1) {
                nextSelectedContentIds = [...currentSelectedIds, contentId]
            } else {
                nextSelectedContentIds = currentSelectedIds.filter(
                    (id) => id !== contentId,
                )
            }
        }

        const hasNoSelectionAnymore = nextSelectedContentIds.length === 0

        if (hasNoSelectionAnymore) {
            this.setState({
                isSelectionViewActive: false,
            })
        }

        this.setState({
            selectedContentIds: nextSelectedContentIds,
            lastClickedIndex: options?.index ?? this.state.lastClickedIndex,
        })
        void this.deps.bgModules.searchPersistence.setSelectedContentIds(
            nextSelectedContentIds,
        )
    }

    selectRange = (index: number) => {
        const navigableResults = this.getNavigableResults()
        if (this.currentInputs.selectionController != null) {
            this.currentInputs.selectionController.selectRange(
                index,
                navigableResults.map((result) => result.id),
            )
            return
        }

        const lastIndex =
            this.state.lastClickedIndex ??
            this.getLastSelectedResultIndex(this.state.selectedContentIds)
        if (lastIndex === undefined) {
            const entity = navigableResults[index]
            if (entity) {
                this.toggleSelection(entity.id, { index })
            }
            return
        }

        const start = Math.min(lastIndex, index)
        const end = Math.max(lastIndex, index)
        const idsToSelect = navigableResults
            .slice(start, end + 1)
            .map((r) => r.id)

        const nextSelectedContentIds = [
            ...new Set([...this.state.selectedContentIds, ...idsToSelect]),
        ]

        this.setState({
            selectedContentIds: nextSelectedContentIds,
            lastClickedIndex: index,
        })
        void this.deps.bgModules.searchPersistence.setSelectedContentIds(
            nextSelectedContentIds,
        )
    }

    private getLastSelectedResultIndex(
        selectedContentIds: string[],
    ): number | undefined {
        const lastSelectedContentId =
            selectedContentIds[selectedContentIds.length - 1]
        if (!lastSelectedContentId) {
            return undefined
        }

        const index = this.getNavigableResults().findIndex(
            (result) => result.id === lastSelectedContentId,
        )
        return index === -1 ? undefined : index
    }

    clearSelection() {
        this.resetSelectionState()
    }

    confirmClearSelection = async (): Promise<void> => {
        const count = this.getSelectionState().selectedContentIds.length
        if (
            !(await this.plugins.confirmation.request({
                title: 'Clear selection',
                description: `Clear ${count} selected item${count === 1 ? '' : 's'}? This action can't be undone.`,
                confirmLabel: 'Clear',
            }))
        ) {
            return
        }
        this.clearSelection()
    }

    private findSelectedContentEntity(id: string): ContentEntity | undefined {
        const resultEntity = this.state.filteredResults.find(
            (entity) => entity.id === id,
        )
        if (resultEntity) {
            return resultEntity
        }

        const cachedEntity = this.deps.globalLogic.state.contentEntities[id]
        if (cachedEntity) {
            return cachedEntity as ContentEntity
        }

        return undefined
    }

    copySelectedUrls() {
        const urls = this.getSelectionState().selectedContentIds.flatMap(
            (id) => {
                const entity = this.findSelectedContentEntity(id)
                const url = entity ? this.getEntityUrl(entity) : undefined
                return url ? [url] : []
            },
        )

        if (urls.length === 0) {
            return
        }

        void this.deps.services.clipboard.copyText(urls.join('\n'))
    }

    async copySelectedResults() {
        const selectedEntities =
            this.getSelectionState().selectedContentIds.flatMap((id) => {
                const entity = this.findSelectedContentEntity(id)
                return entity ? [entity] : []
            })
        const copyPromise = this.pendingSelectedResultsCopy.then(async () => {
            const copy = this.copySelectedResultsToClipboard(selectedEntities)
            await this.executeTask('copySelectedResults', () => copy)
            await copy
        })
        this.pendingSelectedResultsCopy = copyPromise.catch(() => undefined)
        await copyPromise
    }

    private async copySelectedResultsToClipboard(
        selectedEntities: ContentEntity[],
    ): Promise<void> {
        if (selectedEntities.length === 0) {
            return
        }

        const globalState = this.deps.globalLogic.state
        const resultTemplateSettings =
            this.deps.globalLogic.plugins.settings.state.settings
                ?.resultTemplates?.config.templates ?? {}
        const useObsidianFormatting =
            this.currentInputs.uiCapabilities.obsidian.isObsidianHostedDashboard(
                getCurrentLocationSearch(),
            )
        const entitiesForFormattedCopy = useObsidianFormatting
            ? selectedEntities
            : selectedEntities.filter((entity) => {
                  if (!isResultTemplateContentType(entity.type)) {
                      return false
                  }
                  const setting = getResultTemplateSetting(
                      resultTemplateSettings,
                      entity.type,
                  )
                  return (
                      setting.mode === 'custom' &&
                      setting.template.trim().length > 0
                  )
              })

        const {
            hydrateResultCardEntitiesForCopy,
            buildObsidianResultCardTransferData,
        } = await import('@/features/obsidian/result-card-format')
        let copyEntities = selectedEntities
        try {
            const hydratedEntities = await hydrateResultCardEntitiesForCopy({
                entities: entitiesForFormattedCopy,
                resultTemplateSettings,
                loadEntities: ({ contentIds, fields }) =>
                    this.deps.bgModules.pageInteractions.getContentEntities({
                        contentIds,
                        includeTranscript: fields.includes('transcript'),
                    }),
            })
            const hydratedEntitiesById = new Map(
                hydratedEntities.map((entity) => [entity.id, entity]),
            )
            copyEntities = selectedEntities.map(
                (entity) => hydratedEntitiesById.get(entity.id) ?? entity,
            )
        } catch (error) {
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'search-copy-hydration-failed',
                    errorClass: 'yellow',
                },
            })
            this.currentInputs.events.emitDetached({
                type: 'showError',
                errorCategory: 'yellow',
                message: 'Could not load all fields for the copy.',
            })
        }

        const contentEntitiesById = {
            ...globalState.contentEntities,
            ...Object.fromEntries(
                copyEntities.map((entity) => [entity.id, entity]),
            ),
        }
        const referencesByContentEntityId = {
            ...globalState.referencesByContentEntityId,
            ...this.state.searchResultReferencesByContentEntityId,
        }
        const clipboardItems = copyEntities
            .map((entity) => {
                const transferData = buildObsidianResultCardTransferData(
                    {
                        entity,
                        userId: globalState.user?.id,
                        tagEntitiesById:
                            this.deps.globalLogic.plugins.tags.state
                                .tagEntities,
                        contentEntitiesById,
                        referencesByContentEntityId,
                        resultTemplateSettings,
                    },
                    this.deps.services.runtimeConfig,
                )

                return (
                    useObsidianFormatting
                        ? transferData.markdown
                        : transferData.plainText
                ).trim()
            })
            .filter((value) => value.length > 0)
        if (clipboardItems.length === 0) {
            return
        }
        try {
            await copyTextToClipboard(
                this.deps.services.clipboard,
                clipboardItems.join('\n\n'),
                {
                    allowPermissionPrompt: true,
                },
            )
        } catch (error) {
            this.deps.services.logger.error('Failed to copy selected results', {
                error,
            })
            throw error
        }
    }

    async deleteSelectedEntities() {
        const ids = [...this.getSelectionState().selectedContentIds]
        if (ids.length === 0) {
            return
        }

        if (
            !(await this.plugins.confirmation.request({
                title: 'Delete items',
                description: `Do you really want to delete ${ids.length} items?`,
                confirmLabel: 'Delete',
            }))
        ) {
            return
        }

        this.removeEntitiesFromLocalCache(ids)
        await Promise.all(
            ids.map((id) =>
                this.deleteEntity(id, {
                    skipConfirmation: true,
                    skipOptimisticCacheUpdate: true,
                }),
            ),
        )
    }

    async addTagsToSelectedEntities(tagId: string, tagName: string) {
        const ids = [...this.getSelectionState().selectedContentIds]
        for (const id of ids) {
            await this.addTag(id, tagId, tagName)
        }
    }

    private async openConfiguredExternalAgent(params: {
        prompt: string
        actionLabel: string
        target?: ExternalAgentLaunchTarget
    }): Promise<boolean> {
        if (this.signal.aborted || this.pendingExternalAgentRequest)
            return false

        const target: ExternalAgentLaunchTarget | null | undefined =
            params.target ??
            this.deps.globalLogic.plugins.settings.state.settings?.aiChat.config
                .externalAgentLaunchPreference
        const request = {
            prompt: params.prompt,
            actionLabel: params.actionLabel,
            userId: this.deps.globalLogic.state.user?.id,
            window: null as Window | null,
        }
        this.pendingExternalAgentRequest = request
        if (!target) {
            this.setState({
                isExternalAgentConnectionGateOpen: true,
                externalAgentConnectionGateProvider: null,
            })
            return false
        }

        const mcpConnected =
            this.deps.globalLogic.plugins.settings.state.settings?.mcpConnected
        if (!mcpConnected?.[target.provider]) {
            const connections =
                this.deps.globalLogic.plugins.settings.state.settings?.aiChat
                    .config.aiProviderConnections ?? []
            this.setState({
                isExternalAgentConnectionGateOpen: true,
                externalAgentConnectionGateProvider:
                    target.provider === 'codex' ? 'chatgpt' : target.provider,
                isExternalAgentConnectionGateSubscriptionConnected:
                    connections.some(
                        (connection) =>
                            connection.provider === target.provider &&
                            connection.authMode === 'subscription' &&
                            connection.status === 'connected',
                    ),
            })
            return false
        }

        if (target.destination === 'web') {
            request.window = window.open('about:blank', '_blank')
            if (!request.window) {
                this.pendingExternalAgentRequest = null
                this.showExternalAgentPopupError(params.actionLabel)
                return false
            }
            request.window.opener = null
        }

        const launched = this.launchExternalAgentRequest({
            ...request,
            target,
        })
        this.pendingExternalAgentRequest = null
        return launched
    }

    private launchExternalAgentRequest(params: {
        prompt: string
        actionLabel: string
        target: ExternalAgentLaunchTarget
        window: Window | null
    }): boolean {
        const { target } = params
        const launchUrl = buildExternalAgentLaunchUrl({
            target,
            prompt: params.prompt,
        })
        if (target.destination === 'desktop') {
            window.location.assign(launchUrl)
            return true
        }

        const agentWindow = params.window
        if (agentWindow && !agentWindow.closed) {
            agentWindow.location.replace(launchUrl)
            return true
        }

        this.showExternalAgentPopupError(params.actionLabel)
        return false
    }

    private showExternalAgentPopupError(actionLabel: string): void {
        this.currentInputs.events.emitDetached({
            type: 'showError',
            errorCategory: 'yellow',
            message: `Allow pop-ups for Memex, then try ${actionLabel} again.`,
        })
    }

    private async addContentIdsToAi(contentIds: string[]) {
        const { displayContext, dashboardViewType } = this.currentInputs
        if (
            displayContext === 'dashboard' &&
            dashboardViewType === 'mobilePhone'
        ) {
            await this.addContentIdsToAgentChat(contentIds)
            return
        }
        const prompt = buildMemexContentHandoffPrompt(contentIds)
        if (!prompt) {
            this.currentInputs.events.emitDetached({
                type: 'showError',
                errorCategory: 'yellow',
                message: 'Select at least one item to add to AI.',
            })
            return
        }

        await this.openConfiguredExternalAgent({
            prompt,
            actionLabel: 'Add to AI',
        })
    }

    /**
     * The phone dashboard adds the items to its own AI chat, at the cursor of
     * the chat editor that was active last, one after the other.
     */
    private async addContentIdsToAgentChat(contentIds: string[]) {
        for (const contentId of contentIds) {
            const contentEntity = this.state.filteredResults.find(
                (result) => result.id === contentId,
            )
            try {
                await this.currentInputs.events.emit({
                    type: 'dashboardMentionRequested',
                    target: 'agent-chat',
                    contentEntityId: contentId,
                    contentEntity,
                    routing: 'last-active-editor',
                })
            } catch (error) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'search-add-to-agent-chat-failed',
                        errorClass: 'yellow',
                    },
                })
                this.currentInputs.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'yellow',
                    message: 'Could not add the item to the AI chat.',
                })
                return
            }
        }
    }

    private getMemexAskSearchScope(): Readonly<Record<string, unknown>> {
        const query = this.state.draftQuery.trim()
        const scopeExpression = buildPostViewFilterScopeExpression({
            selectedViewScope: this.state.selectedViewScope,
            selectedTagIds: this.state.selectedTagIds,
            tagFilterMode: this.state.tagFilterMode,
            contentTypes: this.state.contentTypes,
            excludedContentTypes: this.state.excludedContentTypes,
            startDate: this.state.startDate,
            endDate: this.state.endDate,
        })
        const scopedContentEntityIds = this.currentInputs.contentEntitySet?.ids
        const sourceParams = this.getAllContentSearchSourceParams()
        const searchMode = this.state.searchMode

        return {
            query,
            siteDomains: this.state.selectedDomains,
            searchMode,
            timeRange: this.getPostViewSearchTimeRange(),
            ...(this.state.selectedNamedEntityIds.length > 0
                ? { namedEntityIds: this.state.selectedNamedEntityIds }
                : {}),
            ...(scopeExpression ? { scopeExpression } : {}),
            ...(scopedContentEntityIds
                ? { contentEntityIds: scopedContentEntityIds }
                : {}),
            ...sourceParams,
            ...(this.state.selectedViewId
                ? { viewIds: [this.state.selectedViewId] }
                : {}),
            ...(this.state.sortBy ? { sortBy: this.state.sortBy } : {}),
            relevanceThreshold: this.state.relevanceThreshold / 10,
        }
    }

    private getPostViewSearchTimeRange():
        | { start?: number; end?: number }
        | undefined {
        const { selectedViewScope, startDate, endDate } = this.state
        if (
            selectedViewScope &&
            startDate === selectedViewScope.timeRange.start &&
            endDate === selectedViewScope.timeRange.end
        )
            return undefined
        return { start: startDate, end: endDate }
    }

    shouldAskInCurrentChat = (
        hasComposerHostConnection = this.state.hasComposerHostConnection,
        provider = this.deps.globalLogic.plugins.settings.state.settings?.aiChat
            .config.externalAgentLaunchPreference?.provider,
    ): boolean => {
        return (
            hasComposerHostConnection &&
            (provider == null || provider === 'codex')
        )
    }

    openConfiguredExternalAgentChat = async (): Promise<boolean> => {
        const aiChatConfig =
            this.deps.globalLogic.plugins.settings.state.settings?.aiChat.config
        const configuredTarget = aiChatConfig?.externalAgentLaunchPreference
        if (configuredTarget == null || configuredTarget.provider === 'codex') {
            const searchScope = this.getMemexAskSearchScope()
            const query = this.state.draftQuery.trim()
            const contentIds = [
                ...new Set(
                    this.state.filteredResults
                        .filter((result) => !result.isFake && !result.fakeType)
                        .map((result) => result.id),
                ),
            ]
            try {
                // Host detection must not depend on a temporarily unavailable composer.
                if (
                    await this.deps.bgModules.chatgptComposer.hasHostConnection()
                ) {
                    await this.deps.bgModules.chatgptComposer.addReference({
                        kind: 'search',
                        id: `search:${JSON.stringify(searchScope)}`,
                        title: query
                            ? `Memex search: ${query}`
                            : 'Memex search results',
                        sourceUrl: getMemexUrl('/dashboard'),
                        text: [
                            'Content IDs of the currently loaded search results:',
                            JSON.stringify({ contentIds }, null, 2),
                            buildMemexAskHandoffPrompt(searchScope),
                        ].join('\n\n'),
                    })
                    return true
                }
            } catch (error) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'search-ask-composer-update-failed',
                        errorClass: 'yellow',
                    },
                })
                this.currentInputs.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'yellow',
                    message:
                        error instanceof Error
                            ? error.message
                            : 'Could not add the search results to the current chat.',
                })
                return false
            }
        }
        const connections: AiProviderConnectionSummary[] =
            aiChatConfig?.aiProviderConnections ?? []
        const connectedProviders = new Set(
            connections
                .filter((connection) => connection.status === 'connected')
                .map((connection) => connection.provider),
        )
        const connectedExternalProviders = [...connectedProviders].filter(
            (provider): provider is 'codex' | 'claude' =>
                provider === 'codex' || provider === 'claude',
        )
        const target =
            configuredTarget ??
            (connectedExternalProviders.length === 1
                ? {
                      provider: connectedExternalProviders[0],
                      destination: 'web' as const,
                  }
                : null)

        if (target) {
            return this.openConfiguredExternalAgent({
                prompt: buildMemexAskHandoffPrompt(
                    this.getMemexAskSearchScope(),
                ),
                actionLabel: 'Ask',
                target,
            })
        }

        if (
            connectedProviders.has('grok') &&
            this.currentInputs.onRequestModeChange
        ) {
            this.currentInputs.onRequestModeChange({
                nextMode: 'ask',
                query: this.state.draftQuery,
            })
            return false
        }

        return this.openConfiguredExternalAgent({
            prompt: buildMemexAskHandoffPrompt(this.getMemexAskSearchScope()),
            actionLabel: 'Ask',
        })
    }

    selectComposerAskMode = (nextMode: string): void => {
        if (nextMode !== 'ask') {
            return
        }
        const { displayContext, onRequestModeChange } = this.currentInputs
        if (displayContext === 'dashboard' || displayContext === 'sidebar') {
            void this.openConfiguredExternalAgentChat()
            return
        }
        onRequestModeChange?.({
            nextMode: 'ask',
            query: this.state.draftQuery,
        })
    }

    closeExternalAgentConnectionGate = () => {
        this.pendingExternalAgentRequest?.window?.close()
        this.pendingExternalAgentRequest = null
        this.setState({
            isExternalAgentConnectionGateOpen: false,
            externalAgentConnectionGateProvider: null,
            isExternalAgentConnectionGateSubscriptionConnected: false,
        })
    }

    resumeExternalAgentRequest = (
        _agentPlugin: AgentPluginId,
        launchContext?: AgentPluginLaunchContext,
    ): void => {
        const request = this.pendingExternalAgentRequest
        if (!request || !launchContext) return
        if (request.userId !== this.deps.globalLogic.state.user?.id) {
            this.closeExternalAgentConnectionGate()
            return
        }
        this.launchExternalAgentRequest({
            ...request,
            target: launchContext.target,
            window: launchContext.window,
        })
        this.closeExternalAgentConnectionGate()
    }

    async addSelectedToAi() {
        await this.addContentIdsToAi([
            ...this.getSelectionState().selectedContentIds,
        ])
    }

    addSearchResultToAi = async (contentId: string) => {
        await this.addContentIdsToAi([contentId])
    }

    setDragSelection(selection?: {
        start: { x: number; y: number }
        current: { x: number; y: number }
        mode: 'append' | 'replace' | 'remove'
        initialSelectedIds: string[]
    }) {
        this.setState({ dragSelection: selection })
    }

    private latestSearchId = 0
    private libraryBrowseCursor?: string
    private summaryRequestOwner = this.signal
    private summaryRequest = new LatestRequest(this.summaryRequestOwner)
    private pendingFailedUrlInboxLoad: Promise<void> = Promise.resolve()
    private pendingSharedLinksLoad: Promise<void> = Promise.resolve()
    private pendingVisitedSharedLinksLoad: Promise<void> = Promise.resolve()
    private pendingMobileShareRead: Promise<void> = Promise.resolve()
    private pendingMobileShareRemoval: Promise<void> = Promise.resolve()
    private pendingSelectedResultsCopy: Promise<void> = Promise.resolve()
    private activeSearchStreams = new Set<AsyncIterator<SearchStreamEvent>>()
    private pendingAnnotationHydrationCount = 0
    private hasAnnotationHydrationError = false
    /** Search performance telemetry: no state, no await on the search path. */
    private readonly searchPerformance = new SearchPerformanceTracker({
        ...this.deps.services.searchPerformanceConfig,
        getState: () => this.state,
        getInputs: () => this.currentInputs,
        getSignal: () => this.signal,
        subscribe: (listener) => this.subscribe(listener),
        send: (event) => {
            void this.deps.bgModules.searchPerformance
                .recordSearchPerformanceEvent(event)
                .catch((error: unknown) => {
                    this.deps.bgModules.errorHandling.events.emitDetached({
                        type: 'captureError',
                        error,
                        options: {
                            context: 'search-performance:record-failed',
                            errorClass: 'yellow',
                        },
                    })
                })
        },
    })
    private pendingTimeRangeSearchTimeout: ReturnType<
        typeof setTimeout
    > | null = null
    private pendingNamedEntityFilterSearchTimeout: ReturnType<
        typeof setTimeout
    > | null = null
    private latestNamedEntityFilterSearchRequestId = 0
    /** The search scope changed since the named entity options last loaded. */
    private namedEntityFilterOptionsStale = false
    private hasLoadedNamedEntityFilterOptions = false
    private hasStartedDomainFilterLoad = false
    private initialSearchSettled = false
    private userRequestedFilterDataEarly = false
    private pendingPostInitialSearchLoads: {
        includeDashboardViews: boolean
    } | null = null
    private pendingWebDomainFilterSearchTimeout: ReturnType<
        typeof setTimeout
    > | null = null
    private latestWebDomainFilterSearchRequestId = 0
    private latestFilterSidebarSearchRequestId = 0
    private hasPendingDraftQuerySubmit = false

    private mergeCreatedEntityIntoResults(
        entity: ContentEntity,
    ): SearchResultEntity[] {
        const scopedContentEntityIds = this.currentInputs.contentEntitySet?.ids
        if (scopedContentEntityIds != null) {
            const entityIdentityIds = getContentEntityIdentityIds(entity)
            if (
                !scopedContentEntityIds.some((id) => entityIdentityIds.has(id))
            ) {
                return this.state.filteredResults
            }
        }

        const createdContentEntityId = (
            entity as ContentEntity & {
                contentEntityId?: string
            }
        ).contentEntityId
        const pendingUploadIndex =
            createdContentEntityId == null
                ? -1
                : this.state.filteredResults.findIndex(
                      (result) =>
                          result.pendingImageUpload?.contentEntityId ===
                          createdContentEntityId,
                  )

        if (pendingUploadIndex !== -1) {
            const pendingResult = this.state.filteredResults[
                pendingUploadIndex
            ] as SearchResultEntity
            const mergedEntity: SearchResultEntity = {
                ...pendingResult,
                id: entity.id,
                updated_at: entity.updated_at,
                tag_ids: entity.tag_ids ?? pendingResult.tag_ids,
                pendingImageUpload: pendingResult.pendingImageUpload
                    ? {
                          ...pendingResult.pendingImageUpload,
                          progress: 1,
                          status: 'complete',
                          errorMessage: undefined,
                      }
                    : undefined,
                isFake: false,
                fakeType: undefined,
                ...(pendingResult.renderKey != null
                    ? { renderKey: pendingResult.renderKey }
                    : {}),
            }

            return this.state.filteredResults.map((result, index) =>
                index === pendingUploadIndex ? mergedEntity : result,
            )
        }

        const existingIndex = this.state.filteredResults.findIndex(
            (result) => result.id === entity.id,
        )

        if (existingIndex === -1) {
            if (this.state.query.trim() !== '') {
                return this.state.filteredResults
            }
            return [entity, ...this.state.filteredResults]
        }

        const existingResult = this.state.filteredResults[
            existingIndex
        ] as SearchResultEntity
        const mergedEntity: SearchResultEntity = {
            ...entity,
            ...(existingResult.renderKey != null
                ? { renderKey: existingResult.renderKey }
                : {}),
        }

        return this.state.filteredResults.map((result, index) =>
            index === existingIndex ? mergedEntity : result,
        )
    }

    private mergeUpdatedEntityIntoResults(
        entity: ContentEntity,
    ): SearchResultEntity[] {
        const matchingIndex = this.state.filteredResults.findIndex((result) => {
            return (
                result.id === entity.id ||
                (entity.type === 'pdf' &&
                    result.fakeType === 'pending-pdf-import' &&
                    result.pendingPdfImport?.status === 'uploading')
            )
        })

        if (matchingIndex === -1) {
            return this.state.filteredResults
        }

        const existingResult = this.state.filteredResults[
            matchingIndex
        ] as SearchResultEntity
        const mergedEntity = {
            ...existingResult,
            ...(entity as SearchResultEntity),
            isFake:
                existingResult.fakeType === 'pending-pdf-import'
                    ? false
                    : existingResult.isFake,
            fakeType:
                existingResult.fakeType === 'pending-pdf-import'
                    ? undefined
                    : existingResult.fakeType,
            pendingPdfImport:
                existingResult.fakeType === 'pending-pdf-import'
                    ? undefined
                    : existingResult.pendingPdfImport,
            ...(existingResult.renderKey != null
                ? { renderKey: existingResult.renderKey }
                : {}),
        } as SearchResultEntity

        return this.state.filteredResults.map((result, index) =>
            index === matchingIndex ? mergedEntity : result,
        )
    }

    private upsertPendingImageUploadResult(
        entity: SearchResultEntity,
    ): SearchResultEntity[] {
        const existingIndex = this.state.filteredResults.findIndex(
            (result) =>
                result.fakeType === 'pending-image-upload' &&
                result.pendingImageUpload?.tempId ===
                    entity.pendingImageUpload?.tempId,
        )

        if (existingIndex === -1) {
            return [entity, ...this.state.filteredResults]
        }

        return this.state.filteredResults.map((result, index) =>
            index === existingIndex
                ? {
                      ...entity,
                      ...(result.renderKey != null
                          ? { renderKey: result.renderKey }
                          : {}),
                  }
                : result,
        )
    }

    private upsertPendingMobileImageFetchResult(
        entity: SearchResultEntity,
    ): SearchResultEntity[] {
        const existingIndex = this.state.filteredResults.findIndex(
            (result) =>
                result.fakeType === 'pending-search-entry' &&
                result.id === entity.id,
        )

        if (existingIndex === -1) {
            return [entity, ...this.state.filteredResults]
        }

        return this.state.filteredResults.map((result, index) =>
            index === existingIndex
                ? {
                      ...entity,
                      ...(result.renderKey != null
                          ? { renderKey: result.renderKey }
                          : {}),
                  }
                : result,
        )
    }

    private upsertPendingPdfImportResult(
        entity: SearchResultEntity,
    ): SearchResultEntity[] {
        const existingIndex = this.state.filteredResults.findIndex(
            (result) =>
                result.fakeType === 'pending-pdf-import' &&
                result.pendingPdfImport?.tempId ===
                    entity.pendingPdfImport?.tempId,
        )

        if (existingIndex === -1) {
            return [entity, ...this.state.filteredResults]
        }

        return this.state.filteredResults.map((result, index) =>
            index === existingIndex
                ? {
                      ...entity,
                      ...(result.renderKey != null
                          ? { renderKey: result.renderKey }
                          : {}),
                  }
                : result,
        )
    }

    private updatePendingPdfImportResult(
        tempId: string,
        updater: (entity: SearchResultEntity) => SearchResultEntity,
    ) {
        const existingIndex = this.state.filteredResults.findIndex(
            (result) =>
                result.fakeType === 'pending-pdf-import' &&
                result.pendingPdfImport?.tempId === tempId,
        )

        if (existingIndex === -1) {
            return
        }

        const nextResults = this.state.filteredResults.map((result, index) =>
            index === existingIndex
                ? updater(result as SearchResultEntity)
                : result,
        )

        this.setState({
            filteredResults: nextResults,
        })
    }

    private updatePendingImageUploadResult(
        tempId: string,
        updater: (entity: SearchResultEntity) => SearchResultEntity,
    ) {
        const existingIndex = this.state.filteredResults.findIndex(
            (result) =>
                result.fakeType === 'pending-image-upload' &&
                result.pendingImageUpload?.tempId === tempId,
        )

        if (existingIndex === -1) {
            return
        }

        const nextResults = this.state.filteredResults.map((result, index) =>
            index === existingIndex
                ? updater(result as SearchResultEntity)
                : result,
        )

        this.setState({
            filteredResults: nextResults,
        })
    }

    private removePendingSearchEntryResult(params: {
        id: string
        url?: string
    }): void {
        const nextResults = removePendingSearchEntryResults(
            this.state.filteredResults,
            params,
        )
        if (nextResults !== this.state.filteredResults) {
            this.setState({ filteredResults: nextResults })
        }
    }

    dismissPendingSearchEntry = (id: string): void => {
        this.deps.globalLogic.removePendingSearchEntry(id)
        this.removePendingSearchEntryResult({ id })
    }

    private removePendingSearchEntriesForUrl(url: string): void {
        const normalizedUrl = normalizeUrl(url)
        for (const [id, entry] of Object.entries(
            this.deps.globalLogic.state.pendingSearchEntries,
        )) {
            if (normalizeUrl(entry.url) === normalizedUrl) {
                this.deps.globalLogic.removePendingSearchEntry(id)
            }
        }
    }

    setMultiSelectActionMenuOpen = (isOpen: boolean) => {
        this.setState({ isMultiSelectActionMenuOpen: isOpen })
    }

    setMultiSelectTagPickerOpen = (isOpen: boolean) => {
        this.setState({ isMultiSelectTagPickerOpen: isOpen })
    }

    setDraftQuery = (draftQuery: string) => {
        if (this.state.draftQuery === draftQuery) {
            return
        }

        this.setState({ draftQuery, selectedIndex: undefined })
    }

    setDashboardMobileSearchState = (
        dashboardMobileSearchState: SearchLogicState['dashboardMobileSearchState'],
    ) => {
        if (
            this.state.dashboardMobileSearchState === dashboardMobileSearchState
        ) {
            return
        }

        this.setState({ dashboardMobileSearchState })
    }

    openDashboardMobileSearch = () => {
        this.setDashboardMobileSearchState('expanded')
    }

    collapseDashboardMobileSearch = () => {
        if (this.state.dashboardMobileSearchState !== 'expanded') {
            return
        }

        this.setDashboardMobileSearchState('collapsed')
    }

    /** Keys in the dashboard top bar input; ArrowDown into the results blurs it. */
    handleTopBarSearchInputKeyDown = (
        event: KeyboardEvent,
        inputElement: HTMLInputElement,
    ): void => {
        const handled = this.handleComposerInputKeyboardEvent(event)
        if (event.key !== 'ArrowDown') {
            return
        }
        if (handled instanceof Promise) {
            void handled.then((result) => {
                if (result === true) {
                    inputElement.blur()
                }
            })
            return
        }
        if (handled === true) {
            inputElement.blur()
        }
    }

    handleDashboardMobileSearchFrameBlur = (params: {
        isExpanded: boolean
        frameElement: HTMLElement
        nextFocusedElement: EventTarget | null
        dropdownSurfaceElement: HTMLElement | null
    }): void => {
        if (!params.isExpanded) {
            return
        }
        const { nextFocusedElement } = params
        if (
            nextFocusedElement instanceof Node &&
            (params.frameElement.contains(nextFocusedElement) ||
                params.dropdownSurfaceElement?.contains(nextFocusedElement) ===
                    true)
        ) {
            return
        }
        this.closeOrCollapseDashboardMobileSearch()
    }

    closeOrCollapseDashboardMobileSearch = () => {
        if (this.state.dashboardMobileSearchState !== 'expanded') {
            return
        }

        this.setDashboardMobileSearchState(
            this.state.draftQuery.trim() ? 'collapsed' : 'vanilla',
        )
    }

    setSearchMode = (searchMode: SearchLogicState['searchMode']) => {
        const isLeavingPageScope = this.state.selectedContentScope === 'page'
        if (this.state.searchMode === searchMode && !isLeavingPageScope) {
            return
        }

        if (isLeavingPageScope) {
            this.hasUserChangedContentScope = true
        }

        // Search with what the user has typed, not the last submitted query.
        this.setQuery(this.state.draftQuery)

        const nextContentScope = isLeavingPageScope
            ? this.lastNonPageContentScope
            : this.state.selectedContentScope
        const isVectorSearchRequired =
            searchMode === 'hybrid' && this.state.query.trim() !== ''

        this.setState({
            searchMode,
            selectedContentScope: nextContentScope,
            isVectorSearchRequired,
        })
        this.persistDashboardSearchState()
        const query = this.state.query.trim()
        if (query.length === 0 && !isLeavingPageScope) {
            return
        }

        void this.runLatestFilterSidebarSearchAfterUiPaint(() =>
            this.loadContent(),
        )
    }

    private shouldEnableRerankForSearchDepth(query: string): boolean {
        return (
            this.state.searchDepthMode === 'thorough' &&
            shouldEnableSearchRerank(query)
        )
    }

    toggleCollapsedFilterSection = (section: FilterSectionKey) => {
        this.plugins.filterFolding.toggleSection(section)
        this.releaseDeferredFilterSidebarData()

        if (this.currentInputs.displayContext === 'dashboard') {
            this.persistDashboardFilterSidebarState()
        }
    }

    toggleCollapsedFilterSections = (sections: readonly FilterSectionKey[]) => {
        this.plugins.filterFolding.toggleSections(sections)
        this.releaseDeferredFilterSidebarData()

        if (this.currentInputs.displayContext === 'dashboard') {
            this.persistDashboardFilterSidebarState()
        }
    }

    toggleCollapsedFilterGroup = (group: FilterSidebarGroupKey) => {
        this.plugins.filterFolding.toggleGroup(group)
        this.releaseDeferredFilterSidebarData()

        if (this.currentInputs.displayContext === 'dashboard') {
            this.persistDashboardFilterSidebarState()
        }
    }

    openShareModal = () => {
        const wasOpen = this.state.isShareModalOpen
        this.setState({
            isShareModalOpen: true,
            shareUrl: undefined,
            shareCreationError: null,
            shareCreationState:
                this.state.shareCreationState === 'running'
                    ? 'running'
                    : 'pristine',
        })
        if (!wasOpen) {
            void this.loadSharedSearchLinks()
        }
    }

    closeShareModal = () => {
        if (!this.state.isShareModalOpen) {
            return
        }

        this.setState({ isShareModalOpen: false })
    }

    setShareTitle = (shareTitle: string) => {
        this.setState({ shareTitle })
    }

    setShareDescription = (shareDescription: string) => {
        this.setState({ shareDescription })
    }

    buildPublicSharedSearchUrl = (token: string): string => {
        return getMemexUrl(buildSharedSearchPath({ inviteToken: token }))
    }

    buildPublicSharedSearchUrlForLink = (
        link: SharedSearchLinkListItem,
    ): string => this.buildPublicSharedSearchUrl(link.publicToken)

    openDashboard = () => {
        void this.deps.bgModules.webExtension?.openTab({
            url: getMemexUrl('/dashboard'),
        })
    }

    openVisitedSharedLink = (link: VisitedSharedLinkListItem) => {
        if (typeof window === 'undefined') {
            return
        }

        const isActiveSharedLink =
            link.sharedResourceId ===
            this.currentInputs.sharedSearchScope?.sharedResourceId

        const nextUrl = isActiveSharedLink
            ? '/dashboard'
            : buildInvitePath(link.publicToken)

        dispatchOptimisticSharedNavigation({
            token: isActiveSharedLink ? undefined : link.publicToken,
            optimisticVisitedLink: isActiveSharedLink ? null : link,
        })

        window.history.pushState(
            {
                optimisticVisitedLink: isActiveSharedLink ? null : link,
            },
            '',
            nextUrl,
        )
        window.dispatchEvent(new PopStateEvent('popstate'))
    }

    openPromoLearnMore = () => {
        if (typeof window === 'undefined') {
            return
        }

        window.open(getMemexUrl('/'), '_blank', 'noopener,noreferrer')
    }

    dismissTwitterClaimDashboardNotice = () => {
        this.deps.globalLogic.setTwitterClaimDashboardNotice(null)
    }

    loadSharedSearchLinks = async () => {
        const signal = this.signal
        const loadPromise = this.pendingSharedLinksLoad.then(async () => {
            if (!signal.aborted) {
                await this.executeTask('sharedLinksLoad', () =>
                    this.fetchSharedSearchLinks(signal),
                )
            }
        })
        this.pendingSharedLinksLoad = loadPromise
        await loadPromise
    }

    private async fetchSharedSearchLinks(signal: AbortSignal): Promise<void> {
        try {
            const result =
                await this.deps.bgModules.search.listSharedSearchLinks({
                    accessMode: 'public_link',
                })
            if (signal.aborted) {
                return
            }
            this.setState({ sharedLinks: result.links })
        } catch (error) {
            throw new Error(
                error instanceof Error
                    ? error.message
                    : 'Failed to load shared links',
            )
        }
    }

    createSharedSearchLink = async () => {
        await this.executeTask('shareCreation', () =>
            this.performSharedSearchLinkCreation(),
        )
    }

    private async performSharedSearchLinkCreation(): Promise<void> {
        try {
            const contentTypes = getEffectiveContentTypes({
                contentTypes: this.state.contentTypes,
                excludedContentTypes: this.state.excludedContentTypes,
            })
            const canShareTagIds =
                this.state.tagFilterMode === 'all' ||
                this.state.tagFilterMode === 'any'
            const tagMatchStrategy =
                this.state.tagFilterMode === 'all'
                    ? 'AND'
                    : this.state.tagFilterMode === 'any'
                      ? 'OR'
                      : undefined
            const result =
                await this.deps.bgModules.search.createSharedSearchScope({
                    accessMode: 'public_link',
                    definition: {
                        query: this.state.query.trim() || undefined,
                        tag_ids:
                            canShareTagIds && this.state.selectedTagIds.length
                                ? this.state.selectedTagIds
                                : undefined,
                        tagMatchStrategy,
                        contentTypes: contentTypes.length
                            ? contentTypes
                            : undefined,
                        timeRange:
                            this.state.startDate != null ||
                            this.state.endDate != null
                                ? {
                                      start: this.state.startDate,
                                      end: this.state.endDate,
                                  }
                                : undefined,
                        sortBy: this.state.sortBy,
                    },
                    title: this.state.shareTitle,
                    description: this.state.shareDescription,
                })

            if (!result.publicToken) {
                throw new Error('Shared search did not return a public token')
            }
            const nextShareUrl = this.buildPublicSharedSearchUrl(
                result.publicToken,
            )
            this.setState({
                shareUrl: nextShareUrl,
                shareTitle: '',
                shareDescription: '',
            })
            void copyTextToClipboard(
                this.deps.services.clipboard,
                nextShareUrl,
            ).catch(() => undefined)
            await this.loadSharedSearchLinks()
        } catch (error) {
            throw new Error(
                error instanceof Error
                    ? error.message
                    : 'Failed to create shared search link',
            )
        }
    }

    copySharedSearchLink = () => {
        if (!this.state.shareUrl) {
            return
        }

        void copyTextToClipboard(
            this.deps.services.clipboard,
            this.state.shareUrl,
        )
    }

    copyExistingSharedSearchLink = (link: SharedSearchLinkListItem) => {
        void copyTextToClipboard(
            this.deps.services.clipboard,
            this.buildPublicSharedSearchUrl(link.publicToken),
        )
    }

    deleteExistingSharedSearchLink = async (link: SharedSearchLinkListItem) => {
        if (
            !(await this.plugins.confirmation.request(
                'Do you really want to revoke this shared public link?',
            ))
        ) {
            return
        }

        this.setState({
            deletingSharedResourceId: link.sharedResourceId,
            sharedLinksLoadError: null,
        })

        try {
            await this.deps.bgModules.search.deleteSharedSearchLink({
                sharedResourceId: link.sharedResourceId,
            })

            const nextSharedLinks = this.state.sharedLinks.filter(
                (currentLink) =>
                    currentLink.sharedResourceId !== link.sharedResourceId,
            )
            const nextShareUrl =
                this.state.shareUrl ===
                this.buildPublicSharedSearchUrl(link.publicToken)
                    ? undefined
                    : this.state.shareUrl

            this.setState({
                sharedLinks: nextSharedLinks,
                shareUrl: nextShareUrl,
            })
        } catch (error) {
            this.setState({
                sharedLinksLoadError:
                    error instanceof Error
                        ? error.message
                        : 'Failed to revoke shared link',
            })
        } finally {
            this.setState({
                deletingSharedResourceId: null,
            })
        }
    }

    updateExistingSharedSearchLink = async (params: {
        link: SharedSearchLinkListItem
        title?: string
        description?: string
    }) => {
        await this.deps.bgModules.search.updateSharedSearchLinkMetadata({
            sharedResourceId: params.link.sharedResourceId,
            title: params.title,
            description: params.description,
        })

        this.setState({
            sharedLinks: this.state.sharedLinks.map((link) =>
                link.sharedResourceId === params.link.sharedResourceId
                    ? {
                          ...link,
                          title: params.title?.trim() || undefined,
                          description: params.description?.trim() || undefined,
                      }
                    : link,
            ),
        })
    }

    loadVisitedSharedSearchLinks = async () => {
        const signal = this.signal
        const loadPromise = this.pendingVisitedSharedLinksLoad.then(
            async () => {
                if (!signal.aborted) {
                    await this.executeTask('visitedSharedLinksLoad', () =>
                        this.fetchVisitedSharedSearchLinks(),
                    )
                }
            },
        )
        this.pendingVisitedSharedLinksLoad = loadPromise
        await loadPromise
    }

    private async fetchVisitedSharedSearchLinks(): Promise<void> {
        const signal = this.signal
        if (this.currentInputs.globalState.hasAuthSession !== true) {
            this.setState({
                visitedSharedLinks: [],
            })
            this.deps.globalLogic.setVisitedSharedLinks([])
            return
        }

        try {
            const result =
                await this.deps.bgModules.search.listVisitedSharedSearchLinks(
                    {},
                )
            if (signal.aborted) {
                return
            }

            this.setState({
                visitedSharedLinks: result.links,
            })
            this.deps.globalLogic.setVisitedSharedLinks(result.links)
        } catch (error) {
            throw new Error(
                error instanceof Error
                    ? error.message
                    : 'Failed to load visited shared links',
            )
        }
    }

    startEditingVisitedSharedLinkAlias = (link: VisitedSharedLinkListItem) => {
        this.setState({
            editingVisitedSharedResourceId: link.sharedResourceId,
            visitedLinkAliasDraft: link.alias ?? link.title ?? '',
        })
    }

    cancelEditingVisitedSharedLinkAlias = () => {
        this.setState({
            editingVisitedSharedResourceId: null,
            visitedLinkAliasDraft: '',
        })
    }

    setVisitedLinkAliasDraft = (visitedLinkAliasDraft: string) => {
        this.setState({ visitedLinkAliasDraft })
    }

    saveVisitedSharedLinkAlias = async (link: VisitedSharedLinkListItem) => {
        const signal = this.signal
        this.setState({
            savingVisitedSharedResourceId: link.sharedResourceId,
            visitedSharedLinksLoadError: null,
        })

        try {
            await this.deps.bgModules.search.updateVisitedSharedSearchLinkAlias(
                {
                    sharedResourceId: link.sharedResourceId,
                    alias: this.state.visitedLinkAliasDraft,
                },
            )
            if (signal.aborted) {
                return
            }
            const normalizedAlias =
                this.state.visitedLinkAliasDraft.trim() || undefined
            const nextLinks = this.state.visitedSharedLinks.map(
                (currentLink) =>
                    currentLink.sharedResourceId === link.sharedResourceId
                        ? {
                              ...currentLink,
                              alias: normalizedAlias,
                          }
                        : currentLink,
            )

            this.setState({
                visitedSharedLinks: nextLinks,
                editingVisitedSharedResourceId: null,
                visitedLinkAliasDraft: '',
            })
            this.deps.globalLogic.setVisitedSharedLinks(nextLinks)
        } catch (error) {
            if (signal.aborted) {
                return
            }
            this.setState({
                visitedSharedLinksLoadError:
                    error instanceof Error
                        ? error.message
                        : 'Failed to save visited shared link alias',
            })
        } finally {
            if (!signal.aborted) {
                this.setState({ savingVisitedSharedResourceId: null })
            }
        }
    }

    deleteVisitedSharedSearchLink = async (link: VisitedSharedLinkListItem) => {
        const signal = this.signal
        if (
            !(await this.plugins.confirmation.request(
                'Do you want to remove this shared link from your visited list?',
            ))
        ) {
            return
        }

        if (!signal.aborted) {
            this.setState({
                deletingVisitedSharedResourceId: link.sharedResourceId,
                visitedSharedLinksLoadError: null,
            })
        }

        try {
            await this.deps.bgModules.search.deleteVisitedSharedSearchLink({
                sharedResourceId: link.sharedResourceId,
            })
            if (signal.aborted) {
                return
            }

            const nextLinks = this.state.visitedSharedLinks.filter(
                (currentLink) =>
                    currentLink.sharedResourceId !== link.sharedResourceId,
            )
            this.setState({
                visitedSharedLinks: nextLinks,
                pendingVisitedSharedResourceId:
                    this.state.pendingVisitedSharedResourceId ===
                    link.sharedResourceId
                        ? null
                        : this.state.pendingVisitedSharedResourceId,
            })
            this.deps.globalLogic.setVisitedSharedLinks(nextLinks)
        } catch (error) {
            if (signal.aborted) {
                return
            }
            this.setState({
                visitedSharedLinksLoadError:
                    error instanceof Error
                        ? error.message
                        : 'Failed to remove visited shared link',
            })
        } finally {
            if (!signal.aborted) {
                this.setState({ deletingVisitedSharedResourceId: null })
            }
        }
    }

    claimTwitterAccount = async () => {
        const redirectTo = buildTwitterClaimOAuthRedirectUrl(
            typeof window === 'undefined' ? '' : window.location.search,
        )

        await this.executeTask('claimTwitterAccount', async () => {
            try {
                await this.deps.bgModules.auth.requestOAuth('twitter', {
                    redirectTo,
                })
            } catch (error) {
                this.deps.services.logger.error(
                    'Failed to start twitter claim flow',
                    { error },
                )
                throw error
            }
        })
    }

    setSelectedReferenceMode = (selectedReferenceMode: 'chunk' | 'summary') => {
        if (this.state.selectedReferenceMode === selectedReferenceMode) {
            return
        }

        this.summaryRequest.cancel()
        this.setState({
            selectedReferenceMode,
            selectSummaryState: 'pristine',
            selectSummaryError: null,
        })
    }

    toggleResultPreviewMode = () => {
        this.setState({
            resultPreviewMode:
                this.state.resultPreviewMode === 'chunks'
                    ? 'original-content'
                    : 'chunks',
        })
    }

    selectResultEntity = async (entity: SearchResultEntity) => {
        if (this.state.selectedReferenceMode === 'summary') {
            await this.handleSelectSummary(entity)
            return
        }

        this.summaryRequest.cancel()
        this.setState({
            selectSummaryState: 'pristine',
            selectSummaryError: null,
        })
        this.handleSelect(entity)
    }

    setContainerWidth = (containerWidth: number) => {
        if (this.state.containerWidth === containerWidth) {
            return
        }

        if (this.state.viewMode === 'grid') {
            const currentLayout = calculateSearchResultsGridLayout({
                containerWidth: this.state.containerWidth,
                isFullWidthGrid: this.currentInputs.isUnifiedSurface === true,
                maxColumnCount: this.state.gridMaxColumnCount ?? undefined,
            })
            const nextLayout = calculateSearchResultsGridLayout({
                containerWidth,
                isFullWidthGrid: this.currentInputs.isUnifiedSurface === true,
                maxColumnCount: this.state.gridMaxColumnCount ?? undefined,
            })

            if (currentLayout.layoutSignature === nextLayout.layoutSignature) {
                return
            }
        }

        this.setState({ containerWidth })
    }

    setObservedContainerElement = (element: HTMLDivElement | null) => {
        this.observedContainerElement = element
        this.syncContainerResizeObserver()
    }

    protected async onCleanup(): Promise<void> {
        this.inputsReady = false
        this.deps.globalLogic.releaseDeferredBootBundle?.()
        this.pendingExternalAgentRequest?.window?.close()
        this.pendingExternalAgentRequest = null
        // Invalidate callbacks that are waiting for a paint or a background
        // response before disposing this logic instance.
        this.latestFilterSidebarSearchRequestId += 1
        this.latestNamedEntityFilterSearchRequestId += 1
        this.latestWebDomainFilterSearchRequestId += 1
        if (this.pendingTimeRangeSearchTimeout != null) {
            window.clearTimeout(this.pendingTimeRangeSearchTimeout)
            this.pendingTimeRangeSearchTimeout = null
        }
        if (this.pendingNamedEntityFilterSearchTimeout != null) {
            window.clearTimeout(this.pendingNamedEntityFilterSearchTimeout)
            this.pendingNamedEntityFilterSearchTimeout = null
        }
        if (this.pendingWebDomainFilterSearchTimeout != null) {
            window.clearTimeout(this.pendingWebDomainFilterSearchTimeout)
            this.pendingWebDomainFilterSearchTimeout = null
        }
        this.clearPendingContainerWidthUpdate()
        this.unobserveContainerResize?.()
        this.unobserveContainerResize = null
        await this.abortActiveSearchStreams()
    }

    private scheduleTimeRangeSearch = () => {
        if (this.pendingTimeRangeSearchTimeout != null) {
            clearTimeout(this.pendingTimeRangeSearchTimeout)
        }

        this.pendingTimeRangeSearchTimeout = setTimeout(() => {
            this.pendingTimeRangeSearchTimeout = null
            void this.runLatestFilterSidebarSearchAfterUiPaint(() =>
                this.loadContent({ reuseSearchSession: true }),
            )
        }, TIME_RANGE_SEARCH_DEBOUNCE_MS)
    }

    private async waitForFilterSidebarUiPaint(): Promise<void> {
        if (this.signal.aborted) {
            return
        }

        await waitForNextPaint(this.signal)
    }

    private async runLatestFilterSidebarSearchAfterUiPaint(
        runSearch: () => Promise<void>,
    ): Promise<void> {
        const signal = this.signal
        const requestId = ++this.latestFilterSidebarSearchRequestId
        await this.waitForFilterSidebarUiPaint()

        if (
            signal.aborted ||
            requestId !== this.latestFilterSidebarSearchRequestId
        ) {
            return
        }

        await runSearch()
    }

    private applySearchFilterStateUpdates(
        updates: SearchFilterCommitStateUpdates,
        options: {
            resetSelectionView?: boolean
        } = {},
    ): void {
        if (options.resetSelectionView === true) {
            this.setSelectionViewActive(false)
        }

        if (updates.isFiltersOpen != null) {
            this.notifyFiltersOpenChange(updates.isFiltersOpen)
        }

        const {
            collapsedFilterGroups,
            collapsedFilterSections,
            ...stateUpdates
        } = updates
        if (collapsedFilterGroups != null || collapsedFilterSections != null) {
            this.plugins.filterFolding.setFolding({
                ...(collapsedFilterGroups != null
                    ? { collapsedGroups: collapsedFilterGroups }
                    : {}),
                ...(collapsedFilterSections != null
                    ? { collapsedSections: collapsedFilterSections }
                    : {}),
            })
        }
        if (
            stateUpdates.selectedContentScope != null ||
            stateUpdates.selectedViewId != null
        ) {
            this.hasUserChangedContentScope = true
        }
        if (
            stateUpdates.selectedContentScope != null &&
            isPersistedDashboardContentScope(stateUpdates.selectedContentScope)
        ) {
            this.lastNonPageContentScope = stateUpdates.selectedContentScope
        }
        this.setState(stateUpdates)
        this.events.emitDetached({ type: 'stateChanged', state: this.state })
        this.persistDashboardSearchState()
        if (
            updates.isFiltersOpen != null ||
            collapsedFilterGroups != null ||
            collapsedFilterSections != null
        ) {
            this.persistDashboardFilterSidebarState()
        }
    }

    private notifyFiltersOpenChange(isFiltersOpen: boolean): void {
        if (this.state.isFiltersOpen === isFiltersOpen) {
            return
        }

        this.currentInputs.onFiltersToggle?.(isFiltersOpen)
    }

    private async applySearchFilterUpdates(
        updates: SearchFilterCommitStateUpdates,
        options: {
            beforeSearch?: () => Promise<void>
            resetSelectionView?: boolean
            runSearch?: () => Promise<void>
            searchMode?: SearchFilterSearchMode
        } = {},
    ): Promise<void> {
        const signal = this.signal
        // Search-affecting filter controls should pass through this path so
        // the control state can paint before result-list work starts.
        this.applySearchFilterStateUpdates(updates, {
            resetSelectionView: options.resetSelectionView,
        })

        const searchMode = options.searchMode ?? 'deferred'
        if (searchMode === 'none') {
            return
        }
        this.searchPerformance.noteFilterChange()

        if (options.beforeSearch != null) {
            await options.beforeSearch()
        }
        if (signal.aborted) {
            return
        }

        if (searchMode === 'debounced') {
            this.scheduleTimeRangeSearch()
            return
        }

        await this.runLatestFilterSidebarSearchAfterUiPaint(
            options.runSearch ??
                (() => this.loadContent({ reuseSearchSession: true })),
        )
    }

    private async abortActiveSearchStreams(): Promise<void> {
        const activeStreams = [...this.activeSearchStreams]
        this.activeSearchStreams.clear()

        await Promise.allSettled(
            activeStreams.map((stream) => stream.return?.()),
        )
    }

    private resetAnnotationHydrationTracking() {
        this.pendingAnnotationHydrationCount = 0
        this.hasAnnotationHydrationError = false
        this.setState({
            annotationHydrationState: 'idle',
            searchResultNotePresenceByContentEntityId: {},
            browsePendingTagNamesByContentEntityId: {},
            browseReferenceStateByContentEntityId: {},
            searchResultReferencesByContentEntityId: {},
        })
    }

    private beginAnnotationHydration() {
        this.pendingAnnotationHydrationCount += 1
        if (this.state.annotationHydrationState !== 'running') {
            this.setState({
                annotationHydrationState: 'running',
            })
        }
    }

    private settleAnnotationHydration(
        result: 'success' | 'partial-error',
        searchId: number,
    ) {
        if (searchId !== this.latestSearchId) {
            return
        }

        if (this.pendingAnnotationHydrationCount > 0) {
            this.pendingAnnotationHydrationCount -= 1
        }
        if (result === 'partial-error') {
            this.hasAnnotationHydrationError = true
        }
        if (this.pendingAnnotationHydrationCount > 0) {
            this.setState({
                annotationHydrationState: 'running',
            })
            return
        }

        this.setState({
            annotationHydrationState: this.hasAnnotationHydrationError
                ? 'partial-error'
                : 'success',
        })
    }

    private buildFallbackSearchMeta(params: {
        offset?: number
        limit?: number
        results: ContentEntity[]
        meta?: SearchContentMeta
    }): SearchContentMeta {
        return (
            params.meta ?? {
                offset: params.offset ?? 0,
                limit: params.limit ?? DEFAULT_SEARCH_LIMIT,
                returnedCount: params.results.length,
                rerankApplied: false,
                usageMicrosCharged: 0,
                remainingUsageBalance: {
                    usageBalancePaygMicros: 0,
                    usageBalanceSubscriptionMicros: 0,
                    total: 0,
                },
            }
        )
    }

    private async *createSearchEventFallback(params: {
        query?: string
        libraryBrowseCursor?: string
        siteDomains?: string[]
        searchSessionId?: string
        rewriteQuery?: boolean
        forceFullQueryProcessing?: boolean
        debugSearchRetrieval?: boolean
        enableRerank?: boolean
        rerankWindow?: number
        includeFields?: string[]
        excludeFields?: string[]
        tag?: string
        tag_ids?: string[]
        tagMatchStrategy?: 'AND' | 'OR'
        dateFrom?: string
        dateTo?: string
        contentTypes?: ContentType[]
        namedEntityIds?: string[]
        timeRange?: { start?: number; end?: number }
        dateBasis?: 'saved' | 'published'
        sortBy?: 'date-asc' | 'date-desc'
        offset?: number
        limit?: number
        relevanceThreshold?: number
        contentEntityIds?: string[]
        viewIds?: string[]
        scopeExpression?: ViewExpression
        includeUserLibrary?: boolean
        searchMode?: SearchLogicState['searchMode']
    }): AsyncIterableIterator<SearchStreamEvent> {
        const response = await this.deps.bgModules.search.searchContent(params)
        const meta = this.buildFallbackSearchMeta({
            offset: params.offset,
            limit: params.limit,
            results: response.results,
            meta: response.meta,
        })

        yield {
            type: 'results',
            results: response.results,
            referencesByResultId: response.referencesByResultId,
            referencedEntities: response.referencedEntities,
            referencedTags: response.referencedTags,
            chunkContextsByResultId: response.chunkContextsByResultId,
            chunkMatchContextsByResultId: response.chunkMatchContextsByResultId,
            meta: {
                offset: meta.offset,
                limit: meta.limit,
                returnedCount: meta.returnedCount,
                hasMore: meta.hasMore,
                nextLibraryBrowseCursor: meta.nextLibraryBrowseCursor,
                searchSessionId: meta.searchSessionId,
                searchSessionExpiresAt: meta.searchSessionExpiresAt,
                searchSessionReused: meta.searchSessionReused,
                searchRewriteStatus: meta.searchRewriteStatus,
                searchRewriteWarning: meta.searchRewriteWarning,
                searchQualityWarning: meta.searchQualityWarning,
                searchPaginationWarning: meta.searchPaginationWarning,
            },
        }

        yield {
            type: 'complete',
            meta,
        }
    }

    private async *createSharedSearchEventFallback(params: {
        tag_ids?: string[]
        contentTypes?: ContentType[]
        namedEntityIds?: string[]
        timeRange?: { start?: number; end?: number }
        sortBy?: 'date-asc' | 'date-desc'
        offset?: number
        limit?: number
    }): AsyncIterableIterator<SearchStreamEvent> {
        if (!this.currentInputs.sharedSearchScope) {
            throw new Error('Shared search scope is required')
        }

        const publicToken = this.getSharedSearchToken()
        const response = publicToken
            ? await this.deps.bgModules.search.searchContent({
                  publicToken,
                  tag_ids: params.tag_ids,
                  contentTypes: params.contentTypes,
                  timeRange: params.timeRange,
                  sortBy: params.sortBy,
                  offset: params.offset,
                  limit: params.limit,
                  includeNotes:
                      this.currentInputs.sharedSearchScope.definition
                          .includeNotes,
                  includeChunkContext: true,
              })
            : await this.deps.bgModules.search.executeSharedSearch({
                  sharedResourceId:
                      this.currentInputs.sharedSearchScope.sharedResourceId,
                  refinement: {
                      tag_ids: params.tag_ids,
                      contentTypes: params.contentTypes,
                      timeRange: params.timeRange,
                      sortBy: params.sortBy,
                      offset: params.offset,
                      limit: params.limit,
                      includeChunkContext: true,
                  },
              })
        const meta = this.buildFallbackSearchMeta({
            offset: params.offset,
            limit: params.limit,
            results: response.results,
            meta: response.meta,
        })

        yield {
            type: 'results',
            results: response.results,
            referencesByResultId: response.referencesByResultId,
            referencedEntities: response.referencedEntities,
            referencedTags: response.referencedTags,
            chunkContextsByResultId: response.chunkContextsByResultId,
            chunkMatchContextsByResultId: response.chunkMatchContextsByResultId,
            meta: {
                offset: meta.offset,
                limit: meta.limit,
                returnedCount: meta.returnedCount,
                hasMore: meta.hasMore,
                searchSessionId: meta.searchSessionId,
                searchSessionExpiresAt: meta.searchSessionExpiresAt,
                searchSessionReused: meta.searchSessionReused,
                searchRewriteStatus: meta.searchRewriteStatus,
                searchRewriteWarning: meta.searchRewriteWarning,
                searchQualityWarning: meta.searchQualityWarning,
                searchPaginationWarning: meta.searchPaginationWarning,
            },
        }

        yield {
            type: 'complete',
            meta,
        }
    }

    private getSharedSearchToken(): string | undefined {
        if (typeof window === 'undefined') {
            return undefined
        }

        return (
            this.currentInputs.sharedSearchToken?.trim() ||
            new URLSearchParams(window.location.search).get('t')?.trim() ||
            undefined
        )
    }

    private getSearchEventStream(params: {
        query?: string
        libraryBrowseCursor?: string
        siteDomains?: string[]
        searchSessionId?: string
        searchRequestId?: string
        reuseSearchSession?: boolean
        rewriteQuery?: boolean
        forceFullQueryProcessing?: boolean
        debugSearchRetrieval?: boolean
        enableRerank?: boolean
        rerankWindow?: number
        includeFields?: string[]
        excludeFields?: string[]
        tag?: string
        tag_ids?: string[]
        tagMatchStrategy?: 'AND' | 'OR'
        dateFrom?: string
        dateTo?: string
        contentTypes?: ContentType[]
        namedEntityIds?: string[]
        timeRange?: { start?: number; end?: number }
        dateBasis?: 'saved' | 'published'
        sortBy?: 'date-asc' | 'date-desc'
        offset?: number
        limit?: number
        relevanceThreshold?: number
        contentEntityIds?: string[]
        viewIds?: string[]
        scopeExpression?: ViewExpression
        includeUserLibrary?: boolean
        searchMode?: SearchLogicState['searchMode']
    }): AsyncIterableIterator<SearchStreamEvent> {
        const scopedParams = this.withTwitterBotDashboardTid(params)

        if (this.currentInputs.sharedSearchScope) {
            return this.createSharedSearchEventFallback({
                tag_ids: scopedParams.tag_ids,
                contentTypes: scopedParams.contentTypes,
                timeRange: scopedParams.timeRange,
                sortBy: scopedParams.sortBy,
                offset: scopedParams.offset,
                limit: scopedParams.limit,
            })
        }
        const streamSearchContent =
            this.deps.bgModules.search.streamSearchContent

        if (typeof streamSearchContent === 'function') {
            const stream = streamSearchContent(scopedParams)
            if (
                stream &&
                typeof stream === 'object' &&
                Symbol.asyncIterator in stream
            ) {
                // The background can run in a separate JS context. Throttle
                // activation here as soon as the UI dispatches the search.
                recordDashboardSearchActivity()
                return stream
            }
        }

        return this.createSearchEventFallback(scopedParams)
    }

    private async processSearchReferencePayload(params: {
        resultEntities: SearchResultEntity[]
        annotationEntities: ContentEntity[]
        extraEntities: ContentEntity[]
        referencedEntities: ContentEntity[]
        referencesByContentEntityId: ExtUIContextType['globalState']['referencesByContentEntityId']
        searchId: number
    }): Promise<void> {
        if (this.signal.aborted || params.searchId !== this.latestSearchId) {
            return
        }

        const relatedEntities = [
            ...params.extraEntities,
            ...params.referencedEntities,
        ]
        const patchedResultsById = new Map(
            relatedEntities.map((entity) => [entity.id, entity]),
        )
        const patchedFilteredResults = this.state.filteredResults.map(
            (result) => {
                const patchedEntity = patchedResultsById.get(result.id)
                if (!patchedEntity) {
                    return result
                }
                const typedPatchedEntity = patchedEntity as SearchResultEntity
                return {
                    ...patchedEntity,
                    ...(result.searchChunkContext != null &&
                    typedPatchedEntity.searchChunkContext == null
                        ? { searchChunkContext: result.searchChunkContext }
                        : {}),
                    ...(result.searchChunkMatches != null &&
                    typedPatchedEntity.searchChunkMatches == null
                        ? { searchChunkMatches: result.searchChunkMatches }
                        : {}),
                }
            },
        )
        const hasPatchedVisibleResults = patchedFilteredResults.some(
            (result, index) => result !== this.state.filteredResults[index],
        )

        if (hasPatchedVisibleResults) {
            this.setState({
                filteredResults: patchedFilteredResults,
            })
        }

        const nestedTargetEntities = this.collectNestedTargetEntities(
            [],
            relatedEntities,
        )
        const visibleEntityIds = new Set(
            [...params.resultEntities, ...params.annotationEntities].map(
                (entity) => entity.id,
            ),
        )
        const entities = [...relatedEntities, ...nestedTargetEntities].filter(
            (entity) => !visibleEntityIds.has(entity.id),
        )

        if (
            entities.length > 0 ||
            Object.keys(params.referencesByContentEntityId).length > 0
        ) {
            this.deps.globalLogic.addContentEntitiesAndReferencesToCache({
                entities,
                referencesByContentEntityId: params.referencesByContentEntityId,
            })
        }

        try {
            await this.hydrateMissingTagEntities(entities, params.searchId)
        } catch (error) {
            this.deps.services.logger.error(
                'Failed to hydrate tag entities for streamed annotation context',
                { error },
            )
        }
    }

    private async processSearchRelatedAnnotations(params: {
        annotationEntities: ContentEntity[]
        searchId: number
    }): Promise<void> {
        if (this.signal.aborted || params.searchId !== this.latestSearchId) {
            return
        }

        if (params.annotationEntities.length > 0) {
            this.deps.globalLogic.addContentEntitiesToCache(
                params.annotationEntities,
            )
        }

        if (params.annotationEntities.length === 0) {
            return
        }

        try {
            await this.hydrateMissingTagEntities(
                params.annotationEntities,
                params.searchId,
            )
        } catch (error) {
            this.deps.services.logger.error(
                'Failed to hydrate tag entities for search annotations',
                { error },
            )
        }
    }

    private async hydrateSearchResultRelatedContent(params: {
        results: SearchResultEntity[]
        searchId: number
    }): Promise<void> {
        const signal = this.signal
        if (params.results.length === 0) {
            if (params.searchId === this.latestSearchId) {
                this.setState({
                    annotationHydrationState: this.hasAnnotationHydrationError
                        ? 'partial-error'
                        : 'success',
                })
            }
            return
        }

        this.beginAnnotationHydration()

        try {
            const [relatedContent, notePresence] = await Promise.all([
                this.deps.bgModules.search.enrichSearchResultsRelatedContent({
                    results: params.results,
                }),
                this.deps.bgModules.search.loadSearchResultNotePresence({
                    results: params.results,
                }),
            ])
            if (signal.aborted || params.searchId !== this.latestSearchId) {
                return
            }
            const filteredRelatedContent =
                this.filterRelatedContentByAllowedTypes({
                    results: params.results,
                    relatedContent,
                })

            await this.processSearchRelatedAnnotations({
                annotationEntities: filteredRelatedContent.annotationEntities,
                searchId: params.searchId,
            })
            await this.processSearchReferencePayload({
                resultEntities: params.results,
                annotationEntities: filteredRelatedContent.annotationEntities,
                extraEntities: filteredRelatedContent.extraEntities,
                referencedEntities: filteredRelatedContent.referencedEntities,
                referencesByContentEntityId:
                    filteredRelatedContent.referencesByContentEntityId,
                searchId: params.searchId,
            })
            if (signal.aborted || params.searchId !== this.latestSearchId) {
                return
            }

            this.setState({
                searchResultNotePresenceByContentEntityId: {
                    ...this.state.searchResultNotePresenceByContentEntityId,
                    ...notePresence,
                },
            })
            this.settleAnnotationHydration('success', params.searchId)
        } catch (error) {
            this.deps.services.logger.error(
                'Failed to hydrate search result related content',
                { error },
            )
            this.settleAnnotationHydration('partial-error', params.searchId)
        }
    }

    private filterRelatedContentByAllowedTypes(params: {
        results: SearchResultEntity[]
        relatedContent: Awaited<
            ReturnType<
                SearchLogicDependencies['bgModules']['search']['enrichSearchResultsRelatedContent']
            >
        >
    }): Awaited<
        ReturnType<
            SearchLogicDependencies['bgModules']['search']['enrichSearchResultsRelatedContent']
        >
    > {
        const allowedTypes = this.currentInputs.relatedContentTypes
        if (!allowedTypes || allowedTypes.length === 0) {
            return params.relatedContent
        }

        const allowedTypeSet = new Set<ContentType>(allowedTypes)
        const annotationIds = new Set(
            [...params.results, ...params.relatedContent.annotationEntities]
                .filter((entity) => entity.type === 'annotation')
                .map((annotation) => annotation.id),
        )
        const annotationReferenceIds = new Set<string>()
        for (const [contentEntityId, references] of Object.entries(
            params.relatedContent.referencesByContentEntityId,
        )) {
            if (!annotationIds.has(contentEntityId)) {
                continue
            }
            for (const referenceId of getContentEntityReferenceIds(
                references.contentEntityIds,
            )) {
                annotationReferenceIds.add(referenceId)
            }
        }
        const knownRelatedEntities = new Map<string, ContentEntity>()
        for (const entity of [
            ...params.results,
            ...params.relatedContent.annotationEntities,
            ...params.relatedContent.extraEntities,
            ...params.relatedContent.referencedEntities,
            ...Object.values(
                this.deps.globalLogic.state.contentEntities,
            ).filter(isPersistedContentEntity),
        ]) {
            knownRelatedEntities.set(entity.id, entity)
        }

        const isAllowedRelatedId = (id: string): boolean => {
            const entity = knownRelatedEntities.get(id)
            return (
                entity != null &&
                (allowedTypeSet.has(entity.type) ||
                    (entity.type === 'selector' &&
                        annotationReferenceIds.has(entity.id)))
            )
        }
        const filterEntities = (entities: ContentEntity[]): ContentEntity[] =>
            entities.filter(
                (entity) =>
                    allowedTypeSet.has(entity.type) ||
                    (entity.type === 'selector' &&
                        annotationReferenceIds.has(entity.id)),
            )
        const referencesByContentEntityId: typeof params.relatedContent.referencesByContentEntityId =
            {}
        for (const [contentEntityId, references] of Object.entries(
            params.relatedContent.referencesByContentEntityId,
        )) {
            const contentEntityIds = references.contentEntityIds.filter(
                (reference) => isAllowedRelatedId(reference.id),
            )
            if (
                contentEntityIds.length === 0 &&
                references.tagIds.length === 0
            ) {
                continue
            }
            referencesByContentEntityId[contentEntityId] = {
                ...references,
                contentEntityIds,
            }
        }

        return {
            ...params.relatedContent,
            extraEntities: filterEntities(params.relatedContent.extraEntities),
            referencedEntities: filterEntities(
                params.relatedContent.referencedEntities,
            ),
            annotationEntities: filterEntities(
                params.relatedContent.annotationEntities,
            ),
            referencesByContentEntityId,
        }
    }

    private hydrateSearchResultRelationships(params: {
        results: SearchResultEntity[]
        searchId: number
    }): void {
        void this.hydrateSearchResultRelatedContent({
            results: params.results,
            searchId: params.searchId,
        })
    }

    private async startStreamedSearch(
        params: {
            query?: string
            libraryBrowseCursor?: string
            siteDomains?: string[]
            searchSessionId?: string
            reuseSearchSession?: boolean
            debugSearchRetrieval?: boolean
            enableRerank?: boolean
            rerankWindow?: number
            tag_ids?: string[]
            contentTypes?: ContentType[]
            namedEntityIds?: string[]
            contentEntityIds?: string[]
            viewIds?: string[]
            scopeExpression?: ViewExpression
            includeUserLibrary?: boolean
            searchMode?: SearchLogicState['searchMode']
            sortBy?: 'date-asc' | 'date-desc'
            timeRange?: { start?: number; end?: number }
            relevanceThreshold?: number
            includeChunkContext?: boolean
            offset: number
            limit: number
        },
        options: {
            query: string
            searchId: number
            mode: 'replace' | 'append'
            persistForBoot?: boolean
            performanceRequestId?: string | null
        },
    ): Promise<void> {
        const signal = this.signal
        if (signal.aborted || options.searchId !== this.latestSearchId) {
            return
        }
        if (options.mode === 'replace') {
            this.libraryBrowseCursor = undefined
            this.setState({
                searchQualityWarning: undefined,
                searchPaginationWarning: undefined,
            })
        }

        const requestParams = {
            ...params,
            ...this.searchPerformance.getRequestParams(
                options.performanceRequestId,
            ),
            // Request time bounds honor the saved/published date basis. View
            // expressions retain their separate content-created semantics.
            timeRange: params.timeRange ?? this.getPostViewSearchTimeRange(),
            debugSearchRetrieval:
                params.debugSearchRetrieval === true || SHOULD_LOG_SEARCH_DEBUG,
        }
        if (options.persistForBoot) {
            this.persistBootSearchParams(requestParams)
        }
        const debugRequest = {
            searchId: options.searchId,
            mode: options.mode,
            query: options.query,
            searchMode: requestParams.searchMode,
            searchDepthMode: this.state.searchDepthMode,
            requestedSearchSessionId: requestParams.searchSessionId,
            activeSearchSessionId: this.state.activeSearchSessionId,
            activeSearchNextOffset: this.state.activeSearchNextOffset,
            offset: requestParams.offset,
            limit: requestParams.limit,
            enableRerank: requestParams.enableRerank,
            rerankWindow: requestParams.rerankWindow,
            sortBy: requestParams.sortBy,
            relevanceThreshold: requestParams.relevanceThreshold,
            debugSearchRetrieval: requestParams.debugSearchRetrieval,
        }

        logSearchDebug('request', debugRequest)

        this.searchPerformance.markRequestStart(options.performanceRequestId)
        const iterator =
            this.getSearchEventStream(requestParams)[Symbol.asyncIterator]()
        this.activeSearchStreams.add(iterator)

        let hasProcessedInitialResults = false
        let browsePage: SearchResultEntity[] | undefined
        let browseReferencesPending = false
        let browseCompleted = false
        const settleBrowseTags = () => {
            const pending = {
                ...this.state.browsePendingTagNamesByContentEntityId,
            }
            for (const row of browsePage ?? []) {
                delete pending[row.id]
            }
            this.setState({ browsePendingTagNamesByContentEntityId: pending })
        }
        const settleBrowseReferences = (failed: boolean) => {
            browseReferencesPending = false
            const referenceStates = {
                ...this.state.browseReferenceStateByContentEntityId,
            }
            for (const row of browsePage ?? []) {
                if (referenceStates[row.id] !== 'running') continue
                if (failed) referenceStates[row.id] = 'partial-error'
                else delete referenceStates[row.id]
            }
            this.setState({
                browseReferenceStateByContentEntityId: referenceStates,
            })
            this.settleAnnotationHydration(
                failed ? 'partial-error' : 'success',
                options.searchId,
            )
        }
        let latestDisplayedResultIdsForDebug: string[] = []
        let resolveInitialResults!: () => void
        let rejectInitialResults!: (reason?: unknown) => void

        const initialResultsPromise = new Promise<void>((resolve, reject) => {
            resolveInitialResults = resolve
            rejectInitialResults = reject
        })
        const stopStream = () => {
            resolveInitialResults()
            void iterator.return?.().catch(() => undefined)
        }
        signal.addEventListener('abort', stopStream, { once: true })

        void (async () => {
            try {
                while (!signal.aborted) {
                    const { value: event, done } = await iterator.next()
                    if (
                        signal.aborted ||
                        options.searchId !== this.latestSearchId
                    ) {
                        resolveInitialResults()
                        return
                    }
                    if (done || !event) {
                        break
                    }

                    if (event.type === 'results') {
                        const returnedCount =
                            event.meta?.returnedCount ?? event.results.length
                        const hasMore =
                            event.meta?.hasMore ??
                            returnedCount >= requestParams.limit
                        const processed = this.processSearchResults(
                            event.results,
                            options.query,
                            options.searchId,
                            undefined,
                            event.referencedEntities,
                            event.referencesByResultId,
                            event.referencedTags != null
                                ? hydrateCompactTagEntities(
                                      event.referencedTags,
                                      this.deps.globalLogic.state.user?.id,
                                  )
                                : undefined,
                            event.chunkContextsByResultId,
                            event.chunkMatchContextsByResultId,
                        )

                        if (
                            !processed ||
                            options.searchId !== this.latestSearchId
                        ) {
                            resolveInitialResults()
                            return
                        }

                        this.libraryBrowseCursor =
                            event.meta?.nextLibraryBrowseCursor
                        if (event.browseDetailsFollow) {
                            processed.results = processed.results.map(
                                (row) => ({
                                    ...row,
                                    hasStreamedBrowseDetails: true,
                                }),
                            )
                            browsePage = processed.results
                            if (browsePage.length) {
                                const pending = {
                                    ...this.state
                                        .browsePendingTagNamesByContentEntityId,
                                }
                                const referenceStates = {
                                    ...this.state
                                        .browseReferenceStateByContentEntityId,
                                }
                                for (const row of browsePage) {
                                    if (row.tag_ids?.length)
                                        pending[row.id] = true
                                    if (
                                        row.type === 'annotation' ||
                                        row.type === 'selector'
                                    ) {
                                        referenceStates[row.id] = 'running'
                                    }
                                }
                                this.setState({
                                    browsePendingTagNamesByContentEntityId:
                                        pending,
                                    browseReferenceStateByContentEntityId:
                                        referenceStates,
                                })
                                this.beginAnnotationHydration()
                                browseReferencesPending = true
                            }
                        }
                        let displayedResultsForDebug = processed.results
                        let duplicateResultIdsForDebug: string[] = []

                        if (options.mode === 'replace') {
                            this.setState({
                                ...(browsePage
                                    ? {
                                          loadState: 'success',
                                          errorMessage: null,
                                      }
                                    : {}),
                                filteredResults: processed.results,
                                snippets: processed.snippets,
                                selectedIndex: undefined,
                                resultsScrollResetSearchId: options.searchId,
                                canLoadMore: hasMore,
                                activeSearchSessionId:
                                    event.meta?.searchSessionId,
                                activeSearchNextOffset: event.meta?.nextOffset,
                                searchQualityWarning:
                                    event.meta?.searchQualityWarning,
                                searchPaginationWarning:
                                    event.meta?.searchPaginationWarning,
                            })
                            this.removePendingSearchEntriesForResultIds(
                                processed.results.map((result) => result.id),
                            )
                        } else {
                            if (processed.results.length === 0) {
                                this.setState({
                                    canLoadMore: hasMore,
                                    loadMoreState: 'success',
                                    activeSearchNextOffset:
                                        event.meta?.nextOffset ??
                                        this.state.activeSearchNextOffset,
                                })
                            } else {
                                const existingResultIds = new Set(
                                    this.state.filteredResults.map(
                                        (result) => result.id,
                                    ),
                                )
                                const dedupedResults = processed.results.filter(
                                    (result) =>
                                        !existingResultIds.has(result.id),
                                )
                                displayedResultsForDebug = dedupedResults
                                duplicateResultIdsForDebug = processed.results
                                    .filter((result) =>
                                        existingResultIds.has(result.id),
                                    )
                                    .map((result) => result.id)
                                this.setState({
                                    filteredResults: [
                                        ...this.state.filteredResults,
                                        ...dedupedResults,
                                    ],
                                    snippets: {
                                        ...this.state.snippets,
                                        ...processed.snippets,
                                    },
                                    canLoadMore: hasMore,
                                    loadMoreState: 'success',
                                    activeSearchSessionId:
                                        event.meta?.searchSessionId ??
                                        this.state.activeSearchSessionId,
                                    activeSearchNextOffset:
                                        event.meta?.nextOffset ??
                                        this.state.activeSearchNextOffset,
                                })
                                this.removePendingSearchEntriesForResultIds(
                                    dedupedResults.map((result) => result.id),
                                )
                            }
                        }
                        this.searchPerformance.markResults(
                            options.performanceRequestId,
                            displayedResultsForDebug,
                        )

                        latestDisplayedResultIdsForDebug =
                            displayedResultsForDebug.map((result) => result.id)
                        logSearchDebug('results', {
                            request: debugRequest,
                            responseMeta: event.meta,
                            rawResults: event.results,
                            rawResultIds: event.results.map(
                                (result) => result.id,
                            ),
                            processedResults: processed.results,
                            processedResultIds: processed.results.map(
                                (result) => result.id,
                            ),
                            displayedResults: displayedResultsForDebug,
                            displayedResultIds:
                                latestDisplayedResultIdsForDebug,
                            duplicateResultIdsRemoved:
                                duplicateResultIdsForDebug,
                        })

                        hasProcessedInitialResults = true
                        resolveInitialResults()
                        if (!event.browseDetailsFollow) {
                            this.hydrateSearchResultOptionalData({
                                results: processed.results,
                                referencedEntities: event.referencedEntities,
                                searchId: options.searchId,
                            })
                        }
                        continue
                    }

                    if (browsePage && event.type === 'browse_tags') {
                        this.deps.globalLogic.plugins.tags.cacheTagEntities(
                            hydrateCompactTagEntities(
                                event.tags,
                                this.deps.globalLogic.state.user?.id,
                            ),
                        )
                        settleBrowseTags()
                        continue
                    }
                    if (browsePage && event.type === 'browse_references') {
                        const related = this.filterRelatedContentByAllowedTypes(
                            {
                                results: browsePage,
                                relatedContent: {
                                    ...createEmptySearchResultsRelatedContent(),
                                    referencedEntities:
                                        event.referencedEntities,
                                    referencesByContentEntityId:
                                        event.referencesByResultId,
                                },
                            },
                        )
                        const visibleIds = new Set(
                            this.state.filteredResults.map((row) => row.id),
                        )
                        this.deps.globalLogic.addContentEntitiesAndReferencesToCache(
                            {
                                entities: [
                                    ...related.referencedEntities,
                                    ...this.collectNestedTargetEntities(
                                        related.referencedEntities,
                                    ),
                                ].filter((row) => !visibleIds.has(row.id)),
                                referencesByContentEntityId:
                                    related.referencesByContentEntityId,
                            },
                        )
                        settleBrowseReferences(false)
                        continue
                    }
                    if (browsePage && event.type === 'browse_note_presence') {
                        this.setState({
                            searchResultNotePresenceByContentEntityId: {
                                ...this.state
                                    .searchResultNotePresenceByContentEntityId,
                                ...event.notePresence,
                            },
                        })
                        continue
                    }
                    if (browsePage && event.type === 'browse_detail_error') {
                        if (event.detail === 'tags') settleBrowseTags()
                        if (event.detail === 'references') {
                            settleBrowseReferences(true)
                        }
                        this.setState({
                            errorMessage:
                                'Some card details could not be loaded.',
                        })
                        continue
                    }
                    if (
                        event.type === 'chunk_contexts' &&
                        options.searchId === this.latestSearchId
                    ) {
                        const updatedResultIds =
                            this.applyStreamedChunkContexts({
                                chunkContextsByResultId:
                                    event.chunkContextsByResultId,
                                chunkMatchContextsByResultId:
                                    event.chunkMatchContextsByResultId,
                                query: options.query,
                                searchId: options.searchId,
                            })
                        logSearchDebug('chunk_contexts', {
                            request: debugRequest,
                            responseMeta: event.meta,
                            updatedResultIds,
                        })
                        continue
                    }

                    if (
                        event.type === 'complete' &&
                        options.searchId === this.latestSearchId
                    ) {
                        const nextState: Partial<SearchLogicState> = {}
                        browseCompleted = true
                        if (options.mode === 'replace' && !browsePage) {
                            nextState.loadState = 'success'
                            nextState.errorMessage = null
                            nextState.canLoadMore =
                                event.meta?.hasMore ??
                                (event.meta?.returnedCount ?? 0) >=
                                    requestParams.limit
                            nextState.activeSearchSessionId =
                                event.meta?.searchSessionId
                            nextState.activeSearchNextOffset =
                                event.meta?.nextOffset
                            nextState.searchQualityWarning =
                                event.meta?.searchQualityWarning
                            nextState.searchPaginationWarning =
                                event.meta?.searchPaginationWarning

                            if (!hasProcessedInitialResults) {
                                nextState.filteredResults = []
                                nextState.snippets = {}
                                nextState.selectedIndex = undefined
                            }
                        }

                        if (this.pendingAnnotationHydrationCount === 0) {
                            nextState.annotationHydrationState = this
                                .hasAnnotationHydrationError
                                ? 'partial-error'
                                : 'success'
                        }

                        this.setState(nextState)
                        this.searchPerformance.markComplete(
                            options.performanceRequestId,
                            event.meta?.serverTiming,
                        )
                        if (options.mode === 'replace') {
                            this.markInitialSearchSettled()
                        }
                        logSearchDebug('complete', {
                            request: debugRequest,
                            responseMeta: event.meta,
                            displayedResultIds:
                                latestDisplayedResultIdsForDebug,
                        })
                    }
                }

                if (signal.aborted) {
                    return
                }
                if (
                    browsePage &&
                    !browseCompleted &&
                    options.searchId === this.latestSearchId
                ) {
                    throw new Error(
                        'Library browse stream closed before completion',
                    )
                }
                if (!hasProcessedInitialResults) {
                    if (
                        options.mode === 'replace' &&
                        options.searchId === this.latestSearchId
                    ) {
                        this.setState({
                            filteredResults: [],
                            snippets: {},
                            selectedIndex: undefined,
                            canLoadMore: false,
                            loadState: 'success',
                            errorMessage: null,
                        })
                    }
                    this.searchPerformance.markResults(
                        options.performanceRequestId,
                        [],
                    )
                    resolveInitialResults()
                } else if (
                    options.mode === 'replace' &&
                    options.searchId === this.latestSearchId &&
                    this.state.loadState === 'running'
                ) {
                    this.setState({
                        loadState: 'success',
                        errorMessage: null,
                    })
                }
            } catch (error) {
                if (signal.aborted) {
                    resolveInitialResults()
                    return
                }
                if (!hasProcessedInitialResults) {
                    rejectInitialResults(error)
                    return
                }
                if (browsePage && options.searchId === this.latestSearchId) {
                    settleBrowseTags()
                    if (browseReferencesPending) settleBrowseReferences(true)
                    this.deps.bgModules.errorHandling.events.emitDetached({
                        type: 'captureError',
                        error,
                        options: {
                            context: 'library-browse-stream-interrupted',
                            errorClass: 'yellow',
                        },
                    })
                    this.setState({
                        errorMessage: 'Some card details could not be loaded.',
                    })
                    return
                }

                this.deps.services.logger.error(
                    'Search stream failed after initial results',
                    { error },
                )
                if (
                    options.mode === 'replace' &&
                    options.searchId === this.latestSearchId
                ) {
                    this.setState({
                        loadState: 'success',
                        errorMessage: null,
                    })
                }
            } finally {
                signal.removeEventListener('abort', stopStream)
                if (
                    this.activeSearchStreams.delete(iterator) &&
                    !signal.aborted
                ) {
                    stopStream()
                }
                if (
                    !signal.aborted &&
                    options.searchId === this.latestSearchId &&
                    options.mode === 'replace'
                ) {
                    this.markInitialSearchSettled()
                }
            }
        })()

        return initialResultsPromise
    }

    async recordUrlIngestionFailure(params: {
        url: string
        normalized_url?: string
        content_type: FailedUrlInboxEntry['content_type']
        source: FailedUrlInboxEntry['source']
        failure_code?: string
        failure_message: string
    }) {
        void params
        await this.loadFailedUrlInboxEntries()
    }

    async recordUrlIngestionSuccess(params: {
        normalizedUrl: string
    }): Promise<void> {
        await this.deps.bgModules.pageInteractions.deleteFailedUrlInboxEntryByNormalizedUrl(
            {
                normalizedUrl: params.normalizedUrl,
            },
        )
        this.setState({
            failedUrlInboxEntries: this.state.failedUrlInboxEntries.filter(
                (entry) => entry.normalized_url !== params.normalizedUrl,
            ),
        })
    }

    async importSharedUrls(
        urls: string[],
        tagIds: string[] = [],
    ): Promise<void> {
        await this.deps.globalLogic.importDashboardUrls({
            urls,
            tagIds,
            source: 'dashboard-manual',
            trigger: 'search-bar',
        })
    }

    retryFailedUrlInboxEntry = async (params: {
        id: string
        url: string
    }): Promise<void> => {
        const failedEntry = this.state.failedUrlInboxEntries.find(
            (entry) => entry.id === params.id,
        )

        this.setState({
            failedUrlInboxEntries: this.state.failedUrlInboxEntries.filter(
                (entry) => entry.id !== params.id,
            ),
        })

        try {
            if (!isUuidString(params.id)) {
                const trigger =
                    this.deps.globalLogic.getPendingUrlImportTrigger(
                        params.id,
                    ) ?? 'add-content'
                this.deps.globalLogic.removePendingUrlImportByFailedInboxId(
                    params.id,
                )
                this.removePendingSearchEntriesForUrl(params.url)
                this.removePendingSearchEntryResult({
                    id: params.id,
                    url: params.url,
                })
                await this.deps.globalLogic.importDashboardUrls({
                    urls: [params.url],
                    source: failedEntry?.source ?? 'dashboard-manual',
                    trigger,
                })
                return
            }
            const importedEntity =
                await this.deps.bgModules.pageInteractions.retryFailedUrlInboxEntry(
                    { id: params.id },
                )
            this.deps.globalLogic.addContentEntitiesToCache([importedEntity])
            this.removePendingSearchEntriesForUrl(params.url)
            this.removePendingSearchEntryResult({
                id: params.id,
                url: params.url,
            })
            await this.recordUrlIngestionSuccess({
                normalizedUrl:
                    failedEntry?.normalized_url ?? normalizeUrl(params.url),
            })
        } catch (error) {
            await this.loadFailedUrlInboxEntries()
            throw error
        }
    }

    readonly failedUrlInboxAnchor = new DomHost<HTMLButtonElement>()

    setIsFailedUrlInboxPopoverOpen = (
        isFailedUrlInboxPopoverOpen: boolean,
    ): void =>
        this.setState({
            isFailedUrlInboxPopoverOpen,
        })

    removeFailedUrlInboxEntry = async (id: string): Promise<void> => {
        if (this.state.deletingFailedUrlInboxEntryIds.includes(id)) {
            return
        }

        this.setState({
            deletingFailedUrlInboxEntryIds: [
                ...this.state.deletingFailedUrlInboxEntryIds,
                id,
            ],
        })

        try {
            if (isUuidString(id)) {
                await this.deps.bgModules.pageInteractions.deleteFailedUrlInboxEntry(
                    { id },
                )
            } else {
                await this.deps.bgModules.pageInteractions.deleteFailedUrlInboxEntryByNormalizedUrl(
                    { normalizedUrl: id },
                )
            }
            this.deps.globalLogic.removePendingUrlImportByFailedInboxId(id)
            this.setState({
                failedUrlInboxEntries: this.state.failedUrlInboxEntries.filter(
                    (entry) => entry.id !== id,
                ),
                filteredResults: this.state.filteredResults.filter(
                    (result) =>
                        result.pendingSearchEntryFailedUrlInboxEntryId !== id,
                ),
            })
        } catch (error) {
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'failed-url-inbox-entry-deletion-failed',
                    errorClass: 'yellow',
                },
            })
            this.currentInputs.events.emitDetached({
                type: 'showError',
                errorCategory: 'red',
                message: isFetchTransportError(error)
                    ? 'Connection failed. Try again.'
                    : normalizeErrorMessage(
                          error,
                          'Failed to remove saved URL',
                      ),
            })
        } finally {
            this.setState({
                deletingFailedUrlInboxEntryIds:
                    this.state.deletingFailedUrlInboxEntryIds.filter(
                        (entryId) => entryId !== id,
                    ),
            })
        }
    }

    async importSharedUrl(
        url: string,
        tagIds: string[] = [],
        expectedUserId?: string,
    ): Promise<void> {
        await this.deps.globalLogic.importDashboardUrls({
            urls: [url],
            tagIds,
            source: 'mobile-share',
            expectedUserId,
        })
    }

    updateDragSelection(
        current: { x: number; y: number },
        selectedIdsUnderLasso: string[],
    ) {
        if (!this.state.dragSelection) return

        const { mode, initialSelectedIds, start } = this.state.dragSelection
        let nextSelectedContentIds: string[]

        if (mode === 'replace') {
            nextSelectedContentIds = selectedIdsUnderLasso
        } else if (mode === 'remove') {
            const selectedSet = new Set(initialSelectedIds)
            selectedIdsUnderLasso.forEach((id) => selectedSet.delete(id))
            nextSelectedContentIds = Array.from(selectedSet)
        } else {
            nextSelectedContentIds = [
                ...new Set([...initialSelectedIds, ...selectedIdsUnderLasso]),
            ]
        }

        if (this.currentInputs.selectionController != null) {
            this.currentInputs.selectionController.setSelectedContentIds(
                nextSelectedContentIds,
                {
                    persist: false,
                },
            )
            // The pointer position is not written to state here: nothing
            // reads `dragSelection.current`, and a write per pointer update
            // would re-render the whole search tree while dragging.
            return
        }

        this.setState({
            dragSelection: {
                start,
                current,
                mode,
                initialSelectedIds,
            },
            selectedContentIds: nextSelectedContentIds,
        })
    }

    cancelDragSelection() {
        if (!this.state.dragSelection) return
        if (this.currentInputs.selectionController != null) {
            this.currentInputs.selectionController.setSelectedContentIds(
                this.state.dragSelection.initialSelectedIds,
                {
                    persist: false,
                },
            )
            this.setState({
                dragSelection: undefined,
            })
            return
        }

        this.setState({
            selectedContentIds: this.state.dragSelection.initialSelectedIds,
            dragSelection: undefined,
        })
    }

    finishDragSelection(
        selectedIds: string[],
        options?: { mode: 'append' | 'replace' | 'remove' },
    ) {
        if (!this.state.dragSelection) {
            return
        }

        // Now selection is already updated in real-time, just clear the drag state
        this.setState({
            dragSelection: undefined,
        })
        if (this.currentInputs.selectionController != null) {
            const selectionState =
                this.currentInputs.selectionController.getStateSnapshot()
            this.currentInputs.selectionController.setSelectedContentIds(
                selectionState.selectedContentIds,
            )
            return
        }

        void this.deps.bgModules.searchPersistence.setSelectedContentIds(
            this.state.selectedContentIds,
        )
    }

    private getScopedContentEntitySetResults(): ContentEntity[] {
        return SearchLogic.getScopedContentEntitySetCacheSnapshot(
            { ...this.deps, ...this.currentInputs },
            {
                contentTypes: this.state.contentTypes,
                excludedContentTypes: this.state.excludedContentTypes,
                selectedTagIds: this.state.selectedTagIds,
                tagFilterMode: this.state.tagFilterMode,
                startDate: this.state.startDate,
                endDate: this.state.endDate,
                sortBy: this.state.sortBy,
            },
        ).entities
    }

    private static getScopedContentEntityReferencesFromCache(
        input: SearchLogicDependencies,
        results: ContentEntity[],
    ): {
        referencesByContentEntityId: NonNullable<
            ContentReferences['referencesByContentEntityId']
        >
        hasAllReferences: boolean
    } {
        const cachedReferences =
            input.globalLogic.state.referencesByContentEntityId ?? {}
        const cachedEntities = input.globalLogic.state.contentEntities ?? {}
        const referencesByContentEntityId: NonNullable<
            ContentReferences['referencesByContentEntityId']
        > = {}
        let hasAllReferences = true

        const hasCachedSelectorTarget = (entity: ContentEntity): boolean => {
            if (entity.type !== 'selector') {
                return true
            }

            const targetId = (entity as SelectorEntity).target_id
            if (typeof targetId !== 'string' || targetId.length === 0) {
                return true
            }

            return (
                (entity as SelectorEntity).target_entity != null ||
                SearchLogic.resolveCachedScopedContentEntityByAnyId(
                    input,
                    targetId,
                ) != null
            )
        }

        const copyCachedReferenceRow = (contentEntityId: string): void => {
            if (referencesByContentEntityId[contentEntityId] != null) {
                return
            }

            const referenceRow = cachedReferences[contentEntityId]
            if (referenceRow == null) {
                return
            }

            const contentEntityIds = referenceRow.contentEntityIds.filter(
                (reference) => {
                    const referencedEntity =
                        SearchLogic.resolveCachedScopedContentEntityByAnyId(
                            input,
                            reference.id,
                        )
                    if (
                        referencedEntity == null ||
                        !hasCachedSelectorTarget(referencedEntity)
                    ) {
                        hasAllReferences = false
                        return false
                    }

                    return true
                },
            )

            if (
                contentEntityIds.length === 0 &&
                referenceRow.tagIds.length === 0
            ) {
                return
            }

            referencesByContentEntityId[contentEntityId] = {
                contentEntityIds,
                tagIds: referenceRow.tagIds,
            }

            for (const reference of contentEntityIds) {
                const referencedEntity =
                    SearchLogic.resolveCachedScopedContentEntityByAnyId(
                        input,
                        reference.id,
                    )
                copyCachedReferenceRow(referencedEntity?.id ?? reference.id)
            }
        }

        for (const result of results) {
            copyCachedReferenceRow(result.id)

            if (referencesByContentEntityId[result.id] != null) {
                continue
            }

            const referenceIds = getContentEntityReferenceIds(
                getLegacyReferenceContentIds(result),
            )
            const cachedReferenceIds = referenceIds.filter((referenceId) => {
                const referencedEntity =
                    SearchLogic.resolveCachedScopedContentEntityByAnyId(
                        input,
                        referenceId,
                    )
                if (
                    referencedEntity == null ||
                    !hasCachedSelectorTarget(referencedEntity)
                ) {
                    hasAllReferences = false
                    return false
                }

                return true
            })

            if (cachedReferenceIds.length === 0) {
                continue
            }

            referencesByContentEntityId[result.id] = {
                contentEntityIds: toContentEntityReferences(cachedReferenceIds),
                tagIds: [],
            }

            for (const referenceId of cachedReferenceIds) {
                copyCachedReferenceRow(referenceId)
            }
        }

        return {
            referencesByContentEntityId,
            hasAllReferences,
        }
    }

    private async loadScopedContentEntitySetFromCache(params: {
        searchId: number
        offset: number
        mode: 'replace' | 'append'
    }): Promise<void> {
        const results = this.getScopedContentEntitySetResults()
        const page = results.slice(
            params.offset,
            params.offset + DEFAULT_SEARCH_LIMIT,
        )
        const processed = this.processSearchResults(page, '', params.searchId)
        if (!processed || params.searchId !== this.latestSearchId) {
            return
        }
        const scopedReferences =
            SearchLogic.getScopedContentEntityReferencesFromCache(
                { ...this.deps, ...this.currentInputs },
                page,
            )

        if (params.mode === 'replace') {
            this.setState({
                filteredResults: processed.results,
                snippets: processed.snippets,
                selectedIndex: undefined,
                canLoadMore: results.length > params.offset + page.length,
                loadState: 'success',
                loadMoreState: 'pristine',
                annotationHydrationState: scopedReferences.hasAllReferences
                    ? 'success'
                    : 'partial-error',
                searchResultReferencesByContentEntityId:
                    scopedReferences.referencesByContentEntityId,
                errorMessage: null,
            })
            this.hydrateSearchResultOptionalData({
                results: processed.results,
                searchId: params.searchId,
            })
            return
        }

        this.setState({
            filteredResults: [
                ...this.state.filteredResults,
                ...processed.results,
            ],
            snippets: {
                ...this.state.snippets,
                ...processed.snippets,
            },
            canLoadMore: results.length > params.offset + page.length,
            loadMoreState: 'success',
            annotationHydrationState: scopedReferences.hasAllReferences
                ? this.state.annotationHydrationState
                : 'partial-error',
            searchResultReferencesByContentEntityId: {
                ...this.state.searchResultReferencesByContentEntityId,
                ...scopedReferences.referencesByContentEntityId,
            },
        })
        this.hydrateSearchResultOptionalData({
            results: processed.results,
            searchId: params.searchId,
        })
    }

    patchScopedContentEntitySetFromCache = async (): Promise<void> => {
        const contentEntitySet = this.currentInputs.contentEntitySet
        const scopedContentEntityIds = contentEntitySet?.ids
        if (
            !contentEntitySet ||
            !scopedContentEntityIds ||
            contentEntitySet.updateMode !== 'patch' ||
            this.state.query.trim().length > 0
        ) {
            return
        }

        if (
            this.state.filteredResults.length === 0 &&
            this.state.loadState !== 'success'
        ) {
            await this.loadContent()
            return
        }

        if (scopedContentEntityIds.length === 0) {
            if (
                this.currentInputs.contentEntitySetLoadState === 'running' ||
                this.currentInputs.contentEntitySetLoadState === 'pristine'
            ) {
                if (this.state.filteredResults.length > 0) {
                    return
                }
                this.setState({
                    loadState: 'running',
                    loadMoreState: 'pristine',
                    errorMessage: null,
                })
                return
            }

            this.setState({
                filteredResults: [],
                snippets: {},
                selectedIndex: undefined,
                canLoadMore: false,
                loadState:
                    this.currentInputs.contentEntitySetLoadState === 'error'
                        ? 'error'
                        : 'success',
                loadMoreState: 'pristine',
                annotationHydrationState:
                    this.currentInputs.contentEntitySetLoadState === 'error'
                        ? 'idle'
                        : 'success',
                searchResultReferencesByContentEntityId: {},
                errorMessage: null,
            })
            return
        }

        const snapshot = SearchLogic.getScopedContentEntitySetCacheSnapshot(
            { ...this.deps, ...this.currentInputs },
            {
                contentTypes: this.state.contentTypes,
                excludedContentTypes: this.state.excludedContentTypes,
                selectedTagIds: this.state.selectedTagIds,
                tagFilterMode: this.state.tagFilterMode,
                startDate: this.state.startDate,
                endDate: this.state.endDate,
                sortBy: this.state.sortBy,
            },
        )

        if (
            snapshot.entities.length === 0 &&
            !snapshot.hasAllEntities &&
            this.state.filteredResults.length > 0
        ) {
            return
        }

        await this.loadScopedContentEntitySetFromCache({
            searchId: ++this.latestSearchId,
            offset: 0,
            mode: 'replace',
        })
    }

    /**
     * `reuseSearchSession` marks a search that only changes the filters of
     * the query already shown, so the server may answer it from that query's
     * stored result list. False explicitly refreshes even an exact rerank.
     * `performance` names what started the search, when the default (a filter
     * change for `reuseSearchSession`, else a submit) is wrong.
     */
    loadContent = async (
        options: {
            reuseSearchSession?: boolean
            performance?: SearchPerformanceTrigger
        } = {},
    ) => {
        const signal = this.signal
        if (signal.aborted) {
            return
        }
        const searchId = ++this.latestSearchId
        const performanceRequestId = this.searchPerformance.startSearch(
            options.performance ??
                (options.reuseSearchSession === true
                    ? 'filter-change'
                    : 'submit'),
        )
        const pendingEntityEvents = [...(this.pendingEntityEvents ?? [])]
        this.pendingEntityEvents = pendingEntityEvents
        try {
            if (this.activeSearchStreams.size > 0) {
                await this.abortActiveSearchStreams()
            }
            if (signal.aborted || searchId !== this.latestSearchId) {
                return
            }
            this.resetAnnotationHydrationTracking()
            const query = this.state.query.trim()
            const runtimeQuery = query
            const pageSize = this.shouldEnableRerankForSearchDepth(runtimeQuery)
                ? DEFAULT_SEARCH_LIMIT
                : getSearchResultPageSize(runtimeQuery)
            const activePageScopeContentEntityId =
                this.getActivePageScopeContentEntityId()
            const isPageScope = activePageScopeContentEntityId != null
            const shouldUseLexicalSearchMode =
                isPageScope || this.state.searchMode === 'lexical'
            const scopedContentEntityIds =
                this.currentInputs.contentEntitySet?.ids
            const requestContentEntityIds =
                scopedContentEntityIds ??
                (activePageScopeContentEntityId != null
                    ? [activePageScopeContentEntityId]
                    : undefined)
            const hasExplicitEmptySourceFilter =
                this.hasExplicitEmptyDashboardSourceFilter()
            const allContentSearchSourceParams =
                this.getAllContentSearchSourceParams()
            const scopeExpression = isPageScope
                ? undefined
                : buildPostViewFilterScopeExpression({
                      selectedViewScope: this.state.selectedViewScope,
                      selectedTagIds: this.state.selectedTagIds,
                      tagFilterMode: this.state.tagFilterMode,
                      contentTypes: this.state.contentTypes,
                      excludedContentTypes: this.state.excludedContentTypes,
                      startDate: this.state.startDate,
                      endDate: this.state.endDate,
                  })
            if (this.currentInputs.contentEntitySetLoadState === 'running') {
                this.setState({
                    filteredResults: [],
                    snippets: {},
                    selectedIndex: undefined,
                    canLoadMore: false,
                    activeSearchSessionId: undefined,
                    activeSearchNextOffset: undefined,
                    loadState: 'running',
                    loadMoreState: 'pristine',
                    annotationHydrationState: 'idle',
                    searchResultReferencesByContentEntityId: {},
                    errorMessage: null,
                })
                return
            }
            if (
                scopedContentEntityIds &&
                query.length === 0 &&
                this.state.selectedDomains.length === 0
            ) {
                const initialScopedState =
                    SearchLogic.getInitialScopedContentEntitySetState(
                        { ...this.deps, ...this.currentInputs },
                        {
                            query,
                            contentTypes: this.state.contentTypes,
                            excludedContentTypes:
                                this.state.excludedContentTypes,
                            selectedTagIds: this.state.selectedTagIds,
                            tagFilterMode: this.state.tagFilterMode,
                            startDate: this.state.startDate,
                            endDate: this.state.endDate,
                            sortBy: this.state.sortBy,
                        },
                    )
                if (initialScopedState) {
                    this.setState({
                        ...initialScopedState,
                        selectedIndex: undefined,
                        loadMoreState: 'pristine',
                        activeSearchSessionId: undefined,
                        activeSearchNextOffset: undefined,
                        errorMessage: null,
                    })
                    await this.loadScopedContentEntitySetFromCache({
                        searchId,
                        offset: 0,
                        mode: 'replace',
                    })
                    if (!signal.aborted) {
                        this.markInitialSearchSettled()
                    }
                    return
                }
                if (scopedContentEntityIds.length > 0) {
                    this.setState({
                        filteredResults: [],
                        snippets: {},
                        selectedIndex: undefined,
                        canLoadMore: false,
                        activeSearchSessionId: undefined,
                        activeSearchNextOffset: undefined,
                        loadState: 'running',
                        loadMoreState: 'pristine',
                        annotationHydrationState: 'idle',
                        searchResultReferencesByContentEntityId: {},
                        errorMessage: null,
                    })
                    return
                }
            }

            this.setState({
                loadState: 'running',
                loadMoreState: 'pristine',
                canLoadMore: false,
                activeSearchSessionId: undefined,
                activeSearchNextOffset: undefined,
                errorMessage: null,
                searchResultReferencesByContentEntityId: {},
            })

            if (
                hasExplicitEmptySourceFilter ||
                areAllFilterableContentTypesExcluded(
                    this.state.excludedContentTypes,
                ) ||
                (scopedContentEntityIds && scopedContentEntityIds.length === 0)
            ) {
                this.setState({
                    filteredResults: [],
                    snippets: {},
                    selectedIndex: undefined,
                    canLoadMore: false,
                    activeSearchSessionId: undefined,
                    activeSearchNextOffset: undefined,
                    loadState: 'success',
                    annotationHydrationState: 'success',
                })
                // No request was sent: an empty source answers itself.
                this.searchPerformance.discardSearch(performanceRequestId)
                this.markInitialSearchSettled()
                return
            }
            if (
                scopedContentEntityIds &&
                query.length === 0 &&
                this.state.selectedDomains.length === 0
            ) {
                await this.loadScopedContentEntitySetFromCache({
                    searchId,
                    offset: 0,
                    mode: 'replace',
                })
                if (!signal.aborted) {
                    this.markInitialSearchSettled()
                }
                return
            }

            await this.startStreamedSearch(
                {
                    query: runtimeQuery || undefined,
                    siteDomains: isPageScope ? [] : this.state.selectedDomains,
                    ...(options.reuseSearchSession != null
                        ? { reuseSearchSession: options.reuseSearchSession }
                        : {}),
                    ...(shouldUseLexicalSearchMode
                        ? { searchMode: 'lexical' as const }
                        : {
                              searchMode: 'hybrid' as const,
                              enableRerank:
                                  this.shouldEnableRerankForSearchDepth(
                                      runtimeQuery,
                                  ),
                              rerankWindow: DEEP_SEARCH_RERANK_WINDOW,
                          }),
                    ...(!isPageScope &&
                    this.state.selectedNamedEntityIds.length > 0
                        ? { namedEntityIds: this.state.selectedNamedEntityIds }
                        : {}),
                    ...(scopeExpression ? { scopeExpression } : {}),
                    ...(requestContentEntityIds
                        ? { contentEntityIds: requestContentEntityIds }
                        : {}),
                    ...allContentSearchSourceParams,
                    ...(!isPageScope && this.state.selectedViewId
                        ? { viewIds: [this.state.selectedViewId] }
                        : {}),
                    sortBy: this.state.sortBy,
                    relevanceThreshold: this.state.relevanceThreshold / 10,
                    includeChunkContext: true,
                    limit: pageSize,
                    offset: 0,
                },
                {
                    query,
                    searchId,
                    mode: 'replace',
                    persistForBoot: true,
                    performanceRequestId,
                },
            )
        } catch (e) {
            if (signal.aborted) {
                return
            }
            if (searchId === this.latestSearchId) {
                this.searchPerformance.markError(performanceRequestId)
                this.setState({
                    loadState: 'error',
                    errorMessage: normalizeErrorMessage(e, 'Search failed'),
                })
            }
            this.markInitialSearchSettled()
            throw e
        } finally {
            if (this.pendingEntityEvents === pendingEntityEvents) {
                this.pendingEntityEvents = null
                pendingEntityEvents.forEach(this.applyEntityEvent)
            }
        }
    }

    loadMore = async () => {
        if (
            this.signal.aborted ||
            this.state.loadState === 'running' ||
            this.state.loadMoreState === 'running' ||
            this.state.loadMoreState === 'error' ||
            !this.state.canLoadMore
        ) {
            return
        }
        if (this.currentInputs.contentEntitySet?.ids.length === 0) {
            return
        }
        if (this.hasExplicitEmptyDashboardSourceFilter()) {
            return
        }

        const searchId = this.latestSearchId
        const performanceRequestId = this.searchPerformance.startPage(
            this.state.activeSearchNextOffset ??
                this.state.filteredResults.length,
            searchId,
        )
        this.setState({ loadMoreState: 'running' })

        try {
            const query = this.state.query.trim()
            const runtimeQuery = query
            const pageSize = this.shouldEnableRerankForSearchDepth(runtimeQuery)
                ? DEFAULT_SEARCH_LIMIT
                : getSearchResultPageSize(runtimeQuery)
            const activePageScopeContentEntityId =
                this.getActivePageScopeContentEntityId()
            const isPageScope = activePageScopeContentEntityId != null
            const shouldUseLexicalSearchMode =
                isPageScope || this.state.searchMode === 'lexical'
            const requestContentEntityIds =
                this.currentInputs.contentEntitySet?.ids ??
                (activePageScopeContentEntityId != null
                    ? [activePageScopeContentEntityId]
                    : undefined)
            const allContentSearchSourceParams =
                this.getAllContentSearchSourceParams()
            const scopeExpression = isPageScope
                ? undefined
                : buildPostViewFilterScopeExpression({
                      selectedViewScope: this.state.selectedViewScope,
                      selectedTagIds: this.state.selectedTagIds,
                      tagFilterMode: this.state.tagFilterMode,
                      contentTypes: this.state.contentTypes,
                      excludedContentTypes: this.state.excludedContentTypes,
                      startDate: this.state.startDate,
                      endDate: this.state.endDate,
                  })
            if (
                this.currentInputs.contentEntitySet?.ids &&
                query.length === 0 &&
                this.state.selectedDomains.length === 0
            ) {
                await this.loadScopedContentEntitySetFromCache({
                    searchId,
                    offset: this.state.filteredResults.length,
                    mode: 'append',
                })
                return
            }

            await this.startStreamedSearch(
                {
                    query: runtimeQuery || undefined,
                    siteDomains: isPageScope ? [] : this.state.selectedDomains,
                    searchSessionId: shouldUseLexicalSearchMode
                        ? undefined
                        : this.state.activeSearchSessionId,
                    reuseSearchSession: true,
                    searchMode: shouldUseLexicalSearchMode
                        ? 'lexical'
                        : 'hybrid',
                    ...(shouldUseLexicalSearchMode
                        ? {}
                        : {
                              enableRerank:
                                  this.shouldEnableRerankForSearchDepth(
                                      runtimeQuery,
                                  ),
                              rerankWindow: DEEP_SEARCH_RERANK_WINDOW,
                          }),
                    ...(!isPageScope &&
                    this.state.selectedNamedEntityIds.length > 0
                        ? { namedEntityIds: this.state.selectedNamedEntityIds }
                        : {}),
                    ...(scopeExpression ? { scopeExpression } : {}),
                    ...(requestContentEntityIds
                        ? {
                              contentEntityIds: requestContentEntityIds,
                          }
                        : {}),
                    ...allContentSearchSourceParams,
                    ...(!isPageScope && this.state.selectedViewId
                        ? { viewIds: [this.state.selectedViewId] }
                        : {}),
                    sortBy: this.state.sortBy,
                    relevanceThreshold: this.state.relevanceThreshold / 10,
                    includeChunkContext: true,
                    limit: pageSize,
                    libraryBrowseCursor: this.libraryBrowseCursor,
                    offset:
                        this.state.activeSearchNextOffset ??
                        this.state.filteredResults.length,
                },
                {
                    query,
                    searchId,
                    mode: 'append',
                    performanceRequestId,
                },
            )
        } catch (e) {
            if (searchId === this.latestSearchId) {
                this.searchPerformance.markError(performanceRequestId)
                this.setState({ loadMoreState: 'error' })
            }
            throw e
        }
    }

    private submitCurrentQuery = async (): Promise<void> => {
        if (
            this.getActivePageScopeContentEntityId() != null ||
            this.state.searchMode === 'lexical'
        ) {
            await this.loadContent()
            return
        }

        if (this.state.query.trim() !== '') {
            await this.runHybridSearch()
            return
        }

        await this.loadContent()
    }

    hasImportableQueryUrls(query: string = this.state.query): boolean {
        return getImportableWebUrls(query).length > 0
    }

    submitQuery = async (): Promise<SearchQuerySubmissionResult> => {
        if (
            SearchLogic.isSharedSearchMode({
                ...this.deps,
                ...this.currentInputs,
            })
        ) {
            await this.submitCurrentQuery()
            return 'submitted'
        }

        const importableQueryUrls = getImportableWebUrls(this.state.query)
        if (importableQueryUrls.length > 0) {
            this.setSelectionViewActive(false)
            void this.importSharedUrls(importableQueryUrls).catch((error) => {
                this.deps.services.logger.error(
                    'Failed to import shared URLs',
                    { error },
                )
            })
            this.setState({
                query: '',
                draftQuery: '',
                selectedIndex: undefined,
                isVectorSearchRequired: false,
            })
            this.persistDashboardSearchState()
            return 'imported-urls'
        }

        await this.submitCurrentQuery()
        return 'submitted'
    }

    submitDraftQuery = async (): Promise<void> => {
        if (this.hasPendingDraftQuerySubmit) {
            return
        }

        // The editor can surface the same Enter press through both keydown and
        // confirm callbacks, so coalesce synchronous duplicates into one submit.
        this.hasPendingDraftQuerySubmit = true
        queueMicrotask(() => {
            this.hasPendingDraftQuerySubmit = false
        })

        const selectedEntity = this.getSelectedNavigableResult()
        if (selectedEntity) {
            this.handleSelect(selectedEntity)
            return
        }

        // No await until the search has set its loading state: React then
        // renders the new query and the skeleton in one commit, instead of
        // first re-rendering every old card with the new query.
        const nextQuery = this.state.draftQuery
        this.setQuery(nextQuery)

        if (nextQuery.trim().length === 0) {
            const selectedEntity = this.getSelectedNavigableResult()
            if (selectedEntity) {
                this.handleSelect(selectedEntity)
                return
            }
        }

        await this.submitQuery()
    }

    setQuery = (query: string): void => {
        if (this.state.isSharedQueryLocked) {
            return
        }

        if (this.state.query === query) {
            return
        }

        const trimmedQuery = query.trim()
        const isVectorSearchRequired =
            this.state.searchMode === 'hybrid' && trimmedQuery !== ''

        this.setSelectionViewActive(false)
        this.setState({
            query,
            draftQuery: query,
            selectedIndex: undefined,
            isVectorSearchRequired,
        })
        this.persistDashboardSearchState()
    }

    setSearchDefinition = async (definition: SharedSearchScopeDefinition) => {
        const mappedState = this.mapSearchDefinitionToState(definition)
        const isVectorSearchRequired =
            this.state.searchMode === 'hybrid' &&
            mappedState.query.trim() !== ''

        this.setSelectionViewActive(false)
        this.setState({
            query: mappedState.query,
            draftQuery: mappedState.draftQuery,
            selectedIndex: undefined,
            isVectorSearchRequired,
            startDate: mappedState.startDate,
            endDate: mappedState.endDate,
            relativeTimeRange: 'all-time',
            contentTypes: mappedState.contentTypes,
            excludedContentTypes: mappedState.excludedContentTypes,
            selectedTagIds: mappedState.selectedTagIds,
            tagFilterMode: mappedState.tagFilterMode,
            sortBy: mappedState.sortBy,
        })
        this.events.emitDetached({ type: 'stateChanged', state: this.state })
        await this.loadContent()
    }

    selectDashboardView = async (
        viewId?: string,
        options: {
            searchMode?: SearchFilterSearchMode
            view?: ViewEntity
        } = {},
    ) => {
        if (!viewId) {
            const sharedState = SearchLogic.getInitialSharedSearchState({
                ...this.deps,
                ...this.currentInputs,
            })
            const { collapsedSections } = this.plugins.filterFolding.state

            await this.applySearchFilterUpdates(
                {
                    query: sharedState?.query ?? '',
                    draftQuery: sharedState?.query ?? '',
                    selectedIndex: undefined,
                    isVectorSearchRequired: false,
                    startDate: sharedState?.startDate,
                    endDate: sharedState?.endDate,
                    relativeTimeRange: 'all-time',
                    contentTypes: sharedState?.contentTypes ?? [],
                    excludedContentTypes: sharedState
                        ? []
                        : getDefaultDashboardExcludedContentTypes(),
                    selectedTagIds: sharedState?.selectedTagIds ?? [],
                    tagFilterMode:
                        sharedState?.tagFilterMode ??
                        DEFAULT_TAG_FILTER_MATCH_MODE,
                    sortBy: sharedState?.sortBy,
                    selectedViewId: undefined,
                    selectedContentScope: 'views',
                    selectedViewScope: undefined,
                    viewTimeRangeErrorMessage: null,
                    collapsedFilterSections: {
                        ...DEFAULT_COLLAPSED_FILTER_SECTIONS,
                        favorites: collapsedSections.favorites,
                        views: false,
                        timeRange: collapsedSections.timeRange,
                        contentTypes: collapsedSections.contentTypes,
                        tags: collapsedSections.tags,
                    },
                },
                {
                    searchMode: options.searchMode,
                },
            )
            return
        }

        const view =
            options.view ??
            this.state.availableViews.find((item) => item.id === viewId)
        if (!view) {
            return
        }

        const viewScope = getDashboardViewFilterScope(view)
        const query = this.state.query
        const isVectorSearchRequired =
            this.state.searchMode === 'hybrid' && query.trim() !== ''
        const { collapsedSections } = this.plugins.filterFolding.state

        await this.applySearchFilterUpdates(
            {
                selectedContentScope: 'views',
                selectedViewId: view.id,
                selectedViewScope: viewScope,
                viewTimeRangeErrorMessage: null,
                collapsedFilterSections: {
                    ...getCollapsedFilterSectionsForSelectedView(viewScope),
                    favorites: collapsedSections.favorites,
                    views: false,
                    searchTerms: viewScope.query
                        ? false
                        : collapsedSections.searchTerms,
                    contentTypes:
                        viewScope.contentTypes.length > 0 ||
                        viewScope.excludedContentTypes.length > 0
                            ? false
                            : collapsedSections.contentTypes,
                    tags:
                        viewScope.tagIds.length > 0
                            ? false
                            : collapsedSections.tags,
                    timeRange:
                        viewScope.timeRange.start != null ||
                        viewScope.timeRange.end != null
                            ? false
                            : collapsedSections.timeRange,
                },
                selectedIndex: undefined,
                isVectorSearchRequired,
                startDate: viewScope.timeRange.start,
                endDate: viewScope.timeRange.end,
                relativeTimeRange: 'all-time',
                contentTypes: viewScope.contentTypes,
                excludedContentTypes: viewScope.excludedContentTypes,
                selectedTagIds: viewScope.tagIds,
                tagFilterMode: DEFAULT_TAG_FILTER_MATCH_MODE,
            },
            {
                searchMode: options.searchMode,
            },
        )
    }

    selectDashboardContentScope = async (
        selectedContentScope: DashboardContentScope,
        options: {
            resetTagFilters?: boolean
        } = {},
    ) => {
        if (
            selectedContentScope === 'page' &&
            (this.currentInputs.pageScopeContentEntityId?.trim().length ??
                0) === 0
        ) {
            return
        }

        if (
            this.state.selectedContentScope === selectedContentScope &&
            this.state.selectedViewId == null &&
            !options.resetTagFilters
        ) {
            return
        }

        this.hasUserChangedContentScope = true
        const nextQuery =
            selectedContentScope === 'page'
                ? this.state.draftQuery
                : this.state.query

        await this.applySearchFilterUpdates({
            query: nextQuery,
            draftQuery: this.state.draftQuery,
            selectedIndex: undefined,
            isVectorSearchRequired:
                selectedContentScope !== 'page' &&
                this.state.searchMode === 'hybrid' &&
                nextQuery.trim() !== '',
            startDate: this.state.startDate,
            endDate: this.state.endDate,
            relativeTimeRange: this.state.relativeTimeRange,
            contentTypes: this.state.contentTypes,
            excludedContentTypes: this.state.excludedContentTypes,
            selectedTagIds: options.resetTagFilters
                ? []
                : this.state.selectedTagIds,
            tagFilterMode: options.resetTagFilters
                ? DEFAULT_TAG_FILTER_MATCH_MODE
                : this.state.tagFilterMode,
            sortBy: this.state.sortBy,
            selectedViewId: undefined,
            selectedContentScope,
            selectedViewScope: undefined,
            viewTimeRangeErrorMessage: null,
            collapsedFilterSections:
                this.plugins.filterFolding.state.collapsedSections,
        })
    }

    private isDateOutsideSelectedViewBounds(params: {
        startDate?: number
        endDate?: number
    }): boolean {
        const bounds = this.state.selectedViewScope?.timeRange
        if (!bounds) {
            return false
        }

        return (
            (bounds.start != null &&
                params.startDate != null &&
                params.startDate < bounds.start) ||
            (bounds.end != null &&
                params.endDate != null &&
                params.endDate > bounds.end)
        )
    }

    private getViewTimeRangeErrorMessage(): string {
        return 'Search timeframe is outside the selected view.'
    }

    private getInvalidTimeRangeErrorMessage(): string {
        return 'From must be before Until.'
    }

    setStartDate = async (startDate?: number) => {
        if (this.state.isSharedStartDateLocked) {
            return
        }
        if (
            startDate != null &&
            this.state.endDate != null &&
            startDate > this.state.endDate
        ) {
            this.setState({
                startDate,
                relativeTimeRange: 'all-time',
                viewTimeRangeErrorMessage:
                    this.getInvalidTimeRangeErrorMessage(),
            })
            return
        }
        if (
            this.isDateOutsideSelectedViewBounds({
                startDate,
                endDate: this.state.endDate,
            })
        ) {
            this.setState({
                startDate,
                relativeTimeRange: 'all-time',
                viewTimeRangeErrorMessage: this.getViewTimeRangeErrorMessage(),
            })
            return
        }
        await this.applySearchFilterUpdates(
            {
                startDate,
                relativeTimeRange: 'all-time',
                viewTimeRangeErrorMessage: null,
            },
            { searchMode: 'debounced' },
        )
    }

    setEndDate = async (endDate?: number) => {
        if (this.state.isSharedEndDateLocked) {
            return
        }
        if (
            this.state.startDate != null &&
            endDate != null &&
            endDate < this.state.startDate
        ) {
            this.setState({
                endDate,
                relativeTimeRange: 'all-time',
                viewTimeRangeErrorMessage:
                    this.getInvalidTimeRangeErrorMessage(),
            })
            return
        }
        if (
            this.isDateOutsideSelectedViewBounds({
                startDate: this.state.startDate,
                endDate,
            })
        ) {
            this.setState({
                endDate,
                relativeTimeRange: 'all-time',
                viewTimeRangeErrorMessage: this.getViewTimeRangeErrorMessage(),
            })
            return
        }
        await this.applySearchFilterUpdates(
            {
                endDate,
                relativeTimeRange: 'all-time',
                viewTimeRangeErrorMessage: null,
            },
            { searchMode: 'debounced' },
        )
    }

    setRelativeTimeRange = async (
        relativeTimeRange: SearchFilterRelativeTimeRange,
    ) => {
        if (
            this.state.isSharedStartDateLocked ||
            this.state.isSharedEndDateLocked
        ) {
            return
        }

        const timeRange = getRelativeSearchFilterTimeRange(relativeTimeRange)
        if (
            this.isDateOutsideSelectedViewBounds({
                startDate: timeRange.start,
                endDate: timeRange.end,
            })
        ) {
            this.setState({
                startDate: timeRange.start,
                endDate: timeRange.end,
                relativeTimeRange,
                viewTimeRangeErrorMessage: this.getViewTimeRangeErrorMessage(),
            })
            return
        }
        await this.applySearchFilterUpdates({
            startDate: timeRange.start,
            endDate: timeRange.end,
            relativeTimeRange,
            viewTimeRangeErrorMessage: null,
        })
    }

    resetSearchFilters = async () => {
        if (this.pendingTimeRangeSearchTimeout != null) {
            clearTimeout(this.pendingTimeRangeSearchTimeout)
            this.pendingTimeRangeSearchTimeout = null
        }
        if (this.pendingNamedEntityFilterSearchTimeout != null) {
            clearTimeout(this.pendingNamedEntityFilterSearchTimeout)
            this.pendingNamedEntityFilterSearchTimeout = null
        }
        if (this.pendingWebDomainFilterSearchTimeout != null) {
            clearTimeout(this.pendingWebDomainFilterSearchTimeout)
            this.pendingWebDomainFilterSearchTimeout = null
        }
        this.latestNamedEntityFilterSearchRequestId += 1
        this.latestWebDomainFilterSearchRequestId += 1

        const sharedState = SearchLogic.getInitialSharedSearchState({
            ...this.deps,
            ...this.currentInputs,
        })
        this.setDashboardMobileSearchState('vanilla')

        await this.applySearchFilterUpdates(
            {
                query: sharedState?.query ?? '',
                draftQuery: sharedState?.query ?? '',
                selectedIndex: undefined,
                isVectorSearchRequired: false,
                relevanceThreshold: DEFAULT_SEARCH_RELEVANCE_THRESHOLD,
                startDate: sharedState?.startDate,
                endDate: sharedState?.endDate,
                relativeTimeRange: 'all-time',
                contentTypes: sharedState?.contentTypes ?? [],
                excludedContentTypes: sharedState
                    ? []
                    : getDefaultDashboardExcludedContentTypes(),
                selectedTagIds: sharedState?.selectedTagIds ?? [],
                selectedNamedEntityIds: [],
                selectedDomains: [],
                domainFilterQuery: '',
                domainFilterOptions: [],
                domainFilterHasMore: false,
                domainFiltersLoadState: this.currentInputs.sharedSearchScope
                    ? 'success'
                    : 'pristine',
                domainFiltersLoadError: null,
                namedEntityFilterQuery: '',
                namedEntityFilterOptions: [],
                namedEntityFilterHasMore: false,
                namedEntityFilterCursor: undefined,
                loadMoreNamedEntityFiltersState: 'pristine',
                loadMoreNamedEntityFiltersError: null,
                tagFilterMode:
                    sharedState?.tagFilterMode ?? DEFAULT_TAG_FILTER_MATCH_MODE,
                sortBy: sharedState?.sortBy,
                selectedViewId: undefined,
                selectedContentScope: 'library',
                selectedViewScope: undefined,
                viewTimeRangeErrorMessage: null,
            },
            { resetSelectionView: true },
        )
        void this.loadWebDomainFilterOptions('')
    }

    clearFilterSelections = async () => {
        if (this.pendingTimeRangeSearchTimeout != null) {
            clearTimeout(this.pendingTimeRangeSearchTimeout)
            this.pendingTimeRangeSearchTimeout = null
        }

        const sharedState = SearchLogic.getInitialSharedSearchState({
            ...this.deps,
            ...this.currentInputs,
        })

        await this.applySearchFilterUpdates(
            {
                selectedIndex: undefined,
                relevanceThreshold: DEFAULT_SEARCH_RELEVANCE_THRESHOLD,
                startDate: sharedState?.startDate,
                endDate: sharedState?.endDate,
                relativeTimeRange: 'all-time',
                contentTypes: sharedState?.contentTypes ?? [],
                excludedContentTypes: sharedState
                    ? []
                    : getDefaultDashboardExcludedContentTypes(),
                selectedTagIds: sharedState?.selectedTagIds ?? [],
                selectedDomains: [],
                tagFilterMode:
                    sharedState?.tagFilterMode ?? DEFAULT_TAG_FILTER_MATCH_MODE,
                selectedViewId: undefined,
                selectedContentScope: 'library',
                selectedViewScope: undefined,
                viewTimeRangeErrorMessage: null,
            },
            { resetSelectionView: true },
        )
    }

    /** Resets the filters that the sidebar's Filters section shows; the selected view and the library source stay. */
    clearFilterSectionSelections = async () => {
        if (this.pendingTimeRangeSearchTimeout != null) {
            clearTimeout(this.pendingTimeRangeSearchTimeout)
            this.pendingTimeRangeSearchTimeout = null
        }

        const sharedState = SearchLogic.getInitialSharedSearchState({
            ...this.deps,
            ...this.currentInputs,
        })

        await this.applySearchFilterUpdates({
            selectedIndex: undefined,
            startDate: sharedState?.startDate,
            endDate: sharedState?.endDate,
            relativeTimeRange: 'all-time',
            contentTypes: sharedState?.contentTypes ?? [],
            excludedContentTypes: sharedState
                ? []
                : getDefaultDashboardExcludedContentTypes(),
            selectedDomains: [],
            selectedNamedEntityIds: [],
            selectedTagIds: sharedState?.selectedTagIds ?? [],
            tagFilterMode:
                sharedState?.tagFilterMode ?? DEFAULT_TAG_FILTER_MATCH_MODE,
            viewTimeRangeErrorMessage: null,
        })
    }

    /** Resets one filter section of the sidebar to its default; the other sections, the selected view and the library source stay. */
    clearFilterSection = async (
        section: Extract<
            FilterSectionKey,
            'timeRange' | 'contentTypes' | 'domains' | 'namedEntities' | 'tags'
        >,
    ) => {
        const sharedState = SearchLogic.getInitialSharedSearchState({
            ...this.deps,
            ...this.currentInputs,
        })

        switch (section) {
            case 'timeRange':
                if (this.pendingTimeRangeSearchTimeout != null) {
                    clearTimeout(this.pendingTimeRangeSearchTimeout)
                    this.pendingTimeRangeSearchTimeout = null
                }
                await this.applySearchFilterUpdates({
                    selectedIndex: undefined,
                    startDate: sharedState?.startDate,
                    endDate: sharedState?.endDate,
                    relativeTimeRange: 'all-time',
                    viewTimeRangeErrorMessage: null,
                })
                return
            case 'contentTypes':
                await this.applySearchFilterUpdates({
                    selectedIndex: undefined,
                    contentTypes: sharedState?.contentTypes ?? [],
                    excludedContentTypes: sharedState
                        ? []
                        : getDefaultDashboardExcludedContentTypes(),
                })
                return
            case 'domains':
                await this.applySearchFilterUpdates({
                    selectedIndex: undefined,
                    selectedDomains: [],
                })
                return
            case 'namedEntities':
                await this.applySearchFilterUpdates({
                    selectedIndex: undefined,
                    selectedNamedEntityIds: [],
                })
                return
            case 'tags':
                if (this.state.isSharedTagsLocked) {
                    return
                }
                await this.applySearchFilterUpdates({
                    selectedIndex: undefined,
                    selectedTagIds: sharedState?.selectedTagIds ?? [],
                    tagFilterMode:
                        sharedState?.tagFilterMode ??
                        DEFAULT_TAG_FILTER_MATCH_MODE,
                })
                return
        }
    }

    toggleContentType = async (contentType: ContentType) => {
        const sharedContentTypes = SearchLogic.getSharedScopeDefinition({
            ...this.deps,
            ...this.currentInputs,
        })?.contentTypes
        const viewContentTypes = this.state.selectedViewScope?.contentTypes
        const viewExcludedContentTypes =
            this.state.selectedViewScope?.excludedContentTypes
        if (
            sharedContentTypes?.length &&
            !sharedContentTypes.includes(contentType)
        ) {
            return
        }
        if (
            (viewContentTypes?.length || viewExcludedContentTypes?.length) &&
            !viewContentTypes?.includes(contentType) &&
            !viewExcludedContentTypes?.includes(contentType)
        ) {
            return
        }

        const contentTypes = [...this.state.contentTypes]
        const excludedContentTypes = [...this.state.excludedContentTypes]
        const includedIndex = contentTypes.indexOf(contentType)
        const excludedIndex = excludedContentTypes.indexOf(contentType)
        if (includedIndex === -1 && excludedIndex === -1) {
            contentTypes.push(contentType)
        } else if (includedIndex !== -1) {
            contentTypes.splice(includedIndex, 1)
            excludedContentTypes.push(contentType)
        } else {
            excludedContentTypes.splice(excludedIndex, 1)
        }
        await this.applySearchFilterUpdates({
            contentTypes,
            excludedContentTypes,
        })
    }

    toggleTagId = async (tagId: string) => {
        if (this.state.isSharedTagsLocked) {
            return
        }

        const selectedTagIds = [...this.state.selectedTagIds]
        const index = selectedTagIds.indexOf(tagId)
        if (index === -1) {
            selectedTagIds.push(tagId)
        } else {
            selectedTagIds.splice(index, 1)
        }
        await this.applySearchFilterUpdates({
            selectedTagIds,
            selectedContentScope: 'library',
            selectedViewId: undefined,
            selectedViewScope: undefined,
            viewTimeRangeErrorMessage: null,
        })
    }

    /** Toggles an X interaction tag (like, bookmark, retweet) as a refinement of the X post content type, which it also includes. */
    toggleXPostSaveTypeTag = async (tagId: string) => {
        if (this.state.isSharedTagsLocked) {
            return
        }

        if (this.state.selectedTagIds.includes(tagId)) {
            await this.toggleTagId(tagId)
            return
        }

        await this.applySearchFilterUpdates({
            selectedTagIds: [...this.state.selectedTagIds, tagId],
            contentTypes: this.state.contentTypes.includes('twitter')
                ? this.state.contentTypes
                : [...this.state.contentTypes, 'twitter'],
            excludedContentTypes: this.state.excludedContentTypes.filter(
                (type) => type !== 'twitter',
            ),
            selectedContentScope: 'library',
            selectedViewId: undefined,
            selectedViewScope: undefined,
            viewTimeRangeErrorMessage: null,
        })
    }

    setNamedEntityFilterQuery = (query: string) => {
        this.userRequestedFilterDataEarly = true
        this.namedEntityFilterOptionsStale = false
        this.latestNamedEntityFilterSearchRequestId += 1
        this.setState({
            namedEntityFilterQuery: query,
            loadMoreNamedEntityFiltersError: null,
        })

        const trimmedQuery = query.trim()
        if (trimmedQuery.length < NAMED_ENTITY_FILTER_SEARCH_MIN_LENGTH) {
            if (this.pendingNamedEntityFilterSearchTimeout != null) {
                clearTimeout(this.pendingNamedEntityFilterSearchTimeout)
                this.pendingNamedEntityFilterSearchTimeout = null
            }
            this.setState({
                namedEntityFilterOptions:
                    this.getSelectedNamedEntityFilterOptions(),
                namedEntityFilterHasMore: false,
                namedEntityFilterCursor: undefined,
            })
            if (trimmedQuery.length === 0) {
                void this.loadNamedEntityFilterOptions({ query: '' })
            }
            return
        }

        this.scheduleNamedEntityFilterSearch(trimmedQuery)
    }

    toggleNamedEntityId = async (namedEntityId: string) => {
        const selectedNamedEntityIds = [...this.state.selectedNamedEntityIds]
        const index = selectedNamedEntityIds.indexOf(namedEntityId)
        if (index === -1) {
            selectedNamedEntityIds.push(namedEntityId)
        } else {
            selectedNamedEntityIds.splice(index, 1)
        }
        await this.applySearchFilterUpdates({ selectedNamedEntityIds })
    }

    loadMoreNamedEntityFilters = async (): Promise<void> => {
        if (
            !this.state.namedEntityFilterHasMore ||
            !this.state.namedEntityFilterCursor ||
            this.state.loadMoreNamedEntityFiltersState === 'running'
        ) {
            return
        }

        await this.executeTask('loadMoreNamedEntityFilters', () =>
            this.loadNamedEntityFilterOptions({
                query: this.state.namedEntityFilterQuery.trim(),
                cursor: this.state.namedEntityFilterCursor,
                append: true,
            }),
        )
    }

    submitNamedEntityFeedback = async (params: {
        contentEntityId: string
        namedEntityId: string
        feedbackType: NamedEntityFeedbackType
        details?: string
    }) => {
        await this.deps.bgModules.search.submitNamedEntityFeedback(params)
    }

    cycleTagFilterMode = async () => {
        if (this.state.isSharedTagsLocked) {
            return
        }

        await this.applySearchFilterUpdates({
            tagFilterMode: getNextTagFilterMatchMode(this.state.tagFilterMode),
        })
    }

    addTagFilterAndOpenSidebar = async (tagId: string) => {
        if (this.state.isSharedTagsLocked) {
            return
        }

        const selectedTagIds = [...this.state.selectedTagIds]
        if (!selectedTagIds.includes(tagId)) {
            selectedTagIds.push(tagId)
        }
        const wasFiltersOpen = this.state.isFiltersOpen
        this.releaseDeferredFilterSidebarData()
        await this.applySearchFilterUpdates(
            {
                selectedTagIds,
                isFiltersOpen: true,
            },
            {
                beforeSearch: async () => {
                    if (
                        !wasFiltersOpen &&
                        this.currentInputs.displayContext !== 'dashboard'
                    ) {
                        await this.deps.bgModules.settings.setLocalSetting(
                            'isSearchFiltersOpen',
                            true,
                        )
                    }
                },
            },
        )
    }

    toggleFilters = () => {
        const nextIsOpen = !this.state.isFiltersOpen
        this.notifyFiltersOpenChange(nextIsOpen)
        this.setState({
            isFiltersOpen: nextIsOpen,
        })
        if (nextIsOpen) {
            this.releaseDeferredFilterSidebarData()
        }
        if (this.currentInputs.displayContext === 'dashboard') {
            this.persistDashboardFilterSidebarState()
        } else {
            this.deps.bgModules.settings.setLocalSetting(
                'isSearchFiltersOpen',
                nextIsOpen,
            )
        }
    }

    openFilters = () => {
        if (this.state.isFiltersOpen) {
            return
        }

        this.notifyFiltersOpenChange(true)
        this.setState({
            isFiltersOpen: true,
        })
        this.releaseDeferredFilterSidebarData()
        if (this.currentInputs.displayContext === 'dashboard') {
            this.persistDashboardFilterSidebarState()
        } else {
            this.deps.bgModules.settings.setLocalSetting(
                'isSearchFiltersOpen',
                true,
            )
        }
    }

    setDashboardFilterSidebarMode = (mode: DashboardFilterSidebarMode) => {
        if (
            this.currentInputs.displayContext !== 'dashboard' ||
            this.state.dashboardFilterSidebarMode === mode
        ) {
            return
        }

        this.setState({
            dashboardFilterSidebarMode: mode,
        })
        this.persistDashboardFilterSidebarState()
    }

    toggleDashboardFilterSidebarMode = () => {
        this.setDashboardFilterSidebarMode(
            this.state.dashboardFilterSidebarMode === 'overlay'
                ? 'locked'
                : 'overlay',
        )
    }

    setSortBy = async (sortBy?: 'date-asc' | 'date-desc') => {
        if (this.state.isSharedSortLocked) {
            return
        }

        await this.applySearchFilterUpdates({ sortBy })
    }

    setViewMode = (viewMode: 'list' | 'grid') => {
        if (this.state.viewMode === viewMode) {
            return
        }
        this.setState({ viewMode })
        if (
            this.currentInputs.displayContext === 'dashboard' &&
            this.currentInputs.persistDashboardViewMode !== false
        ) {
            void this.deps.bgModules.dashboard
                .persistStateCachePatch({
                    search: {
                        viewMode,
                    },
                })
                .catch(this.reportDashboardPreferenceSaveFailure)
        }
        if (this.shouldPersistDashboardResultViewMode()) {
            void this.deps.bgModules.dashboard
                .setPersistedValue(
                    DASHBOARD_SEARCH_VIEW_MODE_STORAGE_KEY,
                    viewMode,
                )
                .catch(this.reportDashboardPreferenceSaveFailure)
        }
        this.events.emitDetached({ type: 'stateChanged', state: this.state })
        this.currentInputs.events.emitDetached({
            type: 'searchViewModeChanged',
            viewMode,
        })
    }

    setGridMaxColumnCount = (gridMaxColumnCount: number) => {
        const nextGridMaxColumnCount =
            clampSearchResultsGridColumnCount(gridMaxColumnCount)

        if (this.state.viewMode !== 'grid') {
            this.setViewMode('grid')
        }

        if (this.state.gridMaxColumnCount === nextGridMaxColumnCount) {
            return
        }

        this.setState({ gridMaxColumnCount: nextGridMaxColumnCount })
        void this.deps.bgModules.searchPersistence.setGridMaxColumnCount(
            nextGridMaxColumnCount,
        )
        // The limit applies on every surface, so each surface keeps the
        // dashboard's copy for its first render in step.
        this.persistDashboardGridMaxColumnCount(nextGridMaxColumnCount)
        this.events.emitDetached({ type: 'stateChanged', state: this.state })
    }

    setViewWidth = (width: number) => {
        if (width > 700 && this.state.viewMode !== 'grid') {
            this.setViewMode('grid')
        } else if (width < 500 && this.state.viewMode !== 'list') {
            this.setViewMode('list')
        }
    }

    showNotes = (
        contentId: string,
        sourceContext?: NotesListSourceContext,
        initialSidebarSection?: NotesSidebarSection,
    ) => {
        const currentStack = this.state.notesContentViewStack ?? []
        const directReplyStack =
            currentStack.length === 0
                ? buildDirectReplyNotesStack({
                      contentId,
                      referencesByContentEntityId:
                          this.deps.globalLogic.state
                              .referencesByContentEntityId,
                  })
                : [contentId]
        const nextStack =
            currentStack[currentStack.length - 1] === contentId
                ? currentStack
                : [...currentStack, ...directReplyStack]
        this.setState({
            notesContentViewId: contentId,
            notesContentViewStack: nextStack,
            initialNotesSidebarSection: initialSidebarSection,
            notesSourceContextByContentEntityId: {
                ...this.state.notesSourceContextByContentEntityId,
                ...(sourceContext ? { [contentId]: sourceContext } : {}),
            },
        })
    }

    hideNotes = () => {
        const currentStack = this.state.notesContentViewStack ?? []
        if (currentStack.length > 1) {
            const nextStack = currentStack.slice(0, -1)
            this.setState({
                notesContentViewId: nextStack[nextStack.length - 1],
                notesContentViewStack: nextStack,
                initialNotesSidebarSection: undefined,
            })
            return
        }

        this.setState({
            notesContentViewId: undefined,
            notesContentViewStack: [],
            initialNotesSidebarSection: undefined,
        })
    }

    setRelevanceThreshold = (threshold: number) => {
        this.applySearchFilterStateUpdates({ relevanceThreshold: threshold })
    }

    confirmRelevanceThreshold = () => {
        if (this.state.query.trim()) {
            this.searchPerformance.noteFilterChange()
            void this.runLatestFilterSidebarSearchAfterUiPaint(() =>
                this.runHybridSearch({ performance: 'filter-change' }),
            )
        }
    }

    runHybridSearch = async (
        options: { performance?: SearchPerformanceTrigger } = {},
    ) => {
        const signal = this.signal
        if (signal.aborted) {
            return
        }
        const searchId = ++this.latestSearchId
        const performanceRequestId = this.searchPerformance.startSearch(
            options.performance ?? 'submit',
        )
        if (this.activeSearchStreams.size > 0) {
            await this.abortActiveSearchStreams()
        }
        if (signal.aborted || searchId !== this.latestSearchId) {
            return
        }
        this.resetAnnotationHydrationTracking()
        this.setState({
            loadState: 'running',
            loadMoreState: 'pristine',
            errorMessage: null,
        })

        try {
            const query = this.state.query.trim()
            const pageSize = this.shouldEnableRerankForSearchDepth(query)
                ? DEFAULT_SEARCH_LIMIT
                : getSearchResultPageSize(query)
            const activePageScopeContentEntityId =
                this.getActivePageScopeContentEntityId()
            const isPageScope = activePageScopeContentEntityId != null
            const requestContentEntityIds =
                this.currentInputs.contentEntitySet?.ids ??
                (activePageScopeContentEntityId != null
                    ? [activePageScopeContentEntityId]
                    : undefined)
            const allContentSearchSourceParams =
                this.getAllContentSearchSourceParams()
            const scopeExpression =
                isPageScope || this.state.selectedViewId
                    ? undefined
                    : buildPostViewFilterScopeExpression(this.state)

            await this.startStreamedSearch(
                {
                    query,
                    siteDomains: isPageScope ? [] : this.state.selectedDomains,
                    searchMode: 'hybrid',
                    enableRerank: this.shouldEnableRerankForSearchDepth(query),
                    rerankWindow: DEEP_SEARCH_RERANK_WINDOW,
                    ...(!isPageScope &&
                    this.state.selectedNamedEntityIds.length > 0
                        ? { namedEntityIds: this.state.selectedNamedEntityIds }
                        : {}),
                    scopeExpression,
                    ...(requestContentEntityIds
                        ? { contentEntityIds: requestContentEntityIds }
                        : {}),
                    ...allContentSearchSourceParams,
                    ...(!isPageScope && this.state.selectedViewId
                        ? { viewIds: [this.state.selectedViewId] }
                        : {}),
                    sortBy: this.state.sortBy,
                    relevanceThreshold: this.state.relevanceThreshold / 10,
                    includeChunkContext: true,
                    limit: pageSize,
                    offset: 0,
                },
                {
                    query,
                    searchId,
                    mode: 'replace',
                    performanceRequestId,
                },
            )
        } catch (e) {
            if (searchId === this.latestSearchId) {
                this.searchPerformance.markError(performanceRequestId)
                this.setState({
                    loadState: 'error',
                    errorMessage: normalizeErrorMessage(e, 'Search failed'),
                })
            }
            throw e
        }
    }

    private isContentEntity(value: unknown): value is ContentEntity {
        return (
            value != null &&
            typeof value === 'object' &&
            typeof (value as { id?: unknown }).id === 'string' &&
            typeof (value as { type?: unknown }).type === 'string'
        )
    }

    private getNestedTargetEntities(entity: ContentEntity): ContentEntity[] {
        const entityWithTargets = entity as ContentEntity & {
            target_entity?: unknown
            targetEntity?: unknown
            target_content?: unknown
            targetContent?: unknown
        }
        const targetCandidates = [
            entityWithTargets.target_entity,
            entityWithTargets.targetEntity,
            entityWithTargets.target_content,
            entityWithTargets.targetContent,
        ]

        return targetCandidates.filter(this.isContentEntity)
    }

    private collectNestedTargetEntities(
        ...entityCollections: Array<ContentEntity[] | undefined>
    ): ContentEntity[] {
        const targetEntitiesById: Record<string, ContentEntity> = {}

        for (const entities of entityCollections) {
            if (!entities?.length) {
                continue
            }

            for (const entity of entities) {
                for (const targetEntity of this.getNestedTargetEntities(
                    entity,
                )) {
                    targetEntitiesById[targetEntity.id] = targetEntity
                }
            }
        }

        return Object.values(targetEntitiesById)
    }

    private async hydrateMissingTagEntities(
        entities: ContentEntity[],
        searchId: number,
    ): Promise<void> {
        const signal = this.signal
        if (signal.aborted) {
            return
        }

        const existingTagEntities =
            this.deps.globalLogic.plugins.tags.state.tagEntities ?? {}
        const missingTagIds = Array.from(
            new Set(entities.flatMap((entity) => entity.tag_ids ?? [])),
        ).filter((tagId) => existingTagEntities[tagId] == null)

        if (missingTagIds.length === 0) {
            return
        }

        const fetchedTags =
            await this.deps.bgModules.pageInteractions.getTagEntities({
                tag_ids: missingTagIds,
            })
        if (
            signal.aborted ||
            fetchedTags.length === 0 ||
            searchId !== this.latestSearchId
        ) {
            return
        }

        const nextTagEntities = {
            ...(this.deps.globalLogic.plugins.tags.state.tagEntities ?? {}),
        }
        for (const tag of fetchedTags) {
            nextTagEntities[tag.id] = tag
        }

        this.deps.globalLogic.plugins.tags.cacheTagEntities(
            Object.values(nextTagEntities),
        )
    }

    private hydrateSearchResultOptionalData(params: {
        results: SearchResultEntity[]
        extraEntities?: ContentEntity[]
        referencedEntities?: ContentEntity[]
        searchId: number
    }): void {
        if (this.signal.aborted || params.searchId !== this.latestSearchId) {
            return
        }

        const nestedTargetEntities = this.collectNestedTargetEntities(
            params.results,
            params.extraEntities,
            params.referencedEntities,
        )
        void this.hydrateMissingTagEntities(
            [
                ...params.results,
                ...(params.extraEntities ?? []),
                ...(params.referencedEntities ?? []),
                ...nestedTargetEntities,
            ],
            params.searchId,
        ).catch((error) => {
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'search-result-tag-hydration-failed',
                    errorClass: 'yellow',
                },
            })
            this.deps.services.logger.error(
                'Failed to hydrate tag entities for search results',
                { error },
            )
        })
        this.hydrateSearchResultRelationships({
            results: params.results,
            searchId: params.searchId,
        })
    }

    private processSearchResults(
        results: ContentEntity[],
        query: string,
        searchId: number,
        extraEntities?: ContentEntity[],
        referencedEntities?: ContentEntity[],
        referencesByResultId?: ReferencesByResultId,
        // This method leaves referenced tags uncached. The browse stream
        // adds tags to the global cache separately.
        referencedTags?: TagEntity[],
        chunkContextsByResultId?: SearchChunkContextsByResultId,
        chunkMatchContextsByResultId?: SearchChunkMatchContextsByResultId,
    ): {
        results: SearchResultEntity[]
        snippets: Record<string, SearchSnippet[]>
    } | null {
        results = results.filter((result) => {
            if (!isRenderableSearchResultEntity(result)) {
                return false
            }

            if (result.type === 'transcribedMedia') {
                return (
                    (result as TranscribedMediaContentEntity).metadata
                        .host_content_type !== 'twitter-tweet'
                )
            }
            return true
        })

        if (searchId !== this.latestSearchId) {
            return null
        }

        if (
            referencesByResultId != null &&
            Object.keys(referencesByResultId).length > 0
        ) {
            const nextReferencesByResultId = Object.fromEntries(
                Object.entries(referencesByResultId).map(
                    ([contentEntityId, referenceMap]) => [
                        contentEntityId,
                        {
                            contentEntityIds: toContentEntityReferences(
                                getContentEntityReferenceIds(
                                    referenceMap?.contentEntityIds,
                                ),
                            ),
                            tagIds: referenceMap?.tagIds ?? [],
                        },
                    ],
                ),
            )
            this.setState({
                searchResultReferencesByContentEntityId: {
                    ...this.state.searchResultReferencesByContentEntityId,
                    ...nextReferencesByResultId,
                },
            })
        }

        const nestedTargetEntities = this.collectNestedTargetEntities(
            results,
            extraEntities,
        )

        const resultsWithChunkContext = results.map((result) => {
            const typedResult = result as SearchResultEntity
            return {
                ...result,
                searchChunkContext:
                    chunkContextsByResultId?.[result.id] ??
                    typedResult.searchChunkContext ??
                    chunkMatchContextsByResultId?.[result.id]?.[0] ??
                    typedResult.searchChunkMatches?.[0],
                searchChunkMatches:
                    chunkMatchContextsByResultId?.[result.id] ??
                    typedResult.searchChunkMatches,
            }
        }) as SearchResultEntity[]

        this.deps.globalLogic.addContentEntitiesToCache(resultsWithChunkContext)
        if (extraEntities && extraEntities.length > 0) {
            this.deps.globalLogic.addContentEntitiesToCache(extraEntities)
        }
        if (
            referencedEntities?.length ||
            (referencesByResultId &&
                Object.keys(referencesByResultId).length > 0)
        ) {
            const normalizedReferencesByResultId = Object.fromEntries(
                Object.entries(referencesByResultId ?? {}).map(
                    ([contentEntityId, referenceMap]) => [
                        contentEntityId,
                        {
                            contentEntityIds: toContentEntityReferences(
                                getContentEntityReferenceIds(
                                    referenceMap?.contentEntityIds,
                                ),
                            ),
                            tagIds: referenceMap?.tagIds ?? [],
                        },
                    ],
                ),
            )
            this.deps.globalLogic.addContentEntitiesAndReferencesToCache({
                entities: referencedEntities ?? [],
                referencesByContentEntityId: normalizedReferencesByResultId,
            })
        }
        if (nestedTargetEntities.length > 0) {
            this.deps.globalLogic.addContentEntitiesToCache(
                nestedTargetEntities,
            )
        }

        const snippets: Record<string, SearchSnippet[]> = {}

        if (query) {
            for (const result of resultsWithChunkContext) {
                const resultSnippets = this.computeSearchResultSnippets(
                    result,
                    query,
                )
                if (resultSnippets !== undefined) {
                    snippets[result.id] = resultSnippets
                }
            }
        }

        if (searchId !== this.latestSearchId) {
            return null
        }

        return { results: resultsWithChunkContext, snippets }
    }

    private computeSearchResultSnippets(
        result: SearchResultEntity,
        query: string,
    ): SearchSnippet[] | undefined {
        const chunkMatchSnippets = extractSnippetsFromChunkMatches(
            result.searchChunkMatches,
        )

        if (
            result.type === 'youtube' ||
            result.type === 'youtubeShorts' ||
            result.type === 'tiktok' ||
            result.type === 'rumble' ||
            result.type === 'web' ||
            result.type === 'substack' ||
            result.type === 'pdf'
        ) {
            if (chunkMatchSnippets.length > 0) {
                return chunkMatchSnippets
            }
            return undefined
        }

        if (
            result.type === 'facebook' ||
            result.type === 'instagram' ||
            result.type === 'instagramProfile' ||
            result.type === 'twitter' ||
            result.type === 'twitterProfile' ||
            result.type === 'youtubeChannel' ||
            result.type === 'rumbleChannel' ||
            result.type === 'subreddit' ||
            result.type === 'reddit' ||
            result.type === 'linkedin'
        ) {
            if (
                result.type === 'twitterProfile' ||
                result.type === 'instagramProfile' ||
                result.type === 'subreddit' ||
                result.type === 'youtubeChannel' ||
                result.type === 'rumbleChannel'
            ) {
                return chunkMatchSnippets.length > 0
                    ? chunkMatchSnippets
                    : extractSnippetsFromText(result.description || '', query)
            }
            if (result.type === 'instagram') {
                return chunkMatchSnippets.length > 0
                    ? chunkMatchSnippets
                    : extractSnippetsFromText(result.caption || '', query)
            }
            return chunkMatchSnippets.length > 0
                ? chunkMatchSnippets
                : extractSnippetsFromText(result.text || '', query)
        }

        return undefined
    }

    private applyStreamedChunkContexts(params: {
        chunkContextsByResultId?: SearchChunkContextsByResultId
        chunkMatchContextsByResultId?: SearchChunkMatchContextsByResultId
        query: string
        searchId: number
    }): string[] {
        if (this.signal.aborted || params.searchId !== this.latestSearchId) {
            return []
        }

        const hasChunkContexts =
            params.chunkContextsByResultId != null &&
            Object.keys(params.chunkContextsByResultId).length > 0
        const hasChunkMatchContexts =
            params.chunkMatchContextsByResultId != null &&
            Object.keys(params.chunkMatchContextsByResultId).length > 0
        if (!hasChunkContexts && !hasChunkMatchContexts) {
            return []
        }

        const updatedResultIds: string[] = []
        let nextSnippets: Record<string, SearchSnippet[]> | undefined

        const nextFilteredResults = this.state.filteredResults.map((result) => {
            const incomingChunkMatches =
                params.chunkMatchContextsByResultId?.[result.id]
            const incomingChunkContext =
                params.chunkContextsByResultId?.[result.id] ??
                incomingChunkMatches?.[0]
            if (incomingChunkMatches == null && incomingChunkContext == null) {
                return result
            }

            const nextSearchChunkMatches =
                incomingChunkMatches ?? result.searchChunkMatches
            const nextSearchChunkContext =
                incomingChunkContext ??
                result.searchChunkContext ??
                nextSearchChunkMatches?.[0]
            const updatedResult: SearchResultEntity = {
                ...result,
                searchChunkContext: nextSearchChunkContext,
                searchChunkMatches: nextSearchChunkMatches,
            }
            updatedResultIds.push(result.id)

            if (params.query) {
                const resultSnippets = this.computeSearchResultSnippets(
                    updatedResult,
                    params.query,
                )
                if (resultSnippets !== undefined) {
                    nextSnippets ??= { ...this.state.snippets }
                    nextSnippets[result.id] = resultSnippets
                }
            }

            return updatedResult
        })

        if (updatedResultIds.length === 0) {
            return []
        }

        this.setState({
            filteredResults: nextFilteredResults,
            ...(nextSnippets != null ? { snippets: nextSnippets } : {}),
        })

        return updatedResultIds
    }

    deleteEntity = async (
        entityId: string,
        options?: {
            skipConfirmation?: boolean
            skipOptimisticCacheUpdate?: boolean
        },
    ) => {
        if (!options?.skipConfirmation) {
            const entity = this.findSelectedContentEntity(entityId)
            const label =
                entity?.type === 'annotation'
                    ? getAnnotationTitle(entity).trim()
                    : entity &&
                      (('title' in entity && entity.title?.trim()) ||
                          ('text' in entity && entity.text?.trim()) ||
                          ('caption' in entity && entity.caption?.trim()) ||
                          ('description' in entity &&
                              entity.description?.trim()) ||
                          ('url' in entity && entity.url?.trim()))
            const confirmed = await this.plugins.confirmation.request({
                title: label ? `Delete: ${label}` : 'Delete item',
                truncateTitle: true,
                description: 'Do you really want to delete this item?',
                confirmLabel: 'Delete',
            })
            if (!confirmed) {
                return
            }
        }

        if (!options?.skipOptimisticCacheUpdate) {
            this.removeEntitiesFromLocalCache([entityId])
        }

        await this.deps.bgModules.pageInteractions.deletePage({
            pageId: entityId,
        })
    }

    private removeResultsFromCurrentList(entityIds: string[]) {
        const entityIdSet = new Set(entityIds)
        const {
            filteredResults,
            gridNavigationItems,
            snippets,
            selectedIndex,
            visibleResultIds,
        } = this.state
        const newFilteredResults = filteredResults.filter(
            (result) => !entityIdSet.has(result.id),
        )

        const newSnippets = { ...snippets }
        for (const entityId of entityIdSet) {
            delete newSnippets[entityId]
        }

        const newSelectedIndex =
            (selectedIndex ?? 0) >= newFilteredResults.length
                ? Math.max(0, newFilteredResults.length - 1)
                : selectedIndex

        this.setState({
            filteredResults: newFilteredResults,
            gridNavigationItems: gridNavigationItems.filter(
                (item) => !entityIdSet.has(item.resultId),
            ),
            snippets: newSnippets,
            selectedIndex: newSelectedIndex,
            visibleResultIds: visibleResultIds.filter(
                (id) => !entityIdSet.has(id),
            ),
        })

        if (this.currentInputs.selectionController != null) {
            const selectionState = this.getSelectionState()
            this.currentInputs.selectionController.setSelectedContentIds(
                selectionState.selectedContentIds.filter(
                    (id) => !entityIdSet.has(id),
                ),
            )
        } else if (
            this.state.selectedContentIds.some((id) => entityIdSet.has(id))
        ) {
            const nextSelectedContentIds = this.state.selectedContentIds.filter(
                (id) => !entityIdSet.has(id),
            )
            this.setState({
                selectedContentIds: nextSelectedContentIds,
                isSelectionViewActive:
                    nextSelectedContentIds.length > 0 &&
                    this.state.isSelectionViewActive,
            })
            void this.deps.bgModules.searchPersistence.setSelectedContentIds(
                nextSelectedContentIds,
            )
        }

        const currentEntityId = this.deps.globalLogic.state.currentContentEntity
        if (currentEntityId != null && entityIdSet.has(currentEntityId)) {
            this.deps.globalLogic.setCurrentContentEntity(undefined)
        }
    }

    private removeEntitiesFromLocalCache(entityIds: string[]) {
        this.removeResultsFromCurrentList(entityIds)
        const entityIdSet = new Set(entityIds)
        const contentEntities = {
            ...this.deps.globalLogic.state.contentEntities,
        }
        let hasRemovedContentEntity = false
        for (const entityId of entityIdSet) {
            if (contentEntities[entityId]) {
                delete contentEntities[entityId]
                hasRemovedContentEntity = true
            }
        }
        if (hasRemovedContentEntity) {
            this.deps.globalLogic.replaceContentEntityCache(contentEntities)
        }

        for (const entityId of entityIdSet) {
            this.deps.globalLogic.removePendingSearchEntry(entityId)
        }
    }

    private updateFilteredResultTags(params: {
        entityId: string
        updateTagIds: (tagIds: string[]) => string[]
    }): void {
        const nextFilteredResults = this.state.filteredResults.map((result) => {
            if (result.id !== params.entityId) {
                return result
            }

            return {
                ...result,
                tag_ids: params.updateTagIds(result.tag_ids ?? []),
            }
        })

        this.setState({ filteredResults: nextFilteredResults })
    }

    addTag = async (entityId: string, tagId: string, tagName: string) => {
        await this.deps.globalLogic.plugins.tags.addTagForContentEntity({
            tagId,
            name: tagName,
            contentId: entityId,
        })

        this.updateFilteredResultTags({
            entityId,
            updateTagIds: (tagIds) =>
                tagIds.includes(tagId) ? tagIds : [tagId, ...tagIds],
        })
    }

    addTags = async (entityId: string, tagIds: string[]) => {
        const uniqueTagIds = [...new Set(tagIds)]
        if (uniqueTagIds.length === 0) {
            return
        }

        await Promise.all(
            uniqueTagIds.map((tagId) =>
                this.deps.globalLogic.plugins.tags.addTagForContentEntity({
                    tagId,
                    contentId: entityId,
                }),
            ),
        )

        this.updateFilteredResultTags({
            entityId,
            updateTagIds: (existingTagIds) => [
                ...uniqueTagIds.filter(
                    (tagId) => !existingTagIds.includes(tagId),
                ),
                ...existingTagIds,
            ],
        })
    }

    saveAnnotationToLibrary = async (
        entityId: string,
    ): Promise<ContentEntity | undefined> => {
        const signal = this.signal
        const result = this.state.filteredResults.find((candidate) => {
            const candidateContentId = getSearchResultContentEntityId(candidate)
            return candidate.id === entityId || candidateContentId === entityId
        })
        const contentId = result
            ? getSearchResultContentEntityId(result)
            : entityId
        const savedEntity =
            await this.deps.bgModules.pageInteractions.saveContentEntityToUserLibrary(
                {
                    contentId,
                },
            )
        if (signal.aborted) {
            return savedEntity
        }

        this.deps.globalLogic.addContentEntitiesToCache([savedEntity])
        this.setState({
            filteredResults: this.mergeUpdatedEntityIntoResults(savedEntity),
        })
        return savedEntity
    }

    saveUnsavedResult = async (
        entity: SearchResultEntity,
    ): Promise<ContentEntity | undefined> => {
        if (entity.unsaved !== true) {
            return undefined
        }

        return this.deps.globalLogic.saveUnsavedContentEntity(entity)
    }

    removeTag = async (entityId: string, tagId: string) => {
        try {
            await this.deps.globalLogic.plugins.tags.removeTagForContentEntity({
                tagId,
                contentId: entityId,
            })
        } catch {
            // The tag plugin restored the cache and reported the failure.
            return
        }
        if (this.signal.aborted) return

        this.updateFilteredResultTags({
            entityId,
            updateTagIds: (tagIds) => tagIds.filter((id) => id !== tagId),
        })
    }

    setNotePrivate: SearchLogicDependencies['globalLogic']['setNotePrivate'] = (
        ...args
    ) => this.deps.globalLogic.setNotePrivate(...args)

    openResult = (entity: SearchResultEntity): void => {
        openSearchResult(entity, {
            ...this.getOpenSearchResultContext(),
            mobileBrowser: this.deps.services.mobileBrowser,
        })
    }

    annotateResult = (entity: SearchResultEntity): Promise<void> =>
        this.executeTask('annotateResult', () =>
            this.annotateResultEffect(entity),
        )

    private annotateResultEffect(
        entity: SearchResultEntity,
    ): Effect.Effect<void, unknown> {
        const { runtimeConfig, webExtension, mobileBrowser } =
            this.deps.services
        return annotateSearchResultEffect(entity, {
            ...this.getOpenSearchResultContext(),
            mobileBrowser,
            openPageWithSidebar: createExtensionPageOpener({
                isWebApp: runtimeConfig.isWebApp,
                webExtension,
                openPageWithSidebar: (args) =>
                    this.deps.bgModules.pageInteractions.openPageWithSidebar(
                        args,
                    ),
            }),
        }).pipe(
            Effect.tapError((error) =>
                Effect.sync(() => {
                    this.deps.bgModules.errorHandling.events.emitDetached({
                        type: 'captureError',
                        error,
                        options: {
                            context: 'search:annotate-result-failed',
                            errorClass: 'yellow',
                        },
                    })
                    this.currentInputs.events.emitDetached({
                        type: 'showError',
                        errorCategory: 'red',
                        message: normalizeErrorMessage(
                            error,
                            'Could not open the page for annotating.',
                        ),
                    })
                }),
            ),
        )
    }

    readonly resultCardActions = {
        addSearchResultToAi: this.addSearchResultToAi,
        addTagFilterAndOpenSidebar: this.addTagFilterAndOpenSidebar,
        annotateResult: this.annotateResult,
        dismissPendingSearchEntry: this.dismissPendingSearchEntry,
        openResult: this.openResult,
        removeFailedUrlInboxEntry: this.removeFailedUrlInboxEntry,
        removeTag: this.removeTag,
        retryFailedUrlInboxEntry: this.retryFailedUrlInboxEntry,
        saveAnnotationToLibrary: this.saveAnnotationToLibrary,
        saveUnsavedResult: this.saveUnsavedResult,
        selectRange: this.selectRange,
        setNotePrivate: this.setNotePrivate,
        showNotes: this.showNotes,
        submitNamedEntityFeedback: this.submitNamedEntityFeedback,
        toggleSelection: this.toggleSelection,
    }

    readonly resultCardActionsWithOpenNotes = {
        ...this.resultCardActions,
        showNotes: (
            contentEntityId: string,
            sourceContext?: NotesListSourceContext,
            initialSidebarSection?: NotesSidebarSection,
        ) => {
            const onOpenNotes = this.currentInputs.onOpenNotes
            if (onOpenNotes == null) {
                throw new Error('Search onOpenNotes input is not set')
            }
            onOpenNotes(contentEntityId, sourceContext, initialSidebarSection)
        },
    }

    addContentEntitiesToCache = (entities: ContentEntity[]) => {
        this.deps.globalLogic.addContentEntitiesToCache(entities)
    }

    openVideoMiniPlayer: SearchLogicDependencies['globalLogic']['openVideoMiniPlayer'] =
        (...args) => this.deps.globalLogic.openVideoMiniPlayer(...args)

    emitResultCardEvent: SearchLogicDependencies['events']['emitDetached'] = (
        event,
    ) => {
        this.currentInputs.events.emitDetached(event)
    }

    private removePendingSearchEntriesForResultIds(resultIds: string[]): void {
        if (resultIds.length === 0) {
            return
        }

        const pendingEntries = this.deps.globalLogic.state.pendingSearchEntries
        resultIds.forEach((resultId) => {
            if (pendingEntries[resultId] != null) {
                this.deps.globalLogic.removePendingSearchEntry(resultId)
            }
        })
    }

    private getPendingSearchResults = (
        state = this.state,
        props = this.currentInputs,
        globalState: SearchResultsGlobalState = this.deps.globalLogic.state,
    ): SearchResultEntity[] =>
        buildPendingSearchResultsFromEntries({
            pendingEntries: globalState.pendingSearchEntries,
            filteredResults: state.filteredResults,
            contentEntities: globalState.contentEntities,
            scopedContentEntityIds: props.contentEntitySet?.ids,
            currentContentEntity:
                props.displayContext === 'dashboard'
                    ? undefined
                    : resolveCurrentContentEntity(globalState),
        })

    getAllResults = (
        state = this.state,
        props = this.currentInputs,
        globalState: SearchResultsGlobalState = this.deps.globalLogic.state,
    ): SearchResultEntity[] => {
        const isOverlaySelect = props.displayContext === 'overlay-select'
        const shouldShowReferenceSearchSyntheticResults =
            isOverlaySelect ||
            props.showReferenceSearchSyntheticResults === true
        const shouldShowCurrentPageSyntheticResult =
            isOverlaySelect ||
            props.showReferenceSearchCurrentPageResult === true
        const isAgentChat =
            props.editorInstanceId?.startsWith('agent-chat-') === true
        const isQueryEmpty = state.query.trim().length === 0
        const pendingSearchResults = this.getPendingSearchResults(
            state,
            props,
            globalState,
        )
        const supplementalResultIds = new Set(
            [...pendingSearchResults].map((result) => result.id),
        )

        if (
            shouldShowReferenceSearchSyntheticResults &&
            isAgentChat &&
            isQueryEmpty &&
            !this.getSelectionState(state, props).isSelectionViewActive
        ) {
            const fakeResults: SearchResultEntity[] = []

            const isMemexDashboard =
                typeof window !== 'undefined' &&
                isMemexDashboardPage(window.location.href)

            if (shouldShowCurrentPageSyntheticResult && !isMemexDashboard) {
                const currentPageEntity =
                    resolveCurrentContentEntity(globalState)
                if (
                    currentPageEntity &&
                    isPersistedContentEntity(currentPageEntity) &&
                    !supplementalResultIds.has(currentPageEntity.id)
                ) {
                    fakeResults.push({
                        ...currentPageEntity,
                        isFake: true,
                        fakeType: 'add-current-page',
                    })
                }
            }

            fakeResults.push({
                id: 'everythingMemex',
                type: 'web',
                title: 'Everything you saved',
                url: 'everythingMemex',
                normalized_url: 'everythingMemex',
                tag_ids: [],
                created_at: Date.now(),
                updated_at: Date.now(),
                isFake: true,
                fakeType: 'add-everything',
            } as SearchResultEntity)

            return [
                ...pendingSearchResults,
                ...fakeResults,
                ...state.filteredResults,
            ]
        }

        return [...pendingSearchResults, ...state.filteredResults]
    }

    private isWaitingForFirstResultsPaint = false
    private hasScheduledResultCardPreload = false

    private scheduleResultCardPreload(committed: CommittedSearchResults): void {
        const { displayContext } = this.currentInputs
        if (
            this.hasScheduledResultCardPreload ||
            (displayContext !== 'dashboard' && displayContext !== 'sidebar') ||
            this.containerElementBinding?.isSurfaceActive === false ||
            this.signal.aborted ||
            committed.isHoldingResults ||
            (committed.loadState !== 'success' &&
                committed.loadState !== 'error')
        ) {
            return
        }
        this.hasScheduledResultCardPreload = true
        void preloadResultCardModulesInBackground({
            signal: this.signal,
            deviceInfo: this.deps.globalLogic.state.deviceInfo,
            scrollRoot: this.observedContainerElement,
            isBusy: () =>
                this.activeSearchStreams.size > 0 ||
                this.warmUpSearchInFlight ||
                this.state.loadState === 'running' ||
                this.state.loadMoreState === 'running' ||
                this.containerElementBinding?.isSurfaceActive === false,
            onError: (error, context) => {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: { context, errorClass: 'yellow' },
                })
            },
        })
    }

    /** The results pane committed a result list: telemetry, and the paint that the search input's first focus waits for. */
    reportCommittedSearchResults = (committed: CommittedSearchResults) => {
        this.searchPerformance.reportCommittedResults(committed)
        this.scheduleResultCardPreload(committed)
        if (
            this.currentInputs.displayContext !== 'dashboard' ||
            this.state.hasPaintedFirstResults ||
            this.isWaitingForFirstResultsPaint ||
            committed.isHoldingResults ||
            (committed.loadState !== 'success' &&
                committed.loadState !== 'error')
        ) {
            return
        }
        const signal = this.signal
        this.isWaitingForFirstResultsPaint = true
        void waitForNextPaint(signal).then(() => {
            if (signal.aborted) {
                return
            }
            this.setState({ hasPaintedFirstResults: true })
        })
    }

    setVisibleResultIds = (visibleResultIds: string[]) => {
        if (
            areStringArraysEqual(this.state.visibleResultIds, visibleResultIds)
        ) {
            return
        }

        const selectedIndex =
            this.state.selectedIndex == null ||
            this.state.selectedIndex < visibleResultIds.length
                ? this.state.selectedIndex
                : undefined

        this.setState({
            visibleResultIds,
            selectedIndex,
        })
    }

    setGridNavigationItems = (
        gridNavigationItems: SearchResultGridNavigationItem[],
    ) => {
        if (
            areGridNavigationItemsEqual(
                this.state.gridNavigationItems,
                gridNavigationItems,
            )
        ) {
            return
        }

        this.setState({ gridNavigationItems })
    }

    private getNavigableResults(): SearchResultEntity[] {
        if (this.state.visibleResultIds.length === 0) {
            return this.getAllResults()
        }

        const resultsById = new Map(
            this.getAllResults().map((result) => [result.id, result]),
        )

        return this.state.visibleResultIds.flatMap((id) => {
            const result = resultsById.get(id)
            return result ? [result] : []
        })
    }

    focusResultIndex = (index: number) => {
        const navigableResults = this.getNavigableResults()
        if (index < 0 || index >= navigableResults.length) {
            return
        }

        if (this.state.selectedIndex === index) {
            return
        }

        this.setState({ selectedIndex: index })
    }

    clearFocusedResultSelection = () => {
        if (this.state.selectedIndex == null) {
            return
        }

        this.setState({ selectedIndex: undefined })
    }

    private getSelectedNavigableResult(): SearchResultEntity | undefined {
        return this.state.selectedIndex == null
            ? undefined
            : this.getNavigableResults()[this.state.selectedIndex]
    }

    getSelectedNavigableResultId = (): string | undefined =>
        this.getSelectedNavigableResult()?.id

    private navigateResultsByDelta(
        delta: number,
        options?: { select?: boolean },
    ) {
        const navigableResults = this.getNavigableResults()
        if (navigableResults.length === 0) {
            return
        }

        const previousIndex = this.state.selectedIndex ?? -1
        const nextIndex =
            (previousIndex + delta + navigableResults.length) %
            navigableResults.length

        this.setState({ selectedIndex: nextIndex })

        if (options?.select !== true) {
            return
        }

        const anchorIndex = previousIndex === -1 ? nextIndex : previousIndex
        this.selectRangeBetween(anchorIndex, nextIndex)
    }

    private selectRangeBetween(startIndex: number, endIndex: number) {
        const navigableResults = this.getNavigableResults()
        const start = Math.min(startIndex, endIndex)
        const end = Math.max(startIndex, endIndex)
        const idsToSelect = navigableResults
            .slice(start, end + 1)
            .map((result) => result.id)

        if (idsToSelect.length === 0) {
            return
        }

        if (this.currentInputs.selectionController != null) {
            this.currentInputs.selectionController.setSelectedContentIds(
                [
                    ...this.currentInputs.selectionController.getStateSnapshot()
                        .selectedContentIds,
                    ...idsToSelect,
                ],
                {
                    lastClickedIndex: endIndex,
                },
            )
            return
        }

        const nextSelectedContentIds = [
            ...new Set([...this.state.selectedContentIds, ...idsToSelect]),
        ]

        this.setState({
            selectedContentIds: nextSelectedContentIds,
            lastClickedIndex: endIndex,
        })
        void this.deps.bgModules.searchPersistence.setSelectedContentIds(
            nextSelectedContentIds,
        )
    }

    private navigateGridByDirection(
        direction: 'up' | 'down' | 'left' | 'right',
        options?: { select?: boolean },
    ) {
        const navigableResults = this.getNavigableResults()
        if (navigableResults.length === 0) {
            return
        }

        const previousIndex = this.state.selectedIndex
        if (previousIndex == null) {
            if (direction === 'down' || direction === 'right') {
                this.setState({ selectedIndex: 0 })
                const firstItem = this.state.gridNavigationItems.find(
                    (item) => item.navigationIndex === 0,
                )
                if (firstItem != null) {
                    this.maybeTriggerGridNavigationLoadMore(firstItem)
                }
            }
            return
        }

        const currentItem = this.state.gridNavigationItems.find(
            (item) => item.navigationIndex === previousIndex,
        )
        if (currentItem == null) {
            return
        }

        const nextItem =
            direction === 'up' || direction === 'down'
                ? this.getSameLaneGridNavigationItem(currentItem, direction)
                : this.getAdjacentLaneGridNavigationItem(currentItem, direction)
        if (nextItem == null || nextItem.navigationIndex === previousIndex) {
            return
        }

        this.setState({ selectedIndex: nextItem.navigationIndex })
        this.maybeTriggerGridNavigationLoadMore(nextItem)

        if (options?.select === true) {
            this.selectRangeBetween(previousIndex, nextItem.navigationIndex)
        }
    }

    private maybeTriggerGridNavigationLoadMore(
        item: SearchResultGridNavigationItem,
    ) {
        if (
            !this.state.canLoadMore ||
            this.state.loadMoreState === 'running' ||
            !this.isSecondLastGridNavigationItemInLane(item)
        ) {
            return
        }

        void this.loadMore().catch((error) => {
            this.deps.services.logger.error(
                'Failed to load more search results from grid navigation',
                { error },
            )
        })
    }

    private isSecondLastGridNavigationItemInLane(
        item: SearchResultGridNavigationItem,
    ): boolean {
        const laneItems = this.state.gridNavigationItems
            .filter((laneItem) => laneItem.lane === item.lane)
            .sort(
                (a, b) => a.start - b.start || a.virtualIndex - b.virtualIndex,
            )
        const itemIndex = laneItems.findIndex(
            (laneItem) => laneItem.navigationIndex === item.navigationIndex,
        )

        return itemIndex === laneItems.length - 2
    }

    private getSameLaneGridNavigationItem(
        currentItem: SearchResultGridNavigationItem,
        direction: 'up' | 'down',
    ): SearchResultGridNavigationItem | undefined {
        const sameLaneItems = this.state.gridNavigationItems.filter(
            (item) =>
                item.lane === currentItem.lane &&
                item.navigationIndex !== currentItem.navigationIndex,
        )

        if (direction === 'up') {
            return sameLaneItems
                .filter((item) => item.start < currentItem.start)
                .sort(
                    (a, b) =>
                        b.start - a.start || b.virtualIndex - a.virtualIndex,
                )[0]
        }

        return sameLaneItems
            .filter((item) => item.start > currentItem.start)
            .sort(
                (a, b) => a.start - b.start || a.virtualIndex - b.virtualIndex,
            )[0]
    }

    private getAdjacentLaneGridNavigationItem(
        currentItem: SearchResultGridNavigationItem,
        direction: 'left' | 'right',
    ): SearchResultGridNavigationItem | undefined {
        const targetLane =
            direction === 'left' ? currentItem.lane - 1 : currentItem.lane + 1

        return this.state.gridNavigationItems
            .filter((item) => item.lane === targetLane)
            .map((item) => ({
                item,
                overlap:
                    Math.min(currentItem.end, item.end) -
                    Math.max(currentItem.start, item.start),
                centerDistance: Math.abs(currentItem.center - item.center),
            }))
            .filter(({ overlap }) => overlap > 0)
            .sort(
                (a, b) =>
                    b.overlap - a.overlap ||
                    a.centerDistance - b.centerDistance ||
                    a.item.start - b.item.start ||
                    a.item.virtualIndex - b.item.virtualIndex,
            )[0]?.item
    }

    navigateDown = (options?: { select?: boolean }) => {
        if (this.state.viewMode === 'grid') {
            this.navigateGridByDirection('down', options)
            return
        }

        this.navigateResultsByDelta(1, options)
    }

    navigateUp = (options?: { select?: boolean }) => {
        if (this.state.viewMode === 'grid') {
            this.navigateGridByDirection('up', options)
            return
        }

        this.navigateResultsByDelta(-1, options)
    }

    navigateLeft = (options?: { select?: boolean }) => {
        if (this.state.viewMode !== 'grid') {
            return
        }

        this.navigateGridByDirection('left', options)
    }

    navigateRight = (options?: { select?: boolean }) => {
        if (this.state.viewMode !== 'grid') {
            return
        }

        this.navigateGridByDirection('right', options)
    }

    private getOpenSearchResultContext(): OpenSearchResultContext {
        return {
            displayContext: this.currentInputs.displayContext,
            dashboardViewType: this.currentInputs.dashboardViewType,
            globalLogic: this.deps.globalLogic,
            runtimeConfig: this.deps.services.runtimeConfig,
        }
    }

    getEntityUrl = (entity: ContentEntity): string | undefined =>
        getSearchResultEntityUrl(entity, this.getOpenSearchResultContext())

    getResultLinkUrl = (entity: SearchResultEntity): string | null =>
        getSearchResultLinkUrl(entity, this.getOpenSearchResultContext())

    handleSelect = (entity: SearchResultEntity) => {
        if (this.currentInputs.onSelect) {
            this.currentInputs.onSelect(entity)
            return
        }

        this.openResult(entity)
    }

    handleSelectSummary = async (entity: SearchResultEntity) => {
        const requestSignal = this.summaryRequest.start()
        if (requestSignal.aborted) {
            return
        }

        const contentEntityId = getSearchResultContentEntityId(entity)
        this.setState({
            selectSummaryState: 'running',
            selectSummaryError: null,
        })

        const outcome = await runTask({
            name: 'selectSummary',
            signal: requestSignal,
            deps: this.deps,
            task: () =>
                Effect.tryPromise({
                    try: async () => {
                        const searchChunkContext =
                            await this.deps.bgModules.pageInteractions.getPreferredSummaryChunkContext(
                                { contentEntityId },
                                { signal: requestSignal },
                            )
                        if (requestSignal.aborted) {
                            return
                        }
                        this.setState({ selectSummaryState: 'success' })
                        if (!requestSignal.aborted) {
                            this.handleSelect(
                                searchChunkContext != null
                                    ? { ...entity, searchChunkContext }
                                    : entity,
                            )
                        }
                    },
                    catch: (error) => error,
                }),
        })

        if (
            requestSignal.aborted ||
            outcome.kind === 'interrupted' ||
            outcome.kind === 'success'
        ) {
            return
        }

        const error =
            outcome.kind === 'error'
                ? outcome.error
                : new Error(outcome.message)
        this.setState({
            selectSummaryState: 'error',
            selectSummaryError: normalizeErrorMessage(error, 'Search failed'),
        })
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: 'search:select-summary',
                errorClass: 'yellow',
            },
        })
        throw error
    }

    handleYoutubeSegmentSelect = (entityId: string, offset: number) => {
        const url = `https://www.youtube.com/watch?v=${entityId}&t=${Math.floor(
            offset,
        )}`
        if (shouldOpenResultInMobileBrowser()) {
            openUrlInMobileBrowser(url, {
                ...this.getOpenSearchResultContext(),
                mobileBrowser: this.deps.services.mobileBrowser,
            })
            return
        }

        window.open(url, '_blank')
    }

    handleKeyboardEvent = (
        event: KeyboardEventLike,
    ): Promise<boolean> | boolean => {
        const { key } = event
        if (this.currentInputs.displayContext === 'sidebar') {
            event.stopPropagation?.()
        }

        if (
            key === 'Escape' ||
            key === 'ArrowDown' ||
            key === 'ArrowUp' ||
            (this.state.viewMode === 'grid' &&
                (key === 'ArrowLeft' || key === 'ArrowRight')) ||
            key === 'Enter'
        ) {
            event.preventDefault?.()
            event.stopPropagation?.()
        }

        if (key === 'Escape') {
            this.currentInputs.onEscape?.()
            return true
        }

        if (key === 'ArrowDown') {
            this.navigateDown({ select: event.shiftKey === true })
            return true
        }

        if (key === 'ArrowUp') {
            this.navigateUp({ select: event.shiftKey === true })
            return true
        }

        if (this.state.viewMode === 'grid' && key === 'ArrowLeft') {
            this.navigateLeft({ select: event.shiftKey === true })
            return true
        }

        if (this.state.viewMode === 'grid' && key === 'ArrowRight') {
            this.navigateRight({ select: event.shiftKey === true })
            return true
        }

        if (key === 'Enter') {
            const selectedEntity = this.getSelectedNavigableResult()
            if (selectedEntity) {
                this.handleSelect(selectedEntity)
                return true
            }

            this.searchPerformance.noteSubmitKey(event.timeStamp)
            if (this.state.query.trim() !== '') {
                return this.submitQuery().then(() => true)
            }

            return this.submitCurrentQuery().then(() => true)
        }

        return false
    }

    handleComposerInputKeyboardEvent = (
        event: KeyboardEventLike,
    ): Promise<boolean> | boolean => {
        if (event.key === 'ArrowDown' && this.state.selectedIndex == null) {
            event.preventDefault?.()
            event.stopPropagation?.()
            this.focusResultIndex(0)
            return true
        }

        if (
            event.key === 'ArrowUp' ||
            event.key === 'ArrowLeft' ||
            event.key === 'ArrowRight'
        ) {
            return false
        }

        if (event.key === 'Enter') {
            event.preventDefault?.()
            event.stopPropagation?.()
            this.searchPerformance.noteSubmitKey(event.timeStamp)
            void this.submitDraftQuery()
            return true
        }

        return this.handleKeyboardEvent(event)
    }
}
