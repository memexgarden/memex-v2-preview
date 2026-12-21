import { useDomHost } from '@/features/core/logic/dom-host'
import type { RenderUnifiedSurface } from '@/features/shared-composer/ui/unified-ask-search-surface-frame'
import { focusSearchOnActivation, useResultsScroll } from './mount-layout'
import { hasFocusElsewhere } from '@/utils/has-focus-elsewhere'
import {
    SearchResultCacheResourcesLogic,
    type SearchResultCacheRelevance,
    type SearchResultCacheResourcesInputs,
    type SearchResultCacheSnapshot,
} from './result-cache-resources-logic'
import { SearchContentEntitiesLogic } from './search-content-entities-logic'
import type { IconSource } from '@/features/icons/types'
type DropdownItem = {
    id?: string
    label: ReactNode
    action: () => void
    icon?: IconSource
    endAdornment?: ReactNode
    disabled?: boolean
    selected?: boolean
    testId?: string
}

import { GlassSelectButton } from '@/features/core/ui/project-registry/overlay-button/glass-select-button'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import {
    Select,
    SelectTrigger,
    SelectValue,
    SelectPopup,
    SelectItem,
} from '@/features/core/ui/components/responsive-select'
import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'
import { SearchResultReferenceModeSelect } from './reference-mode-select'
import {
    Tooltip,
    TooltipProvider,
    TooltipTrigger,
    TooltipPopup,
} from '@/features/core/ui/coss/tooltip'
import {
    Menu,
    MenuPopup,
    MenuItem,
} from '@/features/core/ui/components/responsive-menu'
import { Dialog, DialogPopup } from '@/features/core/ui/coss/dialog'
import {
    ToggleGroup,
    ToggleGroupItem,
} from '@/features/core/ui/coss/toggle-group'
import { Button } from '@/features/core/ui/coss/button'
import { Badge } from '@/features/core/ui/coss/badge'
import { normalizeErrorMessage } from '../utils/normalize-error-message'
import {
    Popover,
    PopoverPopup,
    PopoverTitle,
} from '@/features/core/ui/coss/popover'
import { Input } from '@/features/core/ui/coss/input'
import { Spinner } from '@/features/core/ui/coss/spinner'
import {
    SEARCH_RESULTS_LIST_GAP_PX,
    DASHBOARD_SEARCH_COMPOSER_OVERLAY_HEIGHT_PX,
    SINGLE_COLUMN_MAX_WIDTH,
} from './layout'
import { getSearchResultsVirtualGridItemStyle } from './virtual-grid-item-style'
import { FilterSidebarWarmMountLogic } from './filter-sidebar-warm-mount-logic'
import {
    SearchResultsLoadingSkeleton,
    SearchResultsLoadingSkeletonGridCardFrame,
    SearchResultsLoadingSkeletonMediaSlotFrame,
} from './search-results-loading-skeleton'
import {
    SEARCH_RESULT_LOADING_GRID_CARD_SPECS,
    SEARCH_RESULTS_GRID_ESTIMATED_ITEM_HEIGHT_PX,
    getSearchResultsGridLoadingSkeletonEstimatedHeightPx,
} from './search-results-loading-specs'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import {
    Card as SharedCard,
    CardAction,
    CardDescription,
    CardHeader,
    CardPanel,
    CardTitle,
} from '@/features/core/ui/coss/card'
import { GroupSeparator } from '@/features/core/ui/coss/group'
import {
    Empty as EmptyState,
    EmptyDescription as EmptyStateDescription,
    EmptyTitle as EmptyStateTitle,
    EmptyHeader,
    EmptyMedia,
} from '@/features/core/ui/coss/empty'

import {
    LIST_RESULT_CARD_MEDIA_COMPACT_HEIGHT,
    LIST_RESULT_CARD_MEDIA_COMPACT_WIDTH,
    MEDIA_SLOT_TOP_SPACING,
    RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX,
} from '../result-cards/constants'
import { SEARCH_CENTER_COLUMN_MAX_WIDTH } from './constants'
import {
    SEARCH_RESULTS_LIST_CARD_MAX_WIDTH_PX,
    type SearchLogicState,
    DEFAULT_SEARCH_RELEVANCE_THRESHOLD,
    SEARCH_RESULTS_GRID_BREAKPOINT_OFFSET_PX,
    SEARCH_RESULTS_GRID_GAP_PX,
    SEARCH_RESULTS_GRID_HORIZONTAL_PADDING_PX,
    SEARCH_RESULTS_GRID_MIN_CARD_WIDTH_PX,
    SEARCH_RESULTS_GRID_MIN_COLUMNS,
    SearchLogic,
    SearchLogicDependencies,
    type SearchLogicProps,
    type SearchLogicGlobalStateDependencies,
    SearchResultEntity,
    type SearchResultGridNavigationItem,
    type SearchResultsGridLayout,
    SearchSnippet,
    calculateSearchResultsGridLayout,
    getSearchCurrentSharedDefinition,
    getSearchEntityTitle,
    isRenderableSearchResultEntity,
    DASHBOARD_FULLSCREEN_FILTER_MAX_WIDTH_PX,
} from './logic'
import {
    type DashboardContentScope,
    getVisibleDomainFilterOptions,
} from './filter-sidebar-model'
import {
    areSearchContentTypeFiltersDefault,
    getEffectiveContentTypes,
} from './filter-scope-expression'
import { SearchAnnotationResultLogic } from './annotation-result-logic'
import { SearchModeToggleLogic } from './search-mode-toggle-logic'
export {
    buildSharedSearchDefinitionFromState,
    type SearchNotesViewState,
} from './logic'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { isNativeAppShell } from '@/features/ui-environment/device-info'
import { ComposerActionGroup } from '@/features/core/ui/coss/composer'
import { ConfirmationDialog } from '@/features/core/ui/components/confirmation-dialog'
import { extractTextFromTiptapJSON } from '@app/common/features/annotations/util/extract-text-from-tiptap'
import { extractMemexReferenceIdsFromJSONContent } from '@app/common/features/annotations/util/reference-content-ids'
import {
    NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID,
    SHARING_VIEWS_FEATURE_FLAG_ID,
    createFeatureFlagAccessContext,
    isFeatureFlagEnabled,
} from '@app/common/features/feature-flags'
import Icon from '@/features/icons/icon'
import { SourceIcon } from '@/features/icons/source-icon'
import {
    getContentEntityReferenceIds,
    toContentEntityReferences,
} from '@app/common/features/page-interactions/types'
import type {
    ContentEntityReference,
    ContentType,
    AnnotationEntity,
    ContentEntity,
    InstagramContentEntity,
    InstagramProfileContentEntity,
    PageEntity,
    RedditContentEntity,
    SelectorEntity,
    TweetContentEntity,
    TwitterProfileContentEntity,
} from '@app/common/features/page-interactions/types'
import type {
    GetSharedSearchScopeOutput,
    SharedSearchScopeDefinition,
} from '@app/common/features/sharing/types'

type ListMenuItem = {
    content?: ReactNode
    iconComponent?: ReactNode
    id?: string
    label: ReactNode
    icon?: IconSource
    ariaLabel?: string
    title?: string
    disabled?: boolean
    selected?: boolean
    testId?: string
    role?: AriaRole
    tooltipContent?: ReactNode
    tooltipPlacement?: import('@/features/core/ui/components/overlay').Placement
    endAdornment?: ReactNode
    secondaryAction?: {
        ariaLabel: string
        icon: IconSource
        isDisabled?: boolean
        onClick: (event: ReactMouseEvent<HTMLElement>) => void
    }
    onClick: (event: ReactMouseEvent<HTMLElement>) => void
}

import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import googlePlayIcon from '@/files/icons/googlePlayIcon.svg'
import { observeResize } from '@/features/core/logic/observe-resize'
import type { JSONContent } from '@tiptap/react'
import {
    Suspense,
    forwardRef,
    lazy,
    startTransition,
    useEffect,
    useRef,
    type AriaRole,
    type CSSProperties,
    type ComponentProps,
    type FocusEvent as ReactFocusEvent,
    type FocusEventHandler,
    type KeyboardEvent as ReactKeyboardEvent,
    type KeyboardEventHandler,
    type MouseEvent as ReactMouseEvent,
    type MouseEventHandler,
    type ReactNode,
    type Ref,
    type RefObject,
    type SyntheticEvent,
} from 'react'
import { createPortal, flushSync } from 'react-dom'
import type { TwitterClaimDashboardNotice } from '@/features/auth/utils/twitter-claim-mismatch-notice'
import type { EditorConfirmEditOptions } from '@/features/dashboard/editor-command-types'
import type {
    DashboardOrientation,
    DashboardViewType,
} from '@/features/dashboard/utils/get-dashboard-view-state'
import type { MemexEditorRef } from '@/features/editor/ui'
import type {
    AgentPluginId,
    AgentPluginLaunchContext,
} from '@/features/external-agent-handoff/ui/agent-plugin-setup/logic'
import type { ContentScriptGlobalUILogic } from '@/features/global-ui-state/ui/content-script-logic'
import { KeyDisplay } from '@/features/keyboard-shortcuts/ui/key-display'
import type {
    NotesListSourceContext,
    NotesSidebarSection,
} from '@/features/notes-list/types'
import { AskSearchModeSwitch } from '@/features/shared-composer/ui/ask-search-mode-switch'
import { UnifiedComposer } from '@/features/shared-composer/ui/composer'
import { getInactiveTwitterBotDashboardViewerState } from '@/features/twitter-bot/utils/dashboard-viewer'
import { InlineErrorBox } from '@/features/ui-components/inline-error-box'
import { AnnotationVoiceInput } from '@/features/voice-input/ui/annotation-voice-input'
import {
    computeLoadedGridResultCardHeight,
    estimatePrepaintTextHeightPx,
    hasExactGridResultItemHeight,
    getLoadedSearchResultCardsModule,
    loadSearchResultCardsModule,
    warmUpcomingGridResultHeights,
    type GridCardHeightModelContext,
} from './prepaint-text-height'
import { resolveCurrentContentEntity } from '@/ui-scripts/content-entity-cache'
import { useUIContext } from '@/ui-scripts/context-provider'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { MemexEditor, ResolvedImage } from '@/ui-scripts/ui-capabilities'
import { getDashboardLoadBenchmark } from '@/utils/dashboard-load-benchmark'
import { isEmulator } from '@/utils/env'
import { focusElementWithoutScroll } from '@/utils/focus-element-without-scroll'
import { getNativeTitle } from '@/utils/native-title'
import type {
    ResultCardActions,
    ResultCardDataProps,
    ResultCardHeightChangeHandler,
    SearchResultPreviewMode,
} from '../result-cards'
import { SearchResultDetailsProvider } from '../result-cards/search-result-details'
import { LoadingRowSkeleton } from '../result-cards/loading-row-skeleton'
import { getAnnotationResultContentReadinessKey } from '../result-cards/utils/annotation-reference-helpers'
import { getAnnotationTitle } from '../utils/safe-content'
import {
    getDefaultHasExtensionInstalled,
    getSearchPreviewPromoIds,
} from './preview-promos'
import {
    SearchSelectionController,
    useSearchResultsListSelection,
    useSearchSelectionValue,
} from './selection-controller'
import { SearchDragSelectionLogic } from './drag-selection-logic'
import { DashboardSearchDraftInputLogic } from './dashboard-search-draft-input-logic'
import { SearchComponentInnerViewLogic } from './search-component-inner-view-logic'
import { SearchComposerInputLogic } from './search-composer-input-logic'
import { SearchResultsPaneViewLogic } from './search-results-pane-view-logic'
import { SearchContentResultCardViewLogic } from './content-result-card-view-logic'
import { SearchAnnotationCardReadinessLogic } from './annotation-content-readiness-logic'
import { SearchFilterSelectionLogic } from './filter-selection-logic'
import { SearchGridColumnDropdownLogic } from './grid-view-logic'
import { SearchMobilePullRefreshLogic } from './search-mobile-pull-refresh-logic'
import { useSearchResultsVirtualLayout } from './results-virtual-layout'
import { SearchResultsPaneInputsLogic } from './search-results-pane-inputs-logic'
import { DeferredSearchResultsPane } from './deferred-results-pane'
import { SearchResultsWarnings } from './search-results-warnings'
import { useAiSearchSetup } from '@/features/self-hosting/ui/ai-search-setup/use-ai-search-setup'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { ViewEntity, ViewListItem } from '@app/common/features/views/types'
import { DashboardImportProgressButton } from '@/features/dashboard/ui/import-progress-button'
import {
    GlassButton,
    GlassGroup,
} from '@/features/core/ui/project-registry/overlay-button/glass'
import {
    MOBILE_GLASS_BOTTOM_ICON_CLASS,
    MOBILE_GLASS_TOP_ICON_CLASS,
} from '@/features/core/ui/mobile-glass'
import {
    buildDashboardImportProgress,
    filterSaveContentBulkImportProgressByTrigger,
    isDashboardImportProgressFinished,
} from '@/features/dashboard/import-progress-model'
import {
    type DashboardFilterSidebarStateCache,
    type DashboardSearchStateCache,
} from '@/features/dashboard/state-cache'
import { MobileBottomSheetPortal } from '@/features/mobile-bottom-sheet/lazy'
import type { ViewsRouteOpenRequest } from '@/features/views/types'
import { CONTEXT_SIDEBAR_WIDTH as SEARCH_FILTER_SIDEBAR_WIDTH } from '@/features/context-sidebar/ui'
import type {
    ResolvedDashboardFilterSidebarMode,
    SearchFilterSidebarProps,
} from '../search-filter-sidebar'
import {
    FilterSidebarSlot,
    preloadFilterSidebarModule,
    scheduleAfterIdle,
} from './filter-sidebar-slot'
import { lazySurface } from '@/features/global-ui-state/ui/full-screen-overlay/lazy-surface'
import {
    ArrowDownUpIcon,
    ArrowRightIcon,
    BotIcon,
    BrainIcon,
    CheckIcon,
    ChevronDownIcon,
    ChevronLeftIcon,
    ChevronUpIcon,
    CircleAlertIcon,
    CircleCheckIcon,
    CopyIcon,
    FileTextIcon,
    Grid2X2Icon,
    HashIcon,
    HouseIcon,
    ListFilterIcon,
    MaximizeIcon,
    MenuIcon,
    RotateCwIcon,
    SearchIcon,
    Trash2Icon,
    XIcon,
} from '@/features/icons'

const SearchShareModal = lazySurface(
    async () =>
        (await import('@/features/sharing/ui/search-share-modal'))
            .SearchShareModal,
)
const AiSearchSetupDialog = lazySurface(
    async () =>
        (await import('@/features/self-hosting/ui/ai-search-setup/dialog'))
            .AiSearchSetupDialog,
)
const AgentPluginSetup = lazySurface(
    async () =>
        (
            await import('@/features/external-agent-handoff/ui/agent-plugin-setup')
        ).AgentPluginSetup,
)
const TagPicker = lazySurface(
    async () => (await import('@/features/tag-picker/ui')).TagPicker,
)

export { SEARCH_CENTER_COLUMN_MAX_WIDTH } from './constants'
export const FILTER_WIDTH = SEARCH_FILTER_SIDEBAR_WIDTH
const LOAD_MORE_TRIGGER_AVAILABLE_SCREEN_RATIO = 0.25
const LOAD_MORE_RESIZE_CHECK_DEBOUNCE_MS = 50
const DASHBOARD_SEARCH_COMPOSER_MOBILE_CLEARANCE_PX = 16
const DASHBOARD_ACTION_LABEL_MIN_CONTAINER_WIDTH_PX = 950
const DASHBOARD_COMPACT_SEARCH_INPUT_OFFSET_PX = 50
const EMPTY_GLOBAL_VIEWS: ViewListItem[] = []
const DASHBOARD_SEARCH_INPUT_SINGLE_COLUMN_MAX_WIDTH_PX =
    SEARCH_RESULTS_GRID_HORIZONTAL_PADDING_PX * 2 +
    SEARCH_RESULTS_GRID_MIN_CARD_WIDTH_PX * 2 +
    SEARCH_RESULTS_GRID_GAP_PX -
    SEARCH_RESULTS_GRID_BREAKPOINT_OFFSET_PX
const SEARCH_RESULTS_LIST_ESTIMATED_ITEM_HEIGHT_PX =
    RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX
const INSTAGRAM_PROFILE_GRID_BASE_ESTIMATED_HEIGHT_PX = 116
const INSTAGRAM_PROFILE_GRID_FOOTER_ESTIMATED_HEIGHT_PX = 41
const INSTAGRAM_PROFILE_LIST_ESTIMATED_HEIGHT_PX =
    SEARCH_RESULTS_LIST_ESTIMATED_ITEM_HEIGHT_PX
const INSTAGRAM_POST_GRID_BASE_ESTIMATED_HEIGHT_PX = 132
const INSTAGRAM_POST_LIST_MEDIA_ESTIMATED_HEIGHT_PX = 112
const INSTAGRAM_PROFILE_GRID_COLLAPSED_DESCRIPTION_LINES = 8
const INSTAGRAM_POST_GRID_COLLAPSED_CAPTION_LINES = 8
const EMPTY_SEARCH_SNIPPETS: SearchSnippet[] = []
const SEARCH_RESULTS_NAVIGATION_KEYS = new Set([
    'ArrowDown',
    'ArrowUp',
    'ArrowLeft',
    'ArrowRight',
    'Enter',
])
const NOOP = () => undefined
const INACTIVE_TWITTER_BOT_DASHBOARD_VIEWER =
    getInactiveTwitterBotDashboardViewerState()
const warnedMissingSearchResultHeightEstimateContentTypes = new Set<string>()
type SearchResultCardsModule = typeof import('../result-cards')
type LoadedUniversalResultCardComponent =
    SearchResultCardsModule['UniversalResultCard']
type LoadingRowSkeletonFrameProps = {
    children?: ReactNode
    className?: string
    $viewMode?: 'list' | 'grid'
    'data-testid'?: string
    'data-view-mode'?: string
}
const hasInstagramMedia = (entity: InstagramContentEntity): boolean =>
    Array.isArray(entity.media) && entity.media.length > 0
const estimateInstagramProfileResultHeightPx = ({
    entity,
    viewMode,
    cardWidthPx,
}: {
    entity: InstagramProfileContentEntity
    viewMode: SearchLogicState['viewMode']
    cardWidthPx: number
}): number => {
    if (viewMode === 'list') {
        return INSTAGRAM_PROFILE_LIST_ESTIMATED_HEIGHT_PX
    }
    const descriptionHeightPx = estimatePrepaintTextHeightPx({
        text: entity.description,
        widthPx: cardWidthPx,
        preserveLineBreaks: true,
        collapsedLineCount: INSTAGRAM_PROFILE_GRID_COLLAPSED_DESCRIPTION_LINES,
    })
    const hasFooter =
        entity.is_verified === true ||
        (Array.isArray(entity.bio_links) && entity.bio_links.length > 0)
    return (
        INSTAGRAM_PROFILE_GRID_BASE_ESTIMATED_HEIGHT_PX +
        descriptionHeightPx +
        (hasFooter ? INSTAGRAM_PROFILE_GRID_FOOTER_ESTIMATED_HEIGHT_PX : 0)
    )
}
const estimateInstagramPostResultHeightPx = ({
    entity,
    viewMode,
    cardWidthPx,
}: {
    entity: InstagramContentEntity
    viewMode: SearchLogicState['viewMode']
    cardWidthPx: number
}): number => {
    if (viewMode === 'list') {
        return hasInstagramMedia(entity)
            ? INSTAGRAM_POST_LIST_MEDIA_ESTIMATED_HEIGHT_PX
            : SEARCH_RESULTS_LIST_ESTIMATED_ITEM_HEIGHT_PX
    }
    if (hasInstagramMedia(entity)) {
        return Math.max(260, Math.round(cardWidthPx * (5 / 4)))
    }
    const captionHeightPx = estimatePrepaintTextHeightPx({
        text: entity.caption,
        widthPx: cardWidthPx,
        collapsedLineCount: INSTAGRAM_POST_GRID_COLLAPSED_CAPTION_LINES,
    })
    return INSTAGRAM_POST_GRID_BASE_ESTIMATED_HEIGHT_PX + captionHeightPx
}
const getSearchResultContentEstimatedHeightPx = ({
    item,
    viewMode,
    cardWidthPx,
}: {
    item: SearchResultsListItem
    viewMode: SearchLogicState['viewMode']
    cardWidthPx: number
}): number | undefined => {
    if (isSearchResultsPromoItem(item)) {
        return undefined
    }
    if (item.type === 'instagramProfile') {
        return estimateInstagramProfileResultHeightPx({
            entity: item as InstagramProfileContentEntity,
            viewMode,
            cardWidthPx,
        })
    }
    if (item.type === 'instagram') {
        return estimateInstagramPostResultHeightPx({
            entity: item as InstagramContentEntity,
            viewMode,
            cardWidthPx,
        })
    }
    return undefined
}
const getSearchResultHeightMeasurementSignature = (
    item: SearchResultEntity,
): string => {
    const baseSignature = [
        item.type,
        item.isFake === true ? item.fakeType : '',
        item.pendingSearchEntryLoadState ?? '',
        item.pendingSearchEntryDisplay ?? '',
    ]
    if (item.type === 'instagramProfile') {
        const entity = item as InstagramProfileContentEntity
        return [
            ...baseSignature,
            entity.description?.trim() ?? '',
            entity.is_verified === true ? 'verified' : '',
            entity.bio_links?.join('\u001f') ?? '',
            entity.follower_count ?? '',
            entity.following_count ?? '',
        ].join('|')
    }
    if (item.type === 'instagram') {
        const entity = item as InstagramContentEntity
        return [
            ...baseSignature,
            entity.caption?.trim() ?? '',
            entity.media?.length ?? 0,
        ].join('|')
    }
    return baseSignature.join('|')
}
import {
    getSearchResultPreviewModeTooltip,
    UrlImportLiveRegion,
} from './url-import-live-region'
export {
    dispatchMobileSharedImports,
    getMobileSharedItemsFromPayload,
    type MobileSharedPayloadItem,
} from './mobile-share'
const NotesList = lazy(() =>
    import('@/features/notes-list/ui').then((m) => ({
        default: m.NotesList,
    })),
)
export interface SearchModeChangeRequest {
    nextMode: 'ask' | 'search'
    query: string
}
export type SearchContentEntitySet = {
    key?: string
    ids: string[]
    updateMode?: 'reload' | 'patch'
}
export type SearchResultCardOverrides = {
    contentHeader?: ReactNode
    contentHeaderIncludesAnnotationAuthor?: boolean
    footerHeader?: ReactNode
    footerActions?: ReactNode
    stickyMetadataFooter?: boolean
    customActionItems?: ReactNode
    customMobileActionItems?: ReactNode
    onDelete?: () => void
}
type SearchResultsPromoItem = {
    listItemType: 'twitter-install-promo' | 'claim-twitter-account'
    renderKey: 'twitter-install-promo' | 'claim-twitter-account'
}
type SearchContentResultCardProps = ResultCardDataProps & {
    UniversalResultCardComponent: LoadedUniversalResultCardComponent
    services: ExtUIContextType['services']
    bgModules: ExtUIContextType['bgModules']
    globalLogic: ExtUIContextType<ContentScriptGlobalUILogic>['globalLogic']
    selectionController: SearchSelectionController
    entity: SearchResultEntity
    hydratedEntity?: ContentEntity
    selectionContentId?: string
    userId?: string
    isSelected: boolean
    hasFocusedResult: boolean
    query: string
    snippets: SearchSnippet[]
    viewMode: SearchLogicState['viewMode']
    /** This card's view of the hydration: pending only while it waits for a reference. */
    annotationHydrationState: SearchLogicState['annotationHydrationState']
    actions: ResultCardActions
    index: number
    disableActions: boolean
    suppressActionControls?: boolean
    selectOnlyInteractions?: boolean
    isSharedSearchMode: boolean
    displayContext?: SearchLogicDependencies['displayContext']
    resultCardEditorContext?: 'notes' | 'search-results'
    dashboardViewType?: DashboardViewType
    overrideChatThreadClick?: boolean
    currentContentEntityId?: string
    suppressedAnnotationReferenceEntityIds?: string[]
    previewMode: SearchResultPreviewMode
    annotationContentReadinessKey?: string
    shouldShowReferenceModeSelector: boolean
    selectedReferenceMode: 'chunk' | 'summary'
    isReferenceModeLoading: boolean
    onDeleteEntity: (entityId: string) => void
    onSelectEntity: (entity: SearchResultEntity) => void
    getResultLinkUrl?: (entity: SearchResultEntity) => string | null
    onFocusResultIndex: (
        index: number,
        event?: ReactMouseEvent<HTMLDivElement>,
    ) => void
    onReferenceModeChange: (value: 'chunk' | 'summary') => void
    getResultCardOverrides?: (
        entity: SearchResultEntity,
    ) => SearchResultCardOverrides | undefined
    isResultEntityEditable?: (entity: SearchResultEntity) => boolean
    initialEditContentEntityId?: string
    initialEditRequestKey?: string | number
    forceExpandedContentEntityIds?: string[]
    maxExpandedResultCardHeight?: string
    widthMeasurementKey?: number
    heightMeasurementKey?: string
    onFrameElementChange?: (element: HTMLDivElement | null) => void
    onResultCardHeightMayChange?: ResultCardHeightChangeHandler
    onAnnotationContentReady?: (readinessKey: string) => void
    onRegisterAnnotationEnterEdit?: (
        resultId: string,
        handler: () => void,
    ) => () => void
    onRegisterAnnotationEditing?: (resultId: string) => () => void
}
const isCollectionReferenceId = (referenceId: string): boolean =>
    referenceId.startsWith('view:') ||
    referenceId.startsWith('feed:') ||
    referenceId.startsWith('tag:')
type SearchResultContentEntityReferences = NonNullable<
    NonNullable<ResultCardDataProps['referencesByContentEntityId']>[string]
>['contentEntityIds']
export type SearchResultScopedCache = {
    contentEntitiesById: Record<string, ContentEntity>
    referencesByContentEntityId: NonNullable<
        ResultCardDataProps['referencesByContentEntityId']
    >
}
type SearchResultScopedCacheSnapshot = {
    signature: string
    /** A referenced entity of the card is not in the cache yet. */
    hasUnresolvedReferences: boolean
    cache: SearchResultScopedCache
}
type SearchResultRuntimeEntity = SearchResultEntity & {
    content?: unknown
    messages?: Array<{
        content?: unknown
    }>
    quote_post?: unknown
    quote_tweet?: unknown
    target_id?: unknown
    reference_content_ids?: ContentEntityReference[] | string[]
}
const getLegacyReferenceContentIds = (
    entity: SearchResultRuntimeEntity,
): ContentEntityReference[] | string[] | undefined =>
    'reference_content_ids' in entity ? entity.reference_content_ids : undefined
const EMPTY_RESULT_CARD_CACHE_REFERENCES: NonNullable<
    ResultCardDataProps['referencesByContentEntityId']
> = {}
const getSearchResultRuntimeProps = (
    entity: SearchResultEntity,
): Partial<SelectedSearchResultEntity> => {
    const selectedEntity = entity as SelectedSearchResultEntity
    return {
        renderKey: entity.renderKey,
        hasStreamedBrowseDetails: entity.hasStreamedBrowseDetails,
        searchChunkContext: entity.searchChunkContext,
        searchChunkMatches: entity.searchChunkMatches,
        isFake: entity.isFake,
        fakeType: entity.fakeType,
        pendingSearchEntryLoadState: entity.pendingSearchEntryLoadState,
        pendingSearchEntryErrorMessage: entity.pendingSearchEntryErrorMessage,
        pendingSearchEntryDisplay: entity.pendingSearchEntryDisplay,
        pendingSearchEntryShowAuthorImageLoading:
            entity.pendingSearchEntryShowAuthorImageLoading,
        pendingSearchEntryFailedUrlInboxEntryId:
            entity.pendingSearchEntryFailedUrlInboxEntryId,
        pendingSearchEntryDeletionInProgress:
            entity.pendingSearchEntryDeletionInProgress,
        pendingImageUpload: entity.pendingImageUpload,
        pendingPdfImport: entity.pendingPdfImport,
        kindleImportSaveState: entity.kindleImportSaveState,
        kindleImportSaveError: entity.kindleImportSaveError,
        selectedResultContentId: selectedEntity.selectedResultContentId,
    }
}
const resolveSearchResultTagIds = (
    hydratedTagIds: SearchResultEntity['tag_ids'] | undefined,
    resultTagIds: SearchResultEntity['tag_ids'] | undefined,
): SearchResultEntity['tag_ids'] =>
    hydratedTagIds != null
        ? hydratedTagIds
        : resultTagIds != null && resultTagIds.length > 0
          ? resultTagIds
          : (resultTagIds ?? [])
const getEffectiveSearchResultEntity = ({
    entity,
    hydratedEntity,
}: {
    entity: SearchResultEntity
    hydratedEntity?: ContentEntity
}): SearchResultEntity => {
    if (hydratedEntity == null) {
        return entity
    }
    if (entity.type !== 'annotation' || hydratedEntity.type !== 'annotation') {
        return {
            ...entity,
            ...hydratedEntity,
            ...getSearchResultRuntimeProps(entity),
            tag_ids: resolveSearchResultTagIds(
                hydratedEntity.tag_ids,
                entity.tag_ids,
            ),
        } as SearchResultEntity
    }
    return {
        ...entity,
        ...hydratedEntity,
        ...getSearchResultRuntimeProps(entity),
        tag_ids: resolveSearchResultTagIds(
            hydratedEntity.tag_ids,
            entity.tag_ids,
        ),
    } as SearchResultEntity
}
const getSelectorTargetEntity = (
    selector: SelectorEntity,
): ContentEntity | undefined => {
    const targetEntity = selector.target_entity
    return targetEntity != null ? (targetEntity as ContentEntity) : undefined
}
const getScopedReferenceRow = ({
    contentEntityId,
    searchResultReferencesByContentEntityId,
    referencesByContentEntityId,
}: {
    contentEntityId: string
    searchResultReferencesByContentEntityId: NonNullable<
        ResultCardDataProps['referencesByContentEntityId']
    >
    referencesByContentEntityId: NonNullable<
        ResultCardDataProps['referencesByContentEntityId']
    >
}) =>
    searchResultReferencesByContentEntityId[contentEntityId] ??
    referencesByContentEntityId[contentEntityId]
const addScopedReferenceId = (ids: Set<string>, id: unknown) => {
    if (typeof id !== 'string' || id.trim().length === 0) {
        return
    }
    const normalizedId = id.trim()
    if (isCollectionReferenceId(normalizedId)) {
        return
    }
    ids.add(normalizedId)
}
const addScopedJsonReferenceIds = (ids: Set<string>, content: unknown) => {
    for (const referenceId of extractMemexReferenceIdsFromJSONContent(
        content,
    )) {
        addScopedReferenceId(ids, referenceId)
    }
}
const addScopedEntityReferenceIds = (
    ids: Set<string>,
    entity: SearchResultRuntimeEntity,
) => {
    for (const referenceId of getContentEntityReferenceIds(
        getLegacyReferenceContentIds(entity),
    )) {
        addScopedReferenceId(ids, referenceId)
    }
    if (entity.type === 'annotation') {
        addScopedJsonReferenceIds(ids, entity.content)
    }
    if (entity.type === 'chatThread') {
        for (const message of entity.messages ?? []) {
            addScopedJsonReferenceIds(ids, message.content)
        }
    }
    if (entity.type === 'selector') {
        addScopedReferenceId(ids, entity.target_id)
    }
    if (entity.type === 'twitter') {
        addScopedReferenceId(ids, entity.quote_tweet)
    }
    if (entity.type === 'linkedin') {
        addScopedReferenceId(ids, entity.quote_post)
    }
}
const addScopedReferenceIds = (target: Set<string>, source: Set<string>) => {
    for (const referenceId of source) {
        addScopedReferenceId(target, referenceId)
    }
}
const getReferenceContentIdsForSignature = (
    references?: SearchResultContentEntityReferences | null,
): string =>
    (references ?? [])
        .map((reference) =>
            typeof reference === 'string'
                ? reference
                : `${reference.type ?? ''}:${reference.id}`,
        )
        .slice()
        .sort()
        .join(',')
const getScopedReferenceRowSignature = (
    references?: NonNullable<
        ResultCardDataProps['referencesByContentEntityId']
    >[string],
): string => {
    if (references == null) {
        return ''
    }
    return [
        getReferenceContentIdsForSignature(references.contentEntityIds),
        (references.tagIds ?? [])
            .map((tagId) => String(tagId))
            .slice()
            .sort()
            .join(','),
    ].join(';')
}
const getScopedContentEntitySignature = (
    entity: ContentEntity | undefined,
): string => {
    if (entity == null) {
        return ''
    }
    const tagIdsSignature = (entity.tag_ids ?? []).join(',')
    const referenceIds = new Set<string>()
    addScopedEntityReferenceIds(
        referenceIds,
        entity as SearchResultRuntimeEntity,
    )
    const referenceIdsSignature = [...referenceIds].sort().join(',')
    return [
        entity.id,
        entity.type,
        (
            entity as {
                updated_at?: unknown
            }
        ).updated_at ?? '',
        tagIdsSignature,
        referenceIdsSignature,
    ].join(':')
}
export const buildScopedSearchResultCardCache = ({
    entity,
    hydratedEntity,
    selectionContentId,
    contentEntitiesById,
    searchResultReferencesByContentEntityId,
    referencesByContentEntityId = EMPTY_RESULT_CARD_CACHE_REFERENCES,
    currentContentEntityId,
    suppressedAnnotationReferenceEntityIds,
}: {
    entity: SearchResultEntity
    hydratedEntity?: ContentEntity
    selectionContentId?: string
    contentEntitiesById: Record<string, ContentEntity>
    searchResultReferencesByContentEntityId: NonNullable<
        ResultCardDataProps['referencesByContentEntityId']
    >
    referencesByContentEntityId?: NonNullable<
        ResultCardDataProps['referencesByContentEntityId']
    >
    currentContentEntityId?: string
    suppressedAnnotationReferenceEntityIds?: string[]
}): SearchResultScopedCacheSnapshot => {
    const scopedContentEntitiesById: Record<string, ContentEntity> = {
        [entity.id]: hydratedEntity ?? entity,
    }
    const scopedReferencesByContentEntityId: SearchResultScopedCache['referencesByContentEntityId'] =
        {}
    const referenceIdsToResolve = new Set<string>()
    const entityReferenceIds = new Set<string>()
    const directReferenceRowIds = new Set<string>([entity.id])
    if (selectionContentId != null) {
        directReferenceRowIds.add(selectionContentId)
        const selectedEntity = contentEntitiesById[selectionContentId]
        if (selectedEntity != null) {
            scopedContentEntitiesById[selectionContentId] = selectedEntity
        }
    }
    if (hydratedEntity != null) {
        scopedContentEntitiesById[hydratedEntity.id] = hydratedEntity
        addScopedEntityReferenceIds(
            entityReferenceIds,
            hydratedEntity as SearchResultRuntimeEntity,
        )
    }
    addScopedEntityReferenceIds(entityReferenceIds, entity)
    addScopedReferenceIds(referenceIdsToResolve, entityReferenceIds)
    if (entity.type === 'annotation') {
        addScopedReferenceId(
            referenceIdsToResolve,
            entity.groupedParentResultId,
        )
        addScopedReferenceId(referenceIdsToResolve, currentContentEntityId)
        for (const referenceId of suppressedAnnotationReferenceEntityIds ??
            []) {
            addScopedReferenceId(referenceIdsToResolve, referenceId)
        }
    }
    for (const contentEntityId of directReferenceRowIds) {
        const referenceRow = getScopedReferenceRow({
            contentEntityId,
            searchResultReferencesByContentEntityId,
            referencesByContentEntityId,
        })
        if (referenceRow == null) {
            if (contentEntityId === entity.id && entityReferenceIds.size > 0) {
                scopedReferencesByContentEntityId[contentEntityId] = {
                    contentEntityIds: toContentEntityReferences(
                        [...entityReferenceIds].sort(),
                    ),
                    tagIds: [],
                }
            }
            continue
        }
        scopedReferencesByContentEntityId[contentEntityId] = referenceRow
        for (const referenceId of getContentEntityReferenceIds(
            referenceRow.contentEntityIds,
        )) {
            addScopedReferenceId(referenceIdsToResolve, referenceId)
        }
    }
    const pendingReferenceIds = [...referenceIdsToResolve]
    let hasUnresolvedReferences = false
    for (let index = 0; index < pendingReferenceIds.length; index += 1) {
        const referenceId = pendingReferenceIds[index]
        if (referenceId == null) {
            continue
        }
        const contentEntity = contentEntitiesById[referenceId]
        if (contentEntity == null) {
            hasUnresolvedReferences = true
            continue
        }
        scopedContentEntitiesById[referenceId] = contentEntity
        if (contentEntity.type !== 'selector') {
            continue
        }
        addScopedReferenceId(referenceIdsToResolve, contentEntity.target_id)
        const selectorTarget = getSelectorTargetEntity(contentEntity)
        if (selectorTarget != null) {
            scopedContentEntitiesById[selectorTarget.id] = selectorTarget
        }
        const selectorTargetId =
            typeof contentEntity.target_id === 'string'
                ? contentEntity.target_id
                : undefined
        if (
            selectorTargetId != null &&
            !pendingReferenceIds.includes(selectorTargetId)
        ) {
            pendingReferenceIds.push(selectorTargetId)
        }
    }
    // oxlint-disable-next-line architecture/cache-map-reads -- scopedContentEntitiesById is a local plain object built for this single entity, not the global content cache
    const contentEntitySignature = Object.keys(scopedContentEntitiesById)
        .slice()
        .sort()
        .map((contentEntityId) =>
            getScopedContentEntitySignature(
                scopedContentEntitiesById[contentEntityId],
            ),
        )
        .join('|')
    const referenceSignature = Object.keys(scopedReferencesByContentEntityId)
        .slice()
        .sort()
        .map(
            (contentEntityId) =>
                `${contentEntityId}:${getScopedReferenceRowSignature(scopedReferencesByContentEntityId[contentEntityId])}`,
        )
        .join('|')
    return {
        signature: [entity.id, contentEntitySignature, referenceSignature].join(
            '||',
        ),
        hasUnresolvedReferences,
        cache: {
            contentEntitiesById: scopedContentEntitiesById,
            referencesByContentEntityId: scopedReferencesByContentEntityId,
        },
    }
}
/**
 * The hydrated entity and scoped cache signature used to decide if a result
 * card needs an update.
 */
const getSearchResultCacheRelevance = (
    item: object,
    snapshot: SearchResultCacheSnapshot,
    inputs: SearchResultCacheResourcesInputs,
): SearchResultCacheRelevance | null => {
    if (isSearchResultsPromoItem(item as SearchResultsListItem)) {
        return null
    }
    const entity = item as SearchResultEntity
    const contentEntitiesById = snapshot.contentEntitiesById as Record<
        string,
        ContentEntity
    >
    const selectionContentId = (entity as SelectedSearchResultEntity)
        .selectedResultContentId
    const hydratedEntity =
        contentEntitiesById[entity.id] ??
        (selectionContentId
            ? contentEntitiesById[selectionContentId]
            : undefined)
    if (entity.hasStreamedBrowseDetails) {
        return { hydratedEntity, signature: '' }
    }
    return {
        hydratedEntity,
        signature: buildScopedSearchResultCardCache({
            entity: getEffectiveSearchResultEntity({
                entity,
                hydratedEntity: hydratedEntity,
            }),
            hydratedEntity: hydratedEntity,
            selectionContentId,
            contentEntitiesById,
            searchResultReferencesByContentEntityId:
                inputs.searchResultReferencesByContentEntityId as SearchResultScopedCache['referencesByContentEntityId'],
            referencesByContentEntityId:
                snapshot.referencesByContentEntityId ??
                EMPTY_RESULT_CARD_CACHE_REFERENCES,
            currentContentEntityId: inputs.currentContentEntityId,
            suppressedAnnotationReferenceEntityIds:
                inputs.suppressedAnnotationReferenceEntityIds,
        }).signature,
    }
}
const SearchContentResultCard = ({
    UniversalResultCardComponent,
    services,
    bgModules,
    events,
    globalLogic,
    contentEntitiesById,
    referencesByContentEntityId,
    currentUserId,
    deviceInfo,
    searchResultDateFormat,
    hasShadowRoot,
    shadowRoot,
    addContentEntitiesToCache,
    openVideoMiniPlayer,
    emitEvent,
    selectionController,
    entity,
    hydratedEntity,
    selectionContentId,
    userId,
    isSelected,
    hasFocusedResult,
    query,
    snippets,
    viewMode,
    annotationHydrationState,
    actions,
    index,
    disableActions,
    suppressActionControls,
    selectOnlyInteractions,
    isSharedSearchMode,
    displayContext,
    resultCardEditorContext,
    dashboardViewType,
    overrideChatThreadClick,
    currentContentEntityId,
    suppressedAnnotationReferenceEntityIds,
    previewMode,
    annotationContentReadinessKey,
    shouldShowReferenceModeSelector,
    selectedReferenceMode,
    isReferenceModeLoading,
    onDeleteEntity,
    onSelectEntity,
    getResultLinkUrl,
    onFocusResultIndex,
    onReferenceModeChange,
    getResultCardOverrides,
    isResultEntityEditable,
    initialEditContentEntityId,
    initialEditRequestKey,
    forceExpandedContentEntityIds,
    maxExpandedResultCardHeight,
    widthMeasurementKey,
    heightMeasurementKey,
    onFrameElementChange,
    onResultCardHeightMayChange,
    onAnnotationContentReady,
    onRegisterAnnotationEnterEdit,
    onRegisterAnnotationEditing,
}: SearchContentResultCardProps) => {
    const contentEntity =
        entity.isFake && entity.fakeType === 'pending-search-entry'
            ? entity
            : getEffectiveSearchResultEntity({
                  entity,
                  hydratedEntity,
              })
    const annotationEditorRef = useRef<MemexEditorRef | null>(null)
    const annotationEditorId =
        resultCardEditorContext === 'notes'
            ? `notes-list-${contentEntity.id}`
            : `search-results-annotation-${contentEntity.id}`
    const resultSelectionContentId = selectionContentId ?? contentEntity.id
    // Only the card's own selection renders the card. The selection mode
    // (any result selected, "Show selected") reaches only the card parts that
    // show it, through `selectionMode`.
    const isMultiSelected = useSearchSelectionValue(
        selectionController,
        (selection) =>
            selection.selectedContentIdSet.has(resultSelectionContentId),
    )
    const replyParentContentEntityId =
        resultCardEditorContext === 'notes' &&
        currentContentEntityId != null &&
        currentContentEntityId !== contentEntity.id &&
        contentEntitiesById?.[currentContentEntityId]?.type === 'annotation'
            ? currentContentEntityId
            : undefined
    const logicInputs1: ConstructorParameters<
        typeof SearchAnnotationResultLogic
    >[0]['initialInputs'] = {
        contentEntitiesById: contentEntitiesById ?? {},
        referencesByContentEntityId: referencesByContentEntityId ?? {},
        annotationId: contentEntity.id,
        editorId: annotationEditorId,
        replyParentContentEntityId,
    }
    const { logic, state: annotationState } = useLogic({
        LogicClass: SearchAnnotationResultLogic,
        deps: { bgModules, globalLogic },
        inputs: logicInputs1,
    })
    const isCompletedPendingImage =
        entity.pendingImageUpload?.status === 'complete'
    const cardOverrides = getResultCardOverrides?.(contentEntity)
    const isEditableAnnotation =
        contentEntity.type === 'annotation' &&
        !isSharedSearchMode &&
        currentUserId != null &&
        contentEntity.user_id === currentUserId
    const canEditAnnotation =
        isEditableAnnotation &&
        (isResultEntityEditable?.(contentEntity) ?? true)
    const onDelete =
        isSharedSearchMode || (entity.isFake && !isCompletedPendingImage)
            ? undefined
            : getResultCardOverrides != null
              ? cardOverrides?.onDelete
              : () => onDeleteEntity(entity.id)
    const onSelect = () => {
        if (
            entity.isFake &&
            !isCompletedPendingImage &&
            (entity.fakeType === 'pending-search-entry' ||
                entity.fakeType === 'pending-image-upload')
        ) {
            return
        }
        onSelectEntity(entity)
    }
    const cancelEditingAnnotation = () => {
        annotationEditorRef.current?.cancelEdit()
        logic.cancelEditingAnnotation()
    }
    const isEditingAnnotation =
        contentEntity.type === 'annotation' &&
        annotationState.isEditingAnnotation
    const isInitialEditTarget =
        initialEditContentEntityId != null &&
        contentEntity.id === initialEditContentEntityId
    const initialEditKey = isInitialEditTarget
        ? (initialEditRequestKey ?? initialEditContentEntityId)
        : null
    const { logic: cardViewLogic, state: cardViewState } = useLogic({
        LogicClass: SearchContentResultCardViewLogic,
        deps: { annotationLogic: logic, bgModules },
        inputs: {
            contentEntityId: contentEntity.id,
            isAnnotation: contentEntity.type === 'annotation',
            isInitialEditTarget,
            initialEditKey,
            canEditAnnotation,
            isEditingAnnotation,
        },
    })
    const startEditingAnnotation = cardViewLogic.startEditingAnnotation
    const shouldKeepSavedAnnotationExpanded =
        cardViewState.shouldKeepSavedAnnotationExpanded
    const setShouldKeepSavedAnnotationExpanded =
        cardViewLogic.setShouldKeepSavedAnnotationExpanded
    const saveEditedAnnotation = (options?: EditorConfirmEditOptions) =>
        cardViewLogic.saveEditedAnnotation(annotationEditorRef.current, options)
    // Effect: registers this card's start-edit handler in the parent's keyboard handler map while the card can be edited, removed on unmount.
    useEffect(() => {
        if (
            onRegisterAnnotationEnterEdit == null ||
            contentEntity.type !== 'annotation' ||
            !canEditAnnotation ||
            isEditingAnnotation
        ) {
            return
        }
        return onRegisterAnnotationEnterEdit(entity.id, startEditingAnnotation)
    }, [
        canEditAnnotation,
        contentEntity.type,
        entity.id,
        isEditingAnnotation,
        onRegisterAnnotationEnterEdit,
        startEditingAnnotation,
    ])
    // Effect: registers this card in the parent's set of open annotation editors while it is editing, removed on unmount.
    useEffect(() => {
        if (
            onRegisterAnnotationEditing == null ||
            contentEntity.type !== 'annotation' ||
            !isEditingAnnotation
        ) {
            return
        }
        return onRegisterAnnotationEditing(entity.id)
    }, [
        contentEntity.type,
        entity.id,
        isEditingAnnotation,
        onRegisterAnnotationEditing,
    ])
    const shouldForceAnnotationExpanded =
        isEditingAnnotation ||
        shouldKeepSavedAnnotationExpanded ||
        forceExpandedContentEntityIds?.includes(contentEntity.id) === true
    const shouldDisablePrimaryAnnotationClick =
        resultCardEditorContext === 'notes' &&
        contentEntity.type === 'annotation'
    const getLinkUrl =
        getResultLinkUrl != null &&
        !entity.isFake &&
        !isEditingAnnotation &&
        !shouldDisablePrimaryAnnotationClick &&
        selectOnlyInteractions !== true
            ? () => getResultLinkUrl(entity)
            : undefined

    return (
        <div
            data-bulk-selection-content-id={resultSelectionContentId}
            onMouseMove={(event) => onFocusResultIndex(index, event)}
            className={cn('relative', undefined)}
        >
            <UniversalResultCardComponent
                services={services}
                bgModules={bgModules}
                events={events}
                globalLogic={globalLogic}
                currentUserId={currentUserId}
                deviceInfo={deviceInfo}
                searchResultDateFormat={searchResultDateFormat}
                hasShadowRoot={hasShadowRoot}
                shadowRoot={shadowRoot}
                addContentEntitiesToCache={addContentEntitiesToCache}
                openVideoMiniPlayer={openVideoMiniPlayer}
                emitEvent={emitEvent}
                contentEntitiesById={contentEntitiesById}
                referencesByContentEntityId={referencesByContentEntityId}
                entity={contentEntity}
                selectionContentId={resultSelectionContentId}
                userId={userId}
                onClick={
                    isEditingAnnotation || shouldDisablePrimaryAnnotationClick
                        ? NOOP
                        : onSelect
                }
                getLinkUrl={getLinkUrl}
                isSelected={isSelected}
                hasFocusedResult={hasFocusedResult}
                useExplicitDataOnly
                onDelete={onDelete}
                query={query}
                snippets={snippets}
                viewMode={viewMode}
                annotationHydrationState={annotationHydrationState}
                selectionMode={selectionController}
                isMultiSelected={isMultiSelected}
                actions={actions}
                index={index}
                disableActions={
                    disableActions ||
                    selectOnlyInteractions ||
                    isEditingAnnotation
                }
                suppressActionControls={suppressActionControls}
                isSharedSearchMode={isSharedSearchMode}
                selectOnlyInteractions={selectOnlyInteractions}
                displayContext={displayContext}
                dashboardViewType={dashboardViewType}
                overrideChatThreadClick={
                    overrideChatThreadClick === true ||
                    selectOnlyInteractions === true
                }
                currentContentEntityId={currentContentEntityId}
                suppressedAnnotationReferenceEntityIds={
                    suppressedAnnotationReferenceEntityIds
                }
                uiContext={resultCardEditorContext ?? 'search-results'}
                previewMode={previewMode}
                forceExpanded={shouldForceAnnotationExpanded}
                maxExpandedHeight={maxExpandedResultCardHeight}
                widthMeasurementKey={widthMeasurementKey}
                heightMeasurementKey={heightMeasurementKey}
                onFrameElementChange={onFrameElementChange}
                onResultCardHeightMayChange={onResultCardHeightMayChange}
                onAnnotationContentReady={onAnnotationContentReady}
                disableClickToExpand={isEditingAnnotation}
                isAnnotationEditing={isEditingAnnotation}
                annotationEditorId={annotationEditorId}
                annotationEditorRef={
                    isEditingAnnotation
                        ? (editor) =>
                              cardViewLogic.setAnnotationEditorRef({
                                  editor,
                                  editorRef: annotationEditorRef,
                              })
                        : undefined
                }
                onAnnotationEditConfirm={(options) =>
                    void saveEditedAnnotation(options)
                }
                onAnnotationEditCancel={cancelEditingAnnotation}
                footerOverride={
                    isEditingAnnotation ? (
                        <AnnotationSearchEditorFooter
                            editorRef={annotationEditorRef}
                            onCancel={cancelEditingAnnotation}
                            onSave={() => void saveEditedAnnotation()}
                        />
                    ) : null
                }
                footerHeader={
                    isEditingAnnotation
                        ? undefined
                        : cardOverrides?.footerHeader
                }
                footerActions={
                    isEditingAnnotation
                        ? undefined
                        : cardOverrides?.footerActions
                }
                stickyMetadataFooter={cardOverrides?.stickyMetadataFooter}
                contentHeader={
                    annotationState.saveAnnotationError != null ||
                    (isEditingAnnotation &&
                        cardViewState.focusAnnotationEditorError != null) ? (
                        <>
                            {cardOverrides?.contentHeader}
                            {annotationState.saveAnnotationError != null && (
                                <Alert variant="error" role="alert">
                                    <AlertDescription>
                                        The note could not be saved.
                                    </AlertDescription>
                                </Alert>
                            )}
                            {isEditingAnnotation &&
                                cardViewState.focusAnnotationEditorError !=
                                    null && (
                                    <Alert variant="error" role="alert">
                                        <AlertDescription>
                                            The note editor could not receive
                                            focus.
                                        </AlertDescription>
                                    </Alert>
                                )}
                        </>
                    ) : (
                        cardOverrides?.contentHeader
                    )
                }
                suppressAnnotationAuthorHeader={
                    cardOverrides?.contentHeaderIncludesAnnotationAuthor
                }
                annotationContentReadinessKey={annotationContentReadinessKey}
                customActionItems={cardOverrides?.customActionItems}
                customMobileActionItems={cardOverrides?.customMobileActionItems}
                onEdit={
                    canEditAnnotation && !isEditingAnnotation
                        ? startEditingAnnotation
                        : undefined
                }
                onDoubleClick={
                    canEditAnnotation && !isEditingAnnotation
                        ? startEditingAnnotation
                        : undefined
                }
                afterTags={
                    shouldShowReferenceModeSelector && !isEditingAnnotation ? (
                        <div
                            role="presentation"
                            onMouseDown={(event) => event.stopPropagation()}
                            onPointerDown={(event) => event.stopPropagation()}
                            onClick={(event) => event.stopPropagation()}
                            className={cn(
                                'flex',
                                'items-center',
                                'gap-1',
                                'min-w-0',
                                undefined,
                            )}
                        >
                            {isReferenceModeLoading && (
                                <div
                                    className={cn(
                                        'flex',
                                        'items-center',
                                        'justify-center',
                                        undefined,
                                    )}
                                >
                                    <Spinner
                                        role={'status'}
                                        aria-label={'Loading'}
                                    />
                                </div>
                            )}
                            <SearchResultReferenceModeSelect
                                selectedReferenceMode={selectedReferenceMode}
                                isReferenceModeLoading={isReferenceModeLoading}
                                onReferenceModeChange={onReferenceModeChange}
                            />
                        </div>
                    ) : null
                }
            />
        </div>
    )
}
/** What all result cards of the pane share, and the maps each card reads its own entries from. */
type SearchResultCardShared = Pick<
    SearchContentResultCardProps,
    | 'UniversalResultCardComponent'
    | 'services'
    | 'bgModules'
    | 'events'
    | 'globalLogic'
    | 'currentUserId'
    | 'deviceInfo'
    | 'searchResultDateFormat'
    | 'hasShadowRoot'
    | 'shadowRoot'
    | 'addContentEntitiesToCache'
    | 'openVideoMiniPlayer'
    | 'emitEvent'
    | 'onRequestModeChange'
    | 'selectionController'
    | 'userId'
    | 'hasFocusedResult'
    | 'query'
    | 'viewMode'
    | 'actions'
    | 'selectOnlyInteractions'
    | 'isSharedSearchMode'
    | 'displayContext'
    | 'resultCardEditorContext'
    | 'dashboardViewType'
    | 'overrideChatThreadClick'
    | 'currentContentEntityId'
    | 'suppressedAnnotationReferenceEntityIds'
    | 'previewMode'
    | 'selectedReferenceMode'
    | 'isReferenceModeLoading'
    | 'onDeleteEntity'
    | 'onSelectEntity'
    | 'getResultLinkUrl'
    | 'onFocusResultIndex'
    | 'onReferenceModeChange'
    | 'getResultCardOverrides'
    | 'isResultEntityEditable'
    | 'initialEditContentEntityId'
    | 'initialEditRequestKey'
    | 'forceExpandedContentEntityIds'
    | 'maxExpandedResultCardHeight'
    | 'widthMeasurementKey'
    | 'onRegisterAnnotationEnterEdit'
    | 'onRegisterAnnotationEditing'
> & {
    disableResultCardActions?: boolean
    isOverlaySelect: boolean
    /** False while a patch updates the results in place: notes show at once. */
    shouldWaitForAnnotationContent: boolean
    getRevealedAnnotationReadinessKey: SearchResultsPaneViewLogic['getRevealedAnnotationReadinessKey']
    rememberRevealedAnnotationReadinessKey: SearchResultsPaneViewLogic['rememberRevealedAnnotationReadinessKey']
    onResultCardHeightMayChange: ResultCardHeightChangeHandler
    snippets: SearchLogicState['snippets']
    detailsStore: ComponentProps<typeof SearchResultDetailsProvider>['store']
    contentEntitiesById: Record<string, ContentEntity>
    referencesByContentEntityId: SearchResultCacheSnapshot['referencesByContentEntityId']
    searchResultReferencesByContentEntityId: SearchResultScopedCache['referencesByContentEntityId']
    resolveScopedCache: SearchResultCacheResourcesLogic['resolveStableScopedCache']
}
type SearchResultCardSlotProps = {
    shared: SearchResultCardShared
    entity: SearchResultEntity
    navigationIndex: number
    isSelected: boolean
    heightMeasurementKey?: string
    onFrameElementChange?: (element: HTMLDivElement | null) => void
}
/**
 * One card of the results pane. It reads the card's own entries from the
 * result-wide maps, so React Compiler keeps the card element, and the card
 * does not render again, while those entries stay the same. A note card keeps
 * its own ready state and stays transparent until its content painted, so a
 * note becoming ready renders only this slot. A note that was shown before
 * stays visible when the virtualizer mounts its card again.
 */
const SearchResultCardSlot = ({
    shared,
    entity,
    navigationIndex,
    isSelected,
    heightMeasurementKey,
    onFrameElementChange,
}: SearchResultCardSlotProps) => {
    const {
        snippets,
        contentEntitiesById,
        query,
        viewMode,
        isSharedSearchMode,
        suppressedAnnotationReferenceEntityIds,
    } = shared
    const details = useLogicState(shared.detailsStore)
    const selectionContentId = (entity as SelectedSearchResultEntity)
        .selectedResultContentId
    const itemSnippets =
        snippets[entity.id] ??
        (selectionContentId ? snippets[selectionContentId] : undefined) ??
        EMPTY_SEARCH_SNIPPETS
    const hydratedEntity =
        contentEntitiesById[entity.id] ??
        (selectionContentId
            ? contentEntitiesById[selectionContentId]
            : undefined)
    const effectiveResultEntity = getEffectiveSearchResultEntity({
        entity,
        hydratedEntity: hydratedEntity,
    })
    const resultKey =
        effectiveResultEntity.renderKey ?? effectiveResultEntity.id
    const { logic: annotationReadinessLogic, state: annotationReadinessState } =
        useLogic({
            LogicClass: SearchAnnotationCardReadinessLogic,
            deps: {},
            initialInputs: {
                resultKey,
                getRevealedReadinessKey:
                    shared.getRevealedAnnotationReadinessKey,
                rememberRevealedReadinessKey:
                    shared.rememberRevealedAnnotationReadinessKey,
            },
        })
    const hasStreamedBrowseDetails =
        effectiveResultEntity.hasStreamedBrowseDetails === true
    const scopedCacheSnapshot = buildScopedSearchResultCardCache({
        entity: effectiveResultEntity,
        hydratedEntity: hydratedEntity,
        selectionContentId,
        contentEntitiesById: hasStreamedBrowseDetails
            ? hydratedEntity == null
                ? {}
                : { [hydratedEntity.id]: hydratedEntity }
            : contentEntitiesById,
        searchResultReferencesByContentEntityId: hasStreamedBrowseDetails
            ? EMPTY_RESULT_CARD_CACHE_REFERENCES
            : shared.searchResultReferencesByContentEntityId,
        referencesByContentEntityId: hasStreamedBrowseDetails
            ? EMPTY_RESULT_CARD_CACHE_REFERENCES
            : shared.referencesByContentEntityId,
        currentContentEntityId: shared.currentContentEntityId,
        suppressedAnnotationReferenceEntityIds,
    })
    const resultCardScopedCache = shared.resolveScopedCache(
        resultKey,
        scopedCacheSnapshot,
    )
    // The card shows the hydration state only while one of its references is
    // missing, so hydration finishing renders only the cards that waited.
    const cardAnnotationHydrationState =
        !hasStreamedBrowseDetails &&
        scopedCacheSnapshot.hasUnresolvedReferences &&
        details.annotationHydrationState !== 'success'
            ? 'running'
            : 'success'
    // The card reads its note presence by the id of the entity it shows.
    const notePresenceContentId =
        entity.isFake && entity.fakeType === 'pending-search-entry'
            ? entity.id
            : effectiveResultEntity.id
    const shouldShowReferenceModeSelector =
        shared.isOverlaySelect &&
        !entity.isFake &&
        !isSharedSearchMode &&
        query.trim().length > 0 &&
        entity.searchChunkContext != null &&
        entity.type !== 'chatThread' &&
        entity.type !== 'annotation' &&
        entity.type !== 'selector'
    const annotationContentReadinessKey =
        effectiveResultEntity.type === 'annotation' && !hasStreamedBrowseDetails
            ? getAnnotationResultContentReadinessKey({
                  annotation: effectiveResultEntity,
                  referencesByContentEntityId:
                      resultCardScopedCache.referencesByContentEntityId,
                  query,
                  viewMode,
                  suppressedAnnotationReferenceEntityIds,
              })
            : undefined
    // Only the card's notes parts follow its note presence, so a change does
    // not render the card.
    const card = (
        <SearchContentResultCard
            UniversalResultCardComponent={shared.UniversalResultCardComponent}
            services={shared.services}
            bgModules={shared.bgModules}
            events={shared.events}
            globalLogic={shared.globalLogic}
            currentUserId={shared.currentUserId}
            deviceInfo={shared.deviceInfo}
            searchResultDateFormat={shared.searchResultDateFormat}
            hasShadowRoot={shared.hasShadowRoot}
            shadowRoot={shared.shadowRoot}
            addContentEntitiesToCache={shared.addContentEntitiesToCache}
            openVideoMiniPlayer={shared.openVideoMiniPlayer}
            emitEvent={shared.emitEvent}
            onRequestModeChange={shared.onRequestModeChange}
            selectionController={shared.selectionController}
            entity={entity}
            hydratedEntity={hydratedEntity}
            selectionContentId={selectionContentId}
            userId={shared.userId}
            isSelected={isSelected}
            hasFocusedResult={shared.hasFocusedResult}
            query={query}
            snippets={itemSnippets}
            viewMode={viewMode}
            annotationHydrationState={cardAnnotationHydrationState}
            contentEntitiesById={resultCardScopedCache.contentEntitiesById}
            referencesByContentEntityId={
                resultCardScopedCache.referencesByContentEntityId
            }
            actions={shared.actions}
            index={navigationIndex}
            annotationContentReadinessKey={annotationContentReadinessKey}
            disableActions={
                shared.disableResultCardActions ||
                shared.selectOnlyInteractions ||
                (entity.isFake && entity.unsaved !== true) ||
                (isSharedSearchMode && entity.type !== 'annotation')
            }
            suppressActionControls={shared.disableResultCardActions}
            selectOnlyInteractions={shared.selectOnlyInteractions}
            isSharedSearchMode={isSharedSearchMode}
            displayContext={shared.displayContext}
            resultCardEditorContext={shared.resultCardEditorContext}
            dashboardViewType={shared.dashboardViewType}
            overrideChatThreadClick={shared.overrideChatThreadClick}
            currentContentEntityId={shared.currentContentEntityId}
            suppressedAnnotationReferenceEntityIds={
                suppressedAnnotationReferenceEntityIds
            }
            previewMode={shared.previewMode}
            shouldShowReferenceModeSelector={shouldShowReferenceModeSelector}
            selectedReferenceMode={shared.selectedReferenceMode}
            isReferenceModeLoading={shared.isReferenceModeLoading}
            onDeleteEntity={shared.onDeleteEntity}
            onSelectEntity={shared.onSelectEntity}
            getResultLinkUrl={shared.getResultLinkUrl}
            onFocusResultIndex={shared.onFocusResultIndex}
            onReferenceModeChange={shared.onReferenceModeChange}
            getResultCardOverrides={shared.getResultCardOverrides}
            isResultEntityEditable={shared.isResultEntityEditable}
            initialEditContentEntityId={shared.initialEditContentEntityId}
            initialEditRequestKey={shared.initialEditRequestKey}
            forceExpandedContentEntityIds={shared.forceExpandedContentEntityIds}
            maxExpandedResultCardHeight={shared.maxExpandedResultCardHeight}
            widthMeasurementKey={shared.widthMeasurementKey}
            heightMeasurementKey={heightMeasurementKey}
            onFrameElementChange={onFrameElementChange}
            onResultCardHeightMayChange={
                heightMeasurementKey == null
                    ? undefined
                    : shared.onResultCardHeightMayChange
            }
            onAnnotationContentReady={
                annotationReadinessLogic.handleAnnotationContentReady
            }
            onRegisterAnnotationEnterEdit={shared.onRegisterAnnotationEnterEdit}
            onRegisterAnnotationEditing={shared.onRegisterAnnotationEditing}
        />
    )
    if (annotationContentReadinessKey == null) {
        return (
            <SearchResultDetailsProvider
                store={shared.detailsStore}
                contentId={notePresenceContentId}
                referenceCache={
                    hasStreamedBrowseDetails ? shared.globalLogic : undefined
                }
                onReferenceLayoutChange={
                    hasStreamedBrowseDetails && heightMeasurementKey != null
                        ? () =>
                              shared.onResultCardHeightMayChange(
                                  heightMeasurementKey,
                              )
                        : undefined
                }
            >
                {card}
            </SearchResultDetailsProvider>
        )
    }
    const isAnnotationContentPending =
        shared.shouldWaitForAnnotationContent &&
        annotationReadinessState.readyKey !== annotationContentReadinessKey
    return (
        <SearchResultDetailsProvider
            store={shared.detailsStore}
            contentId={notePresenceContentId}
        >
            <div
                aria-hidden={isAnnotationContentPending ? true : undefined}
                className={cn(
                    'w-full',
                    'min-w-0',
                    '*:w-full',
                    isAnnotationContentPending &&
                        cn('opacity-0', 'pointer-events-none'),
                )}
            >
                {card}
            </div>
        </SearchResultDetailsProvider>
    )
}
type SearchSelectionPrimaryActionProps = {
    selectionController: SearchSelectionController
    isSharedSearchMode: boolean
    useCompactLabel: boolean
    multiSelectActionBtnRef?: Ref<HTMLButtonElement>
    isInTopBar?: boolean
    onOpen: (target: HTMLButtonElement) => void
}
const SearchSelectionPrimaryAction = ({
    selectionController,
    isSharedSearchMode,
    useCompactLabel,
    multiSelectActionBtnRef,
    isInTopBar,
    onOpen,
}: SearchSelectionPrimaryActionProps) => {
    const selectedCount = useSearchSelectionValue(
        selectionController,
        (selection) => selection.selectedContentIds.length,
    )
    const isSelectionViewActive = useSearchSelectionValue(
        selectionController,
        (selection) => selection.isSelectionViewActive,
    )
    if (isSharedSearchMode || selectedCount === 0) {
        return null
    }
    const buttonProps = {
        ref: multiSelectActionBtnRef,
        onClick: (event: ReactMouseEvent<HTMLButtonElement>) => {
            event.stopPropagation()
            if (event.currentTarget instanceof HTMLButtonElement) {
                onOpen(event.currentTarget)
            }
        },
        'aria-pressed': isSelectionViewActive,
    }
    return (
        <LazyTooltip
            placement={isInTopBar ? 'bottom' : 'top'}
            offset={4}
            content={'Selected content'}
            render={
                isInTopBar ? (
                    <GlassButton size="top-bar" {...buttonProps} />
                ) : (
                    <Button size="sm" variant="outline" {...buttonProps} />
                )
            }
        >
            {useCompactLabel
                ? String(selectedCount)
                : `${selectedCount} selected`}
        </LazyTooltip>
    )
}
type SearchSelectionOverlaysProps = {
    selectionController: SearchSelectionController
    isSharedSearchMode: boolean
    isMultiSelectActionMenuOpen: boolean
    isMultiSelectTagPickerOpen: boolean
    dashboardViewType?: DashboardViewType
    multiSelectActionBtnRef: HTMLElement | null
    shadowRoot?: ShadowRoot | null
    onCloseActionMenu: () => void
    onOpenTagPicker: () => void
    onCloseTagPicker: () => void
    onToggleSelectionView: () => void
    onCopySelectedItems: () => void
    onAddSelectedToAi: () => void
    onDeleteSelectedEntities: () => void
    onClearSelection: () => void
    onAddTag: (tag: { id: string; name: string }) => void
}
const SearchSelectionOverlays = ({
    selectionController,
    isSharedSearchMode,
    isMultiSelectActionMenuOpen,
    isMultiSelectTagPickerOpen,
    dashboardViewType,
    multiSelectActionBtnRef,
    shadowRoot,
    onCloseActionMenu,
    onOpenTagPicker,
    onCloseTagPicker,
    onToggleSelectionView,
    onCopySelectedItems,
    onAddSelectedToAi,
    onDeleteSelectedEntities,
    onClearSelection,
    onAddTag,
}: SearchSelectionOverlaysProps) => {
    const selectedContentIds = useSearchSelectionValue(
        selectionController,
        (selection) => selection.selectedContentIds,
    )
    const selectedCount = selectedContentIds.length
    const selectionTagPicker = (
        <TagPicker
            noPopout
            fullscreen={dashboardViewType === 'mobilePhone'}
            onSelect={(tag) => {
                onAddTag(tag)
                onCloseTagPicker()
            }}
            onEscape={onCloseTagPicker}
            displayContext="searchFilters"
            contentIds={selectedContentIds}
        />
    )
    const isSelectionViewActive = useSearchSelectionValue(
        selectionController,
        (selection) => selection.isSelectionViewActive,
    )
    const multiSelectMenuItems: ListMenuItem[] = [
        {
            id: 'show-selected',
            label: isSelectionViewActive ? 'Show all' : 'Show selected',
            icon: CircleCheckIcon,
            role: 'menuitem',
            onClick: () => {
                onToggleSelectionView()
                onCloseActionMenu()
            },
        },
        {
            id: 'copy-urls',
            label: 'Copy',
            icon: CopyIcon,
            role: 'menuitem',
            onClick: () => {
                onCopySelectedItems()
                onCloseActionMenu()
            },
        },
        {
            id: 'add-tags',
            label: 'Add Tags',
            icon: HashIcon,
            role: 'menuitem',
            onClick: () => {
                onCloseActionMenu()
                onOpenTagPicker()
            },
        },
        {
            id: 'add-to-ai',
            label: 'Add to AI',
            icon: BotIcon,
            role: 'menuitem',
            onClick: () => {
                onAddSelectedToAi()
                onCloseActionMenu()
            },
        },
        {
            id: 'delete',
            label: 'Delete',
            icon: Trash2Icon,
            role: 'menuitem',
            onClick: () => {
                onDeleteSelectedEntities()
                onCloseActionMenu()
            },
        },
        ...(selectedCount > 0
            ? [
                  {
                      id: 'clear-selection',
                      label: 'Clear Selection',
                      icon: XIcon,
                      role: 'menuitem',
                      onClick: () => {
                          onCloseActionMenu()
                          onClearSelection()
                      },
                  } satisfies ListMenuItem,
              ]
            : []),
    ]

    const isActionMenuOpen = !isSharedSearchMode && isMultiSelectActionMenuOpen
    const searchOverlay3 = useResponsiveOverlay({
        kind: 'menu',
        viewType: dashboardViewType ?? 'desktop',
        isOpen: isActionMenuOpen,
        onClose: onCloseActionMenu,
        targetRef: multiSelectActionBtnRef,
        placement: 'bottom-end',
        offset: 10,
        portalContainer: undefined,
    })

    const searchOverlay5 = useOverlay({
        kind: 'dialog',
        deferClose: true,
        isOpen: !!(!isSharedSearchMode && isMultiSelectTagPickerOpen),
        onClose: onCloseTagPicker,
        portalContainer: shadowRoot ?? undefined,
        documentSurface: shadowRoot ? 'injected' : 'owned',
    })
    return (
        <>
            {isActionMenuOpen && (
                <Menu {...searchOverlay3.rootProps} modal={false}>
                    <MenuPopup
                        {...searchOverlay3.popupProps}
                        {...searchOverlay3.focusProps}
                        portalProps={searchOverlay3.portalProps}
                        aria-label="Selection actions"
                        anchor={multiSelectActionBtnRef}
                        {...searchOverlay3.positionProps}
                        style={{ width: undefined, height: undefined }}
                    >
                        {multiSelectMenuItems.map((item, index) => (
                            <MenuItem
                                aria-current={item.selected ? true : undefined}
                                key={item.id ?? index}
                                closeOnClick={false}
                                disabled={item.disabled}
                                data-testid={item.testId}
                                onClick={item.onClick}
                            >
                                {item.iconComponent}
                                {item.icon && <SourceIcon icon={item.icon} />}
                                {item.label}
                                {item.endAdornment}
                            </MenuItem>
                        ))}
                    </MenuPopup>
                </Menu>
            )}
            {!isSharedSearchMode && isMultiSelectTagPickerOpen && (
                <Dialog
                    {...searchOverlay5.rootProps}
                    {...searchOverlay5.modalProps}
                >
                    <DialogPopup
                        {...searchOverlay5.popupProps}
                        {...searchOverlay5.focusProps}
                        portalProps={searchOverlay5.portalProps}
                        aria-label={'Add tags to selected content'}
                        showCloseButton={false}
                        className={cn(
                            dashboardViewType === 'mobilePhone' && 'h-full',
                        )}
                    >
                        {dashboardViewType === 'mobilePhone' ? (
                            // The picker's list needs a height limit, or it renders every tag.
                            <div className="relative min-h-0 flex-1">
                                <div className="absolute inset-0">
                                    {selectionTagPicker}
                                </div>
                            </div>
                        ) : (
                            selectionTagPicker
                        )}
                    </DialogPopup>
                </Dialog>
            )}
        </>
    )
}
export type SearchResultsListItem = SearchResultEntity | SearchResultsPromoItem
type SelectedSearchResultEntity = SearchResultEntity & {
    selectedResultContentId?: string
}
export type SearchResultsVirtualResultItem = {
    kind: 'result'
    item: SearchResultsListItem
    originalIndex: number
}
export type SearchResultsVirtualGridPaginationSkeletonItem = {
    kind: 'grid-pagination-skeleton'
    key: string
    originalIndex: number
    skeletonIndex: number
}
export type SearchResultsVirtualItem =
    | SearchResultsVirtualResultItem
    | SearchResultsVirtualGridPaginationSkeletonItem
export type SearchResultsGridPaginationBatch = {
    batchKey: string
    startIndex: number
    items: SearchResultsVirtualResultItem[]
    itemKeys: string[]
}
export type MeasuredGridItemHeight = {
    layoutKey: string
    height: number
}
type GridPaginationPreloadItemProps = {
    itemKey: string
    children: ReactNode
    onMeasured: (itemKey: string, height: number) => void
}
type SearchResultsNavigationScrollRequest = {
    key: number
    previousSelectedIndex?: number
}
export type { DragSelectionRect } from './drag-selection-logic'
const TWITTER_INSTALL_PROMO_RENDER_KEY = 'twitter-install-promo'
const CLAIM_TWITTER_ACCOUNT_RENDER_KEY = 'claim-twitter-account'
const normalizeSearchComposerText = (value: string): string =>
    value.replace(/\r?\n+/g, ' ')
const stopSearchInputReactPropagation = (
    event: SyntheticEvent<HTMLElement>,
) => {
    event.stopPropagation()
    event.nativeEvent.stopImmediatePropagation()
}
const GridPaginationPreloadItem = ({
    itemKey,
    children,
    onMeasured,
}: GridPaginationPreloadItemProps) => {
    const elementRef = useRef<HTMLDivElement | null>(null)
    // Effect: resize observer that reports the preloaded grid item's height after layout.
    useEffect(() => {
        const element = elementRef.current
        if (element == null) {
            return
        }
        return observeResize(element, ([entry]) => {
            if (entry == null) return
            const height = Math.ceil(
                entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height,
            )
            if (Number.isFinite(height) && height > 0) {
                onMeasured(itemKey, height)
            }
        })
    }, [itemKey, onMeasured])
    return (
        <div ref={elementRef} data-grid-pagination-preload-item={itemKey}>
            {children}
        </div>
    )
}
const createSearchComposerContent = (value: string): JSONContent => {
    const text = normalizeSearchComposerText(value)
    if (text.length === 0) {
        return {
            type: 'doc',
            content: [
                {
                    type: 'paragraph',
                },
            ],
        }
    }
    return {
        type: 'doc',
        content: [
            {
                type: 'paragraph',
                content: [
                    {
                        type: 'text',
                        text,
                    },
                ],
            },
        ],
    }
}
const SearchComposerInput = ({
    draftQuery,
    searchMode,
    useSearchComposerEditor,
    isSharedQueryLocked,
    editorId,
    placeholder,
    isMobileDashboardPreview,
    searchComposerEditorRef,
    inputRef,
    onDraftQueryChange,
    onSearchModeChange,
    onFocus,
    onSubmit,
    onCancel,
    onKeyDown,
}: {
    draftQuery: string
    searchMode: SearchLogicState['searchMode']
    useSearchComposerEditor: boolean
    isSharedQueryLocked: boolean
    editorId: string
    placeholder: string
    isMobileDashboardPreview?: boolean
    searchComposerEditorRef: RefObject<MemexEditorRef | null>
    inputRef: RefObject<HTMLInputElement | null>
    onDraftQueryChange: (query: string) => void
    onSearchModeChange: (mode: SearchLogicState['searchMode']) => void
    onFocus: () => void
    onSubmit: () => void
    onCancel?: () => void
    onKeyDown: (event: KeyboardEvent) => void | boolean | Promise<boolean>
}) => {
    const { logic } = useLogic({
        LogicClass: SearchComposerInputLogic,
        deps: {},
        inputs: { onKeyDown },
    })
    if (useSearchComposerEditor) {
        return (
            <div
                role="presentation"
                onMouseDown={onFocus}
                className={cn(
                    'flex-1',
                    'min-w-0',
                    'flex',
                    'items-center',
                    '*:w-full',
                    undefined,
                )}
            >
                {isSharedQueryLocked ? (
                    <SharedCard
                        className={cn(
                            'w-full',
                            'min-h-13',
                            'justify-center',
                            '',
                            undefined,
                        )}
                    >
                        {draftQuery || 'Shared search'}
                    </SharedCard>
                ) : (
                    <MemexEditor
                        ref={searchComposerEditorRef}
                        editorId={editorId}
                        content={createSearchComposerContent(draftQuery)}
                        editorState="search"
                        editable={!isSharedQueryLocked}
                        placeholder={placeholder}
                        keepOtherFocus
                        onFocus={onFocus}
                        onKeyDown={logic.handleKeyDown}
                        onConfirm={onSubmit}
                        onCancel={onCancel ?? NOOP}
                        onContentChanged={(content) => {
                            onDraftQueryChange(
                                normalizeSearchComposerText(
                                    extractTextFromTiptapJSON({
                                        content,
                                    }),
                                ),
                            )
                        }}
                    />
                )}
            </div>
        )
    }
    return (
        <>
            <Input
                value={draftQuery}
                disabled={isSharedQueryLocked}
                onFocus={onFocus}
                onChange={(event) => onDraftQueryChange(event.target.value)}
                onKeyDown={(event) => {
                    void logic.handleKeyDown(event.nativeEvent)
                    stopSearchInputReactPropagation(event)
                }}
                onKeyUp={(event) => {
                    stopSearchInputReactPropagation(event)
                }}
                onKeyPress={stopSearchInputReactPropagation}
                placeholder={placeholder}
                className={cn(
                    'flex-1',
                    'min-w-12',
                    'min-h-12',
                    '',
                    '',
                    undefined,
                )}
                ref={inputRef}
                aria-label={'Search'}
                onMouseDown={onFocus}
                onInput={stopSearchInputReactPropagation}
                onBeforeInput={stopSearchInputReactPropagation}
            />
            <SearchModeToggle
                mode={searchMode}
                disabled={isSharedQueryLocked}
                onModeChange={onSearchModeChange}
            />
        </>
    )
}
const DashboardSearchDraftInput = forwardRef<
    HTMLInputElement,
    {
        value: string
        placeholder: string
        disabled: boolean
        readOnly: boolean
        unstyled?: boolean
        onMouseDown: MouseEventHandler<HTMLInputElement>
        onFocus: FocusEventHandler<HTMLInputElement>
        onClick?: MouseEventHandler<HTMLInputElement>
        onKeyDown: KeyboardEventHandler<HTMLInputElement>
        onDraftQueryChange: () => void
        onDraftQueryCommit: (draftQuery: string) => void
    }
>(function DashboardSearchDraftInput(
    {
        value,
        onDraftQueryChange,
        onDraftQueryCommit,
        onKeyDown,
        onMouseDown,
        onClick,
        ...props
    },
    ref,
) {
    const logicInputs3: ConstructorParameters<
        typeof DashboardSearchDraftInputLogic
    >[0]['initialInputs'] = {
        value,
    }
    const { logic, state } = useLogic({
        LogicClass: DashboardSearchDraftInputLogic,
        deps: {},
        inputs: logicInputs3,
    })
    return (
        <Input
            disabled={props.disabled}
            readOnly={props.readOnly}
            unstyled={props.unstyled}
            placeholder={props.placeholder}
            onFocus={props.onFocus}
            value={state.draftQuery}
            onChange={(event) =>
                ((value) => {
                    logic.setDraftQuery(value)
                    onDraftQueryChange()
                })(event.target.value)
            }
            onBlur={(event) => {
                onDraftQueryCommit(
                    (event.currentTarget as HTMLInputElement).value,
                )
            }}
            onKeyDown={(event) => {
                if (event.key === 'Enter') {
                    onDraftQueryCommit(event.currentTarget.value)
                }
                onKeyDown(event)
            }}
            onKeyUp={stopSearchInputReactPropagation}
            onKeyPress={stopSearchInputReactPropagation}
            className="min-w-0 flex-1"
            ref={ref}
            aria-label={'Search'}
            onMouseDown={onMouseDown}
            onClick={onClick}
            onInput={stopSearchInputReactPropagation}
            onBeforeInput={stopSearchInputReactPropagation}
        />
    )
})
export const SearchModeToggle = ({
    mode,
    disabled,
    iconOnly = false,
    inline = false,
    dropdown = false,
    dropdownTarget,
    isDropdownOpen,
    onDropdownTargetChange,
    onDropdownOpenChange,
    onDropdownSurfaceElementChange,
    onModeChange,
    canSearchCurrentPage = false,
    isPageScopeSelected = false,
    onSelectPageScope,
    onAskSelected,
    askInCurrentChat = false,
    sheetPortalContainer,
    glassTrigger = false,
}: {
    mode: SearchLogicState['searchMode']
    disabled?: boolean
    iconOnly?: boolean
    inline?: boolean
    dropdown?: boolean
    dropdownTarget?: HTMLElement | null
    isDropdownOpen?: boolean
    onDropdownTargetChange?: (element: HTMLElement | null) => void
    onDropdownOpenChange?: (isOpen: boolean) => void
    onDropdownSurfaceElementChange?: (element: HTMLElement | null) => void
    onModeChange: (mode: SearchLogicState['searchMode']) => void
    canSearchCurrentPage?: boolean
    isPageScopeSelected?: boolean
    onSelectPageScope?: () => void
    onAskSelected?: () => boolean | void | Promise<boolean | void>
    askInCurrentChat?: boolean
    sheetPortalContainer?: HTMLElement | ShadowRoot
    glassTrigger?: boolean
}) => {
    const currentModeLabel = mode === 'hybrid' ? 'AI' : 'Text'
    const aiSearchDescription =
        'Searches by meaning, not just keywords. Best for broad, multilingual, or fuzzy queries when you’re not sure about how exactly things were written.'
    const { logic: modeToggleLogic, state: modeToggleState } = useLogic({
        LogicClass: SearchModeToggleLogic,
        deps: {},
        inputs: { mode, onModeChange, onSelectPageScope, onAskSelected },
    })
    const askAgentLaunchStatus = modeToggleState.askAgentLaunchStatus
    const pageOption =
        canSearchCurrentPage && onSelectPageScope != null
            ? {
                  value: 'page' as const,
                  label: 'Page',
                  menuLabel: 'This page',
                  description: 'Search within this page',
                  ariaLabel: 'Search this page',
                  icon: FileTextIcon,
                  tooltip: 'Searches only within the current page.',
              }
            : null
    const modeOptions = [
        {
            value: 'lexical' as const,
            label: 'Text',
            menuLabel: 'Text Search',
            description: 'Exact words or phrases',
            ariaLabel: 'Use text search',
            icon: SearchIcon,
            tooltip:
                'Searches for exact words and phrases in your saved content.',
        },
        {
            value: 'hybrid' as const,
            label: 'AI',
            menuLabel: 'AI Search',
            description: 'For meaning and vague memories',
            ariaLabel: 'Use AI search',
            icon: BrainIcon,
            tooltip: aiSearchDescription,
        },
    ]
    const currentModeOption =
        modeOptions.find((option) => option.value === mode) ?? modeOptions[0]
    const askOption =
        onAskSelected == null
            ? null
            : {
                  value: 'ask' as const,
                  label: 'Ask',
                  menuLabel: 'Ask your library',
                  description: 'Get answers from everything you saved',
                  ariaLabel: 'Ask AI',
                  icon: BotIcon,
                  tooltip:
                      askAgentLaunchStatus == null ? (
                          askInCurrentChat ? (
                              'Add search results to the current chat'
                          ) : (
                              'Chat with search results'
                          )
                      ) : (
                          <span
                              className={cn(
                                  'flex',
                                  'items-center',
                                  'justify-center',
                                  'min-w-44',
                                  'px-1',
                                  'gap-1.5',
                                  undefined,
                              )}
                          >
                              <span
                                  className={cn(
                                      'inline-flex',
                                      'items-center',
                                      'justify-center',
                                      'w-5',
                                      'h-5',
                                      undefined,
                                  )}
                              >
                                  {askAgentLaunchStatus === 'opening' ? (
                                      <Spinner
                                          role={'status'}
                                          aria-label={'Loading'}
                                      />
                                  ) : (
                                      <CheckIcon
                                          size="20px"
                                          className="shrink-0"
                                      />
                                  )}
                              </span>
                              {askInCurrentChat
                                  ? askAgentLaunchStatus === 'opening'
                                      ? 'Adding to chat'
                                      : 'Added to chat'
                                  : askAgentLaunchStatus === 'opening'
                                    ? 'Opening Agent'
                                    : 'Agent Opened'}
                          </span>
                      ),
                  tooltipPlacement: 'bottom' as const,
                  tooltipOffsetPx: 8,
                  tooltipForceOpen: askAgentLaunchStatus != null,
                  onMouseLeave: modeToggleLogic.clearAskAgentLaunchTooltip,
              }
    const dropdownOptions = [
        ...(pageOption == null ? [] : [pageOption]),
        ...modeOptions,
        ...(askOption == null ? [] : [askOption]),
    ]
    const selectedDropdownValue =
        isPageScopeSelected && pageOption != null ? 'page' : mode
    const currentDropdownOption =
        isPageScopeSelected && pageOption != null
            ? pageOption
            : currentModeOption
    const currentDropdownLabel =
        isPageScopeSelected && pageOption != null
            ? pageOption.label
            : currentModeLabel

    const modeTooltipOverlay = useOverlay({
        kind: 'tooltip',
        closeOnClickOutside: false,
    })
    const searchOverlay6 = useResponsiveOverlay({
        kind: 'select',
        sheetPortalContainer,
        isOpen: !!(
            dropdown &&
            onDropdownOpenChange != null &&
            isDropdownOpen === true &&
            dropdownTarget != null
        ),
        onClose: () => onDropdownOpenChange?.(false),
        onOpenChange: onDropdownOpenChange,
        targetRef: dropdownTarget,
        placement: 'bottom-end',
        offset: 4,
        portalContainer: undefined,
    })
    if (dropdown && onDropdownOpenChange != null) {
        return (
            <Select
                {...searchOverlay6.rootProps}
                {...searchOverlay6.modalProps}
                isMobile={glassTrigger || undefined}
                items={dropdownOptions}
                value={selectedDropdownValue}
                disabled={disabled}
                onValueChange={modeToggleLogic.selectDropdownValue}
            >
                <SelectTrigger
                    ref={onDropdownTargetChange}
                    aria-label={'Search mode'}
                    mobileRender={
                        glassTrigger ? (
                            <GlassSelectButton className="h-auto w-fit min-w-0 shrink-0 self-stretch" />
                        ) : undefined
                    }
                    mobileChildren={
                        glassTrigger ? (
                            <span className="flex select-none items-center gap-2 text-sm">
                                <SourceIcon
                                    icon={currentDropdownOption.icon}
                                    size={16}
                                />
                                {currentDropdownLabel}
                            </span>
                        ) : undefined
                    }
                    className={cn(
                        'w-fit min-w-0 shrink-0',
                        !inline && 'absolute top-1/2 right-1 -translate-y-1/2',
                    )}
                >
                    <SourceIcon icon={currentDropdownOption.icon} />
                    <SelectValue>{currentDropdownLabel}</SelectValue>
                </SelectTrigger>
                <SelectPopup
                    {...searchOverlay6.positionProps}
                    portalProps={searchOverlay6.portalProps}
                    {...searchOverlay6.popupProps}
                    {...searchOverlay6.focusProps}
                    alignItemWithTrigger={false}
                    aria-label="Search mode"
                    onSurfaceElementChange={onDropdownSurfaceElementChange}
                >
                    {dropdownOptions.map((option) => (
                        <LazyTooltip
                            key={option.value}
                            placement="right"
                            offset={4}
                            content={option.tooltip}
                            render={
                                <SelectItem
                                    value={option.value}
                                    aria-label={option.ariaLabel}
                                />
                            }
                        >
                            <span className="flex items-start gap-4">
                                <span className="flex h-lh items-center">
                                    <SourceIcon icon={option.icon} />
                                </span>
                                <span className="flex min-w-0 flex-col">
                                    <span>{option.menuLabel}</span>
                                    <span className="text-muted-foreground text-sm sm:text-xs">
                                        {option.description}
                                    </span>
                                </span>
                            </span>
                        </LazyTooltip>
                    ))}
                </SelectPopup>
            </Select>
        )
    }
    return (
        <ToggleGroup
            value={[mode]}
            size="sm"
            aria-label={'Search mode'}
            className={cn(
                !inline &&
                    '[div[data-search-input-frame]_&]:absolute [div[data-search-input-frame]_&]:top-1/2 [div[data-search-input-frame]_&]:right-1 [div[data-search-input-frame]_&]:-translate-y-1/2',
                iconOnly
                    ? 'min-w-18'
                    : onAskSelected != null
                      ? 'min-w-43'
                      : 'min-w-32',
                undefined,
            )}
        >
            {[...modeOptions, ...(askOption != null ? [askOption] : [])].map(
                (option) => (
                    <TooltipProvider key={option.value}>
                        <Tooltip
                            open={
                                modeToggleState.forcedTooltipValue ===
                                    option.value ||
                                (option.value === 'ask' &&
                                    askAgentLaunchStatus != null)
                                    ? true
                                    : undefined
                            }
                        >
                            <TooltipTrigger
                                render={
                                    <ToggleGroupItem
                                        value={option.value}
                                        pressed={option.value === mode}
                                        aria-pressed={option.value === mode}
                                        aria-label={
                                            option.ariaLabel ?? option.label
                                        }
                                        disabled={disabled}
                                        onPointerDown={(event) =>
                                            modeToggleLogic.setPointerType(
                                                event.pointerType,
                                            )
                                        }
                                        onMouseLeave={
                                            option.value === 'ask'
                                                ? modeToggleLogic.clearAskAgentLaunchTooltip
                                                : undefined
                                        }
                                        onClick={() =>
                                            modeToggleLogic.clickModeOption(
                                                option.value,
                                            )
                                        }
                                    >
                                        {option.icon && (
                                            <SourceIcon icon={option.icon} />
                                        )}
                                        {iconOnly ? null : option.label}
                                    </ToggleGroupItem>
                                }
                            />
                            <TooltipPopup
                                portalProps={modeTooltipOverlay.portalProps}
                                side="bottom"
                                sideOffset={8}
                            >
                                {option.tooltip}
                            </TooltipPopup>
                        </Tooltip>
                    </TooltipProvider>
                ),
            )}
        </ToggleGroup>
    )
}
const AnnotationSearchEditorFooter = ({
    editorRef,
    onCancel,
    onSave,
}: {
    editorRef: RefObject<MemexEditorRef | null>
    onCancel: () => void
    onSave: () => void
}) => {
    return (
        <AnnotationVoiceInput editorRef={editorRef}>
            <ComposerActionGroup align="end">
                <LazyTooltip
                    render={
                        <Button
                            onClick={onCancel}
                            size="icon-sm"
                            variant="ghost"
                            aria-label="Cancel Edit"
                        >
                            <XIcon className="shrink-0" />
                        </Button>
                    }
                    side="top"
                    sideOffset={4}
                    content="Cancel Edit"
                />
                <LazyTooltip
                    render={
                        <Button
                            onClick={onSave}
                            size="icon"
                            variant="default"
                            aria-label="Save note"
                        >
                            <CheckIcon className="shrink-0" />
                        </Button>
                    }
                    side="top"
                    sideOffset={4}
                    content={<SaveAnnotationTooltip />}
                />
            </ComposerActionGroup>
        </AnnotationVoiceInput>
    )
}
const SaveAnnotationTooltip = () => (
    <div
        className={cn(
            'flex',
            'w-max',
            'flex-col',
            'gap-1.5',
            'whitespace-nowrap',
            undefined,
        )}
    >
        <span className={cn('flex', 'items-center', 'gap-1.5', undefined)}>
            <KeyDisplay keys={['cmd', 'Enter']} />
            <span>to save</span>
        </span>
        <span className={cn('flex', 'items-center', 'gap-1.5', undefined)}>
            <span>+</span>
            <KeyDisplay keys={['Shift']} />
            <span>to save as private</span>
        </span>
    </div>
)
export function insertInlinePromoIntoSearchResults<T>(
    results: T[],
    promo: T,
): T[] {
    if (results.length === 0) {
        return results
    }
    if (results.length === 1) {
        return [...results, promo]
    }
    return [...results.slice(0, 1), promo, ...results.slice(1)]
}
const normalizeArray = (values?: string[]): string[] =>
    [...(values ?? [])].sort()
const isLoadMoreSentinelNearVisibleArea = (
    sentinel: HTMLElement | null,
    scrollContainer: HTMLElement | null,
): boolean => {
    if (!sentinel) {
        return false
    }
    const sentinelRect = sentinel.getBoundingClientRect()
    let visibleTop = 0
    let visibleBottom = window.innerHeight
    if (scrollContainer) {
        const scrollContainerRect = scrollContainer.getBoundingClientRect()
        visibleTop = Math.max(visibleTop, scrollContainerRect.top)
        visibleBottom = Math.min(visibleBottom, scrollContainerRect.bottom)
    }
    if (visibleBottom <= visibleTop) {
        return false
    }
    const availableScreenHeight = visibleBottom - visibleTop
    const triggerDistancePx =
        availableScreenHeight * LOAD_MORE_TRIGGER_AVAILABLE_SCREEN_RATIO
    return (
        sentinelRect.top <= visibleBottom + triggerDistancePx &&
        sentinelRect.bottom >= visibleTop - triggerDistancePx
    )
}
const isEditableKeyboardTarget = (target: EventTarget | null): boolean => {
    if (!(target instanceof HTMLElement)) {
        return false
    }
    return (
        target.isContentEditable ||
        target.closest('input, textarea, select, [contenteditable="true"]') !=
            null
    )
}
const isResultNavigationKeyboardExcludedTarget = (
    target: EventTarget | null,
): boolean => {
    if (!(target instanceof HTMLElement)) {
        return false
    }
    return (
        isEditableKeyboardTarget(target) ||
        target.closest(
            [
                'button',
                'a',
                'select',
                '[role="button"]',
                '[role="menuitem"]',
                '[data-result-card-interactive="true"]',
                '[data-result-card-action-menu="true"]',
            ].join(','),
        ) != null
    )
}
export const hasSharedSearchRefinements = (params: {
    current: SharedSearchScopeDefinition
    sharedBase: SharedSearchScopeDefinition
}): boolean => {
    const currentTimeRange = params.current.timeRange ?? {}
    const sharedTimeRange = params.sharedBase.timeRange ?? {}
    return (
        params.current.query !== params.sharedBase.query ||
        params.current.sortBy !== params.sharedBase.sortBy ||
        currentTimeRange.start !== sharedTimeRange.start ||
        currentTimeRange.end !== sharedTimeRange.end ||
        JSON.stringify(normalizeArray(params.current.contentTypes)) !==
            JSON.stringify(normalizeArray(params.sharedBase.contentTypes)) ||
        JSON.stringify(normalizeArray(params.current.tag_ids)) !==
            JSON.stringify(normalizeArray(params.sharedBase.tag_ids))
    )
}
const hasSharedSearchFilterRefinements = (params: {
    current: SharedSearchScopeDefinition
    sharedBase: SharedSearchScopeDefinition
}): boolean => {
    const currentTimeRange = params.current.timeRange ?? {}
    const sharedTimeRange = params.sharedBase.timeRange ?? {}
    return (
        params.current.query !== params.sharedBase.query ||
        currentTimeRange.start !== sharedTimeRange.start ||
        currentTimeRange.end !== sharedTimeRange.end ||
        JSON.stringify(normalizeArray(params.current.contentTypes)) !==
            JSON.stringify(normalizeArray(params.sharedBase.contentTypes)) ||
        JSON.stringify(normalizeArray(params.current.tag_ids)) !==
            JSON.stringify(normalizeArray(params.sharedBase.tag_ids))
    )
}
const isSearchResultsPromoItem = (
    item: SearchResultsListItem,
): item is SearchResultsPromoItem => 'listItemType' in item
const getTwitterClaimDashboardNoticeTitle = (
    notice: TwitterClaimDashboardNotice,
): string =>
    notice.kind === 'claimed'
        ? `Welcome ${notice.displayName ?? ''}`.trim()
        : `You couldn't claim @${notice.expectedTwitterHandle}'s account so we created a new one`
const TWITTER_INSTALL_PROMO_DESCRIPTION =
    'Works for X posts, likes, bookmarks, retweets, YouTube, Tiktok, Reddit, Images and websites'
const TwitterInstallPromoCard = ({
    title,
    description,
    onDismiss,
    onOpenLearnMore,
}: {
    title: string
    description: string
    onDismiss?: () => void
    onOpenLearnMore: () => void
}) => (
    <SharedCard className="w-full max-w-xl">
        <CardHeader>
            <CardTitle render={<h3 />}>{title}</CardTitle>
            <CardDescription>{description}</CardDescription>
            {onDismiss != null ? (
                <CardAction>
                    <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={onDismiss}
                        aria-label="Dismiss twitter claim notice"
                        title="Dismiss"
                    >
                        <XIcon />
                    </Button>
                </CardAction>
            ) : null}
        </CardHeader>
        <CardPanel>
            <div className="flex items-center justify-between gap-2">
                <div aria-hidden="true" className="flex items-center gap-2">
                    <Icon icon="chrome" size="22px" originalImage />
                    <Icon icon="apple" size="22px" originalImage />
                    <ResolvedImage
                        src={googlePlayIcon}
                        className="block size-5.5"
                        alt=""
                    />
                </div>
                <Button size="sm" onClick={onOpenLearnMore}>
                    {'Learn More'}
                </Button>
            </div>
        </CardPanel>
    </SharedCard>
)

export type SearchResultsPaneProps = {
    services: ExtUIContextType['services']
    bgModules: ExtUIContextType['bgModules']
    globalLogic: ExtUIContextType<ContentScriptGlobalUILogic>['globalLogic']
    searchLogic: SearchLogic
    events: ExtUIContextType['events']
    savingContentEntityIds?: Record<string, true>
    currentUserId?: string
    searchResultReferencesByContentEntityId: NonNullable<
        ResultCardDataProps['referencesByContentEntityId']
    >
    deviceInfo: NonNullable<ResultCardDataProps['deviceInfo']>
    searchResultDateFormat: ResultCardDataProps['searchResultDateFormat']
    hasShadowRoot: boolean
    shadowRoot?: ShadowRoot
    selectionController: SearchSelectionController
    allResults: SearchResultsListItem[]
    resultsViewMode: SearchLogicState['viewMode']
    gridLayout: SearchResultsGridLayout
    actualNumColumns: number
    selectedIndex?: number
    hasFocusedResult: boolean
    snippets: SearchLogicState['snippets']
    sharedAssetUserId?: string
    isOverlaySelect: boolean
    isSharedSearchMode: boolean
    resultPreviewMode: SearchResultPreviewMode
    selectedReferenceMode: 'chunk' | 'summary'
    isReferenceModeLoading: boolean
    selectOnlyResultInteractions?: boolean
    displayContext?: SearchLogicDependencies['displayContext']
    resultCardEditorContext?: 'notes' | 'search-results'
    resultsListGapPx?: number
    fullWidthSingleColumnCards?: boolean
    disableResultCardActions?: boolean
    dashboardCardViewType?: DashboardViewType
    overrideChatThreadClick?: boolean
    currentContentEntityId?: string
    suppressedAnnotationReferenceEntityIds?: string[]
    isMobilePhoneDashboard: boolean
    isPhoneDashboardPreview: boolean
    isMobileOverlaySelect: boolean
    isUnifiedSurface?: boolean
    useExternalInnerColumn?: boolean
    contentEntitySetUpdateMode?: SearchContentEntitySet['updateMode']
    loadState: SearchLogicState['loadState']
    loadMoreState: SearchLogicState['loadMoreState']
    errorMessage?: string | null
    searchQualityWarning: SearchLogicState['searchQualityWarning']
    searchPaginationWarning: SearchLogicState['searchPaginationWarning']
    onSetUpAiSearch: () => void
    query: string
    filteredResultsCount: number
    canLoadMore: boolean
    isSelectionViewActive: boolean
    hideEndOfResultsFooter?: boolean
    twitterClaimDashboardNotice: TwitterClaimDashboardNotice | null
    previewTwitterProfile?: TwitterProfileContentEntity | null
    isClaimingTwitterAccount: boolean
    loadMoreSentinelRef: RefObject<HTMLDivElement | null>
    resultCardActions: ResultCardActions
    addContentEntitiesToCache: NonNullable<
        ResultCardDataProps['addContentEntitiesToCache']
    >
    openVideoMiniPlayer: NonNullable<ResultCardDataProps['openVideoMiniPlayer']>
    emitEvent: NonNullable<ResultCardDataProps['emitEvent']>
    onRequestModeChange?: ResultCardDataProps['onRequestModeChange']
    onClaimTwitterAccount: () => void
    onDeleteEntity: (entityId: string) => void
    onSelectEntity: (entity: SearchResultEntity) => void
    getResultLinkUrl?: (entity: SearchResultEntity) => string | null
    onFocusResultIndex: (index: number) => void
    onClearFocusedResultSelection: () => void
    onVisibleResultIdsChange: (visibleResultIds: string[]) => void
    onGridNavigationItemsChange: (
        gridNavigationItems: SearchResultGridNavigationItem[],
    ) => void
    onReferenceModeChange: (value: 'chunk' | 'summary') => void
    onDismissTwitterClaimDashboardNotice: () => void
    onOpenPromoLearnMore: () => void
    getResultCardOverrides?: (
        entity: SearchResultEntity,
    ) => SearchResultCardOverrides | undefined
    isResultEntityEditable?: (entity: SearchResultEntity) => boolean
    initialEditContentEntityId?: string
    initialEditRequestKey?: string | number
    forceExpandedContentEntityIds?: string[]
    maxExpandedResultCardHeight?: string
    maxMountedVirtualResultItems?: number
    renderResultsHeader?: () => ReactNode
    renderInitialEmptyState?: () => ReactNode
    renderLoadingState?: () => ReactNode
    scrollContainerRef: RefObject<HTMLDivElement | null>
    scrollHost: SearchComponentInnerViewLogic['scrollHost']
    navigationScrollRequest: SearchResultsNavigationScrollRequest | null
    onRegisterAnnotationEnterEdit?: (
        resultId: string,
        handler: () => void,
    ) => () => void
    onRegisterAnnotationEditing?: (resultId: string) => () => void
}
const getEffectiveSearchResultEntityForHeight = ({
    item,
    contentEntitiesById,
}: {
    item: SearchResultsListItem
    contentEntitiesById: Record<string, ContentEntity>
}): SearchResultEntity | undefined => {
    if (isSearchResultsPromoItem(item)) {
        return undefined
    }
    const selectionContentId = (item as SelectedSearchResultEntity)
        .selectedResultContentId
    const hydratedEntity =
        contentEntitiesById[item.id] ??
        (selectionContentId
            ? contentEntitiesById[selectionContentId]
            : undefined)
    return getEffectiveSearchResultEntity({
        entity: item,
        hydratedEntity: hydratedEntity,
    })
}
const buildGridItemHeightMeasurementKey = ({
    item,
    itemKey,
    effectiveEntity,
}: {
    item: SearchResultsListItem
    itemKey: string
    effectiveEntity: SearchResultEntity | undefined
}): string => {
    if (isSearchResultsPromoItem(item)) {
        return itemKey
    }
    return `${itemKey}:${getSearchResultHeightMeasurementSignature(effectiveEntity ?? item)}`
}
const estimateSearchResultsVirtualItemSize = ({
    virtualListItem,
    resultsViewMode,
    cardWidthPx,
    measuredGridItemHeightsByKey,
    gridItemHeightMeasurementLayoutKey,
    runtimeConfig,
    logger,
    getGridItemHeightMeasurementKey,
    getEffectiveSearchResultEntityForMeasurement,
    getGridCardHeightModelContext,
}: {
    virtualListItem: SearchResultsVirtualItem | undefined
    resultsViewMode: 'list' | 'grid'
    cardWidthPx: number
    measuredGridItemHeightsByKey: Record<string, MeasuredGridItemHeight>
    gridItemHeightMeasurementLayoutKey: string
    runtimeConfig: ExtUIContextType['services']['runtimeConfig']
    logger: ExtUIContextType['services']['logger']
    getGridItemHeightMeasurementKey: (item: SearchResultsListItem) => string
    getEffectiveSearchResultEntityForMeasurement: (
        item: SearchResultsListItem,
    ) => SearchResultEntity | undefined
    getGridCardHeightModelContext: (
        entity: SearchResultEntity,
    ) => GridCardHeightModelContext
}): number => {
    if (virtualListItem?.kind === 'grid-pagination-skeleton') {
        return getSearchResultsGridLoadingSkeletonEstimatedHeightPx(
            virtualListItem.skeletonIndex,
            cardWidthPx,
        )
    }
    const item =
        virtualListItem?.kind === 'result' ? virtualListItem.item : undefined
    if (item != null && isSearchResultsPromoItem(item)) {
        return SEARCH_RESULTS_LIST_ESTIMATED_ITEM_HEIGHT_PX
    }
    if (resultsViewMode === 'grid' && item != null) {
        const effectiveEstimateEntity =
            getEffectiveSearchResultEntityForMeasurement(item) ?? item
        const modelHeight = computeLoadedGridResultCardHeight(
            effectiveEstimateEntity,
            getGridCardHeightModelContext(effectiveEstimateEntity),
        )
        const hasModelHeight =
            modelHeight != null &&
            Number.isFinite(modelHeight.heightPx) &&
            modelHeight.heightPx > 0
        if (hasModelHeight && modelHeight.kind === 'exact') {
            return modelHeight.heightPx
        }
        const measurement =
            measuredGridItemHeightsByKey[getGridItemHeightMeasurementKey(item)]
        if (
            measurement != null &&
            measurement.layoutKey === gridItemHeightMeasurementLayoutKey &&
            Number.isFinite(measurement.height) &&
            measurement.height > 0
        ) {
            return measurement.height
        }
        if (hasModelHeight) {
            return modelHeight.heightPx
        }
    }
    if (virtualListItem?.kind === 'result') {
        const effectiveEstimateEntity =
            getEffectiveSearchResultEntityForMeasurement(
                virtualListItem.item,
            ) ?? virtualListItem.item
        const contentEstimate = getSearchResultContentEstimatedHeightPx({
            item: effectiveEstimateEntity,
            viewMode: resultsViewMode,
            cardWidthPx,
        })
        if (
            contentEstimate != null &&
            Number.isFinite(contentEstimate) &&
            contentEstimate > 0
        ) {
            return contentEstimate
        }
        if (
            resultsViewMode === 'grid' &&
            !isSearchResultsPromoItem(effectiveEstimateEntity) &&
            isEmulator(runtimeConfig) &&
            !warnedMissingSearchResultHeightEstimateContentTypes.has(
                effectiveEstimateEntity.type,
            )
        ) {
            warnedMissingSearchResultHeightEstimateContentTypes.add(
                effectiveEstimateEntity.type,
            )
            logger.warn(
                'Search result uses the generic grid height estimate. Add a pre-paint height estimator before shipping new card layouts.',
                { contentType: effectiveEstimateEntity.type },
            )
        }
    }
    return resultsViewMode === 'grid'
        ? SEARCH_RESULTS_GRID_ESTIMATED_ITEM_HEIGHT_PX
        : SEARCH_RESULTS_LIST_ESTIMATED_ITEM_HEIGHT_PX
}
const SearchResultsPane = ({
    services,
    bgModules,
    globalLogic,
    searchLogic,
    events,
    savingContentEntityIds,
    currentUserId,
    deviceInfo,
    searchResultDateFormat,
    hasShadowRoot,
    shadowRoot,
    searchResultReferencesByContentEntityId,
    selectionController,
    allResults,
    resultsViewMode,
    gridLayout,
    actualNumColumns,
    selectedIndex,
    hasFocusedResult,
    snippets,
    sharedAssetUserId,
    isOverlaySelect,
    isSharedSearchMode,
    resultPreviewMode,
    selectedReferenceMode,
    isReferenceModeLoading,
    selectOnlyResultInteractions,
    displayContext,
    resultCardEditorContext,
    resultsListGapPx,
    fullWidthSingleColumnCards,
    disableResultCardActions,
    maxMountedVirtualResultItems,
    dashboardCardViewType,
    overrideChatThreadClick,
    currentContentEntityId,
    suppressedAnnotationReferenceEntityIds,
    isMobilePhoneDashboard,
    isPhoneDashboardPreview,
    isMobileOverlaySelect,
    isUnifiedSurface,
    useExternalInnerColumn,
    contentEntitySetUpdateMode,
    loadState,
    loadMoreState,
    errorMessage,
    searchQualityWarning,
    searchPaginationWarning,
    onSetUpAiSearch,
    query,
    filteredResultsCount,
    canLoadMore,
    isSelectionViewActive,
    hideEndOfResultsFooter,
    twitterClaimDashboardNotice,
    previewTwitterProfile,
    isClaimingTwitterAccount,
    loadMoreSentinelRef,
    resultCardActions,
    addContentEntitiesToCache,
    openVideoMiniPlayer,
    emitEvent,
    onRequestModeChange,
    onClaimTwitterAccount,
    onDeleteEntity,
    onSelectEntity,
    getResultLinkUrl,
    onFocusResultIndex,
    onClearFocusedResultSelection,
    onVisibleResultIdsChange,
    onGridNavigationItemsChange,
    onReferenceModeChange,
    onDismissTwitterClaimDashboardNotice,
    onOpenPromoLearnMore,
    getResultCardOverrides,
    isResultEntityEditable,
    initialEditContentEntityId,
    initialEditRequestKey,
    forceExpandedContentEntityIds,
    maxExpandedResultCardHeight,
    renderResultsHeader,
    renderInitialEmptyState,
    renderLoadingState,
    scrollContainerRef,
    scrollHost,
    navigationScrollRequest,
    onRegisterAnnotationEnterEdit,
    onRegisterAnnotationEditing,
}: SearchResultsPaneProps) => {
    const hasSelectedContent = useSearchSelectionValue(
        selectionController,
        (selection) => selection.selectedContentIds.length > 0,
    )
    const shouldHideAnnotationsFromDashboardList =
        displayContext === 'dashboard' && resultsViewMode === 'list'
    const visibleListResults = shouldHideAnnotationsFromDashboardList
        ? allResults
              .map((item, originalIndex) => ({
                  item,
                  originalIndex,
              }))
              .filter(
                  ({ item }) =>
                      isSearchResultsPromoItem(item) ||
                      item.type !== 'annotation',
              )
        : allResults.map((item, originalIndex) => ({
              item,
              originalIndex,
          }))
    const navigableVisibleResultIds = (
        resultsViewMode === 'list'
            ? visibleListResults.map(({ item }) => item)
            : allResults
    ).flatMap((item) => (isSearchResultsPromoItem(item) ? [] : [item.id]))
    const hasStaticDocumentResults = (
        resultsViewMode === 'list'
            ? visibleListResults.map(({ item }) => item)
            : allResults
    ).some(
        (item) =>
            !isSearchResultsPromoItem(item) &&
            (item.type === 'annotation' || item.type === 'selector'),
    )
    const logicInputs6: ConstructorParameters<
        typeof SearchResultsPaneViewLogic
    >[0]['initialInputs'] = {
        loadSearchResultCardsModule,
        initialSearchResultCardsModule: getLoadedSearchResultCardsModule(),
        navigableVisibleResultIds,
        onVisibleResultIdsChange,
        shouldUseHoverInteractions: deviceInfo.shouldUseHoverInteractions,
        onFocusResultIndex,
        hasStaticDocumentResults,
        isResultSetLoading: loadState === 'running',
    }
    const { logic: paneLogic, state: paneState } = useLogic({
        LogicClass: SearchResultsPaneViewLogic,
        deps: { bgModules },
        inputs: logicInputs6,
    })
    const resolvePaneStateUpdate = <T,>(
        current: T,
        update: T | ((current: T) => T),
    ): T =>
        typeof update === 'function'
            ? (update as (value: T) => T)(current)
            : update
    const searchResultCardsModule = paneState.searchResultCardsModule
    const isSearchResultCardsModuleReady = searchResultCardsModule != null
    const UniversalResultCardComponent =
        searchResultCardsModule?.UniversalResultCard
    const TwitterProfileClaimCardComponent =
        searchResultCardsModule?.TwitterProfileClaimCard
    const getResultsListItemKey = (item: SearchResultsListItem): string =>
        isSearchResultsPromoItem(item)
            ? item.renderKey
            : (item.renderKey ?? item.id)
    const navigationIndexByResultId = new Map(
        navigableVisibleResultIds.map((id, index) => [id, index]),
    )
    const isSingleColumnGrid =
        resultsViewMode === 'grid' &&
        actualNumColumns === SEARCH_RESULTS_GRID_MIN_COLUMNS
    const needsObservedCardWidth =
        resultsViewMode === 'list' || isSingleColumnGrid
    const firstResultCard =
        resultsViewMode === 'list'
            ? visibleListResults.find(
                  ({ item }) => !isSearchResultsPromoItem(item),
              )?.item
            : allResults.find((item) => !isSearchResultsPromoItem(item))
    const firstResultCardId =
        firstResultCard != null && !isSearchResultsPromoItem(firstResultCard)
            ? firstResultCard.id
            : undefined
    const observedResultCardElement = paneState.observedResultCardElement
    const setObservedResultCardElement = paneLogic.setObservedResultCardElement
    const resultCardWidthMeasurementKey =
        paneState.resultCardWidthMeasurementKey
    const setResultCardWidthMeasurementKey = (
        update: number | ((current: number) => number),
    ): void =>
        paneLogic.setResultCardWidthMeasurementKey(
            resolvePaneStateUpdate(
                paneLogic.state.resultCardWidthMeasurementKey,
                update,
            ),
        )
    const {
        logic: cacheResources,
        state: {
            snapshot: { contentEntitiesById, referencesByContentEntityId },
        },
    } = useLogic({
        LogicClass: SearchResultCacheResourcesLogic,
        deps: {
            globalLogic,
            searchLogic,
            getResultCacheRelevance: getSearchResultCacheRelevance,
        },
        inputs: {
            allResults,
            searchResultReferencesByContentEntityId,
            currentContentEntityId,
            suppressedAnnotationReferenceEntityIds,
        },
    })
    // Effect: resize observer that keeps the result card width bucket in step with the observed card element.
    useEffect(() => {
        const element = observedResultCardElement
        if (!needsObservedCardWidth || element == null) {
            return
        }
        return observeResize(element, ([entry]) => {
            if (entry == null) return
            const measuredWidth =
                entry.borderBoxSize[0]?.inlineSize ?? entry.contentRect.width
            if (!Number.isFinite(measuredWidth) || measuredWidth <= 0) {
                return
            }
            const nextWidthMeasurementKey =
                Math.round(measuredWidth * 100) / 100
            if (
                paneLogic.state.resultCardWidthMeasurementKey !==
                nextWidthMeasurementKey
            ) {
                paneLogic.setResultCardWidthMeasurementKey(
                    nextWidthMeasurementKey,
                )
            }
        })
    }, [needsObservedCardWidth, observedResultCardElement, paneLogic])
    // A Logic method, so the cards receive the same handler on each render.
    const handleResultCardFocus = paneLogic.handleResultCardFocus
    // Effect: document and shadow root "mousedown" and "keydown" listeners that clear the focused result.
    useEffect(() => {
        const handleDocumentMouseDown = (event: MouseEvent) => {
            const target = event.target
            if (
                target instanceof Element &&
                target.closest(
                    [
                        '.result-card-frame',
                        '[data-result-card-interactive="true"]',
                        '[data-result-card-action-menu="true"]',
                        'button',
                        'a',
                        '[role="button"]',
                    ].join(','),
                ) != null
            ) {
                return
            }
            onClearFocusedResultSelection()
        }
        const handleDocumentKeyDown = (event: KeyboardEvent) => {
            if (
                event.metaKey ||
                event.ctrlKey ||
                event.altKey ||
                event.key.length !== 1 ||
                !isEditableKeyboardTarget(event.target)
            ) {
                return
            }
            onClearFocusedResultSelection()
        }
        const eventTargets = new Set<EventTarget>([
            document,
            ...(shadowRoot != null ? [shadowRoot] : []),
        ])
        eventTargets.forEach((eventTarget) => {
            eventTarget.addEventListener(
                'mousedown',
                handleDocumentMouseDown as EventListener,
                true,
            )
            eventTarget.addEventListener(
                'keydown',
                handleDocumentKeyDown as EventListener,
                true,
            )
        })
        return () => {
            eventTargets.forEach((eventTarget) => {
                eventTarget.removeEventListener(
                    'mousedown',
                    handleDocumentMouseDown as EventListener,
                    true,
                )
                eventTarget.removeEventListener(
                    'keydown',
                    handleDocumentKeyDown as EventListener,
                    true,
                )
            })
        }
    }, [onClearFocusedResultSelection, shadowRoot])
    const resultVirtualListItems: SearchResultsVirtualResultItem[] =
        resultsViewMode === 'grid' || maxMountedVirtualResultItems != null
            ? allResults.map((item, originalIndex) => ({
                  kind: 'result',
                  item,
                  originalIndex,
              }))
            : []
    const getEffectiveSearchResultEntityForMeasurement = (
        item: SearchResultsListItem,
    ) =>
        getEffectiveSearchResultEntityForHeight({
            item,
            contentEntitiesById,
        })
    const getGridItemHeightMeasurementKey = (
        item: SearchResultsListItem,
    ): string =>
        buildGridItemHeightMeasurementKey({
            item,
            itemKey: getResultsListItemKey(item),
            effectiveEntity: getEffectiveSearchResultEntityForMeasurement(item),
        })
    const gridItemHeightMeasurementLayoutKey = [
        isSearchResultCardsModuleReady,
        resultsViewMode,
        actualNumColumns,
        gridLayout.layoutSignature,
        // A multi-column grid knows its card width before render, so the key
        // changes once with the layout and not again a frame later, when the
        // first card's observer reports the same width.
        resultsViewMode === 'grid' && !isSingleColumnGrid
            ? gridLayout.cardWidthPx
            : resultCardWidthMeasurementKey,
    ].join(':')
    const virtualListGapPx =
        resultsViewMode === 'grid'
            ? gridLayout.gapPx
            : (resultsListGapPx ?? SEARCH_RESULTS_LIST_GAP_PX)
    const selectedResultId =
        selectedIndex == null
            ? undefined
            : navigableVisibleResultIds[selectedIndex]
    const selectedDirectItem =
        selectedResultId == null
            ? undefined
            : visibleListResults.find(
                  ({ item }) =>
                      !isSearchResultsPromoItem(item) &&
                      item.id === selectedResultId,
              )?.item
    const tagsState = useLogicState(globalLogic.plugins.tags)
    const tagEntitiesById: NonNullable<
        GridCardHeightModelContext['tagEntitiesById']
    > = {}
    let hasModelledTags = false
    if (resultsViewMode === 'grid') {
        for (const { item } of resultVirtualListItems) {
            if (isSearchResultsPromoItem(item) || item.hasStreamedBrowseDetails)
                continue
            const entity =
                getEffectiveSearchResultEntityForMeasurement(item) ?? item
            for (const tagId of entity.tag_ids ?? []) {
                hasModelledTags = true
                const tag = tagsState.tagEntities[tagId]
                if (tag != null) tagEntitiesById[tagId] = tag
            }
        }
    }
    const isLoadingTags =
        hasModelledTags &&
        (tagsState.loadState === 'pristine' ||
            tagsState.loadState === 'running')
    const effectiveGridCardWidthPx =
        resultsViewMode === 'grid' &&
        isSingleColumnGrid &&
        resultCardWidthMeasurementKey > 0
            ? resultCardWidthMeasurementKey
            : gridLayout.cardWidthPx
    const getGridCardHeightModelContext = (
        entity: SearchResultEntity,
    ): GridCardHeightModelContext => {
        const cardOverrides = getResultCardOverrides?.(entity)
        return {
            cardWidthPx: effectiveGridCardWidthPx,
            query,
            previewMode: query.trim() ? resultPreviewMode : 'chunks',
            snippets: snippets[entity.id],
            contentEntitiesById,
            referencesByContentEntityId,
            tagEntitiesById,
            isLoadingTags,
            currentUserId,
            userId: sharedAssetUserId,
            hasCardOverrides:
                cardOverrides?.contentHeader != null ||
                cardOverrides?.footerHeader != null ||
                cardOverrides?.footerActions != null,
            isForceExpanded:
                forceExpandedContentEntityIds?.includes(entity.id) === true,
            isSavingEntity: savingContentEntityIds?.[entity.id] === true,
        }
    }
    const hasExactGridItemHeight = (item: SearchResultsListItem): boolean =>
        hasExactGridResultItemHeight(
            item,
            isSearchResultsPromoItem,
            getEffectiveSearchResultEntityForMeasurement,
            getGridCardHeightModelContext,
        )
    const warmUpcomingGridHeights = (): void =>
        warmUpcomingGridResultHeights(
            resultsViewMode,
            resultVirtualListItems,
            isSearchResultsPromoItem,
            getEffectiveSearchResultEntityForMeasurement,
            getGridCardHeightModelContext,
        )
    const shouldWaitForInitialVirtualResultMeasurements =
        resultCardEditorContext === 'notes' &&
        resultsViewMode === 'grid' &&
        maxMountedVirtualResultItems != null &&
        contentEntitySetUpdateMode !== 'patch'
    const virtualLayout = useSearchResultsVirtualLayout({
        paneLogic,
        errorHandling: bgModules.errorHandling,
        resultVirtualListItems,
        resultsViewMode,
        lanes: resultsViewMode === 'grid' ? actualNumColumns : 1,
        gapPx: virtualListGapPx,
        cardWidthPx: gridLayout.cardWidthPx,
        layoutKey: gridItemHeightMeasurementLayoutKey,
        measurementVersion: paneState.gridPaginationMeasurementVersion,
        maxMountedVirtualResultItems,
        scrollContainerElement: useDomHost(
            scrollHost,
            resultVirtualListItems.length > 0,
        ),
        loadState,
        loadMoreState,
        shouldWaitForInitialVirtualResultMeasurements,
        pendingBatch:
            paneState.gridPaginationPendingResultBatch as SearchResultsGridPaginationBatch | null,
        gridPaginationSkeletonCount:
            SEARCH_RESULT_LOADING_GRID_CARD_SPECS.length,
        navigationIndexByResultId,
        navigationScrollRequest,
        selectedIndex,
        selectedResultId,
        selectedDirectItemKey:
            selectedDirectItem == null
                ? undefined
                : getResultsListItemKey(selectedDirectItem),
        getResultsListItemKey,
        getGridItemHeightMeasurementKey,
        hasExactGridItemHeight,
        warmUpcomingGridHeights,
        estimateItemSize: (virtualListItem, measured) =>
            estimateSearchResultsVirtualItemSize({
                virtualListItem,
                resultsViewMode,
                cardWidthPx: effectiveGridCardWidthPx,
                measuredGridItemHeightsByKey: measured.heightsByKey,
                gridItemHeightMeasurementLayoutKey,
                runtimeConfig: services.runtimeConfig,
                logger: services.logger,
                getGridItemHeightMeasurementKey,
                getEffectiveSearchResultEntityForMeasurement,
                getGridCardHeightModelContext,
            }),
        onGridNavigationItemsChange,
    })
    const {
        virtualListItems,
        mountedVirtualItems,
        hasVirtualItems,
        activeGridPaginationResultBatch,
        gridPaginationPreloadItems,
        shouldHoldGridPaginationResultBatch,
        shouldHoldResultsForMeasuredVirtualItems,
    } = virtualLayout
    const cardShared: SearchResultCardShared | null =
        UniversalResultCardComponent == null
            ? null
            : {
                  UniversalResultCardComponent,
                  services,
                  bgModules,
                  events,
                  globalLogic,
                  currentUserId,
                  deviceInfo,
                  searchResultDateFormat,
                  hasShadowRoot,
                  shadowRoot,
                  addContentEntitiesToCache,
                  openVideoMiniPlayer,
                  emitEvent,
                  onRequestModeChange,
                  selectionController,
                  userId: sharedAssetUserId,
                  hasFocusedResult,
                  query,
                  viewMode: resultsViewMode,
                  actions: resultCardActions,
                  disableResultCardActions,
                  selectOnlyInteractions: selectOnlyResultInteractions,
                  isSharedSearchMode,
                  isOverlaySelect,
                  displayContext,
                  resultCardEditorContext,
                  dashboardViewType: dashboardCardViewType,
                  overrideChatThreadClick,
                  currentContentEntityId,
                  suppressedAnnotationReferenceEntityIds,
                  previewMode: query.trim() ? resultPreviewMode : 'chunks',
                  selectedReferenceMode,
                  isReferenceModeLoading,
                  onDeleteEntity,
                  onSelectEntity,
                  getResultLinkUrl,
                  onFocusResultIndex: handleResultCardFocus,
                  onReferenceModeChange,
                  getResultCardOverrides,
                  isResultEntityEditable,
                  initialEditContentEntityId,
                  initialEditRequestKey,
                  forceExpandedContentEntityIds,
                  maxExpandedResultCardHeight,
                  // A multi-column grid knows its card width before render;
                  // other layouts use the width of the first mounted card.
                  widthMeasurementKey:
                      resultsViewMode === 'grid' && !isSingleColumnGrid
                          ? gridLayout.cardWidthPx
                          : resultCardWidthMeasurementKey,
                  onResultCardHeightMayChange:
                      virtualLayout.handleResultCardHeightMayChange,
                  shouldWaitForAnnotationContent:
                      contentEntitySetUpdateMode !== 'patch',
                  getRevealedAnnotationReadinessKey:
                      paneLogic.getRevealedAnnotationReadinessKey,
                  rememberRevealedAnnotationReadinessKey:
                      paneLogic.rememberRevealedAnnotationReadinessKey,
                  onRegisterAnnotationEnterEdit,
                  onRegisterAnnotationEditing,
                  snippets,
                  detailsStore: searchLogic,
                  contentEntitiesById,
                  referencesByContentEntityId,
                  searchResultReferencesByContentEntityId,
                  resolveScopedCache: cacheResources.resolveStableScopedCache,
              }
    const renderResultsListItem = (
        item: SearchResultsListItem,
        heightMeasurementKey?: string,
    ) => {
        if (isSearchResultsPromoItem(item)) {
            if (item.listItemType === 'claim-twitter-account') {
                return previewTwitterProfile &&
                    TwitterProfileClaimCardComponent != null ? (
                    <TwitterProfileClaimCardComponent
                        entity={previewTwitterProfile}
                        onClaim={onClaimTwitterAccount}
                        isClaiming={isClaimingTwitterAccount}
                        bgModules={bgModules}
                        runtimeConfig={services.runtimeConfig}
                    />
                ) : null
            }
            return (
                <TwitterInstallPromoCard
                    title="Capture, search and summarize content on the fly"
                    description={TWITTER_INSTALL_PROMO_DESCRIPTION}
                    onOpenLearnMore={onOpenPromoLearnMore}
                />
            )
        }
        const navigationIndex = navigationIndexByResultId.get(item.id)
        if (navigationIndex == null || cardShared == null) {
            return null
        }
        return (
            <SearchResultCardSlot
                shared={cardShared}
                entity={item}
                navigationIndex={navigationIndex}
                isSelected={selectedIndex === navigationIndex}
                heightMeasurementKey={heightMeasurementKey}
                onFrameElementChange={
                    item.id === firstResultCardId && needsObservedCardWidth
                        ? setObservedResultCardElement
                        : undefined
                }
            />
        )
    }
    const shouldRenderResultsList =
        loadState === 'success' ||
        (loadState !== 'running' &&
            allResults.some(
                (item) =>
                    !isSearchResultsPromoItem(item) &&
                    item.isFake === true &&
                    (item.fakeType === 'pending-search-entry' ||
                        item.fakeType === 'pending-image-upload' ||
                        item.fakeType === 'pending-pdf-import'),
            ))
    const hasSearchResultSetResults =
        visibleListResults.length > 0 ||
        (!shouldHideAnnotationsFromDashboardList && filteredResultsCount > 0)
    const shouldHoldResultsForResultCardModule =
        shouldRenderResultsList &&
        hasSearchResultSetResults &&
        (!isSearchResultCardsModuleReady ||
            paneState.shouldHoldResultsForStaticDocumentContent)
    const shouldUseVirtualResultsList =
        resultsViewMode === 'grid' || maxMountedVirtualResultItems != null
    const shouldHoldResultsForVirtualItems =
        shouldUseVirtualResultsList &&
        loadState === 'success' &&
        hasSearchResultSetResults &&
        virtualListItems.length > 0 &&
        (!hasVirtualItems || shouldHoldResultsForMeasuredVirtualItems)
    const shouldShowResultCardsLoadError =
        shouldHoldResultsForResultCardModule &&
        loadState === 'success' &&
        paneState.loadResultCardsState === 'error'
    const isHoldingResults =
        !shouldShowResultCardsLoadError &&
        (shouldHoldResultsForResultCardModule ||
            shouldHoldResultsForVirtualItems)
    // Effect: report the committed result list and its paint to search telemetry.
    useEffect(() => {
        searchLogic.reportCommittedSearchResults({
            results: allResults,
            loadState,
            loadMoreState,
            isHoldingResults,
        })
    }, [searchLogic, allResults, loadState, loadMoreState, isHoldingResults])
    const getVirtualGridItemStyle = (
        lane: number,
        start: number,
    ): CSSProperties =>
        getSearchResultsVirtualGridItemStyle({
            lane,
            start,
            isSingleColumnGrid,
            fullWidthSingleColumnCards,
            cardWidthPx: gridLayout.cardWidthPx,
            gapPx: gridLayout.gapPx,
            numColumns: actualNumColumns,
        })
    const renderGridPaginationSkeletonItem = (skeletonIndex: number) => {
        const card =
            SEARCH_RESULT_LOADING_GRID_CARD_SPECS[
                skeletonIndex % SEARCH_RESULT_LOADING_GRID_CARD_SPECS.length
            ] ?? SEARCH_RESULT_LOADING_GRID_CARD_SPECS[0]
        if (card == null) {
            return null
        }
        return (
            <div
                className={cn(
                    'w-full',
                    'h-(--memex-grid-pagination-skeleton-height)',
                    'min-h-(--memex-grid-pagination-skeleton-height)',
                    'pointer-events-none',
                    undefined,
                )}
                style={
                    {
                        '--memex-grid-pagination-skeleton-height': `${getSearchResultsGridLoadingSkeletonEstimatedHeightPx(skeletonIndex, gridLayout.cardWidthPx)}px`,
                    } as CSSProperties
                }
            >
                <LoadingRowSkeleton
                    cardFrame={SearchResultsLoadingSkeletonGridCardFrame}
                    mediaSlotFrame={SearchResultsLoadingSkeletonMediaSlotFrame}
                    viewMode="grid"
                    skeletonVariant={card.skeletonVariant}
                    hasMedia={card.hasMedia}
                    titleWidth={card.headerWidth}
                    lineCount={card.lineCount}
                    lineWidths={card.lineWidths}
                    widthPx={gridLayout.cardWidthPx}
                    heightPx={getSearchResultsGridLoadingSkeletonEstimatedHeightPx(
                        skeletonIndex,
                        gridLayout.cardWidthPx,
                    )}
                    testId="search-results-grid-pagination-pending-card"
                />
            </div>
        )
    }
    const renderGridPaginationPendingContentPreload = () => {
        if (
            !shouldHoldGridPaginationResultBatch ||
            activeGridPaginationResultBatch == null ||
            gridPaginationPreloadItems.length === 0
        ) {
            return null
        }
        return (
            <div
                aria-hidden={'true'}
                data-testid={'search-results-grid-pagination-content-preload'}
                className={cn(
                    'absolute',
                    '-translate-x-full',
                    'top-0',
                    'w-(--memex-grid-pagination-preload-width)',
                    'h-0',
                    'overflow-hidden',
                    'invisible',
                    'pointer-events-none',
                    undefined,
                )}
                style={
                    {
                        '--memex-grid-pagination-preload-width': `${effectiveGridCardWidthPx}px`,
                    } as CSSProperties
                }
            >
                {gridPaginationPreloadItems.map(({ item }) => (
                    <GridPaginationPreloadItem
                        key={getResultsListItemKey(item)}
                        itemKey={getGridItemHeightMeasurementKey(item)}
                        onMeasured={
                            virtualLayout.handleGridPaginationPreloadItemMeasured
                        }
                    >
                        {renderResultsListItem(item)}
                    </GridPaginationPreloadItem>
                ))}
            </div>
        )
    }
    const renderDirectResultsList = () => (
        <div
            aria-hidden={shouldHoldResultsForVirtualItems ? true : undefined}
            className={cn(
                'flex',
                'flex-col',
                isUnifiedSurface ? 'items-stretch' : 'items-center',
                'gap-2.5',
                'w-full',
                'box-border',
                'px-2',
                isMobilePhoneDashboard && cn('px-2'),
                isPhoneDashboardPreview &&
                    cn(
                        'w-full',
                        'max-w-full',
                        'items-stretch',
                        'justify-stretch',
                        'p-0',
                    ),
                'max-sm:px-2',
                !useExternalInnerColumn &&
                    !(displayContext === 'dashboard') &&
                    cn('*:w-full', '*:max-w-xl'),
                displayContext === 'dashboard' &&
                    cn('items-stretch', '*:w-full', '*:max-w-full'),
                !useExternalInnerColumn &&
                    isMobileOverlaySelect &&
                    cn('items-stretch', 'px-2.5', '*:max-w-full'),
                useExternalInnerColumn &&
                    cn('items-stretch', '*:w-full', '*:max-w-full'),
                undefined,
            )}
        >
            {visibleListResults.map(({ item }) => {
                const itemKey = getResultsListItemKey(item)
                return (
                    <div
                        key={itemKey}
                        ref={(element) =>
                            virtualLayout.setDirectResultItemElement(
                                itemKey,
                                element,
                            )
                        }
                        className={cn('w-full', 'min-w-0', undefined)}
                    >
                        <div
                            className={cn(
                                'w-full',
                                'min-w-0',
                                '*:w-full',
                                undefined,
                            )}
                        >
                            {renderResultsListItem(item)}
                        </div>
                    </div>
                )
            })}
        </div>
    )
    const renderVirtualResultsList = () => (
        <div
            data-single-column-grid={isSingleColumnGrid ? 'true' : undefined}
            aria-hidden={shouldHoldResultsForVirtualItems ? true : undefined}
            className={cn(
                'relative',
                'w-full',
                'min-h-px',
                'box-border',
                shouldHoldResultsForVirtualItems &&
                    cn('invisible', 'pointer-events-none'),
                resultsViewMode === 'list' && cn('px-2'),
                isMobilePhoneDashboard &&
                    resultsViewMode === 'list' &&
                    cn('px-2'),
                isPhoneDashboardPreview && cn('w-full', 'max-w-full', 'p-0'),
                resultsViewMode === 'grid'
                    ? 'max-sm:p-2'
                    : 'max-sm:px-2 max-sm:py-0',
                resultsViewMode === 'grid' && cn('w-full', 'max-w-full'),
                resultsViewMode === 'grid' && isSingleColumnGrid && cn('px-2'),
                fullWidthSingleColumnCards && cn('p-0'),
                undefined,
            )}
            style={
                {
                    height: virtualLayout.virtualResultsListHeight,
                } as CSSProperties
            }
        >
            {mountedVirtualItems.map((virtualItem) => {
                const virtualListItem = virtualListItems[virtualItem.index]
                if (virtualListItem == null) {
                    return null
                }
                const itemStyle = getVirtualGridItemStyle(
                    virtualItem.lane,
                    virtualItem.start,
                )
                const virtualItemMaxWidthClass =
                    !useExternalInnerColumn && !(displayContext === 'dashboard')
                        ? '*:max-w-xl'
                        : '*:max-w-full'
                if (virtualListItem.kind === 'grid-pagination-skeleton') {
                    return (
                        <div
                            key={virtualItem.key}
                            data-index={virtualItem.index}
                            data-testid={'search-results-grid-column'}
                            data-column-index={virtualItem.lane}
                            data-grid-pagination-item={'skeleton'}
                            data-grid-pagination-skeleton-index={
                                virtualListItem.skeletonIndex
                            }
                            className={cn(
                                'absolute',
                                'top-0',
                                'box-border',
                                '',
                                resultsViewMode === 'list' &&
                                    cn(
                                        'left-2',
                                        'right-2',
                                        '*:w-full',
                                        virtualItemMaxWidthClass,
                                        '*:mx-auto',
                                    ),
                                resultsViewMode === 'list' &&
                                    displayContext === 'dashboard' &&
                                    cn('*:w-full', '*:max-w-full'),
                                !useExternalInnerColumn &&
                                    isMobileOverlaySelect &&
                                    resultsViewMode === 'list' &&
                                    cn('px-2.5', '*:max-w-full'),
                                resultsViewMode === 'grid' &&
                                    cn('*:w-full', '*:max-w-full'),
                                undefined,
                            )}
                            style={itemStyle}
                        >
                            {renderGridPaginationSkeletonItem(
                                virtualListItem.skeletonIndex,
                            )}
                        </div>
                    )
                }
                const itemKey = getResultsListItemKey(virtualListItem.item)
                const shouldMeasure =
                    resultsViewMode !== 'grid' ||
                    !hasExactGridItemHeight(virtualListItem.item)
                return (
                    <div
                        key={virtualItem.key}
                        ref={virtualLayout.getVirtualResultItemElementRef(
                            itemKey,
                            shouldMeasure,
                        )}
                        data-measure-result-height={
                            shouldMeasure ? '' : undefined
                        }
                        data-index={virtualItem.index}
                        data-testid={'search-results-grid-column'}
                        data-column-index={virtualItem.lane}
                        data-grid-pagination-item={'result'}
                        className={cn(
                            'absolute',
                            'top-0',
                            'box-border',
                            '',
                            resultsViewMode === 'list' &&
                                cn(
                                    'left-2',
                                    'right-2',
                                    '*:w-full',
                                    virtualItemMaxWidthClass,
                                    '*:mx-auto',
                                ),
                            resultsViewMode === 'list' &&
                                displayContext === 'dashboard' &&
                                cn('*:w-full', '*:max-w-full'),
                            !useExternalInnerColumn &&
                                isMobileOverlaySelect &&
                                resultsViewMode === 'list' &&
                                cn('px-2.5', '*:max-w-full'),
                            resultsViewMode === 'grid' &&
                                cn('*:w-full', '*:max-w-full'),
                            undefined,
                        )}
                        style={itemStyle}
                    >
                        <div
                            className={cn(
                                'w-full',
                                'min-w-0',
                                '*:w-full',
                                undefined,
                            )}
                        >
                            {renderResultsListItem(
                                virtualListItem.item,
                                itemKey,
                            )}
                        </div>
                    </div>
                )
            })}
        </div>
    )
    const renderResultsList = () =>
        shouldUseVirtualResultsList
            ? renderVirtualResultsList()
            : renderDirectResultsList()
    const shouldRenderEndOfResultsFooter =
        hasSearchResultSetResults &&
        filteredResultsCount > 0 &&
        !canLoadMore &&
        loadState === 'success' &&
        !isSelectionViewActive
    const renderResultsLoadingSkeleton = () =>
        renderLoadingState?.() ?? (
            <SearchResultsLoadingSkeleton
                isDashboardList={displayContext === 'dashboard'}
                isSingleColumnGrid={isSingleColumnGrid}
                gridLayout={gridLayout}
                actualNumColumns={actualNumColumns}
                resultsViewMode={resultsViewMode}
                testId="search-results-loading-skeleton"
            />
        )
    const renderLoadedResultsContent = () => (
        <>
            {renderResultsList()}
            {renderGridPaginationPendingContentPreload()}
        </>
    )
    return (
        <>
            {renderResultsHeader?.()}
            {!shouldShowResultCardsLoadError &&
                (loadState === 'running' ||
                    shouldHoldResultsForResultCardModule ||
                    shouldHoldResultsForVirtualItems) &&
                renderResultsLoadingSkeleton()}
            {loadState === 'error' || shouldShowResultCardsLoadError ? (
                <div
                    className={cn(
                        'w-full',
                        'max-w-2xl',
                        'mx-auto mt-8',
                        'px-6',
                        undefined,
                    )}
                >
                    <InlineErrorBox>
                        {shouldShowResultCardsLoadError
                            ? 'The results could not be shown. Reload the page to try again.'
                            : (errorMessage ?? 'Search failed')}
                    </InlineErrorBox>
                </div>
            ) : loadState === 'success' ? (
                shouldHoldResultsForResultCardModule ? null : (
                    <>
                        {errorMessage && (
                            <InlineErrorBox>{errorMessage}</InlineErrorBox>
                        )}
                        {displayContext === 'dashboard' && (
                            <SearchResultsWarnings
                                searchQualityWarning={searchQualityWarning}
                                searchPaginationWarning={
                                    searchPaginationWarning
                                }
                                onSetUpAiSearch={onSetUpAiSearch}
                            />
                        )}
                        {twitterClaimDashboardNotice != null && (
                            <div
                                className={cn(
                                    'w-full',
                                    'flex',
                                    'justify-center',
                                    'pb-6',
                                    isMobilePhoneDashboard && cn('px-2 pb-4'),
                                    undefined,
                                )}
                            >
                                <TwitterInstallPromoCard
                                    title={getTwitterClaimDashboardNoticeTitle(
                                        twitterClaimDashboardNotice,
                                    )}
                                    description={
                                        TWITTER_INSTALL_PROMO_DESCRIPTION
                                    }
                                    onDismiss={
                                        onDismissTwitterClaimDashboardNotice
                                    }
                                    onOpenLearnMore={onOpenPromoLearnMore}
                                />
                            </div>
                        )}
                        {!hasSearchResultSetResults
                            ? (renderInitialEmptyState?.() ?? (
                                  <EmptyState>
                                      <EmptyHeader>
                                          <EmptyMedia variant="icon">
                                              <SearchIcon className="shrink-0" />
                                          </EmptyMedia>
                                          <EmptyStateTitle>
                                              No results found
                                          </EmptyStateTitle>
                                          <EmptyStateDescription>
                                              {query.trim() ||
                                              hasSelectedContent
                                                  ? 'Try adjusting your search terms'
                                                  : "You haven't saved anything yet"}
                                          </EmptyStateDescription>
                                      </EmptyHeader>
                                  </EmptyState>
                              ))
                            : renderLoadedResultsContent()}
                    </>
                )
            ) : shouldRenderResultsList &&
              !shouldHoldResultsForResultCardModule ? (
                renderLoadedResultsContent()
            ) : null}
            <div
                ref={loadMoreSentinelRef}
                data-testid={'search-results-load-more-sentinel'}
                className={cn('w-full', 'h-0.25', undefined)}
            />
            {loadMoreState === 'running' &&
                loadState !== 'running' &&
                visibleListResults.length > 0 &&
                resultsViewMode !== 'grid' && (
                    <SearchResultsLoadingSkeleton
                        isPagination
                        isDashboardList={displayContext === 'dashboard'}
                        isSingleColumnGrid={isSingleColumnGrid}
                        gridLayout={gridLayout}
                        actualNumColumns={actualNumColumns}
                        resultsViewMode={resultsViewMode}
                        testId="search-results-pagination-loading-skeleton"
                    />
                )}
            {shouldRenderEndOfResultsFooter && (
                <div
                    className={cn(
                        'flex',
                        'justify-center',
                        'items-start',
                        'box-border',
                        'p-4',
                        'w-full',
                    )}
                >
                    {!hideEndOfResultsFooter && (
                        <div
                            className={cn(
                                'flex',
                                'items-center',
                                'justify-center',
                                'gap-2',
                                undefined,
                            )}
                        >
                            <SearchIcon size="32px" className="shrink-0" />
                            End of results
                        </div>
                    )}
                </div>
            )}
        </>
    )
}
export interface SearchComponentProps extends Omit<
    SearchLogicDependencies,
    keyof ExtUIContextType
> {
    mobileSearchPlaceholder?: string
    hideEndOfResultsFooter?: boolean
    dashboardOrientation?: DashboardOrientation
    dashboardViewType?: DashboardViewType
    onSearchResultsScrollTopChange?: (scrollTop: number) => void
    onSearchResultsScrolledChange?: (isScrolled: boolean) => void
    filterPosition?: 'left' | 'right'
    showAIChatToggle?: boolean
    isAIChatOpen?: boolean
    isMobileDashboardPreview?: boolean
    /** The dashboard's search toolbar is docked at the bottom, so its popovers open upward and the results clear it. */
    isDashboardToolbarAtBottom?: boolean
    onAIChatToggle?: () => void
    isUnifiedSurface?: boolean
    isSurfaceActive?: boolean
    autoFocusSearchInput?: boolean
    useExternalInnerColumn?: boolean
    persistDashboardViewMode?: boolean
    persistDashboardResultViewMode?: boolean
    persistDashboardSearchQuery?: boolean
    onRequestModeChange?: (request: SearchModeChangeRequest) => void
    onOpenViewsEditor?: (request: ViewsRouteOpenRequest) => void
    onOpenAsk?: (query: string) => void
    onAddViewToAIChat?: (view: ViewListItem) => void
    externalViewFilterSeed?: {
        id: number
        view: ViewEntity
    } | null
    externalLibrarySourceSeed?: {
        id: number
    } | null
    externalSearchResetSeed?: {
        id: number
    } | null
    initialSelectedDashboardViewId?: string
    defaultSearchContentScope?: 'page'
    pageScopeContentEntityId?: string
    isDirectViewRoute?: boolean
    initialDashboardSearchState?: DashboardSearchStateCache
    initialDashboardFilterSidebarState?: DashboardFilterSidebarStateCache
    focusSearchInputRequestKey?: string | number
    externalUnifiedComposerHost?: HTMLElement | null
    renderUnifiedSurface?: RenderUnifiedSurface
    externalFilterSidebarHost?: HTMLElement | null
    /** The mobile top bar slot that holds the failed saves and sort buttons. */
    externalTopBarActionsHost?: HTMLElement | null
    /** On the mobile top bar, the place beside the add button; it takes the selected count. */
    externalTopBarLeadingHost?: HTMLElement | null
    renderUnifiedComposerExternally?: boolean
    isUnifiedComposerActive?: boolean
    renderNotesInline?: boolean
    resultCardEditorContext?: 'notes' | 'search-results'
    disableResultsScroll?: boolean
    overrideChatThreadClick?: boolean
    currentContentEntityId?: string
    suppressedAnnotationReferenceEntityIds?: string[]
    sharedSearchScope?: GetSharedSearchScopeOutput
    sharedSearchToken?: string
    contentEntitySet?: SearchContentEntitySet
    composerSlot?: ReactNode
    hideSearchChrome?: boolean
    hideFilterSidebarControls?: boolean
    hideFilterToggleButton?: boolean
    getResultCardOverrides?: (
        entity: SearchResultEntity,
    ) => SearchResultCardOverrides | undefined
    isResultEntityEditable?: (entity: SearchResultEntity) => boolean
    onDeleteResultEntity?: (entityId: string) => void
    onOpenNotes?: (
        contentEntityId: string,
        sourceContext?: NotesListSourceContext,
        initialSidebarSection?: NotesSidebarSection,
    ) => void
    initialEditContentEntityId?: string
    initialEditRequestKey?: string | number
    forceExpandedContentEntityIds?: string[]
    maxExpandedResultCardHeight?: string
    selectOnlyResultInteractions?: boolean
    forceSingleColumnCards?: boolean
    fullWidthSingleColumnCards?: boolean
    disableResultCardActions?: boolean
    resultsListGapPx?: number
    maxMountedVirtualResultItems?: number
    renderResultsHeader?: () => ReactNode
    renderInitialEmptyState?: (
        selectedContentScope: DashboardContentScope,
        hasSearchScope: boolean,
    ) => ReactNode
    renderLoadingState?: () => ReactNode
}
type SearchComponentRuntimeProps = Pick<
    ExtUIContextType<ContentScriptGlobalUILogic>,
    | 'bgModules'
    | 'events'
    | 'globalLogic'
    | 'services'
    | 'shadowRoot'
    | 'uiCapabilities'
> & {
    currentUserId?: string
    deviceInfo: ExtUIContextType['globalState']['deviceInfo']
    isMobile: boolean
    searchResultDateFormat: ResultCardDataProps['searchResultDateFormat']
    twitterClaimDashboardNotice: TwitterClaimDashboardNotice | null
    twitterBotDashboardViewer: NonNullable<
        SearchLogicDependencies['twitterBotDashboardViewer']
    >
    hasAuthSession: SearchLogicGlobalStateDependencies['hasAuthSession']
    visitedSharedLinks: SearchLogicGlobalStateDependencies['visitedSharedLinks']
    globalViews: ViewListItem[]
    globalViewsLoadState: TaskState
    canShareViews: boolean
    canUseNamedEntityIndexing: boolean
}
type SearchComponentInnerProps = SearchComponentProps &
    SearchComponentRuntimeProps
function resolveSearchContentEntityByAnyId(
    contentEntities: Record<string, ContentEntity>,
    id: string,
): ContentEntity | undefined {
    const direct = contentEntities[id]
    if (direct) {
        return direct
    }
    return Object.values(contentEntities).find((entity) => {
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
    })
}
function getContentEntitySetEntityReadinessKey(
    ids: string[] | undefined,
    contentEntities: Record<string, ContentEntity>,
): string | undefined {
    return ids
        ?.map((id) => {
            const entity = resolveSearchContentEntityByAnyId(
                contentEntities,
                id,
            )
            if (entity == null) {
                return `${id}:missing`
            }
            return [
                id,
                entity.id,
                entity.type,
                entity.updated_at ?? entity.created_at ?? '',
            ].join(':')
        })
        .join('|')
}
const ExternalAgentConnectionGate = (props: {
    isMobilePhone: boolean
    shadowRoot?: ShadowRoot | null
    initialAgentPlugin?: AgentPluginId
    initialAgentConnectionEstablished: boolean
    onConnected: (
        agentPlugin: AgentPluginId,
        launchContext?: AgentPluginLaunchContext,
    ) => void
    onClose: () => void
}) => {
    const searchOverlay12 = useOverlay({
        kind: 'dialog',
        deferClose: true,
        isOpen: !props.isMobilePhone,
        onClose: props.onClose,
        portalContainer: props.shadowRoot ?? undefined,
        documentSurface: props.shadowRoot ? 'injected' : 'owned',
    })
    if (props.isMobilePhone && typeof document !== 'undefined') {
        return (
            <MobileBottomSheetPortal
                portalContainer={props.shadowRoot ?? document.body}
                documentSurface={props.shadowRoot ? 'injected' : 'owned'}
                ariaLabel="Connect an AI agent"
                contentVariant="content"
                bodyPadding="none"
                onClose={props.onClose}
            >
                <AgentPluginSetup
                    source="dashboard-ask"
                    initialTitle="Set up an MCP connector to use Ask"
                    initialSubtitle="Connect Memex to your AI so it can answer from your library."
                    initialAgentPlugin={props.initialAgentPlugin}
                    initialAgentConnectionEstablished={
                        props.initialAgentConnectionEstablished
                    }
                    useExternalAppSetupForGrok
                    isMobile
                    onConnected={props.onConnected}
                    onClose={props.onClose}
                />
            </MobileBottomSheetPortal>
        )
    }
    return (
        <Dialog {...searchOverlay12.rootProps} {...searchOverlay12.modalProps}>
            <DialogPopup
                {...searchOverlay12.popupProps}
                {...searchOverlay12.focusProps}
                portalProps={searchOverlay12.portalProps}
                aria-label="Connect an AI agent"
                showCloseButton={false}
            >
                <AgentPluginSetup
                    source="dashboard-ask"
                    initialTitle="Set up an MCP connector to use Ask"
                    initialSubtitle="Connect Memex to your AI so it can answer from your library."
                    initialAgentPlugin={props.initialAgentPlugin}
                    initialAgentConnectionEstablished={
                        props.initialAgentConnectionEstablished
                    }
                    useExternalAppSetupForGrok
                    onConnected={props.onConnected}
                    onClose={props.onClose}
                />
            </DialogPopup>
        </Dialog>
    )
}
export const SearchComponent = (props: SearchComponentProps) => {
    const context = useUIContext<ContentScriptGlobalUILogic>()
    const globalLogic = context.globalLogic
    const globalState = useLogicState(globalLogic)
    const settingsState = useLogicState(globalLogic.plugins.settings)
    const viewsState = useLogicState(globalLogic.plugins.views)
    const user = globalState.user
    const deviceInfo = globalState.deviceInfo
    const isMobile = globalState.isMobile
    const twitterClaimDashboardNotice = globalState.twitterClaimDashboardNotice
    const twitterBotDashboardViewer = globalState.twitterBotDashboardViewer
    const hasAuthSession = globalState.hasAuthSession
    const visitedSharedLinks = globalState.visitedSharedLinks
    const searchResultDateFormat =
        settingsState.settings?.searchResultDateFormat?.config
    const featureFlagConfig = settingsState.settings?.featureFlags?.config
    const globalViews = viewsState.views
    const viewsLoadState = viewsState.loadState
    return (
        <>
            {
                <SearchComponentInner
                    {...props}
                    services={context.services}
                    uiCapabilities={context.uiCapabilities}
                    bgModules={context.bgModules}
                    events={context.events}
                    globalLogic={context.globalLogic}
                    shadowRoot={context.shadowRoot}
                    currentUserId={user?.id}
                    deviceInfo={deviceInfo}
                    isMobile={isMobile}
                    searchResultDateFormat={searchResultDateFormat}
                    twitterClaimDashboardNotice={
                        twitterClaimDashboardNotice ?? null
                    }
                    twitterBotDashboardViewer={
                        twitterBotDashboardViewer ??
                        INACTIVE_TWITTER_BOT_DASHBOARD_VIEWER
                    }
                    hasAuthSession={hasAuthSession}
                    visitedSharedLinks={visitedSharedLinks}
                    globalViews={globalViews ?? EMPTY_GLOBAL_VIEWS}
                    globalViewsLoadState={viewsLoadState}
                    canShareViews={isFeatureFlagEnabled({
                        flagId: SHARING_VIEWS_FEATURE_FLAG_ID,
                        config: featureFlagConfig,
                        context: createFeatureFlagAccessContext({
                            user,
                            runtimeConfig: context.services.runtimeConfig,
                        }),
                    })}
                    canUseNamedEntityIndexing={isFeatureFlagEnabled({
                        flagId: NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID,
                        config: featureFlagConfig,
                        context: createFeatureFlagAccessContext({
                            user,
                            runtimeConfig: context.services.runtimeConfig,
                        }),
                    })}
                />
            }
        </>
    )
}
const SearchComponentInner = (props: SearchComponentInnerProps) => {
    const globalState = useLogicState(props.globalLogic)
    const settingsState = useLogicState(props.globalLogic.plugins.settings)
    const pendingSearchEntries = globalState.pendingSearchEntries
    const globalCurrentContentEntityId = globalState.currentContentEntity
    const saveContentBulkImportProgress =
        globalState.saveContentBulkImportProgress
    const externalAgentLaunchProvider =
        settingsState.settings?.aiChat.config.externalAgentLaunchPreference
            ?.provider
    const benchmark = getDashboardLoadBenchmark()
    const shouldUseCustomInPageDateTimePicker = props.shadowRoot != null
    const shouldHideSearchChrome = props.hideSearchChrome === true
    const logicInputs7: ConstructorParameters<
        typeof SearchComponentInnerViewLogic
    >[0]['initialInputs'] = {
        persistence: props.bgModules.searchPersistence,
        initialDashboardSearchComposerOverlayHeight:
            DASHBOARD_SEARCH_COMPOSER_OVERLAY_HEIGHT_PX,
        initialFocusRequestKey: props.focusSearchInputRequestKey,
    }
    const { logic: innerViewLogic, state: innerViewState } = useLogic({
        LogicClass: SearchComponentInnerViewLogic,
        deps: {},
        initialInputs: logicInputs7,
    })
    const ownedSelectionController = innerViewState.ownedSelectionController
    const selectionController =
        props.selectionController ?? ownedSelectionController
    const effectiveAvailableViews = props.globalViews
    const contentEntitySetIdsKey = props.contentEntitySet?.ids.join('\0')
    // Read the cache only for a set: a read of the map alone follows the map.
    const contentEntitySetEntityReadinessKey = props.contentEntitySet
        ? getContentEntitySetEntityReadinessKey(
              props.contentEntitySet.ids,
              globalState.contentEntities,
          )
        : undefined
    const { services, bgModules, globalLogic, ...searchInputProps } = props
    const searchLogicProps: SearchLogicProps = {
        ...searchInputProps,
        contentEntitySetEntityReadinessKey,
        initialDashboardSourceFilter:
            props.externalViewFilterSeed != null
                ? {
                      type: 'view',
                      view: props.externalViewFilterSeed.view,
                  }
                : undefined,
        globalState: {
            hasAuthSession: props.hasAuthSession,
            visitedSharedLinks: props.visitedSharedLinks,
        },
        selectionController,
        twitterBotDashboardViewer: props.twitterBotDashboardViewer,
        availableViews: effectiveAvailableViews,
    }
    const logicInputs8: ConstructorParameters<
        typeof SearchLogic
    >[0]['initialInputs'] = searchLogicProps
    const { logic, state } = useLogic({
        LogicClass: SearchLogic,
        deps: { services, bgModules, globalLogic },
        inputs: logicInputs8,
    })
    const { logic: aiSearchSetup, state: aiSearchSetupState } =
        useAiSearchSetup(
            { services, bgModules },
            {
                warning:
                    props.displayContext === 'dashboard' &&
                    props.sharedSearchScope == null
                        ? state.searchQualityWarning
                        : undefined,
                onReady: logic.refreshContentFromPullGesture,
            },
        )
    const {
        logic: resultsPaneInputsLogic,
        state: { resultsQuery },
    } = useLogic({
        LogicClass: SearchResultsPaneInputsLogic,
        deps: { searchLogic: logic },
    })
    const {
        state: { contentEntitiesById: contentEntities },
    } = useLogic({
        LogicClass: SearchContentEntitiesLogic,
        deps: { globalLogic, selectionController, searchLogic: logic },
    })
    // The cache entries the results list reads outside the result cards.
    const resultsGlobalState = {
        pendingSearchEntries,
        currentContentEntity: globalCurrentContentEntityId,
        contentEntities,
    }
    const { logic: filterSelectionLogic } = useLogic({
        LogicClass: SearchFilterSelectionLogic,
        deps: {
            searchLogic: logic,
        },
        inputs: {
            externalViewFilterSeed: props.externalViewFilterSeed,
            externalLibrarySourceSeed: props.externalLibrarySourceSeed,
            externalSearchResetSeed: props.externalSearchResetSeed,
            onOpenViewsEditor: props.onOpenViewsEditor,
        },
    })
    const multiSelectActionButtonElement =
        innerViewState.multiSelectActionButtonElement
    const setMultiSelectActionButtonElement =
        innerViewLogic.setMultiSelectActionButtonElement
    const containerRef = useRef<HTMLDivElement>(null)
    const inputRef = useRef<HTMLInputElement>(null)
    const dashboardTopBarInputRef = useRef<HTMLInputElement>(null)
    const searchComposerEditorRef = useRef<MemexEditorRef>(null)
    const externalUnifiedComposerMountRef = useRef<HTMLDivElement>(null)
    const scrollContainerRef = useRef<HTMLDivElement>(null)
    const previousActiveSearchSessionIdRef = useRef<
        SearchLogicState['activeSearchSessionId']
    >(state.activeSearchSessionId)
    const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null)
    const navigationScrollRequestKeyRef = useRef<number>(0)
    const loadMoreCheckFrameRef = useRef<number | null>(null)
    const loadMoreResizeCheckTimeoutRef = useRef<number | null>(null)
    const mobilePullRefreshIndicatorRef = useRef<HTMLDivElement>(null)
    const isDragSelectionActive = state.dragSelection != null
    const navigationScrollRequest = innerViewState.navigationScrollRequest
    const setNavigationScrollRequest = innerViewLogic.setNavigationScrollRequest
    const dashboardSearchComposerOverlayHeight =
        innerViewState.dashboardSearchComposerOverlayHeight
    const setDashboardSearchComposerOverlayHeight = (
        update: number | ((current: number) => number),
    ): void =>
        innerViewLogic.setDashboardSearchComposerOverlayHeight(
            typeof update === 'function'
                ? update(
                      innerViewLogic.state.dashboardSearchComposerOverlayHeight,
                  )
                : update,
        )
    const isGridColumnDropdownOpen = innerViewState.isGridColumnDropdownOpen
    const isSearchModeDropdownOpen = innerViewState.isSearchModeDropdownOpen
    const gridColumnDropdownTarget = useDomHost(
        innerViewLogic.gridColumnAnchor,
        isGridColumnDropdownOpen,
    )
    const sortDropdownTarget = useDomHost(
        innerViewLogic.sortAnchor,
        innerViewState.isSortDropdownOpen,
    )
    const searchModeDropdownTarget = useDomHost(
        innerViewLogic.searchModeAnchor,
        isSearchModeDropdownOpen,
    )
    const { attach: setGridColumnDropdownTarget } =
        innerViewLogic.gridColumnAnchor
    const { attach: setSortDropdownTarget } = innerViewLogic.sortAnchor
    const { attach: setSearchModeDropdownTarget } =
        innerViewLogic.searchModeAnchor
    const setIsSearchModeDropdownOpen =
        innerViewLogic.setIsSearchModeDropdownOpen
    const searchModeDropdownSurfaceRef = useRef<HTMLElement | null>(null)
    // Destructured so the compiler does not type `logic` as a ref.
    const failedUrlInboxPopoverTarget = useDomHost(
        logic.failedUrlInboxAnchor,
        state.isFailedUrlInboxPopoverOpen,
    )
    const { attach: setFailedUrlInboxPopoverTarget } =
        logic.failedUrlInboxAnchor
    const setContainerElement = logic.getContainerElementRef(
        containerRef,
        props.isSurfaceActive,
    )
    const setSearchResultsScrollContainerElement =
        innerViewLogic.getScrollContainerRef(scrollContainerRef)
    const isSharedSearchMode = props.sharedSearchScope != null
    const canFadeDashboardBrandFromScroll =
        props.isUnifiedComposerActive !== false && state.viewMode === 'grid'
    const { handleSearchResultsScroll, hasScrolled, resetScroll } =
        useResultsScroll(
            innerViewLogic.scrollHost,
            canFadeDashboardBrandFromScroll,
            props.onSearchResultsScrolledChange,
            props.onSearchResultsScrollTopChange,
        )
    // Effect: scroll position of the results container, reset to the top when a search session ends.
    useEffect(() => {
        const previousActiveSearchSessionId =
            previousActiveSearchSessionIdRef.current
        previousActiveSearchSessionIdRef.current = state.activeSearchSessionId
        if (
            previousActiveSearchSessionId == null ||
            state.activeSearchSessionId != null
        ) {
            return
        }
        const scrollContainer = scrollContainerRef.current
        if (scrollContainer == null || !hasScrolled(scrollContainer)) {
            return
        }
        logic.clearPendingLoadMoreRequest()
        scrollContainer.scrollTop = 0
        resetScroll()
    }, [hasScrolled, logic, resetScroll, state.activeSearchSessionId])
    // Effect: scroll position of the results container, reset to the top when a new search (not pagination) renders results.
    useEffect(() => {
        const scrollContainer = scrollContainerRef.current
        if (
            state.resultsScrollResetSearchId === 0 ||
            scrollContainer == null ||
            !hasScrolled(scrollContainer)
        ) {
            return
        }
        logic.clearPendingLoadMoreRequest()
        scrollContainer.scrollTop = 0
        resetScroll()
    }, [hasScrolled, logic, resetScroll, state.resultsScrollResetSearchId])
    const sharedAssetUserId = props.sharedSearchScope?.ownerUserId
    const currentUserId = props.currentUserId
    const searchResultDateFormat = props.searchResultDateFormat
    const isOverlaySelect = props.displayContext === 'overlay-select'
    const isMobile = props.isMobile
    const isTouchDevice = props.deviceInfo.isTouchDevice
    const isNarrowViewport =
        typeof window !== 'undefined' && window.innerWidth <= 768
    const isMobileOverlaySelect = isOverlaySelect && isNarrowViewport
    const isDashboard = props.displayContext === 'dashboard'
    const isWebsiteDashboardRoute =
        typeof window !== 'undefined' &&
        window.location.pathname === '/dashboard'
    const searchPlaceholder = isOverlaySelect
        ? (props.mobileSearchPlaceholder ?? 'Search & Select references')
        : (isMobile || isNarrowViewport) &&
            props.mobileSearchPlaceholder != null
          ? props.mobileSearchPlaceholder
          : 'Search or paste urls'
    const hasImportableDraftUrls = logic.hasImportableQueryUrls(
        state.draftQuery,
    )
    const dashboardViewType = props.dashboardViewType ?? 'desktop'
    const shouldUseDashboardTouchInteractions = isDashboard && isTouchDevice
    const isMobileSelectionAction =
        isMobile || shouldUseDashboardTouchInteractions
    const isMobilePhoneDashboard =
        isDashboard && dashboardViewType === 'mobilePhone'
    const isMobileTabletPortraitDashboard =
        isDashboard &&
        dashboardViewType === 'mobileTablet' &&
        props.dashboardOrientation === 'portrait'
    const isSingleColumnDashboard =
        isMobilePhoneDashboard || isMobileTabletPortraitDashboard
    const isMobileResultInteractionUx = shouldUseDashboardTouchInteractions
    const shouldDeferStartupFocus =
        isDashboard &&
        dashboardViewType === 'desktop' &&
        !props.isMobileDashboardPreview
    const shouldAutoFocusSearchInput =
        props.autoFocusSearchInput === true ||
        (props.autoFocusSearchInput !== false &&
            !props.isMobileDashboardPreview)
    const isAutomaticDashboardFocusRequest =
        shouldDeferStartupFocus &&
        shouldAutoFocusSearchInput &&
        props.focusSearchInputRequestKey ===
            innerViewState.initialFocusRequestKey
    const dashboardFilterAvailableWidth =
        props.dashboardViewportWidth == null
            ? state.containerWidth
            : Math.min(props.dashboardViewportWidth, state.containerWidth)
    const shouldUseFullscreenDashboardFilters =
        isSingleColumnDashboard ||
        dashboardFilterAvailableWidth < DASHBOARD_FULLSCREEN_FILTER_MAX_WIDTH_PX
    const shouldHideDashboardActionLabels =
        state.containerWidth < DASHBOARD_ACTION_LABEL_MIN_CONTAINER_WIDTH_PX
    const dashboardFilterSidebarMode: ResolvedDashboardFilterSidebarMode =
        isDashboard
            ? shouldUseFullscreenDashboardFilters
                ? 'fullscreen'
                : state.dashboardFilterSidebarMode
            : 'overlay'
    const controlledFilterSidebarState = props.controlledFilterSidebarState
    const effectiveFilterSidebarMode =
        controlledFilterSidebarState?.mode ?? dashboardFilterSidebarMode
    const effectiveIsFiltersOpen =
        controlledFilterSidebarState?.isOpen ?? state.isFiltersOpen
    const effectiveToggleFilters =
        controlledFilterSidebarState?.onToggleOpen ?? logic.toggleFilters
    const shouldDockFiltersInline =
        isDashboard && effectiveFilterSidebarMode === 'locked'
    const dashboardCardViewType = shouldUseDashboardTouchInteractions
        ? dashboardViewType
        : undefined
    const isPhoneDashboardPreview =
        props.isMobileDashboardPreview === true && isMobilePhoneDashboard
    const shouldPadMobileDashboardResultsForFooter =
        isDashboard &&
        dashboardViewType !== 'desktop' &&
        props.displayContext === 'dashboard'
    const twitterClaimDashboardNotice =
        isDashboard && props.twitterClaimDashboardNotice != null
            ? props.twitterClaimDashboardNotice
            : null
    const twitterBotDashboardViewer =
        props.twitterBotDashboardViewer ??
        getInactiveTwitterBotDashboardViewerState()
    const hasActiveContentTypeFilters = isSharedSearchMode
        ? state.contentTypes.length > 0 || state.excludedContentTypes.length > 0
        : !areSearchContentTypeFiltersDefault({
              contentTypes: state.contentTypes,
              excludedContentTypes: state.excludedContentTypes,
          })
    const canSearchCurrentPage = Boolean(props.pageScopeContentEntityId?.trim())
    const isPageScopeSelected =
        canSearchCurrentPage && state.selectedContentScope === 'page'
    const hasActiveSearchFilters =
        state.query.trim().length > 0 ||
        state.startDate != null ||
        state.endDate != null ||
        hasActiveContentTypeFilters ||
        state.selectedTagIds.length > 0 ||
        state.tagFilterMode !== 'any' ||
        state.relevanceThreshold !== DEFAULT_SEARCH_RELEVANCE_THRESHOLD
    const hasShareableSearchDefinition =
        hasActiveSearchFilters || state.sortBy != null
    const currentSharedDefinition = getSearchCurrentSharedDefinition(state)
    const sharedBaseDefinition = props.sharedSearchScope?.definition
    const hasSharedSearchRefinementFilters =
        isSharedSearchMode && sharedBaseDefinition != null
            ? hasSharedSearchFilterRefinements({
                  current: currentSharedDefinition,
                  sharedBase: sharedBaseDefinition,
              })
            : false
    const canShareCurrentSearch = hasShareableSearchDefinition
    const hasEquivalentPublicSharedLink = state.sharedLinks.some(
        (link) =>
            JSON.stringify(link.definition) ===
            JSON.stringify(currentSharedDefinition),
    )
    // "This page" search ignores the dates, content types and tags, so they do not count.
    const shouldEnableClearFilters = isSharedSearchMode
        ? hasSharedSearchRefinementFilters
        : isPageScopeSelected
          ? state.query.trim().length > 0 ||
            state.relevanceThreshold !== DEFAULT_SEARCH_RELEVANCE_THRESHOLD
          : hasActiveSearchFilters
    const sharedContentTypeScope = sharedBaseDefinition?.contentTypes
    const previewPromoIds = getSearchPreviewPromoIds({
        displayContext: props.displayContext,
        twitterBotDashboardViewer,
        hasExtensionInstalled: getDefaultHasExtensionInstalled(),
    })
    const activeTwitterPreviewViewer =
        twitterBotDashboardViewer.status === 'active'
            ? twitterBotDashboardViewer
            : null
    const previewTwitterProfile: TwitterProfileContentEntity | null =
        activeTwitterPreviewViewer?.twitterProfile ?? null
    const shouldShowClaimTwitterAccountCard =
        previewPromoIds.includes('claim-twitter-account') &&
        previewTwitterProfile != null
    const shouldShowInstallCapturePromo = previewPromoIds.includes(
        'install-capture-apps',
    )
    const showUnifiedFooter = props.isUnifiedSurface === true
    const useSearchComposerEditor = showUnifiedFooter
    const shouldRenderUnifiedComposerExternally =
        showUnifiedFooter &&
        props.renderUnifiedComposerExternally === true &&
        props.externalUnifiedComposerHost != null
    const isUnifiedComposerActive = props.isUnifiedComposerActive !== false
    const isSurfaceActive = props.isSurfaceActive !== false
    const usesParentOwnedUnifiedSearchSurface =
        props.isUnifiedSurface === true &&
        (isDashboard || props.displayContext === 'sidebar')
    const hasActiveSearchQuery = state.query.trim().length > 0
    const shouldShowInitialEmptyState =
        !hasActiveSearchQuery &&
        !isPageScopeSelected &&
        state.selectedTagIds.length === 0 &&
        !hasActiveContentTypeFilters &&
        state.selectedContentIds.length === 0 &&
        state.startDate == null &&
        state.endDate == null
    // `pristine` only lasts until `SearchLogic.onInitialize` starts the first
    // load, in every display context, so the pane shows it as loading.
    const resultsPaneLoadState =
        state.loadState === 'pristine' ||
        state.loadState === 'running' ||
        (state.initLoadState === 'running' &&
            !(state.loadState === 'success' && !state.query.trim()))
            ? 'running'
            : state.loadState
    const shouldUseDashboardSearchComposerOverlay =
        props.displayContext === 'dashboard' &&
        shouldRenderUnifiedComposerExternally &&
        !isDashboard &&
        state.notesContentViewId == null
    // Effect: resize observer that keeps the composer overlay height in step with the external composer element; the default height returns when the overlay stops.
    useEffect(() => {
        if (
            !shouldUseDashboardSearchComposerOverlay ||
            props.externalUnifiedComposerHost == null
        ) {
            return
        }
        const element = externalUnifiedComposerMountRef.current
        if (element == null) {
            return
        }
        let frameId: number | null = null
        const updateOverlayHeight = () => {
            const measuredHeight = Math.ceil(
                Math.max(
                    element.getBoundingClientRect().height,
                    element.scrollHeight,
                    DASHBOARD_SEARCH_COMPOSER_OVERLAY_HEIGHT_PX,
                ),
            )
            innerViewLogic.setDashboardSearchComposerOverlayHeight(
                measuredHeight,
            )
        }
        const scheduleOverlayHeightUpdate = () => {
            if (frameId != null) {
                window.cancelAnimationFrame(frameId)
            }
            frameId = window.requestAnimationFrame(() => {
                frameId = null
                updateOverlayHeight()
            })
        }
        updateOverlayHeight()
        const unobserveResize = observeResize(
            element,
            scheduleOverlayHeightUpdate,
        )
        return () => {
            if (frameId != null) {
                window.cancelAnimationFrame(frameId)
            }
            unobserveResize()
            innerViewLogic.setDashboardSearchComposerOverlayHeight(
                DASHBOARD_SEARCH_COMPOSER_OVERLAY_HEIGHT_PX,
            )
        }
    }, [
        innerViewLogic,
        props.externalUnifiedComposerHost,
        shouldUseDashboardSearchComposerOverlay,
    ])
    // Effect: performance marks and an animation frame that time the first frame of the mounted search view.
    useEffect(() => {
        benchmark?.mark('search-component:mounted')
        const frameId = window.requestAnimationFrame(() => {
            benchmark?.mark('search-component:first-frame')
        })
        return () => {
            window.cancelAnimationFrame(frameId)
        }
    }, [benchmark])
    const {
        logic: filterSidebarWarmMountLogic,
        state: filterSidebarWarmMountState,
    } = useLogic({
        LogicClass: FilterSidebarWarmMountLogic,
        deps: { storage: {}, services: {}, api: {} },
    })
    const shouldWarmMountFilterSidebar =
        filterSidebarWarmMountState.shouldWarmMountFilterSidebar
    const hasInitialSearchStarted = state.loadState !== 'pristine'
    // Effect: starts loading the result card module immediately when the surface becomes active.
    useEffect(() => {
        if (!isSurfaceActive) {
            return
        }
        void loadSearchResultCardsModule().catch(() => undefined)
    }, [isSurfaceActive])
    // Effect: animation frame and idle callbacks that preload and warm-mount the lazy filter sidebar in parallel once first paint, result cards, and initial search dispatch are underway, or latch it mounted once opened.
    useEffect(() => {
        if (shouldWarmMountFilterSidebar || shouldHideSearchChrome) {
            return
        }
        if (
            !effectiveIsFiltersOpen &&
            (!isSurfaceActive ||
                !hasInitialSearchStarted ||
                isMobilePhoneDashboard)
        ) {
            return
        }
        let cancelled = false
        let cancelPreloadIdle: (() => void) | null = null
        let cancelMountIdle: (() => void) | null = null
        const frameId = window.requestAnimationFrame(() => {
            if (effectiveIsFiltersOpen) {
                if (!cancelled) {
                    filterSidebarWarmMountLogic.markWarmMounted()
                }
                return
            }
            void loadSearchResultCardsModule()
                .finally(() => {
                    if (cancelled) {
                        return
                    }
                    cancelPreloadIdle = scheduleAfterIdle(() => {
                        void preloadFilterSidebarModule()
                            .then(() => {
                                if (cancelled) {
                                    return
                                }
                                cancelMountIdle = scheduleAfterIdle(() => {
                                    if (cancelled) {
                                        return
                                    }
                                    startTransition(() => {
                                        filterSidebarWarmMountLogic.markWarmMounted()
                                    })
                                })
                            })
                            .catch(() => undefined)
                    })
                })
                .catch(logic.reportResultCardsPreloadFailure)
        })
        return () => {
            cancelled = true
            window.cancelAnimationFrame(frameId)
            cancelPreloadIdle?.()
            cancelMountIdle?.()
        }
    }, [
        effectiveIsFiltersOpen,
        filterSidebarWarmMountLogic,
        hasInitialSearchStarted,
        isMobilePhoneDashboard,
        isSurfaceActive,
        logic,
        shouldHideSearchChrome,
        shouldWarmMountFilterSidebar,
    ])
    // Effect: focus of the search input when the surface becomes active.
    useEffect(() => {
        if (
            isSurfaceActive &&
            shouldAutoFocusSearchInput &&
            (!shouldDeferStartupFocus ||
                (state.hasPaintedFirstResults && !hasFocusElsewhere())) &&
            (!showUnifiedFooter || isUnifiedComposerActive)
        ) {
            focusSearchOnActivation(
                dashboardTopBarInputRef.current,
                useSearchComposerEditor
                    ? searchComposerEditorRef.current
                    : null,
                useSearchComposerEditor ? null : inputRef.current,
            )
        }
    }, [
        isSurfaceActive,
        isUnifiedComposerActive,
        showUnifiedFooter,
        shouldAutoFocusSearchInput,
        shouldDeferStartupFocus,
        state.hasPaintedFirstResults,
        useSearchComposerEditor,
    ])
    // Effect: timers that focus the search input again after the surface and its layout settle.
    useEffect(() => {
        if (
            !isSurfaceActive ||
            !shouldAutoFocusSearchInput ||
            shouldDeferStartupFocus ||
            (showUnifiedFooter && !isUnifiedComposerActive)
        ) {
            return
        }
        const focus = () => {
            // The search input is focused already, or the person moved on
            // (for example into a tag picker that just opened).
            if (hasFocusElsewhere()) return
            if (dashboardTopBarInputRef.current) {
                focusElementWithoutScroll(dashboardTopBarInputRef.current, {
                    revealWithinContainers: true,
                })
                return
            }
            if (useSearchComposerEditor) {
                searchComposerEditorRef.current?.focusWithoutHostScroll()
                return
            }
            if (inputRef.current) {
                focusElementWithoutScroll(inputRef.current, {
                    revealWithinContainers: true,
                })
            }
        }
        const timeouts = [
            setTimeout(focus, 100),
            setTimeout(focus, 500),
            setTimeout(focus, 900),
        ]
        return () => timeouts.forEach(clearTimeout)
    }, [
        isUnifiedComposerActive,
        isSurfaceActive,
        showUnifiedFooter,
        shouldAutoFocusSearchInput,
        shouldDeferStartupFocus,
        useSearchComposerEditor,
    ])
    // Effect: animation frame and timers that focus the search input when the parent requests it.
    useEffect(() => {
        if (
            props.focusSearchInputRequestKey == null ||
            !isSurfaceActive ||
            isAutomaticDashboardFocusRequest
        ) {
            return
        }
        const focus = () => {
            if (dashboardTopBarInputRef.current) {
                focusElementWithoutScroll(dashboardTopBarInputRef.current, {
                    revealWithinContainers: true,
                })
                return
            }
            if (useSearchComposerEditor) {
                searchComposerEditorRef.current?.focusWithoutHostScroll(true)
                return
            }
            if (inputRef.current) {
                focusElementWithoutScroll(inputRef.current, {
                    revealWithinContainers: true,
                })
            }
        }
        const focusedAtRequest =
            typeof document === 'undefined' ? null : document.activeElement
        // A retry only covers an input that was not ready yet; once the
        // person moved focus (for example into a menu), it leaves it there.
        const retry = () => {
            if (
                hasFocusElsewhere() &&
                document.activeElement !== focusedAtRequest
            ) {
                return
            }
            focus()
        }
        const animationFrame = requestAnimationFrame(focus)
        const timeouts = [setTimeout(retry, 100), setTimeout(retry, 300)]
        return () => {
            cancelAnimationFrame(animationFrame)
            timeouts.forEach(clearTimeout)
        }
    }, [
        isSurfaceActive,
        isAutomaticDashboardFocusRequest,
        props.focusSearchInputRequestKey,
        useSearchComposerEditor,
    ])
    // Effect: animation frame that focuses the top bar input when the mobile search expands.
    useEffect(() => {
        if (
            !isMobilePhoneDashboard ||
            state.dashboardMobileSearchState !== 'expanded'
        ) {
            return
        }
        const animationFrame = requestAnimationFrame(() => {
            if (dashboardTopBarInputRef.current) {
                focusElementWithoutScroll(dashboardTopBarInputRef.current, {
                    revealWithinContainers: true,
                })
            }
        })
        return () => cancelAnimationFrame(animationFrame)
    }, [isMobilePhoneDashboard, state.dashboardMobileSearchState])
    const { logic: dragSelectionLogic } = useLogic({
        LogicClass: SearchDragSelectionLogic,
        deps: { searchLogic: logic, containerRef },
        inputs: { selectionController },
    })
    // Destructured so the compiler does not type `dragSelectionLogic` as a ref.
    const {
        setLassoElement: setDragSelectionLassoElement,
        handleMouseDown: handleDragSelectionMouseDown,
    } = dragSelectionLogic
    const isNearLoadMoreThreshold = (): boolean =>
        isLoadMoreSentinelNearVisibleArea(
            loadMoreSentinelRef.current,
            scrollContainerRef.current,
        )
    const tryTriggerLoadMore = () => {
        logic.tryTriggerLoadMore(isNearLoadMoreThreshold())
    }
    // Effect: window mouse and key listeners, timers and animation frames that run the drag selection lasso while a drag is active.
    useEffect(() => {
        if (
            !isSurfaceActive ||
            !isDragSelectionActive ||
            !scrollContainerRef.current
        )
            return
        return dragSelectionLogic.runActiveDrag(scrollContainerRef.current)
    }, [dragSelectionLogic, isDragSelectionActive, isSurfaceActive])
    // Effect: window "keydown" listener for keyboard navigation through the results.
    useEffect(() => {
        if (!isSurfaceActive) {
            return
        }
        const handleResultNavigationKeyDown = (event: KeyboardEvent) => {
            if (
                state.selectedIndex == null ||
                !SEARCH_RESULTS_NAVIGATION_KEYS.has(event.key) ||
                isResultNavigationKeyboardExcludedTarget(event.target)
            ) {
                return
            }
            if (event.key === 'Enter' && innerViewLogic.isEditingAnnotation()) {
                return
            }
            if (
                event.key === 'Enter' &&
                innerViewLogic.startEditingAnnotationFromKeyboard(
                    logic.getSelectedNavigableResultId(),
                )
            ) {
                event.preventDefault()
                event.stopPropagation()
                event.stopImmediatePropagation()
                return
            }
            const handled = logic.handleKeyboardEvent(event)
            if (handled === true) {
                if (
                    event.key === 'ArrowUp' ||
                    event.key === 'ArrowDown' ||
                    event.key === 'ArrowLeft' ||
                    event.key === 'ArrowRight'
                ) {
                    navigationScrollRequestKeyRef.current += 1
                    setNavigationScrollRequest({
                        key: navigationScrollRequestKeyRef.current,
                        previousSelectedIndex: state.selectedIndex,
                    })
                }
                event.stopImmediatePropagation()
            }
        }
        window.addEventListener('keydown', handleResultNavigationKeyDown, true)
        return () => {
            window.removeEventListener(
                'keydown',
                handleResultNavigationKeyDown,
                true,
            )
        }
    }, [
        innerViewLogic,
        isSurfaceActive,
        logic,
        setNavigationScrollRequest,
        state.selectedIndex,
    ])
    // Effect: window scroll and resize listeners and a resize observer that check the load-more sentinel position.
    useEffect(() => {
        if (!isSurfaceActive) {
            return
        }
        const scheduleLoadMoreCheck = () => {
            if (loadMoreCheckFrameRef.current != null) {
                return
            }
            loadMoreCheckFrameRef.current = window.requestAnimationFrame(() => {
                loadMoreCheckFrameRef.current = null
                logic.tryTriggerLoadMore(
                    isLoadMoreSentinelNearVisibleArea(
                        loadMoreSentinelRef.current,
                        scrollContainerRef.current,
                    ),
                )
            })
        }
        const clearResizeLoadMoreCheck = () => {
            if (loadMoreResizeCheckTimeoutRef.current != null) {
                window.clearTimeout(loadMoreResizeCheckTimeoutRef.current)
                loadMoreResizeCheckTimeoutRef.current = null
            }
        }
        const scheduleResizeLoadMoreCheck = () => {
            clearResizeLoadMoreCheck()
            loadMoreResizeCheckTimeoutRef.current = window.setTimeout(() => {
                loadMoreResizeCheckTimeoutRef.current = null
                scheduleLoadMoreCheck()
            }, LOAD_MORE_RESIZE_CHECK_DEBOUNCE_MS)
        }
        scheduleLoadMoreCheck()
        const handleScroll = () => {
            scheduleLoadMoreCheck()
        }
        window.addEventListener('scroll', handleScroll, true)
        window.addEventListener('resize', scheduleResizeLoadMoreCheck)
        const observedElements = [
            scrollContainerRef.current,
            loadMoreSentinelRef.current,
        ].filter((element) => element != null)
        const unobserveResize = observeResize(observedElements, () => {
            scheduleResizeLoadMoreCheck()
        })
        return () => {
            window.removeEventListener('scroll', handleScroll, true)
            window.removeEventListener('resize', scheduleResizeLoadMoreCheck)
            unobserveResize()
            clearResizeLoadMoreCheck()
            if (loadMoreCheckFrameRef.current != null) {
                window.cancelAnimationFrame(loadMoreCheckFrameRef.current)
                loadMoreCheckFrameRef.current = null
            }
        }
    }, [isSurfaceActive, logic])
    // Effect: animation frame that measures the load-more sentinel again after the load-more state changes.
    useEffect(() => {
        if (
            !isSurfaceActive ||
            !state.canLoadMore ||
            state.loadMoreState === 'running'
        ) {
            return
        }
        const scheduleLoadMoreCheck = () => {
            if (loadMoreCheckFrameRef.current != null) {
                return
            }
            loadMoreCheckFrameRef.current = window.requestAnimationFrame(() => {
                loadMoreCheckFrameRef.current = null
                logic.tryTriggerLoadMore(
                    isLoadMoreSentinelNearVisibleArea(
                        loadMoreSentinelRef.current,
                        scrollContainerRef.current,
                    ),
                )
            })
        }
        scheduleLoadMoreCheck()
        return () => {
            if (loadMoreCheckFrameRef.current != null) {
                window.cancelAnimationFrame(loadMoreCheckFrameRef.current)
                loadMoreCheckFrameRef.current = null
            }
        }
    }, [isSurfaceActive, logic, state.canLoadMore, state.loadMoreState])
    // Effect: window listeners of a pending drag selection start, removed on unmount.
    useEffect(
        () => () => {
            dragSelectionLogic.clearPendingDragSelectionStart()
        },
        [dragSelectionLogic],
    )
    const { logic: mobilePullRefreshLogic } = useLogic({
        LogicClass: SearchMobilePullRefreshLogic,
        deps: { searchLogic: logic },
        inputs: {
            isMobilePhoneDashboard,
            isDragSelectionActive,
            scrollContainerRef,
            indicatorRef: mobilePullRefreshIndicatorRef,
        },
    })
    // Changes only while the selection view is active.
    const resultsListSelection =
        useSearchResultsListSelection(selectionController)
    const baseResults = (
        resultsListSelection.isSelectionViewActive
            ? resultsListSelection.selectedContentIds
                  .map((id): SelectedSearchResultEntity | undefined => {
                      const entity = contentEntities[id]
                      if (!entity) {
                          return undefined
                      }
                      return {
                          ...entity,
                          renderKey: `selected:${id}`,
                          selectedResultContentId: id,
                      } as SelectedSearchResultEntity
                  })
                  .filter((entity): entity is SelectedSearchResultEntity =>
                      Boolean(entity),
                  )
            : logic.getAllResults(state, searchLogicProps, resultsGlobalState)
    ).filter(isRenderableSearchResultEntity)
    const shouldShowInlineInstallCapturePromo =
        shouldShowInstallCapturePromo &&
        twitterClaimDashboardNotice == null &&
        !resultsListSelection.isSelectionViewActive &&
        baseResults.length > 0
    const searchResultsWithInlineInstallPromo: SearchResultsListItem[] =
        shouldShowInlineInstallCapturePromo
            ? insertInlinePromoIntoSearchResults<SearchResultsListItem>(
                  [...baseResults],
                  {
                      listItemType: 'twitter-install-promo',
                      renderKey: TWITTER_INSTALL_PROMO_RENDER_KEY,
                  },
              )
            : [...baseResults]
    // The same array while the results are the same: `getAllResults` and the
    // promos build a new one on each change of the search state.
    const allResults =
        resultsPaneInputsLogic.keepResultsList<SearchResultsListItem>(
            shouldShowClaimTwitterAccountCard && previewTwitterProfile
                ? [
                      {
                          listItemType: 'claim-twitter-account',
                          renderKey: CLAIM_TWITTER_ACCOUNT_RENDER_KEY,
                      },
                      ...searchResultsWithInlineInstallPromo,
                  ]
                : searchResultsWithInlineInstallPromo,
        )
    const gridLayout = calculateSearchResultsGridLayout({
        containerWidth: state.containerWidth,
        isFullWidthGrid: props.isUnifiedSurface === true,
        maxColumnCount: state.gridMaxColumnCount ?? undefined,
    })
    const autoGridLayout = calculateSearchResultsGridLayout({
        containerWidth: state.containerWidth,
        isFullWidthGrid: props.isUnifiedSurface === true,
    })
    const shouldForceSingleColumnGrid =
        autoGridLayout.columnCount === SEARCH_RESULTS_GRID_MIN_COLUMNS
    const shouldUseSingleColumnCards =
        props.forceSingleColumnCards === true || shouldForceSingleColumnGrid
    const resolvedResultsViewMode = shouldUseSingleColumnCards
        ? 'grid'
        : state.viewMode
    const resultsViewMode = resolvedResultsViewMode
    const actualNumColumns =
        props.forceSingleColumnCards === true || resultsViewMode !== 'grid'
            ? 1
            : gridLayout.columnCount
    const currentPageEntity = isOverlaySelect
        ? resolveCurrentContentEntity(resultsGlobalState)
        : undefined
    const currentContentEntityId =
        props.currentContentEntityId ?? currentPageEntity?.id
    const inlineNotesContentViewId = state.notesContentViewId
    const inlineNotesSourceContext =
        inlineNotesContentViewId != null
            ? state.notesSourceContextByContentEntityId[
                  inlineNotesContentViewId
              ]
            : undefined
    const searchComposerBody = (
        <div
            className={cn(
                'flex',
                'items-center',
                'gap-2',
                'w-full',
                'min-w-0',
                undefined,
            )}
        >
            {props.isUnifiedSurface ? null : (
                <div
                    className={cn(
                        'flex',
                        'items-center',
                        'justify-center',
                        'w-7.5',
                        undefined,
                    )}
                >
                    <SearchIcon
                        size={isMobile ? '20px' : '24px'}
                        className="shrink-0"
                    />
                </div>
            )}
            <SearchComposerInput
                draftQuery={state.draftQuery}
                searchMode={state.searchMode}
                useSearchComposerEditor={useSearchComposerEditor}
                isSharedQueryLocked={state.isSharedQueryLocked}
                editorId={props.editorInstanceId ?? 'search-composer'}
                placeholder={searchPlaceholder}
                isMobileDashboardPreview={props.isMobileDashboardPreview}
                searchComposerEditorRef={searchComposerEditorRef}
                inputRef={inputRef}
                onDraftQueryChange={logic.setDraftQuery}
                onSearchModeChange={logic.setSearchMode}
                onFocus={logic.clearFocusedResultSelection}
                onSubmit={logic.submitDraftQuery}
                onCancel={props.onEscape}
                onKeyDown={logic.handleComposerInputKeyboardEvent}
            />
        </div>
    )
    const externalFilterSidebarHost = props.externalFilterSidebarHost
    const usesControlledFilterSidebar = controlledFilterSidebarState != null
    const shouldRenderFilterSidebarAsMobileBottomSheet =
        !shouldHideSearchChrome &&
        (isMobilePhoneDashboard || props.isDashboardToolbarAtBottom === true) &&
        effectiveIsFiltersOpen
    const shouldRenderFilterSidebarExternally =
        usesControlledFilterSidebar &&
        externalFilterSidebarHost != null &&
        !shouldRenderFilterSidebarAsMobileBottomSheet
    const searchFilterSidebarProps: SearchFilterSidebarProps = {
        displayContext: props.displayContext,
        filterPosition: props.filterPosition,
        imageResolverBgModules: props.bgModules,
        isOpen: effectiveIsFiltersOpen,
        mode: isDashboard ? effectiveFilterSidebarMode : undefined,
        isDockedInline: shouldDockFiltersInline,
        isOverlaySelect,
        touchMode: isTouchDevice,
        showViewModeFilter: !isDashboard,
        dateTimePickerMode: shouldUseCustomInPageDateTimePicker
            ? 'custom'
            : 'native',
        canShareViews: props.canShareViews,
        canUseNamedEntityIndexing: props.canUseNamedEntityIndexing,
        filterFolding: logic.plugins.filterFolding,
        values: {
            startDate: state.startDate,
            endDate: state.endDate,
            relativeTimeRange: state.relativeTimeRange,
            contentTypes: state.contentTypes,
            excludedContentTypes: state.excludedContentTypes,
            selectedTagIds: state.selectedTagIds,
            selectedNamedEntityIds: state.selectedNamedEntityIds,
            selectedDomains: state.selectedDomains,
            domainQuery: state.domainFilterQuery,
            domainOptions: getVisibleDomainFilterOptions(
                state.selectedDomains,
                state.domainFilterOptions,
            ),
            domainHasMore: state.domainFilterHasMore,
            isLoadingDomains:
                state.domainFiltersLoadState === 'pristine' ||
                state.domainFiltersLoadState === 'running',
            namedEntityQuery: state.namedEntityFilterQuery,
            namedEntityOptions: state.namedEntityFilterOptions,
            namedEntityHasMore: state.namedEntityFilterHasMore,
            isLoadingMoreNamedEntities:
                state.loadMoreNamedEntityFiltersState === 'running',
            loadMoreNamedEntityFiltersError:
                state.loadMoreNamedEntityFiltersError,
            tagFilterMode: state.tagFilterMode,
            viewMode: state.viewMode,
            gridMaxColumnCount: state.gridMaxColumnCount,
            gridColumnCount: autoGridLayout.columnCount,
            availableViews: effectiveAvailableViews,
            selectedViewId: state.selectedViewId,
            selectedContentScope: state.selectedContentScope,
            viewsLoadState: props.globalViewsLoadState,
            selectedViewTagIds: state.selectedViewScope?.tagIds,
            viewContentTypes: state.selectedViewScope?.contentTypes,
            viewExcludedContentTypes:
                state.selectedViewScope?.excludedContentTypes,
            viewSearchTerms: state.selectedViewScope?.query,
            viewTimeRange: state.selectedViewScope?.timeRange,
            viewFilterOperators: state.selectedViewScope
                ? {
                      contentTypes:
                          state.selectedViewScope.filterOperators.contentTypes,
                      tags: state.selectedViewScope.filterOperators.tagIds,
                      timeRange:
                          state.selectedViewScope.filterOperators.timeRange,
                  }
                : undefined,
            viewTimeRangeErrorMessage: state.viewTimeRangeErrorMessage,
        },
        locks: {
            isSharedSearchMode,
            isSharedStartDateLocked: state.isSharedStartDateLocked,
            isSharedEndDateLocked: state.isSharedEndDateLocked,
            isSharedContentTypesLocked: state.isSharedContentTypesLocked,
            isSharedTagsLocked: state.isSharedTagsLocked,
            sharedContentTypeScope,
        },
        actions: {
            toggleOpen:
                controlledFilterSidebarState?.onToggleOpen ??
                logic.toggleFilters,
            onMouseLeave: controlledFilterSidebarState?.onMouseLeave,
            toggleCollapsedGroup: logic.toggleCollapsedFilterGroup,
            toggleCollapsedSection: logic.toggleCollapsedFilterSection,
            toggleCollapsedSections: logic.toggleCollapsedFilterSections,
            setStartDate: logic.setStartDate,
            setEndDate: logic.setEndDate,
            setRelativeTimeRange: logic.setRelativeTimeRange,
            toggleContentType: logic.toggleContentType,
            toggleTagId: logic.toggleTagId,
            toggleXPostSaveTypeTag: logic.toggleXPostSaveTypeTag,
            setNamedEntityQuery: logic.setNamedEntityFilterQuery,
            setDomainQuery: logic.setDomainFilterQuery,
            toggleDomain: logic.toggleDomainFilter,
            loadMoreDomains: logic.loadMoreDomainFilters,
            toggleNamedEntityId: logic.toggleNamedEntityId,
            loadMoreNamedEntities: logic.loadMoreNamedEntityFilters,
            cycleTagFilterMode: logic.cycleTagFilterMode,
            addTagToSearchResult: logic.addTag,
            addTagsToSearchResult: logic.addTags,
            setViewMode: logic.setViewMode,
            setGridMaxColumnCount: logic.setGridMaxColumnCount,
            selectView: logic.selectDashboardView,
            selectContentScope: logic.selectDashboardContentScope,
            selectLibrarySource: filterSelectionLogic.selectLibrarySource,
            clearFilterSelections: logic.clearFilterSelections,
            clearFilterSectionSelections: logic.clearFilterSectionSelections,
            clearFilterSection: logic.clearFilterSection,
            shareView: props.onOpenViewsEditor
                ? (view) =>
                      props.onOpenViewsEditor?.({
                          viewAction: {
                              id: Date.now(),
                              type: 'share',
                              viewId: view.id,
                          },
                      })
                : undefined,
            addViewToAIChat: props.onAddViewToAIChat,
            editView: props.onOpenViewsEditor
                ? (view) =>
                      props.onOpenViewsEditor?.({
                          viewAction: {
                              id: Date.now(),
                              type: 'edit',
                              viewId: view.id,
                          },
                      })
                : undefined,
            saveAsView: filterSelectionLogic.saveFilterAsView,
            preloadViewsEditor: props.onOpenViewsEditor
                ? filterSelectionLogic.preloadViewsEditor
                : undefined,
        },
    }
    const shouldRenderSearchFilterbar =
        !shouldHideSearchChrome && !shouldRenderFilterSidebarAsMobileBottomSheet
    const searchFilterbar = shouldRenderSearchFilterbar ? (
        <FilterSidebarSlot
            sidebar={searchFilterSidebarProps}
            layout={usesControlledFilterSidebar ? 'controlled' : 'standalone'}
            shouldMountClosed={shouldWarmMountFilterSidebar}
        />
    ) : null
    const effectiveSearchComposerBody = props.composerSlot ?? searchComposerBody
    const resultCardActions =
        props.onOpenNotes != null
            ? logic.resultCardActionsWithOpenNotes
            : logic.resultCardActions
    const displayedGridColumnCount = Math.min(
        state.gridMaxColumnCount ?? autoGridLayout.columnCount,
        autoGridLayout.columnCount,
    )
    const shouldShowDashboardViewModeToggle =
        autoGridLayout.columnCount > SEARCH_RESULTS_GRID_MIN_COLUMNS
    const shouldCompactDashboardSearchInput =
        state.containerWidth <
        DASHBOARD_SEARCH_INPUT_SINGLE_COLUMN_MAX_WIDTH_PX +
            DASHBOARD_COMPACT_SEARCH_INPUT_OFFSET_PX
    const isDashboardMobileSearchVanilla =
        isMobilePhoneDashboard && state.dashboardMobileSearchState === 'vanilla'
    const isDashboardMobileSearchExpanded =
        isMobilePhoneDashboard &&
        state.dashboardMobileSearchState === 'expanded'
    const isDashboardMobileSearchCollapsed =
        isMobilePhoneDashboard &&
        state.dashboardMobileSearchState === 'collapsed'
    const shouldUseDashboardMobileSearchLayout =
        isMobilePhoneDashboard &&
        (isDashboardMobileSearchVanilla ||
            isDashboardMobileSearchExpanded ||
            isDashboardMobileSearchCollapsed)
    const gridColumnDropdownItems: DropdownItem[] = [
        {
            id: 'grid-column-switcher',
            label: (
                <div
                    role="presentation"
                    onClick={(event) => event.stopPropagation()}
                    onMouseDown={(event) => event.stopPropagation()}
                    className={cn(
                        'w-full',
                        'h-7',
                        'box-border',
                        'inline-flex',
                        'items-center',
                        'justify-between',
                        'gap-2',
                        'overflow-hidden',
                        'text-muted-foreground',
                        undefined,
                    )}
                >
                    <Button
                        variant={'ghost'}
                        size={'sm'}
                        aria-label={'Decrease grid columns'}
                        aria-disabled={
                            displayedGridColumnCount <=
                            SEARCH_RESULTS_GRID_MIN_COLUMNS
                        }
                        disabled={
                            displayedGridColumnCount <=
                            SEARCH_RESULTS_GRID_MIN_COLUMNS
                        }
                        onClick={() => {
                            if (
                                displayedGridColumnCount <=
                                SEARCH_RESULTS_GRID_MIN_COLUMNS
                            ) {
                                return
                            }
                            logic.setGridMaxColumnCount(
                                displayedGridColumnCount - 1,
                            )
                        }}
                        className={cn('w-8', 'h-full', 'min-w-0', undefined)}
                    >
                        <ChevronDownIcon size="14px" className="shrink-0" />
                    </Button>
                    <span className={cn('min-w-6', 'text-center', undefined)}>
                        {displayedGridColumnCount}
                    </span>
                    <Button
                        variant={'ghost'}
                        size={'sm'}
                        aria-label={'Increase grid columns'}
                        aria-disabled={
                            displayedGridColumnCount >=
                            autoGridLayout.columnCount
                        }
                        disabled={
                            displayedGridColumnCount >=
                            autoGridLayout.columnCount
                        }
                        onClick={() => {
                            if (
                                displayedGridColumnCount >=
                                autoGridLayout.columnCount
                            ) {
                                return
                            }
                            logic.setGridMaxColumnCount(
                                Math.min(
                                    displayedGridColumnCount + 1,
                                    autoGridLayout.columnCount,
                                ),
                            )
                        }}
                        className={cn('w-8', 'h-full', 'min-w-0', undefined)}
                    >
                        <ChevronUpIcon size="14px" className="shrink-0" />
                    </Button>
                </div>
            ),
            action: () => undefined,
        },
    ]
    const searchSortLabel =
        state.sortBy === 'date-desc'
            ? 'Newest'
            : state.sortBy === 'date-asc'
              ? 'Oldest'
              : 'Best'
    const isNewestSort = state.sortBy === 'date-desc'
    const searchSortOptions: Array<{
        label: string
        value: SearchLogicState['sortBy']
    }> = [
        ...(hasActiveSearchQuery ? [{ label: 'Best', value: undefined }] : []),
        {
            label: 'Newest',
            value: 'date-desc',
        },
        {
            label: 'Oldest',
            value: 'date-asc',
        },
    ]
    const { logic: gridColumnDropdownLogic } = useLogic({
        LogicClass: SearchGridColumnDropdownLogic,
        deps: { viewLogic: innerViewLogic, searchLogic: logic },
        inputs: {
            viewMode: state.viewMode,
            isDropdownAvailable: shouldShowDashboardViewModeToggle,
            isSurfaceActive,
            flushSync,
        },
    })
    const closeGridColumnDropdown = gridColumnDropdownLogic.close
    // Effect: document "pointermove" listener that closes the open grid column dropdown once the pointer has left it.
    useEffect(() => {
        if (!isSurfaceActive || !isGridColumnDropdownOpen) {
            return
        }
        const handlePointerMove = (event: PointerEvent) => {
            gridColumnDropdownLogic.handleDocumentPointerMove(event.target)
        }
        document.addEventListener('pointermove', handlePointerMove)
        return () => {
            document.removeEventListener('pointermove', handlePointerMove)
            gridColumnDropdownLogic.clearCloseTimer()
        }
    }, [gridColumnDropdownLogic, isGridColumnDropdownOpen, isSurfaceActive])
    const handleDashboardTopBarSearchInputKeyDown = (
        event: ReactKeyboardEvent<HTMLInputElement>,
    ) => {
        logic.handleTopBarSearchInputKeyDown(
            event.nativeEvent,
            event.currentTarget,
        )
        stopSearchInputReactPropagation(event)
    }
    const handleDashboardMobileSearchFrameBlur = (
        event: ReactFocusEvent<HTMLDivElement>,
    ) =>
        logic.handleDashboardMobileSearchFrameBlur({
            isExpanded: isDashboardMobileSearchExpanded,
            frameElement: event.currentTarget,
            nextFocusedElement: event.relatedTarget,
            dropdownSurfaceElement: searchModeDropdownSurfaceRef.current,
        })
    const handleResetSearchFilters = () => {
        void logic.resetSearchFilters()
    }
    const handleDashboardTopBarSearchInputFocus = () => {
        logic.clearFocusedResultSelection()
        if (isDashboardMobileSearchCollapsed) {
            logic.openDashboardMobileSearch()
        }
    }
    const searchBarBulkImportProgress =
        filterSaveContentBulkImportProgressByTrigger(
            saveContentBulkImportProgress,
            'search-bar',
        )
    const searchBarImportProgress = buildDashboardImportProgress({
        bulkProgress: searchBarBulkImportProgress,
    })
    const isSearchBarImportRunning =
        searchBarImportProgress != null &&
        !isDashboardImportProgressFinished(searchBarImportProgress)
    // The expanded and vanilla phone search states use the open layout.
    // The collapsed state makes the field read-only and hides the mode toggle.
    const isDashboardMobileSearchOpenLayout =
        isDashboardMobileSearchExpanded || isDashboardMobileSearchVanilla
    const isMobileGlassToolbar = props.isDashboardToolbarAtBottom === true
    const isSortIconOnly =
        shouldHideDashboardActionLabels || isMobileGlassToolbar
    const isCollapsedMobileSearchFrame =
        (shouldUseDashboardMobileSearchLayout
            ? state.dashboardMobileSearchState
            : undefined) === 'collapsed'
    const dashboardTopBarSearchControl = (
        <div
            data-search-input-frame="true"
            data-testid={'dashboard-search-input-frame'}
            onBlur={handleDashboardMobileSearchFrameBlur}
            className={cn(
                'relative',
                'box-border',
                isSearchBarImportRunning ? 'pl-8' : 'pl-0',
                isCollapsedMobileSearchFrame
                    ? cn('flex-none', 'w-14.5', 'max-w-14.5', 'min-w-14.5')
                    : isDashboardMobileSearchOpenLayout ||
                        (isSingleColumnDashboard &&
                            !isDashboardMobileSearchCollapsed)
                      ? cn('flex-auto', 'w-auto', 'max-w-none', 'min-w-0')
                      : shouldCompactDashboardSearchInput ||
                          isDashboardMobileSearchCollapsed
                        ? cn('flex-none', 'w-60', 'max-w-60', 'min-w-45')
                        : cn('flex-none', 'w-100', 'max-w-100', 'min-w-45'),
                undefined,
            )}
        >
            <div
                aria-hidden={!isSearchBarImportRunning}
                className={cn(
                    'absolute',
                    'top-1',
                    'left-0',
                    'w-8',
                    'h-8',
                    isSearchBarImportRunning
                        ? 'opacity-100 pointer-events-auto'
                        : 'opacity-0 pointer-events-none',
                    undefined,
                )}
            >
                {isSearchBarImportRunning ? (
                    <DashboardImportProgressButton
                        progress={searchBarImportProgress}
                        ariaLabel="Importing URL"
                        showPrimaryChrome
                    />
                ) : null}
            </div>
            <GlassGroup
                aria-label="Search"
                variant={isMobileGlassToolbar ? 'search' : 'plain'}
                className={cn(
                    'w-full min-w-0',
                    isSearchBarImportRunning && 'ms-2',
                )}
            >
                <DashboardSearchDraftInput
                    unstyled={isMobileGlassToolbar}
                    ref={dashboardTopBarInputRef}
                    value={state.draftQuery}
                    placeholder={
                        isDashboardMobileSearchCollapsed
                            ? ''
                            : searchPlaceholder
                    }
                    disabled={state.isSharedQueryLocked}
                    readOnly={isDashboardMobileSearchCollapsed}
                    onMouseDown={logic.clearFocusedResultSelection}
                    onFocus={handleDashboardTopBarSearchInputFocus}
                    onClick={
                        isDashboardMobileSearchCollapsed
                            ? logic.openDashboardMobileSearch
                            : undefined
                    }
                    onKeyDown={handleDashboardTopBarSearchInputKeyDown}
                    onDraftQueryChange={logic.clearFocusedResultSelection}
                    onDraftQueryCommit={logic.setDraftQuery}
                />
                {!isDashboardMobileSearchCollapsed && (
                    <>
                        {!isMobileGlassToolbar && <GroupSeparator />}
                        <SearchModeToggle
                            inline
                            glassTrigger={isMobileGlassToolbar}
                            sheetPortalContainer={
                                isMobileGlassToolbar
                                    ? (props.shadowRoot ?? document.body)
                                    : undefined
                            }
                            mode={state.searchMode}
                            canSearchCurrentPage={canSearchCurrentPage}
                            isPageScopeSelected={isPageScopeSelected}
                            onSelectPageScope={() =>
                                void logic.selectDashboardContentScope('page')
                            }
                            disabled={state.isSharedQueryLocked}
                            iconOnly={
                                shouldCompactDashboardSearchInput ||
                                isMobilePhoneDashboard
                            }
                            dropdown
                            dropdownTarget={searchModeDropdownTarget}
                            isDropdownOpen={isSearchModeDropdownOpen}
                            onDropdownTargetChange={setSearchModeDropdownTarget}
                            onDropdownOpenChange={setIsSearchModeDropdownOpen}
                            onDropdownSurfaceElementChange={(element) => {
                                searchModeDropdownSurfaceRef.current = element
                            }}
                            onModeChange={logic.setSearchMode}
                            onAskSelected={
                                (isMobilePhoneDashboard ||
                                    props.isDashboardToolbarAtBottom ===
                                        true) &&
                                props.onOpenAsk != null
                                    ? () => props.onOpenAsk?.(state.draftQuery)
                                    : logic.openConfiguredExternalAgentChat
                            }
                            askInCurrentChat={logic.shouldAskInCurrentChat(
                                state.hasComposerHostConnection,
                                externalAgentLaunchProvider,
                            )}
                        />
                    </>
                )}
            </GlassGroup>
        </div>
    )

    const failedUrlInboxEntries = state.failedUrlInboxEntries.filter(
        (entry) => !state.deletingFailedUrlInboxEntryIds.includes(entry.id),
    )
    const hasFailedUrlInboxLoadError = state.failedUrlInboxLoadState === 'error'
    const showsFailedSavesControl =
        failedUrlInboxEntries.length > 0 || hasFailedUrlInboxLoadError
    const failedUrlInboxListRef = useRef<HTMLUListElement>(null)
    const isInTopBarActions =
        isMobileGlassToolbar && props.externalTopBarActionsHost != null
    const isSelectionCountInTopBar =
        isMobileGlassToolbar && props.externalTopBarLeadingHost != null
    const selectionCountControl = (
        <SearchSelectionPrimaryAction
            selectionController={selectionController}
            isSharedSearchMode={isSharedSearchMode}
            useCompactLabel={
                isSelectionCountInTopBar ||
                isMobileSelectionAction ||
                shouldHideDashboardActionLabels
            }
            isInTopBar={isSelectionCountInTopBar}
            onOpen={(target) => {
                setMultiSelectActionButtonElement(target)
                logic.setMultiSelectActionMenuOpen(true)
            }}
        />
    )
    const failedUrlInboxOverlay = useOverlay({
        kind: 'popover',
        isOpen:
            state.isFailedUrlInboxPopoverOpen &&
            failedUrlInboxPopoverTarget != null &&
            showsFailedSavesControl,
        onClose: () => logic.setIsFailedUrlInboxPopoverOpen(false),
        targetRef: failedUrlInboxPopoverTarget,
        placement: isInTopBarActions
            ? 'bottom-end'
            : props.isDashboardToolbarAtBottom
              ? 'top-start'
              : 'bottom-start',
        offset: 8,
        overlayId: 'search-failed-url-inbox-entries',
    })

    const searchOverlay17 = useResponsiveOverlay({
        kind: 'menu',
        isOpen: !!(
            (isDashboard || props.displayContext === 'sidebar') &&
            showUnifiedFooter &&
            innerViewState.isSortDropdownOpen &&
            sortDropdownTarget != null
        ),
        onClose: () => innerViewLogic.setIsSortDropdownOpen(false),
        targetRef: sortDropdownTarget,
        placement: isInTopBarActions
            ? 'bottom-end'
            : props.isDashboardToolbarAtBottom
              ? 'top-end'
              : 'bottom-end',
        offset: 10,
        portalContainer: undefined,
    })

    const searchOverlay19 = useResponsiveOverlay({
        kind: 'menu',
        isOpen: !!(
            (isDashboard || props.displayContext === 'sidebar') &&
            showUnifiedFooter &&
            state.viewMode === 'grid' &&
            isGridColumnDropdownOpen &&
            gridColumnDropdownTarget != null
        ),
        onClose: closeGridColumnDropdown,
        targetRef: gridColumnDropdownTarget,
        placement: props.isDashboardToolbarAtBottom ? 'top-end' : 'bottom-end',
        offset: 3,
        portalContainer: undefined,
    })
    const failedSavesButtonProps = {
        type: 'button' as const,
        ref: setFailedUrlInboxPopoverTarget,
        'aria-label':
            failedUrlInboxEntries.length > 0
                ? `Failed saves: ${failedUrlInboxEntries.length}`
                : 'Failed saves could not be loaded',
        'aria-expanded': state.isFailedUrlInboxPopoverOpen,
        'data-action-id': 'open-failed-url-inbox',
        onClick: () =>
            logic.setIsFailedUrlInboxPopoverOpen(
                !state.isFailedUrlInboxPopoverOpen,
            ),
    }
    const failedSavesControl = showsFailedSavesControl ? (
        <>
            <LazyTooltip
                placement={isInTopBarActions ? 'bottom' : 'top'}
                offset={4}
                content={'Failed saves'}
                render={
                    isInTopBarActions ? (
                        <GlassButton
                            size="top-bar"
                            {...failedSavesButtonProps}
                        />
                    ) : (
                        <Button
                            variant="ghost"
                            size="icon"
                            {...failedSavesButtonProps}
                        />
                    )
                }
            >
                <CircleAlertIcon
                    size="16px"
                    className={cn(
                        'shrink-0',
                        isInTopBarActions
                            ? MOBILE_GLASS_TOP_ICON_CLASS
                            : undefined,
                    )}
                />
                {failedUrlInboxEntries.length > 0 && (
                    <Badge size="sm" className="absolute -top-1 -right-1">
                        {failedUrlInboxEntries.length}
                    </Badge>
                )}
            </LazyTooltip>
            {state.isFailedUrlInboxPopoverOpen &&
                failedUrlInboxPopoverTarget != null && (
                    <Popover {...failedUrlInboxOverlay.rootProps} modal={false}>
                        <PopoverPopup
                            anchor={failedUrlInboxPopoverTarget}
                            {...failedUrlInboxOverlay.positionProps}
                            portalProps={failedUrlInboxOverlay.portalProps}
                            {...failedUrlInboxOverlay.popupProps}
                            {...failedUrlInboxOverlay.focusProps}
                            initialFocus={failedUrlInboxListRef}
                            className="w-96 max-w-full"
                        >
                            <PopoverTitle className="mb-3">
                                Failed saves
                            </PopoverTitle>
                            {hasFailedUrlInboxLoadError && (
                                <div className="mb-3">
                                    <InlineErrorBox role={'alert'}>
                                        The failed saves could not be loaded.
                                        Reload the page to try again.
                                    </InlineErrorBox>
                                </div>
                            )}
                            <ul
                                ref={failedUrlInboxListRef}
                                tabIndex={-1}
                                aria-label="Failed saves"
                                className="flex flex-col gap-2 outline-none"
                            >
                                {failedUrlInboxEntries.map((entry) => (
                                    <li
                                        key={entry.id}
                                        className="group relative rounded-lg bg-muted/50 px-2 py-3 hover:bg-accent focus-within:bg-accent"
                                    >
                                        <div className="text-sm font-medium break-all">
                                            {entry.url}
                                        </div>
                                        <div className="mt-1 text-xs text-muted-foreground break-all">
                                            {normalizeErrorMessage(
                                                entry.failure_message,
                                            )}
                                        </div>
                                        <div className="absolute top-2 right-2 rounded-md bg-popover opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100">
                                            <div className="flex gap-1 rounded-md bg-accent">
                                                <Button
                                                    variant="outline"
                                                    size="xs"
                                                    onClick={() =>
                                                        void logic.retryFailedUrlInboxEntry(
                                                            {
                                                                id: entry.id,
                                                                url: entry.url,
                                                            },
                                                        )
                                                    }
                                                >
                                                    Retry
                                                </Button>
                                                <Button
                                                    variant="outline"
                                                    size="xs"
                                                    onClick={() =>
                                                        void logic.removeFailedUrlInboxEntry(
                                                            entry.id,
                                                        )
                                                    }
                                                >
                                                    Delete
                                                </Button>
                                            </div>
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        </PopoverPopup>
                    </Popover>
                )}
        </>
    ) : null

    const sortButtonProps = {
        disabled: state.isSharedSortLocked,
        onClick: () =>
            innerViewLogic.setIsSortDropdownOpen(
                !innerViewState.isSortDropdownOpen,
            ),
        ref: setSortDropdownTarget,
        'aria-label': `Sort by ${searchSortLabel}`,
        'aria-expanded': innerViewState.isSortDropdownOpen,
    }
    const filtersLabel = effectiveIsFiltersOpen
        ? 'Close filters'
        : 'Open filters'
    const filtersButtonProps = {
        type: 'button' as const,
        'aria-label': filtersLabel,
        'aria-expanded': effectiveIsFiltersOpen,
        'data-search-filters-toggle': 'true',
        'data-action-id': 'toggle-search-filters',
        title: getNativeTitle(filtersLabel),
        onClick: effectiveToggleFilters,
    }
    const clearFiltersButtonProps = {
        type: 'button' as const,
        'aria-label': 'Clear filters',
        title: getNativeTitle('Clear Filters'),
        onClick: handleResetSearchFilters,
    }
    const viewModeButtonProps = {
        onMouseEnter: gridColumnDropdownLogic.handleGridModeButtonMouseEnter,
        onMouseLeave: gridColumnDropdownLogic.handleGridModeButtonMouseLeave,
        onClick: gridColumnDropdownLogic.handleGridModeButtonClick,
        ref: setGridColumnDropdownTarget,
        'aria-label': state.viewMode === 'grid' ? 'Grid' : 'List',
        'aria-expanded':
            state.viewMode === 'grid' && isGridColumnDropdownOpen
                ? true
                : undefined,
    }
    const sortControl = (
        <>
            <LazyTooltip
                placement={isInTopBarActions ? 'bottom' : 'top'}
                offset={4}
                content={isSortIconOnly ? searchSortLabel : undefined}
                render={
                    isMobileGlassToolbar ? (
                        <GlassButton
                            size={isInTopBarActions ? 'top-bar' : 'bottom-bar'}
                            {...sortButtonProps}
                        />
                    ) : (
                        <Button
                            size={isSortIconOnly ? 'icon-sm' : 'sm'}
                            variant="secondary"
                            {...sortButtonProps}
                        />
                    )
                }
            >
                {
                    <ArrowDownUpIcon
                        size="16px"
                        className={cn(
                            'shrink-0',
                            isInTopBarActions
                                ? MOBILE_GLASS_TOP_ICON_CLASS
                                : isMobileGlassToolbar
                                  ? MOBILE_GLASS_BOTTOM_ICON_CLASS
                                  : undefined,
                        )}
                    />
                }
                {isSortIconOnly ? undefined : searchSortLabel}
            </LazyTooltip>
            {innerViewState.isSortDropdownOpen &&
                sortDropdownTarget != null && (
                    <Menu {...searchOverlay17.rootProps} modal={false}>
                        <MenuPopup
                            anchor={sortDropdownTarget}
                            {...searchOverlay17.positionProps}
                            portalProps={searchOverlay17.portalProps}
                            aria-label="Sort results"
                            {...searchOverlay17.popupProps}
                            {...searchOverlay17.focusProps}
                            {...searchOverlay17.menuPopupProps}
                            className="w-40"
                        >
                            {searchSortOptions
                                .map((option) => ({
                                    id: option.label,
                                    label: option.label,
                                    selected: state.sortBy === option.value,
                                    action: () => {
                                        innerViewLogic.setIsSortDropdownOpen(
                                            false,
                                        )
                                        if (state.sortBy !== option.value) {
                                            void logic.setSortBy(option.value)
                                        }
                                    },
                                }))
                                .map((item: DropdownItem, index) => (
                                    <MenuItem
                                        aria-current={
                                            item.selected ? true : undefined
                                        }
                                        key={item.id ?? index}
                                        closeOnClick={false}
                                        disabled={item.disabled}
                                        data-testid={item.testId}
                                        onClick={item.action}
                                    >
                                        {item.icon && (
                                            <SourceIcon icon={item.icon} />
                                        )}
                                        {item.label}
                                        {item.endAdornment}
                                    </MenuItem>
                                ))}
                        </MenuPopup>
                    </Menu>
                )}
        </>
    )
    const dashboardSearchToolbar =
        (isDashboard || props.displayContext === 'sidebar') &&
        showUnifiedFooter ? (
            <div
                className={cn(
                    'w-full',
                    'min-h-14',
                    'box-border',
                    'flex',
                    'items-center',
                    'justify-between',
                    'gap-3',
                    undefined,
                )}
            >
                <div
                    className={cn(
                        'flex-1',
                        isSingleColumnDashboard ? 'w-full' : 'w-auto',
                        'min-w-0',
                        'flex',
                        'items-center',
                        'gap-2',
                        // The full-width fill would push a right group past the bar's padding.
                        isMobileGlassToolbar && 'flex-1 w-auto',
                    )}
                >
                    {dashboardTopBarSearchControl}
                    {isInTopBarActions ? null : failedSavesControl}
                    {!props.hideFilterSidebarControls &&
                    !props.hideFilterToggleButton ? (
                        <div
                            className={cn(
                                props.isDashboardToolbarAtBottom
                                    ? '-order-1'
                                    : 'md:-order-1',
                            )}
                        >
                            <LazyTooltip
                                placement="top"
                                offset={4}
                                content={
                                    effectiveIsFiltersOpen
                                        ? 'Close filters'
                                        : 'Open filters'
                                }
                                render={
                                    isMobileGlassToolbar ? (
                                        <GlassButton
                                            size="bottom-bar"
                                            {...filtersButtonProps}
                                        />
                                    ) : (
                                        <Button
                                            variant="secondary"
                                            size="icon-sm"
                                            {...filtersButtonProps}
                                        />
                                    )
                                }
                            >
                                <ListFilterIcon
                                    size="16px"
                                    className={cn(
                                        'shrink-0',
                                        isMobileGlassToolbar
                                            ? MOBILE_GLASS_BOTTOM_ICON_CLASS
                                            : undefined,
                                    )}
                                />
                            </LazyTooltip>
                        </div>
                    ) : null}
                    {shouldEnableClearFilters &&
                    !props.hideFilterSidebarControls ? (
                        <div
                            className={cn(
                                'inline-flex',
                                'items-center',
                                'h-8',
                                'gap-0.5',
                                'p-0.5',
                                '',
                                '',
                                '',
                                '',
                                '',
                                '',
                                '',
                                '',
                                undefined,
                            )}
                        >
                            <LazyTooltip
                                placement="top"
                                offset={4}
                                content={'Clear Filters'}
                                render={
                                    isMobileGlassToolbar ? (
                                        <GlassButton
                                            size="bottom-bar"
                                            {...clearFiltersButtonProps}
                                        />
                                    ) : (
                                        <Button
                                            variant="secondary"
                                            size="icon-sm"
                                            {...clearFiltersButtonProps}
                                        />
                                    )
                                }
                            >
                                <XIcon
                                    size="16px"
                                    className={cn(
                                        'shrink-0',
                                        isMobileGlassToolbar
                                            ? MOBILE_GLASS_BOTTOM_ICON_CLASS
                                            : undefined,
                                    )}
                                />
                            </LazyTooltip>
                        </div>
                    ) : null}
                    {isSelectionCountInTopBar ? null : selectionCountControl}
                </div>
                <div
                    className={cn(
                        'flex-none',
                        'flex',
                        'items-center',
                        'gap-1.5',
                        // Empty once sort moves to the top bar; hidden so its gap adds no right padding.
                        isInTopBarActions &&
                            !shouldShowDashboardViewModeToggle &&
                            'hidden',
                    )}
                >
                    {isInTopBarActions ? null : sortControl}
                    {shouldShowDashboardViewModeToggle && (
                        <LazyTooltip
                            placement="top"
                            offset={4}
                            content={
                                isSortIconOnly
                                    ? state.viewMode === 'grid'
                                        ? 'Grid'
                                        : 'List'
                                    : undefined
                            }
                            render={
                                isMobileGlassToolbar ? (
                                    <GlassButton
                                        size="bottom-bar"
                                        {...viewModeButtonProps}
                                    />
                                ) : (
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        {...viewModeButtonProps}
                                    />
                                )
                            }
                        >
                            {state.viewMode === 'grid' ? (
                                <Grid2X2Icon
                                    className={cn(
                                        'shrink-0',
                                        isMobileGlassToolbar
                                            ? MOBILE_GLASS_BOTTOM_ICON_CLASS
                                            : undefined,
                                    )}
                                />
                            ) : (
                                <MenuIcon
                                    className={cn(
                                        'shrink-0',
                                        isMobileGlassToolbar
                                            ? MOBILE_GLASS_BOTTOM_ICON_CLASS
                                            : undefined,
                                    )}
                                />
                            )}
                            {isSortIconOnly
                                ? undefined
                                : state.viewMode === 'grid'
                                  ? 'Grid'
                                  : 'List'}
                        </LazyTooltip>
                    )}
                    {state.viewMode === 'grid' &&
                        isGridColumnDropdownOpen &&
                        gridColumnDropdownTarget != null && (
                            <>
                                {null}
                                <Menu
                                    {...searchOverlay19.rootProps}
                                    modal={false}
                                >
                                    <MenuPopup
                                        anchor={gridColumnDropdownTarget}
                                        {...searchOverlay19.positionProps}
                                        portalProps={
                                            searchOverlay19.portalProps
                                        }
                                        aria-label="Grid columns"
                                        {...searchOverlay19.popupProps}
                                        {...searchOverlay19.focusProps}
                                        {...searchOverlay19.menuPopupProps}
                                        data-grid-column-dropdown
                                        className={'w-32'}
                                    >
                                        {gridColumnDropdownItems.map(
                                            (item, index) => (
                                                <MenuItem
                                                    aria-current={
                                                        item.selected
                                                            ? true
                                                            : undefined
                                                    }
                                                    key={item.id ?? index}
                                                    closeOnClick={false}
                                                    disabled={item.disabled}
                                                    data-testid={item.testId}
                                                    onClick={item.action}
                                                >
                                                    {item.icon && (
                                                        <SourceIcon
                                                            icon={item.icon}
                                                        />
                                                    )}
                                                    {item.label}
                                                    {item.endAdornment}
                                                </MenuItem>
                                            ),
                                        )}
                                    </MenuPopup>
                                </Menu>
                            </>
                        )}
                    {/* Temporarily hidden while keeping share execution paths intact.
                     <ButtonComponent
                        type="tertiary"
                        size="sm"
                        icon="share"
                        label={
                            shouldCompactDashboardSearchInput
                                ? undefined
                                : 'Share'
                        }
                        ariaLabel="Share"
                        tooltip={
                            shouldCompactDashboardSearchInput
                                ? 'Share'
                                : undefined
                        }
                        disabled={isSharedSearchMode}
                        onClick={() => {
                            if (isSharedSearchMode) {
                                return
                            }
                             logic.openShareModal()
                        }}
                     />
                     */}
                    {!isDashboard && (
                        <LazyTooltip
                            placement="top"
                            offset={4}
                            content={'Search Dashboard'}
                            render={
                                <Button
                                    size={'sm'}
                                    onClick={logic.openDashboard}
                                    variant={'secondary'}
                                    aria-label={'Search Dashboard'}
                                />
                            }
                        >
                            {<HouseIcon size="16px" className="shrink-0" />}
                        </LazyTooltip>
                    )}
                </div>
            </div>
        ) : null
    const unifiedSearchComposer =
        showUnifiedFooter &&
        (!usesParentOwnedUnifiedSearchSurface ||
            shouldRenderUnifiedComposerExternally) ? (
            <div
                className={cn(
                    'flex',
                    'flex-col',
                    'gap-2',
                    'flex-1',
                    'min-w-0',
                    undefined,
                )}
            >
                <div
                    className={cn(
                        'w-full',
                        'max-w-full',
                        'flex-1',
                        'min-w-0',
                        'm-0',
                        undefined,
                    )}
                >
                    <UnifiedComposer
                        mode="search-composer"
                        minHeight="96px"
                        resizable={false}
                        modeToggle={
                            isSharedSearchMode ? (
                                <div
                                    aria-disabled={'true'}
                                    className={cn(
                                        'inline-flex',
                                        '',
                                        'pointer-events-none',
                                        '**:cursor-default',
                                        undefined,
                                    )}
                                >
                                    <AskSearchModeSwitch
                                        mode="search"
                                        onModeChange={() => undefined}
                                    />
                                </div>
                            ) : (
                                <AskSearchModeSwitch
                                    mode="search"
                                    onModeChange={logic.selectComposerAskMode}
                                />
                            )
                        }
                        filtersAction={
                            props.hideFilterSidebarControls ? undefined : (
                                <div
                                    className={cn(
                                        'flex',
                                        'items-center',
                                        'gap-1',
                                        undefined,
                                    )}
                                >
                                    <div
                                        className={cn(
                                            'inline-flex',
                                            'items-center',
                                            'h-8',
                                            'gap-0.5',
                                            'p-0.5',
                                            '',
                                            '',
                                            '',
                                            '',
                                            '',
                                            '',
                                            '',
                                            '',
                                            undefined,
                                        )}
                                    >
                                        {props.hideFilterToggleButton ? null : (
                                            <LazyTooltip
                                                placement="top"
                                                offset={4}
                                                content={
                                                    effectiveIsFiltersOpen
                                                        ? 'Close filters'
                                                        : 'Open filters'
                                                }
                                                render={
                                                    <span className="inline-flex" />
                                                }
                                            >
                                                <Button
                                                    variant={'ghost'}
                                                    size={'icon-xs'}
                                                    type={'button'}
                                                    aria-label={
                                                        effectiveIsFiltersOpen
                                                            ? 'Close filters'
                                                            : 'Open filters'
                                                    }
                                                    aria-expanded={
                                                        effectiveIsFiltersOpen
                                                    }
                                                    data-search-filters-toggle={
                                                        'true'
                                                    }
                                                    data-action-id={
                                                        'toggle-search-filters'
                                                    }
                                                    title={getNativeTitle(
                                                        effectiveIsFiltersOpen
                                                            ? 'Close filters'
                                                            : 'Open filters',
                                                    )}
                                                    onClick={
                                                        effectiveToggleFilters
                                                    }
                                                    className={cn(
                                                        'w-6',
                                                        'h-6',
                                                        'min-w-6',
                                                        undefined,
                                                    )}
                                                >
                                                    <ListFilterIcon
                                                        size="16px"
                                                        className="shrink-0"
                                                    />
                                                </Button>
                                            </LazyTooltip>
                                        )}
                                    </div>
                                    <SearchSelectionPrimaryAction
                                        selectionController={
                                            selectionController
                                        }
                                        isSharedSearchMode={isSharedSearchMode}
                                        useCompactLabel={
                                            isMobileSelectionAction ||
                                            shouldHideDashboardActionLabels
                                        }
                                        onOpen={(target) => {
                                            setMultiSelectActionButtonElement(
                                                target,
                                            )
                                            logic.setMultiSelectActionMenuOpen(
                                                true,
                                            )
                                        }}
                                    />
                                    {hasActiveSearchQuery && (
                                        <LazyTooltip
                                            placement="top"
                                            offset={4}
                                            content={getSearchResultPreviewModeTooltip(
                                                state.resultPreviewMode,
                                            )}
                                            render={
                                                <span className="inline-flex" />
                                            }
                                        >
                                            <Button
                                                size={'sm'}
                                                onClick={
                                                    logic.toggleResultPreviewMode
                                                }
                                                variant={'secondary'}
                                            >
                                                {state.resultPreviewMode ===
                                                'chunks'
                                                    ? 'Chunks'
                                                    : 'Original'}
                                            </Button>
                                        </LazyTooltip>
                                    )}
                                    {/* {props.displayContext === 'dashboard' && (
                                     <ButtonComponent
                                     type="tertiary"
                                     size="sm"
                                     icon="share"
                                     label="Share"
                                     disabled={isSharedSearchMode}
                                     onClick={() => {
                                        if (isSharedSearchMode) {
                                            return
                                        }
                                         setShareUrl(undefined)
                                        setShareErrorMessage(null)
                                        setShareCreationState('idle')
                                        setIsShareModalOpen(true)
                                     }}
                                     />
                                     )} */}
                                </div>
                            )
                        }
                        primaryAction={
                            <div
                                className={cn(
                                    'flex',
                                    'items-center',
                                    'gap-2',
                                    undefined,
                                )}
                            >
                                {!isDashboard && (
                                    <LazyTooltip
                                        placement="top"
                                        offset={4}
                                        content={'Open dashboard'}
                                        render={
                                            <span className="inline-flex" />
                                        }
                                    >
                                        <Button
                                            size={'icon-xs'}
                                            onClick={logic.openDashboard}
                                            variant={'ghost'}
                                        >
                                            <MaximizeIcon className="shrink-0" />
                                        </Button>
                                    </LazyTooltip>
                                )}
                                <LazyTooltip
                                    placement="top"
                                    offset={4}
                                    content={
                                        hasImportableDraftUrls
                                            ? 'Add content'
                                            : 'Enter to search'
                                    }
                                    render={<span className="inline-flex" />}
                                >
                                    <Button
                                        size={'icon-xs'}
                                        onClick={logic.submitDraftQuery}
                                        variant={'default'}
                                        aria-label={
                                            hasImportableDraftUrls
                                                ? 'Add content'
                                                : 'Search'
                                        }
                                    >
                                        <ArrowRightIcon className="shrink-0" />
                                    </Button>
                                </LazyTooltip>
                            </div>
                        }
                    >
                        {effectiveSearchComposerBody}
                    </UnifiedComposer>
                </div>
            </div>
        ) : null
    const dashboardSearchComposerOverlayStyle =
        shouldUseDashboardSearchComposerOverlay
            ? ({
                  '--memex-search-results-top-offset': `${dashboardSearchComposerOverlayHeight + (dashboardViewType === 'desktop' ? 0 : DASHBOARD_SEARCH_COMPOSER_MOBILE_CLEARANCE_PX)}px`,
              } as CSSProperties)
            : undefined
    const externalUnifiedComposer =
        shouldRenderUnifiedComposerExternally &&
        state.notesContentViewId == null &&
        unifiedSearchComposer != null
            ? createPortal(
                  <div
                      ref={externalUnifiedComposerMountRef}
                      data-testid={'search-external-unified-composer'}
                      className={cn(
                          'w-full',
                          'box-border',
                          'px-2 pt-2',
                          shouldUseDashboardSearchComposerOverlay &&
                              cn('min-h-26.5', 'isolate'),
                          isUnifiedComposerActive
                              ? cn(
                                    shouldUseDashboardSearchComposerOverlay
                                        ? cn(
                                              'absolute',
                                              'top-0',
                                              'left-0',
                                              'right-0',
                                              'z-20',
                                          )
                                        : 'relative',
                                    'visible',
                                    'pointer-events-auto',
                                )
                              : cn(
                                    'absolute',
                                    'inset-0',
                                    'invisible',
                                    'pointer-events-none',
                                ),
                          undefined,
                      )}
                  >
                      {unifiedSearchComposer}
                  </div>,
                  props.externalUnifiedComposerHost as HTMLElement,
              )
            : null
    const externalTopBarActions = isInTopBarActions
        ? createPortal(
              <>
                  {failedSavesControl}
                  {sortControl}
              </>,
              props.externalTopBarActionsHost as HTMLElement,
          )
        : null
    const externalTopBarLeading = isSelectionCountInTopBar
        ? createPortal(
              selectionCountControl,
              props.externalTopBarLeadingHost as HTMLElement,
          )
        : null
    const externalFilterSidebar = shouldRenderFilterSidebarExternally
        ? createPortal(searchFilterbar, externalFilterSidebarHost)
        : null
    const mobileFilterSidebar =
        shouldRenderFilterSidebarAsMobileBottomSheet &&
        typeof document !== 'undefined' ? (
            <MobileBottomSheetPortal
                portalContainer={props.shadowRoot ?? document.body}
                ariaLabel="Search filters"
                contentVariant="content"
                bodyPadding="none"
                panelHeight="90vh"
                panelTestId="dashboard-mobile-filter-sheet"
                onClose={effectiveToggleFilters}
            >
                {/* The drawer panel's scroll area is the only scroll container, so the tag list's virtualizer and its sticky search field follow it. */}
                <FilterSidebarSlot
                    sidebar={searchFilterSidebarProps}
                    layout="mobile"
                />
            </MobileBottomSheetPortal>
        ) : null
    const content = (
        <div
            className={cn(
                'flex',
                'h-full',
                'w-full',
                'relative',
                'min-h-0 min-w-0',
                props.disableResultsScroll &&
                    cn('h-auto', 'min-h-0', 'overflow-visible'),
                shouldDockFiltersInline && cn('items-stretch', 'gap-0'),
                isOverlaySelect && cn('overflow-hidden', 'bg-background'),
                undefined,
            )}
            style={dashboardSearchComposerOverlayStyle}
        >
            {!usesControlledFilterSidebar && searchFilterbar}
            <div
                ref={setContainerElement}
                data-drag-selection-active={
                    isDragSelectionActive ? 'true' : undefined
                }
                className={cn(
                    'relative',
                    'text-foreground',
                    'flex-1',
                    'min-h-0',
                    'w-full',
                    'flex',
                    'flex-col',
                    'overflow-hidden',
                    'z-2',
                    props.disableResultsScroll &&
                        cn(
                            'flex-none',
                            'h-auto',
                            'min-h-0',
                            'overflow-visible',
                        ),
                    isDragSelectionActive && cn('select-none'),
                    isOverlaySelect &&
                        cn(
                            'min-w-md',
                            'max-w-full',
                            'max-md:min-w-0',
                            'max-md:max-w-full',
                        ),
                    undefined,
                )}
            >
                <div
                    ref={setDragSelectionLassoElement}
                    className={cn(
                        'border bg-accent',
                        'absolute',
                        'left-0',
                        'top-0',
                        'w-0',
                        'h-0',
                        'box-border',
                        'z-10000',
                        'pointer-events-none',
                        'invisible',
                        '',
                        undefined,
                    )}
                />
                {inlineNotesContentViewId != null &&
                props.renderNotesInline !== false ? (
                    <>
                        <Button
                            variant={'ghost'}
                            onClick={() => logic.hideNotes()}
                            className={cn(
                                'w-full',
                                'justify-between',
                                'p-1 pr-3',
                                undefined,
                            )}
                            size={'default'}
                            aria-label={'Back to search results'}
                        >
                            <span
                                className={cn(
                                    'flex',
                                    'items-center',
                                    'gap-3.5',
                                    'min-w-0',
                                    undefined,
                                )}
                            >
                                <ChevronLeftIcon
                                    size="16px"
                                    className="shrink-0"
                                />
                                <span>Back</span>
                                {contentEntities[inlineNotesContentViewId] && (
                                    <span
                                        className={cn(
                                            'whitespace-nowrap',
                                            'overflow-hidden',
                                            'text-ellipsis',
                                            'flex-1',
                                            'min-w-0',
                                            undefined,
                                        )}
                                    >
                                        {getSearchEntityTitle(
                                            contentEntities[
                                                inlineNotesContentViewId
                                            ],
                                        )}
                                    </span>
                                )}
                            </span>
                        </Button>
                        <Suspense
                            fallback={
                                <div
                                    className={cn(
                                        'flex',
                                        'justify-center',
                                        'items-start',
                                        'pt-8',
                                        'h-full',
                                        'w-full',
                                        undefined,
                                    )}
                                >
                                    <Spinner
                                        role={'status'}
                                        aria-label={'Loading'}
                                    />
                                </div>
                            }
                        >
                            <NotesList
                                contentEntityId={inlineNotesContentViewId}
                                displayContext={props.displayContext}
                                dashboardViewType={dashboardViewType}
                                initialSidebarSection={
                                    state.initialNotesSidebarSection
                                }
                                sourceContext={inlineNotesSourceContext}
                                onOpenNestedNotes={logic.showNotes}
                                onSubmitNamedEntityFeedback={
                                    logic.submitNamedEntityFeedback
                                }
                            />
                        </Suspense>
                    </>
                ) : (
                    <>
                        {(state.isMultiSelectActionMenuOpen ||
                            state.isMultiSelectTagPickerOpen) && (
                            <SearchSelectionOverlays
                                selectionController={selectionController}
                                isSharedSearchMode={isSharedSearchMode}
                                isMultiSelectActionMenuOpen={
                                    state.isMultiSelectActionMenuOpen
                                }
                                isMultiSelectTagPickerOpen={
                                    state.isMultiSelectTagPickerOpen
                                }
                                dashboardViewType={dashboardViewType}
                                multiSelectActionBtnRef={
                                    multiSelectActionButtonElement
                                }
                                shadowRoot={props.shadowRoot}
                                onCloseActionMenu={() =>
                                    logic.setMultiSelectActionMenuOpen(false)
                                }
                                onOpenTagPicker={() =>
                                    logic.setMultiSelectTagPickerOpen(true)
                                }
                                onCloseTagPicker={() =>
                                    logic.setMultiSelectTagPickerOpen(false)
                                }
                                onToggleSelectionView={() =>
                                    void logic.toggleSelectionView()
                                }
                                onCopySelectedItems={() => {
                                    void logic.copySelectedResults()
                                }}
                                onAddSelectedToAi={() => {
                                    void logic.addSelectedToAi()
                                }}
                                onDeleteSelectedEntities={() => {
                                    void logic.deleteSelectedEntities()
                                }}
                                onClearSelection={() =>
                                    void logic.confirmClearSelection()
                                }
                                onAddTag={(tag) => {
                                    void logic.addTagsToSelectedEntities(
                                        tag.id,
                                        tag.name,
                                    )
                                }}
                            />
                        )}

                        {isMobilePhoneDashboard && (
                            <div
                                ref={mobilePullRefreshIndicatorRef}
                                aria-hidden={'true'}
                                data-testid={'mobile-pull-refresh-indicator'}
                                className={cn(
                                    'absolute',
                                    'inset-x-0',
                                    'top-(--memex-search-results-top-offset,10px)',
                                    'z-5',
                                    'flex',
                                    'justify-center',
                                    'pointer-events-none',
                                    'opacity-0',
                                    'invisible',
                                    undefined,
                                )}
                            >
                                <div
                                    className={cn(
                                        'flex',
                                        'items-center',
                                        'gap-1.5',
                                        'h-10.5',
                                        undefined,
                                    )}
                                >
                                    <RotateCwIcon
                                        size="20px"
                                        className="shrink-0"
                                    />
                                    <span className="text-xs text-muted-foreground">
                                        Refresh
                                    </span>
                                </div>
                            </div>
                        )}

                        <div
                            role="presentation"
                            ref={setSearchResultsScrollContainerElement}
                            onScroll={handleSearchResultsScroll}
                            onMouseDown={handleDragSelectionMouseDown}
                            onTouchStartCapture={
                                mobilePullRefreshLogic.handleTouchStart
                            }
                            onTouchMoveCapture={
                                mobilePullRefreshLogic.handleTouchMove
                            }
                            onTouchEndCapture={mobilePullRefreshLogic.finish}
                            onTouchCancelCapture={mobilePullRefreshLogic.finish}
                            data-testid={'search-results-scroll-container'}
                            data-pad-for-mobile-dashboard-footer={
                                shouldPadMobileDashboardResultsForFooter
                                    ? 'true'
                                    : undefined
                            }
                            className={cn(
                                'flex',
                                'flex-col',
                                'min-h-0 min-w-0',
                                props.disableResultsScroll
                                    ? 'flex-none h-auto overflow-visible'
                                    : 'flex-1 h-0 overflow-y-auto overflow-x-hidden',
                                'overscroll-y-contain',
                                'gap-3.5',
                                'w-full',
                                'box-border',
                                undefined,
                            )}
                            style={
                                {
                                    '--scroll-container-pb':
                                        '' +
                                        (props.isDashboardToolbarAtBottom
                                            ? 'var(--memex-search-results-bottom-offset, 72px)'
                                            : shouldPadMobileDashboardResultsForFooter
                                              ? isNativeAppShell()
                                                  ? 'calc(72px + var(--memex-native-safe-area-inset-bottom, 0px))'
                                                  : 'calc(72px + env(safe-area-inset-bottom, 0px))'
                                              : '0px') +
                                        '',
                                } as CSSProperties
                            }
                        >
                            {/* TopBarContainer intentionally disabled for manual removal check. */}

                            <div
                                data-testid={'search-results-inner-container'}
                                className={cn(
                                    'w-full',
                                    'box-border',
                                    'mt-(--memex-search-results-top-offset,2px)',
                                    'mb-(--scroll-container-pb)',
                                    resultsViewMode === 'list' &&
                                        !(
                                            props.displayContext === 'dashboard'
                                        ) &&
                                        cn('self-center', 'max-w-xl'),
                                    undefined,
                                )}
                            >
                                <UrlImportLiveRegion
                                    announcement={state.urlImportAnnouncement}
                                />
                                <DeferredSearchResultsPane
                                    Pane={SearchResultsPane}
                                    services={props.services}
                                    bgModules={props.bgModules}
                                    globalLogic={props.globalLogic}
                                    searchLogic={logic}
                                    events={props.events}
                                    savingContentEntityIds={
                                        globalState.savingContentEntityIds
                                    }
                                    searchResultReferencesByContentEntityId={
                                        state.searchResultReferencesByContentEntityId
                                    }
                                    currentUserId={currentUserId}
                                    deviceInfo={props.deviceInfo}
                                    searchResultDateFormat={
                                        searchResultDateFormat
                                    }
                                    hasShadowRoot={props.shadowRoot != null}
                                    shadowRoot={props.shadowRoot}
                                    selectionController={selectionController}
                                    allResults={allResults}
                                    resultsViewMode={resultsViewMode}
                                    gridLayout={gridLayout}
                                    actualNumColumns={actualNumColumns}
                                    selectedIndex={state.selectedIndex}
                                    hasFocusedResult={
                                        state.selectedIndex != null
                                    }
                                    snippets={state.snippets}
                                    sharedAssetUserId={sharedAssetUserId}
                                    isOverlaySelect={isOverlaySelect}
                                    isSharedSearchMode={isSharedSearchMode}
                                    resultPreviewMode={state.resultPreviewMode}
                                    selectedReferenceMode={
                                        state.selectedReferenceMode
                                    }
                                    isReferenceModeLoading={
                                        state.selectSummaryState === 'running'
                                    }
                                    selectOnlyResultInteractions={
                                        props.selectOnlyResultInteractions
                                    }
                                    displayContext={props.displayContext}
                                    resultCardEditorContext={
                                        props.resultCardEditorContext
                                    }
                                    resultsListGapPx={props.resultsListGapPx}
                                    fullWidthSingleColumnCards={
                                        props.fullWidthSingleColumnCards
                                    }
                                    disableResultCardActions={
                                        props.disableResultCardActions
                                    }
                                    maxMountedVirtualResultItems={
                                        props.maxMountedVirtualResultItems
                                    }
                                    dashboardCardViewType={
                                        dashboardCardViewType
                                    }
                                    overrideChatThreadClick={
                                        props.overrideChatThreadClick
                                    }
                                    currentContentEntityId={
                                        currentContentEntityId
                                    }
                                    suppressedAnnotationReferenceEntityIds={
                                        props.suppressedAnnotationReferenceEntityIds
                                    }
                                    isMobilePhoneDashboard={
                                        isMobilePhoneDashboard
                                    }
                                    isPhoneDashboardPreview={
                                        isPhoneDashboardPreview
                                    }
                                    isMobileOverlaySelect={
                                        isMobileOverlaySelect
                                    }
                                    isUnifiedSurface={props.isUnifiedSurface}
                                    useExternalInnerColumn={
                                        props.useExternalInnerColumn
                                    }
                                    contentEntitySetUpdateMode={
                                        props.contentEntitySet?.updateMode
                                    }
                                    loadState={resultsPaneLoadState}
                                    loadMoreState={state.loadMoreState}
                                    errorMessage={state.errorMessage}
                                    searchQualityWarning={
                                        state.searchQualityWarning
                                    }
                                    searchPaginationWarning={
                                        state.searchPaginationWarning
                                    }
                                    onSetUpAiSearch={aiSearchSetup.open}
                                    query={resultsQuery}
                                    filteredResultsCount={
                                        state.filteredResults.length
                                    }
                                    canLoadMore={state.canLoadMore}
                                    isSelectionViewActive={
                                        resultsListSelection.isSelectionViewActive
                                    }
                                    hideEndOfResultsFooter={
                                        props.hideEndOfResultsFooter
                                    }
                                    twitterClaimDashboardNotice={
                                        twitterClaimDashboardNotice
                                    }
                                    previewTwitterProfile={
                                        previewTwitterProfile
                                    }
                                    isClaimingTwitterAccount={
                                        state.claimTwitterAccountState ===
                                        'running'
                                    }
                                    loadMoreSentinelRef={loadMoreSentinelRef}
                                    resultCardActions={resultCardActions}
                                    addContentEntitiesToCache={
                                        logic.addContentEntitiesToCache
                                    }
                                    openVideoMiniPlayer={
                                        logic.openVideoMiniPlayer
                                    }
                                    emitEvent={logic.emitResultCardEvent}
                                    onRequestModeChange={
                                        props.onRequestModeChange
                                    }
                                    onClaimTwitterAccount={
                                        logic.claimTwitterAccount
                                    }
                                    onDeleteEntity={
                                        props.onDeleteResultEntity ??
                                        logic.deleteEntity
                                    }
                                    onSelectEntity={logic.selectResultEntity}
                                    getResultLinkUrl={
                                        props.onSelect == null &&
                                        props.displayContext === 'dashboard'
                                            ? logic.getResultLinkUrl
                                            : undefined
                                    }
                                    onFocusResultIndex={logic.focusResultIndex}
                                    onClearFocusedResultSelection={
                                        logic.clearFocusedResultSelection
                                    }
                                    onVisibleResultIdsChange={
                                        logic.setVisibleResultIds
                                    }
                                    onGridNavigationItemsChange={
                                        logic.setGridNavigationItems
                                    }
                                    onReferenceModeChange={
                                        logic.setSelectedReferenceMode
                                    }
                                    onDismissTwitterClaimDashboardNotice={
                                        logic.dismissTwitterClaimDashboardNotice
                                    }
                                    onOpenPromoLearnMore={
                                        logic.openPromoLearnMore
                                    }
                                    getResultCardOverrides={
                                        props.getResultCardOverrides
                                    }
                                    isResultEntityEditable={
                                        props.isResultEntityEditable
                                    }
                                    initialEditContentEntityId={
                                        props.initialEditContentEntityId
                                    }
                                    initialEditRequestKey={
                                        props.initialEditRequestKey
                                    }
                                    forceExpandedContentEntityIds={
                                        props.forceExpandedContentEntityIds
                                    }
                                    maxExpandedResultCardHeight={
                                        props.maxExpandedResultCardHeight
                                    }
                                    renderResultsHeader={
                                        props.renderResultsHeader
                                    }
                                    renderInitialEmptyState={
                                        shouldShowInitialEmptyState
                                            ? () =>
                                                  props.renderInitialEmptyState?.(
                                                      state.selectedContentScope,
                                                      !shouldShowInitialEmptyState,
                                                  )
                                            : undefined
                                    }
                                    renderLoadingState={
                                        props.renderLoadingState
                                    }
                                    scrollContainerRef={scrollContainerRef}
                                    scrollHost={innerViewLogic.scrollHost}
                                    navigationScrollRequest={
                                        navigationScrollRequest
                                    }
                                    onRegisterAnnotationEnterEdit={
                                        innerViewLogic.registerAnnotationEnterEditHandler
                                    }
                                    onRegisterAnnotationEditing={
                                        innerViewLogic.registerEditingAnnotation
                                    }
                                />
                            </div>
                        </div>
                    </>
                )}
            </div>
        </div>
    )

    const searchOverlay25 = useOverlay({
        kind: 'dialog',
        deferClose: true,
        isOpen: !!isOverlaySelect,
        onClose: props.onEscape,
        portalContainer: props.shadowRoot ?? undefined,
        documentSurface: props.shadowRoot ? 'injected' : 'owned',
    })
    if (isOverlaySelect) {
        return (
            <>
                <Dialog
                    {...searchOverlay25.rootProps}
                    {...searchOverlay25.modalProps}
                >
                    <DialogPopup
                        {...searchOverlay25.popupProps}
                        {...searchOverlay25.focusProps}
                        portalProps={searchOverlay25.portalProps}
                        aria-label={'Select content'}
                        showCloseButton={false}
                    >
                        <div
                            role="presentation"
                            onClick={(e) => e.stopPropagation()}
                            className={cn(
                                'max-w-full',
                                'w-full',
                                'h-160',
                                'max-h-full',
                                'flex',
                                'min-w-lg',
                                'flex-col',
                                'overflow-hidden',
                                'fade-in-0 slide-in-from-bottom-5 zoom-in-98',
                                'max-md:w-screen',
                                'max-md:max-w-screen',
                                'max-md:h-dvh',
                                'max-md:min-h-dvh',
                                undefined,
                            )}
                        >
                            {content}
                        </div>
                    </DialogPopup>
                </Dialog>
                <ConfirmationDialog logic={logic.plugins.confirmation} />
            </>
        )
    }
    return (
        <>
            {externalUnifiedComposer}
            {externalTopBarActions}
            {externalTopBarLeading}
            {externalFilterSidebar}
            {mobileFilterSidebar}
            {props.renderUnifiedSurface
                ? props.renderUnifiedSurface({
                      topBar:
                          isUnifiedComposerActive &&
                          state.notesContentViewId == null
                              ? dashboardSearchToolbar
                              : null,
                      content,
                  })
                : content}
            {state.isExternalAgentConnectionGateOpen ? (
                <ExternalAgentConnectionGate
                    isMobilePhone={
                        isMobilePhoneDashboard ||
                        props.isDashboardToolbarAtBottom === true
                    }
                    shadowRoot={props.shadowRoot}
                    initialAgentPlugin={
                        state.externalAgentConnectionGateProvider ?? undefined
                    }
                    initialAgentConnectionEstablished={
                        state.isExternalAgentConnectionGateSubscriptionConnected
                    }
                    onConnected={logic.resumeExternalAgentRequest}
                    onClose={logic.closeExternalAgentConnectionGate}
                />
            ) : null}
            {state.isShareModalOpen && (
                <SearchShareModal
                    isOpen={state.isShareModalOpen}
                    onClose={logic.closeShareModal}
                    onCreateLink={logic.createSharedSearchLink}
                    onCopyLink={logic.copySharedSearchLink}
                    existingLinks={state.sharedLinks}
                    existingLinksLoadState={
                        state.sharedLinksLoadState === 'pristine'
                            ? 'success'
                            : state.sharedLinksLoadState
                    }
                    existingLinksError={state.sharedLinksLoadError}
                    deletingSharedResourceId={state.deletingSharedResourceId}
                    buildExistingLinkUrl={
                        logic.buildPublicSharedSearchUrlForLink
                    }
                    onCopyExistingLink={logic.copyExistingSharedSearchLink}
                    onDeleteExistingLink={logic.deleteExistingSharedSearchLink}
                    onUpdateExistingLink={logic.updateExistingSharedSearchLink}
                    title={state.shareTitle}
                    description={state.shareDescription}
                    onTitleChange={logic.setShareTitle}
                    onDescriptionChange={logic.setShareDescription}
                    definition={currentSharedDefinition}
                    canCreateLink={canShareCurrentSearch}
                    hasEquivalentPublicLink={hasEquivalentPublicSharedLink}
                    shareUrl={state.shareUrl}
                    creationState={
                        state.shareCreationState === 'pristine'
                            ? 'idle'
                            : state.shareCreationState
                    }
                    errorMessage={state.shareCreationError}
                />
            )}
            {aiSearchSetupState.open && (
                <AiSearchSetupDialog logic={aiSearchSetup} />
            )}
            <ConfirmationDialog logic={logic.plugins.confirmation} />
        </>
    )
}
