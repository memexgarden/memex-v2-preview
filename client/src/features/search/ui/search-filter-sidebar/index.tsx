import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'
import type { KeyboardEvent, ReactNode, SyntheticEvent } from 'react'
import { RowSearchField } from './row-search-field'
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

import {
    SegmentedControl,
    SegmentedControlItem,
} from '@/features/core/ui/coss/segmented-control'
import {
    Menu,
    MenuPopup,
    MenuItem,
} from '@/features/core/ui/components/responsive-menu'
import {
    Select,
    SelectTrigger,
    SelectValue,
    SelectPopup,
    SelectItem,
} from '@/features/core/ui/components/responsive-select'
import { SearchSelectOverlayLogic } from './../search-container/search-select-overlay-logic'

import { cn } from '@/features/core/ui/coss/lib/utils'

import { Button } from '@/features/core/ui/coss/button'
import { Badge } from '@/features/core/ui/coss/badge'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'

import { Input } from '@/features/core/ui/coss/input'
import {
    InputGroup,
    InputGroupAddon,
    InputGroupInput,
} from '@/features/core/ui/coss/input-group'
import { ScrollArea } from '@/features/core/ui/coss/scroll-area'

import type { IconSource } from '@/features/icons/types'

import { Spinner } from '@/features/core/ui/coss/spinner'
import { RetainedFoldPanel } from '@/features/core/ui/registry/fold/retained-fold-panel'
import { SourceIcon } from '@/features/icons/source-icon'
import type {
    ContentType,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import type { NamedEntityFilterOption } from '@app/common/features/named-entities/types'
import type { LibraryResourceSnapshot } from '@app/common/features/library-resources/types'
import {
    collectPositiveViewExpressionTagIds,
    type ViewListItem,
} from '@app/common/features/views/types'

import { MultiSelectContentTypePills } from '@/features/core/ui/components/supported-content-pills'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { useUIContext } from '@/ui-scripts/context-provider'
import { ResolvedImage } from '@/features/image-support/ui/resolved-image'
import { getFaviconByUrl } from '@/utils/favicon'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { TagPicker } from '@/features/tag-picker/ui'
import { TagsFilterSectionPicker } from './tags-filter-section'
import {
    ViewOptionsList,
    getViewRowElementId,
    getViewsMatchingQuery,
} from '@/features/views'
import {
    ResourcePickerList,
    type ResourcePickerRow,
} from '@/features/resource-picker/ui'
import {
    CONTEXT_SIDEBAR_WIDTH,
    ContextSidebarShell,
    getContextSidebarSurface,
    type ContextSidebarSurface,
} from '@/features/context-sidebar/ui'
import { ResourceRow } from '@/features/core/ui/components/resource-row'
import {
    Tree,
    TreeGroup,
    TreeItemExpander,
} from '@/features/core/ui/project-registry/tree/tree'
import { SearchDateField } from '../search-container/search-date-field'
import {
    SEARCH_RESULTS_GRID_MIN_COLUMNS,
    type DashboardFilterSidebarMode,
} from '../search-container/logic'
import {
    type DashboardContentScope,
    type DashboardLibrarySource,
    type DashboardViewFilterOperator,
    type FilterSidebarGroupKey,
    type FilterSectionKey,
    type SearchFilterRelativeTimeRange,
    getDashboardContentScopeSources,
    parseCustomSearchFilterRelativeTimeRange,
} from '../search-container/filter-sidebar-model'
import { areSearchContentTypeFiltersDefault } from '../search-container/filter-scope-expression'
import {
    type TagFilterMatchMode,
    TAG_FILTER_MATCH_MODE_LABELS,
    getNextTagFilterMatchMode,
} from '../search-container/tag-filter-match-mode'
import { useLogic } from '@/features/core/logic/use-logic'
import {
    useLogicState,
    type LogicStateStore,
} from '@/features/core/logic/use-logic-state'
import type { SearchFilterFoldingState } from '../search-container/filter-folding-logic'

import {
    SearchFilterSidebarLogic,
    getDomainRowId,
    getNamedEntityRowId,
    getXPostRefinementTagIds,
    X_POST_SAVE_TYPE_FILTERS,
    isLibraryResourceLoading,
} from './search-filter-sidebar-logic'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import {
    ChevronDownIcon,
    ChevronRightIcon,
    ChevronUpIcon,
    ClockIcon,
    EyeIcon,
    LibraryIcon,
    ListFilterIcon,
    MenuIcon,
    PlusIcon,
    SearchIcon,
    SmileIcon,
    UsersIcon,
    XIcon,
} from '@/features/icons'

export const SEARCH_FILTER_SIDEBAR_WIDTH = CONTEXT_SIDEBAR_WIDTH
export type ResolvedDashboardFilterSidebarMode =
    | 'locked'
    | 'overlay'
    | DashboardFilterSidebarMode
    | 'fullscreen'
const MAX_COLLAPSED_VIEW_COUNT = 10
export interface SearchFilterSidebarProps {
    displayContext?: 'overlay-select' | 'dashboard' | 'sidebar'
    filterPosition?: 'left' | 'right'
    imageResolverBgModules?: ExtUIContextType['bgModules']
    isOpen: boolean
    mode?: ResolvedDashboardFilterSidebarMode
    isDockedInline: boolean
    isOverlaySelect: boolean
    touchMode?: boolean
    showViewModeFilter: boolean
    dateTimePickerMode: 'custom' | 'native'
    canShareViews?: boolean
    canUseNamedEntityIndexing?: boolean
    filterFolding: SearchFilterFoldingStore
    values: {
        startDate?: number
        endDate?: number
        relativeTimeRange: SearchFilterRelativeTimeRange
        contentTypes: ContentType[]
        excludedContentTypes: ContentType[]
        selectedTagIds: string[]
        selectedNamedEntityIds: string[]
        selectedDomains: string[]
        domainQuery: string
        domainOptions: string[]
        domainHasMore: boolean
        isLoadingDomains: boolean
        namedEntityQuery: string
        namedEntityOptions: NamedEntityFilterOption[]
        namedEntityHasMore: boolean
        isLoadingMoreNamedEntities: boolean
        loadMoreNamedEntityFiltersError?: string | null
        tagFilterMode: TagFilterMatchMode
        viewMode: 'list' | 'grid'
        gridMaxColumnCount: number | null
        gridColumnCount: number
        availableViews: ViewListItem[]
        selectedViewId?: string
        selectedContentScope: DashboardContentScope
        viewsLoadState?: TaskState
        /** Load state of the library's tags and folders, which My Library lists. */
        libraryLoadState?: TaskState
        libraryResources?: LibraryResourceSnapshot
        tagEntitiesById?: Record<string, TagEntity>
        viewTagEntities?: TagEntity[]
        selectedViewTagIds?: string[]
        viewContentTypes?: ContentType[]
        viewExcludedContentTypes?: ContentType[]
        viewSearchTerms?: string
        viewTimeRange?: {
            start?: number
            end?: number
        }
        viewFilterOperators?: {
            contentTypes: DashboardViewFilterOperator[]
            tags: DashboardViewFilterOperator[]
            timeRange: DashboardViewFilterOperator[]
        }
        viewTimeRangeErrorMessage: string | null
    }
    locks: {
        isSharedSearchMode: boolean
        isSharedStartDateLocked: boolean
        isSharedEndDateLocked: boolean
        isSharedContentTypesLocked: boolean
        isSharedTagsLocked: boolean
        sharedContentTypeScope?: ContentType[]
    }
    actions: {
        toggleOpen: () => void
        onMouseLeave?: () => void
        toggleCollapsedGroup: (group: FilterSidebarGroupKey) => void
        toggleCollapsedSection: (section: FilterSectionKey) => void
        toggleCollapsedSections: (sections: readonly FilterSectionKey[]) => void
        setStartDate: (value?: number) => void | Promise<void>
        setEndDate: (value?: number) => void | Promise<void>
        setRelativeTimeRange: (
            range: SearchFilterRelativeTimeRange,
        ) => void | Promise<void>
        toggleContentType: (type: ContentType) => void | Promise<void>
        toggleTagId: (tagId: string) => void | Promise<void>
        toggleXPostSaveTypeTag: (tagId: string) => void | Promise<void>
        setNamedEntityQuery: (query: string) => void
        setDomainQuery: (query: string) => void
        toggleDomain: (domain: string) => void | Promise<void>
        loadMoreDomains: () => void | Promise<void>
        toggleNamedEntityId: (namedEntityId: string) => void | Promise<void>
        loadMoreNamedEntities: () => void | Promise<void>
        cycleTagFilterMode: () => void | Promise<void>
        addTagToSearchResult?: (
            contentId: string,
            tagId: string,
            tagName: string,
        ) => void | Promise<void>
        addTagsToSearchResult?: (
            contentId: string,
            tagIds: string[],
        ) => void | Promise<void>
        setViewMode: (viewMode: 'list' | 'grid') => void
        setGridMaxColumnCount: (gridMaxColumnCount: number) => void
        selectView: (viewId?: string) => void | Promise<void>
        selectContentScope: (
            scope: DashboardContentScope,
            options?: {
                resetTagFilters?: boolean
            },
        ) => void | Promise<void>
        selectLibrarySource?: (
            source: DashboardLibrarySource,
            options?: {
                additive?: boolean
            },
        ) => void | Promise<void>
        clearFilterSelections: () => void | Promise<void>
        /** Resets the Filters section's filters; keeps the selected view and the library source. */
        clearFilterSectionSelections: () => void | Promise<void>
        /** Resets one filter section to its default. */
        clearFilterSection: (
            section: Extract<
                FilterSectionKey,
                | 'timeRange'
                | 'contentTypes'
                | 'domains'
                | 'namedEntities'
                | 'tags'
            >,
        ) => void | Promise<void>
        shareView?: (view: ViewListItem) => void
        addViewToAIChat?: (view: ViewListItem) => void
        editView?: (view: ViewListItem) => void
        saveAsView?: () => void
        preloadViewsEditor?: () => void
    }
}
const RELATIVE_TIME_RANGE_OPTIONS: Array<{
    id: SearchFilterRelativeTimeRange
    label: string
}> = [
    {
        id: 'all-time',
        label: 'All time',
    },
    {
        id: 'today',
        label: 'Today',
    },
    {
        id: 'last-week',
        label: 'Last 7 days',
    },
    {
        id: 'last-30d',
        label: 'Last 30 days',
    },
    {
        id: 'last-48h',
        label: 'Last 48 hours',
    },
    {
        id: 'last-month',
        label: 'Last month',
    },
    {
        id: 'last-year',
        label: 'Last year',
    },
]
function formatRelativeTimeRangeLabel(
    range: SearchFilterRelativeTimeRange,
): string {
    const fixedOption = RELATIVE_TIME_RANGE_OPTIONS.find(
        (option) => option.id === range,
    )
    if (fixedOption != null) {
        return fixedOption.label
    }
    const customRange = parseCustomSearchFilterRelativeTimeRange(range)
    if (customRange == null) {
        return 'All time'
    }
    return `Last ${customRange.amount} ${customRange.unit}`
}
function formatViewDate(timestamp: number): string {
    return new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
    }).format(new Date(timestamp))
}
function formatFilterOperatorPillLabel(
    operators?: DashboardViewFilterOperator[],
): string | undefined {
    if (!operators?.length) {
        return undefined
    }
    return [...new Set(operators)].join('/')
}
function isMineView(view: ViewListItem): boolean {
    return view.accessRole === 'owner'
}
function getLibrarySourceIcon(source: DashboardLibrarySource): IconSource {
    if (source === 'library') {
        return LibraryIcon
    }
    return EyeIcon
}
type SearchFilterFoldingStore = LogicStateStore<SearchFilterFoldingState>
/**
 * The search field above the Domains and Named Entities lists. The arrow
 * keys move through the list while focus stays in the field.
 */
const FilterOptionSearchField = (props: {
    ariaLabel: string
    placeholder: string
    value: string
    touchMode?: boolean
    /** The `id` of the row the arrow keys reached. */
    activeDescendantId?: string
    onChange: (value: string) => void
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void
}) => (
    <InputGroup>
        <InputGroupInput
            aria-label={props.ariaLabel}
            placeholder={props.placeholder}
            value={props.value}
            size={props.touchMode ? 'default' : 'sm'}
            aria-activedescendant={props.activeDescendantId}
            onChange={(event) => props.onChange(event.target.value)}
            onKeyDown={props.onKeyDown}
            onKeyUp={(event) => event.stopPropagation()}
        />
    </InputGroup>
)
const FilterTreeRow = (props: {
    depth: number
    expanded: boolean
    title: string
    trailingContent?: ReactNode
    hoverActions?: ReactNode
    touchMode?: boolean
    sectionId?: string
    onToggle: (event: SyntheticEvent) => void
}) => {
    return (
        <ResourceRow
            itemType="folder"
            title={props.title}
            role="treeitem"
            // Keep the tree level for screen readers without adding an indent column.
            className="select-none"
            inset
            sectionHeader
            depth={0}
            aria-level={props.depth + 1}
            tabIndex={0}
            aria-expanded={props.expanded}
            // The ghost Button's `data-pressed` look is its hover background: an unfolded section keeps it.
            data-pressed={props.expanded ? '' : undefined}
            data-section-id={props.sectionId}
            touchMode={props.touchMode === true}
            leadingControl={
                <TreeItemExpander
                    expanded={props.expanded}
                    label={`folder "${props.title}"`}
                    onToggle={props.onToggle}
                />
            }
            trailingContent={props.trailingContent}
            hoverActions={props.hoverActions}
            onClick={props.onToggle}
        />
    )
}
const FilterGroupToggleIcon = (props: {
    filterFolding: SearchFilterFoldingStore
    group: FilterSidebarGroupKey
}) => {
    const filterFoldingState = useLogicState(props.filterFolding)
    const isCollapsed = filterFoldingState.collapsedGroups[props.group]
    return isCollapsed ? <ChevronRightIcon /> : <ChevronDownIcon />
}
/** The top-level Filters row: the same `ResourceRow` wiring as the Library and Views rows (`content-scope`, active, toggle in the leading control). */
const FilterGroupRow = (props: {
    filterFolding: SearchFilterFoldingStore
    group: FilterSidebarGroupKey
    title: string
    hoverActions?: ReactNode
    /** Shown while the row is not hovered or focused, in place of the hover actions. */
    idleTrailingContent?: ReactNode
    touchMode?: boolean
    onToggle: (event: SyntheticEvent) => void
}) => {
    const filterFoldingState = useLogicState(props.filterFolding)
    return (
        <ResourceRow
            itemType="content-scope"
            size="xl"
            title={props.title}
            className="select-none"
            role="treeitem"
            depth={0}
            tabIndex={0}
            aria-expanded={!filterFoldingState.collapsedGroups[props.group]}
            touchMode={props.touchMode === true}
            data-library-source-row={props.group}
            data-library-source-has-leading-alternative="true"
            leadingControl={
                <span
                    className={cn(
                        'relative flex size-7 shrink-0 items-center justify-center sm:size-6',
                        undefined,
                    )}
                >
                    <span
                        aria-hidden={'true'}
                        className={cn(
                            'pointer-events-none absolute inset-0 inline-flex items-center justify-center pointer-fine:group-hover:invisible [[data-library-source-has-leading-alternative=true][data-resource-row-touch-actions-visible=true]_&]:invisible',
                            undefined,
                        )}
                    >
                        <ListFilterIcon className="shrink-0" />
                    </span>
                    <Button
                        variant="ghost"
                        size="icon-xs"
                        type={'button'}
                        aria-label={`Toggle ${props.title}`}
                        title={`Toggle ${props.title}`}
                        onClick={(event) => {
                            event.stopPropagation()
                            props.onToggle(event)
                        }}
                        className={cn(
                            'relative z-1 invisible pointer-events-none pointer-fine:group-hover:visible pointer-fine:group-hover:pointer-events-auto [[data-library-source-row][data-resource-row-touch-actions-visible=true]_&]:visible [[data-library-source-row][data-resource-row-touch-actions-visible=true]_&]:pointer-events-auto',
                            undefined,
                        )}
                    >
                        <FilterGroupToggleIcon
                            filterFolding={props.filterFolding}
                            group={props.group}
                        />
                    </Button>
                </span>
            }
            hoverActions={props.hoverActions}
            trailingContent={props.idleTrailingContent}
            hideTrailingOnHover={props.idleTrailingContent != null}
            onClick={props.onToggle}
        />
    )
}
const FilterSectionRow = (props: {
    filterFolding: SearchFilterFoldingStore
    section: FilterSectionKey
    title: string
    trailingContent?: ReactNode
    hoverActions?: ReactNode
    touchMode?: boolean
    onToggle: (event: SyntheticEvent) => void
}) => {
    const filterFoldingState = useLogicState(props.filterFolding)
    return (
        <FilterTreeRow
            depth={1}
            expanded={!filterFoldingState.collapsedSections[props.section]}
            title={props.title}
            trailingContent={props.trailingContent}
            hoverActions={props.hoverActions}
            touchMode={props.touchMode}
            sectionId={props.section}
            onToggle={props.onToggle}
        />
    )
}
const FilterSectionBody = (props: {
    filterFolding: SearchFilterFoldingStore
    section: FilterSectionKey
    children: ReactNode
}) => {
    const filterFoldingState = useLogicState(props.filterFolding)
    return (
        <RetainedFoldPanel
            className="mb-2"
            open={!filterFoldingState.collapsedSections[props.section]}
        >
            <div className="px-3 pt-2 pb-6">
                <TreeGroup>{props.children}</TreeGroup>
            </div>
        </RetainedFoldPanel>
    )
}
const FilterGroupContent = (props: {
    filterFolding: SearchFilterFoldingStore
    group: FilterSidebarGroupKey
    children: ReactNode
}) => {
    const filterFoldingState = useLogicState(props.filterFolding)
    return (
        <RetainedFoldPanel
            open={!filterFoldingState.collapsedGroups[props.group]}
        >
            <TreeGroup>{props.children}</TreeGroup>
        </RetainedFoldPanel>
    )
}
const FilterSectionPanel = (props: {
    filterFolding: SearchFilterFoldingStore
    section: FilterSectionKey
    children: ReactNode
}) => {
    const filterFoldingState = useLogicState(props.filterFolding)
    return (
        <RetainedFoldPanel
            open={!filterFoldingState.collapsedSections[props.section]}
        >
            {props.children}
        </RetainedFoldPanel>
    )
}
const FilterSectionToggleIcon = (props: {
    filterFolding: SearchFilterFoldingStore
    section: FilterSectionKey
}) => {
    const filterFoldingState = useLogicState(props.filterFolding)
    const isCollapsed = filterFoldingState.collapsedSections[props.section]
    return isCollapsed ? <ChevronRightIcon /> : <ChevronDownIcon />
}
export const SearchFilterSidebar = (props: SearchFilterSidebarProps) => {
    const isDashboard = props.displayContext === 'dashboard'
    return (
        <ContextSidebarShell
            displayContext={props.displayContext}
            filterPosition={props.filterPosition}
            isOpen={props.isOpen}
            mode={isDashboard ? props.mode : undefined}
            isDockedInline={props.isDockedInline}
            isOverlaySelect={props.isOverlaySelect}
            overlaySelectCloseLabel="Close Filters"
            outsideClickLayerTestId="search-filter-sidebar-outside-click-layer"
            outsideClickIgnoreSelector="[data-search-filters-toggle='true'], [data-dashboard-mode-toggle='true']"
            onToggleOpen={props.actions.toggleOpen}
            onMouseLeave={props.actions.onMouseLeave}
        >
            <SearchFilterSidebarContent
                {...props}
                hasHeader={false}
                surface={getContextSidebarSurface({
                    displayContext: props.displayContext,
                    mode: isDashboard ? props.mode : undefined,
                    isDockedInline: props.isDockedInline,
                    isOverlaySelect: props.isOverlaySelect,
                })}
            />
        </ContextSidebarShell>
    )
}
export type SearchFilterSidebarContentProps = Omit<
    SearchFilterSidebarProps,
    | 'displayContext'
    | 'filterPosition'
    | 'mode'
    | 'isDockedInline'
    | 'isOverlaySelect'
> & {
    hasHeader?: boolean
    noTopPadding?: boolean
    /** The background behind the content, which the sticky tag search field repeats. Defaults to the sidebar's. */
    surface?: ContextSidebarSurface
}
export const SearchFilterSidebarContent = (
    props: SearchFilterSidebarContentProps,
) => {
    const context = useUIContext()
    const tagsStore = context.globalLogic.plugins.tags
    const tagsState = useLogicState(tagsStore)
    const logicInputs1: ConstructorParameters<
        typeof SearchFilterSidebarLogic
    >[0]['initialInputs'] = {
        props,
    }
    const { logic, state } = useLogic({
        LogicClass: SearchFilterSidebarLogic,
        deps: { storage: {}, services: {}, api: {}, tagsStore },
        inputs: logicInputs1,
    })
    // Destructured so the compiler does not type `logic` as a ref.
    const {
        setContentElement,
        setRelativeTimeRangeButtonElement,
        setDomainListElement,
        setNamedEntityListElement,
    } = logic
    const {
        areSelectedViewsExpanded,
        favouritesQuery,
        isFavouritesAddPinned,
        isFavouritesSearchOpen,
        isViewsSearchOpen,
        viewsQuery,
        customRelativeTimeAmount,
        customRelativeTimeUnit,
        isCustomRelativeTimeRangeOpen,
        isRelativeTimeRangeOpen,
        isViewsListExpanded,
        relativeTimeRangeButtonElement,
        relativeTimeRangeMenuWidth,
        viewListScope,
    } = state
    const hasHeader = props.hasHeader ?? false
    const autoGridColumnCount = props.values.gridColumnCount
    const displayedGridColumnCount = Math.min(
        props.values.gridMaxColumnCount ?? autoGridColumnCount,
        autoGridColumnCount,
    )
    /** "This page" search ignores the tag, view and Filters section filters, so they show as inactive; their values stay for the other scopes. */
    const isPageScope = props.values.selectedContentScope === 'page'
    const renderFilterSection = (params: {
        group: FilterSidebarGroupKey
        id: FilterSectionKey
        title: ReactNode
        filterTypeLabel?: string
        filterTypeTooltip?: string
        action?: ReactNode
        /** Set while the section has an active filter: shows a permanent clear button at the end of the row. */
        onClear?: () => void | Promise<void>
        children: ReactNode
    }) => {
        // "This page" search applies only the view mode.
        if (isPageScope && params.id !== 'viewMode') {
            return null
        }
        return (
            <>
                <FilterSectionRow
                    filterFolding={props.filterFolding}
                    section={params.id}
                    title={String(params.title)}
                    trailingContent={
                        params.filterTypeLabel || params.onClear ? (
                            <span className="inline-flex items-center gap-1">
                                {params.filterTypeLabel ? (
                                    <Badge
                                        variant="secondary"
                                        title={params.filterTypeTooltip}
                                    >
                                        {params.filterTypeLabel}
                                    </Badge>
                                ) : null}
                                {params.onClear
                                    ? renderClearButton(
                                          `Clear ${String(params.title).toLowerCase()}`,
                                          params.onClear,
                                      )
                                    : null}
                            </span>
                        ) : undefined
                    }
                    hoverActions={params.action}
                    touchMode={props.touchMode}
                    onToggle={(event) =>
                        logic.handleSectionTitleClick(
                            event.nativeEvent,
                            params.group,
                            params.id,
                        )
                    }
                />
                <FilterSectionBody
                    filterFolding={props.filterFolding}
                    section={params.id}
                >
                    {params.children}
                </FilterSectionBody>
            </>
        )
    }
    const isTimeRangeLocked =
        props.locks.isSharedStartDateLocked || props.locks.isSharedEndDateLocked
    const viewAllowedContentTypes = [
        ...(props.values.viewContentTypes ?? []),
        ...(props.values.viewExcludedContentTypes ?? []),
    ]
    const allowedContentTypes = viewAllowedContentTypes.length
        ? viewAllowedContentTypes
        : props.locks.sharedContentTypeScope
    const selectedViewHasContentTypeFilter =
        props.values.selectedViewId != null &&
        ((props.values.viewContentTypes?.length ?? 0) > 0 ||
            (props.values.viewExcludedContentTypes?.length ?? 0) > 0)
    const selectedViewHasTagFilter =
        props.values.selectedViewId != null &&
        ((props.values.viewTagEntities?.length ?? 0) > 0 ||
            props.values.selectedViewTagIds?.some(
                (tagId) =>
                    (props.values.tagEntitiesById ?? tagsState.tagEntities)[
                        tagId
                    ] != null,
            ) === true)
    const selectedViewSearchTerms = props.values.viewSearchTerms?.trim()
    const selectedViewHasSearchTerms =
        props.values.selectedViewId != null &&
        selectedViewSearchTerms != null &&
        selectedViewSearchTerms.length > 0
    const selectedViewHasTimeRangeFilter =
        props.values.selectedViewId != null &&
        (props.values.viewTimeRange?.start != null ||
            props.values.viewTimeRange?.end != null)
    const contentTypeFilterOperatorLabel = selectedViewHasContentTypeFilter
        ? formatFilterOperatorPillLabel(
              props.values.viewFilterOperators?.contentTypes,
          )
        : undefined
    const xPostRefinementTagIds = props.values.tagEntitiesById
        ? getXPostRefinementTagIds(props.values.tagEntitiesById)
        : state.cachedXPostRefinementTagIds
    const xPostRefinementOptions = X_POST_SAVE_TYPE_FILTERS.flatMap(
        ({ type, label }) => {
            const id = xPostRefinementTagIds[type]
            return id != null
                ? [
                      {
                          id,
                          label,
                          selected: props.values.selectedTagIds.includes(id),
                      },
                  ]
                : []
        },
    )
    const tagFilterOperatorLabel = selectedViewHasTagFilter
        ? formatFilterOperatorPillLabel(props.values.viewFilterOperators?.tags)
        : undefined
    const tagFilterModeLabel =
        TAG_FILTER_MATCH_MODE_LABELS[props.values.tagFilterMode]
    const nextTagFilterModeLabel =
        TAG_FILTER_MATCH_MODE_LABELS[
            getNextTagFilterMatchMode(props.values.tagFilterMode)
        ]
    const timeRangeFilterOperatorLabel = selectedViewHasTimeRangeFilter
        ? formatFilterOperatorPillLabel(
              props.values.viewFilterOperators?.timeRange,
          )
        : undefined
    const browsableViews = props.values.availableViews
    const hasViews = browsableViews.length > 0
    const isViewsLoading = isLibraryResourceLoading(props.values.viewsLoadState)
    const isLibraryLoading = isLibraryResourceLoading(
        props.values.libraryLoadState ?? tagsState.foldersLoadState,
    )
    const selectedViews = props.values.selectedViewId
        ? browsableViews.filter(
              (view) => view.id === props.values.selectedViewId,
          )
        : []
    const mineViews = browsableViews.filter(isMineView)
    const sharedViews = browsableViews.filter((view) => !isMineView(view))
    const visibleViews = viewListScope === 'mine' ? mineViews : sharedViews
    const hasBrowsableViews = browsableViews.length > 0
    const showViewOwnershipToggle =
        mineViews.length > 0 && sharedViews.length > 0
    const effectiveVisibleViews =
        showViewOwnershipToggle || visibleViews.length > 0
            ? visibleViews
            : browsableViews
    const shouldTruncateVisibleViews =
        effectiveVisibleViews.length > MAX_COLLAPSED_VIEW_COUNT
    const displayedViews = isViewsListExpanded
        ? effectiveVisibleViews
        : effectiveVisibleViews.slice(0, MAX_COLLAPSED_VIEW_COUNT)
    const viewRowTagEntityById = new Map<string, TagEntity>()
    for (const view of [...displayedViews, ...selectedViews]) {
        for (const tagId of collectPositiveViewExpressionTagIds(
            view.scope.expression,
        )) {
            const tag = (props.values.tagEntitiesById ?? tagsState.tagEntities)[
                tagId
            ]
            if (tag != null) {
                viewRowTagEntityById.set(tagId, tag)
            }
        }
    }
    for (const tag of props.values.viewTagEntities ?? []) {
        viewRowTagEntityById.set(tag.id, tag)
    }
    const viewRowTagEntities = Array.from(viewRowTagEntityById.values())
    const contentScopeSourceIds = props.values.selectedViewId
        ? []
        : getDashboardContentScopeSources(props.values.selectedContentScope)
    const selectedLibrarySourceIds = contentScopeSourceIds.filter((source) => {
        if (source === 'library' && props.values.selectedTagIds.length > 0) {
            return false
        }
        return true
    })
    const sourceSelectedTagIds =
        props.values.selectedViewId == null && !isPageScope
            ? props.values.selectedTagIds
            : []
    const hasActiveContentTypeFilters = props.locks.isSharedSearchMode
        ? props.values.contentTypes.length > 0 ||
          props.values.excludedContentTypes.length > 0
        : !areSearchContentTypeFiltersDefault({
              contentTypes: props.values.contentTypes,
              excludedContentTypes: props.values.excludedContentTypes,
          })
    const hasNonDefaultLibraryFilterSelections =
        !isPageScope &&
        (props.values.selectedViewId != null ||
            props.values.selectedContentScope !== 'library' ||
            props.values.selectedTagIds.length > 0 ||
            props.values.tagFilterMode !== 'any' ||
            hasActiveContentTypeFilters ||
            props.values.selectedDomains.length > 0 ||
            props.values.startDate != null ||
            props.values.endDate != null ||
            props.values.relativeTimeRange !== 'all-time')
    /**
     * Whether time, content type, domain, named entity, or tag filters
     * differ from their defaults outside page scope.
     */
    const hasFilterSectionSelections =
        !isPageScope &&
        (props.values.startDate != null ||
            props.values.endDate != null ||
            props.values.relativeTimeRange !== 'all-time' ||
            hasActiveContentTypeFilters ||
            props.values.selectedDomains.length > 0 ||
            props.values.selectedNamedEntityIds.length > 0 ||
            props.values.selectedTagIds.length > 0 ||
            props.values.tagFilterMode !== 'any')
    const clearSelectedViews = () => props.actions.selectView(undefined)
    const renderClearButton = (
        label: string,
        onClear: () => void | Promise<void>,
    ) => (
        <LazyTooltip render={<span className="inline-flex" />} content={label}>
            <Button
                onClick={(event) => {
                    event.stopPropagation()
                    void onClear()
                }}
                variant={'ghost'}
                size={'icon-xs'}
                aria-label={label}
            >
                <XIcon className="shrink-0" />
            </Button>
        </LazyTooltip>
    )
    /** A copy of the clear button for the row's trailing slot, which shows it while the row is not hovered or focused; hover and focus swap in the hover actions' own clear button at the same place, so the copy stays out of the tab order and the accessibility tree. */
    const renderClearButtonCopy = (onClear: () => void | Promise<void>) => (
        <Button
            onClick={(event) => {
                event.stopPropagation()
                void onClear()
            }}
            variant={'ghost'}
            size={'icon-xs'}
            aria-hidden
            tabIndex={-1}
        >
            <XIcon className="shrink-0" />
        </Button>
    )
    const renderLibrarySourceRowActions = (
        source: DashboardLibrarySource,
    ): ReactNode => {
        const renderSearchButton = (label: string, open: () => void) => (
            <LazyTooltip
                render={<span className="inline-flex" />}
                content={label}
            >
                <Button
                    onClick={(event) => {
                        event.stopPropagation()
                        open()
                    }}
                    variant={'ghost'}
                    size={'icon-xs'}
                    aria-label={label}
                >
                    <SearchIcon />
                </Button>
            </LazyTooltip>
        )
        if (source === 'views') {
            return (
                <>
                    {(hasBrowsableViews || isViewsLoading) && !isViewsSearchOpen
                        ? renderSearchButton(
                              'Search views',
                              logic.openViewsSearch,
                          )
                        : null}
                    {props.actions.saveAsView ? (
                        <LazyTooltip
                            render={<span className="inline-flex" />}
                            content={'Add view'}
                        >
                            <Button
                                onPointerEnter={
                                    props.actions.preloadViewsEditor
                                }
                                onFocus={props.actions.preloadViewsEditor}
                                onClick={(event) => {
                                    event.stopPropagation()
                                    props.actions.saveAsView?.()
                                }}
                                variant={'ghost'}
                                size={'icon-xs'}
                                aria-label={'Add view'}
                            >
                                <PlusIcon className="shrink-0" />
                            </Button>
                        </LazyTooltip>
                    ) : null}
                    {props.values.selectedViewId != null
                        ? renderClearButton(
                              'Clear selected Views',
                              clearSelectedViews,
                          )
                        : null}
                </>
            )
        }
        if (source === 'library') {
            return (
                <>
                    {!isFavouritesSearchOpen
                        ? renderSearchButton(
                              'Search favourites',
                              logic.openFavouritesSearch,
                          )
                        : null}
                    {!props.locks.isSharedSearchMode ? (
                        <LazyTooltip
                            render={<span className="inline-flex" />}
                            content={'Add favourite'}
                        >
                            <Button
                                onClick={logic.openFavouritesAddMenu}
                                variant={'ghost'}
                                size={'icon-xs'}
                                aria-label={'Add favourite'}
                            >
                                <PlusIcon className="shrink-0" />
                            </Button>
                        </LazyTooltip>
                    ) : null}
                    {hasNonDefaultLibraryFilterSelections
                        ? renderClearButton(
                              'Clear selected library filters',
                              props.actions.clearFilterSelections,
                          )
                        : null}
                </>
            )
        }
        return null
    }
    const renderLibrarySourceSection = (params: {
        source: DashboardLibrarySource
        sectionId: FilterSectionKey
        title: string
        /** The section's data is loading: a spinner replaces the icon and the fold toggle, and the section's content is not shown. */
        isLoading: boolean
        children: ReactNode
    }) => {
        const isSelected = selectedLibrarySourceIds.includes(params.source)
        const row: ResourcePickerRow = {
            id: params.source,
            rowId: `library-source-${params.source}`,
            type: 'content-scope',
            size: 'xl',
            title: params.title,
            active: isSelected,
            dataAttributes: {
                'aria-selected': isSelected ? 'true' : 'false',
                'data-library-source-row': params.source,
                'data-library-source-has-leading-alternative': 'true',
                'aria-busy': params.isLoading ? 'true' : undefined,
            },
            leadingControl: params.isLoading ? (
                <span
                    className={cn(
                        'relative flex size-7 shrink-0 items-center justify-center sm:size-6',
                        undefined,
                    )}
                >
                    <Spinner className="size-4" />
                </span>
            ) : (
                <span
                    className={cn(
                        'relative flex size-7 shrink-0 items-center justify-center sm:size-6',
                        undefined,
                    )}
                >
                    <span
                        aria-hidden={'true'}
                        className={cn(
                            'pointer-events-none absolute inset-0 inline-flex items-center justify-center pointer-fine:group-hover:invisible [[data-library-source-has-leading-alternative=true][data-resource-row-touch-actions-visible=true]_&]:invisible',
                            undefined,
                        )}
                    >
                        <SourceIcon
                            icon={getLibrarySourceIcon(params.source)}
                        />
                    </span>
                    <Button
                        variant="ghost"
                        size="icon-xs"
                        type={'button'}
                        aria-label={`Toggle ${params.title}`}
                        title={`Toggle ${params.title}`}
                        onClick={(event) => {
                            event.stopPropagation()
                            logic.handleSectionTitleClick(
                                event,
                                'library',
                                params.sectionId,
                            )
                        }}
                        className={cn(
                            'relative z-1 invisible pointer-events-none pointer-fine:group-hover:visible pointer-fine:group-hover:pointer-events-auto [[data-library-source-row][data-resource-row-touch-actions-visible=true]_&]:visible [[data-library-source-row][data-resource-row-touch-actions-visible=true]_&]:pointer-events-auto',
                            undefined,
                        )}
                    >
                        <FilterSectionToggleIcon
                            filterFolding={props.filterFolding}
                            section={params.sectionId}
                        />
                    </Button>
                </span>
            ),
            hoverActions: renderLibrarySourceRowActions(params.source),
        }
        const isSearchOpen =
            params.source === 'library'
                ? isFavouritesSearchOpen
                : isViewsSearchOpen
        const isAddPinned = params.source === 'library' && isFavouritesAddPinned
        row.addChildActive = isSearchOpen || isAddPinned
        // While the row's clear button applies, it stays visible: a copy in the trailing slot shows while the row is not hovered. Touch rows (the only ones with long-press actions) and pinned actions already show the hover actions.
        const clearAction =
            params.source === 'library'
                ? hasNonDefaultLibraryFilterSelections
                    ? props.actions.clearFilterSelections
                    : null
                : props.values.selectedViewId != null
                  ? clearSelectedViews
                  : null
        if (
            clearAction != null &&
            props.touchMode !== true &&
            !row.addChildActive
        ) {
            row.hideTrailingOnHover = true
            row.trailingContent = renderClearButtonCopy(clearAction)
        }
        if (isSearchOpen) {
            const isLibrary = params.source === 'library'
            row.customContent = (
                <ResourceRow
                    itemType={'content-scope'}
                    size={'xl'}
                    role="treeitem"
                    tabIndex={0}
                    aria-selected={isSelected}
                    active={isSelected}
                    touchMode={props.touchMode === true}
                    title={
                        <RowSearchField
                            value={isLibrary ? favouritesQuery : viewsQuery}
                            ariaLabel={
                                isLibrary ? 'Search favourites' : 'Search views'
                            }
                            placeholder={
                                isLibrary ? 'Search favourites' : 'Search Views'
                            }
                            inputRef={
                                isLibrary
                                    ? logic.setFavouritesSearchElement
                                    : logic.setViewsSearchElement
                            }
                            onChange={
                                isLibrary
                                    ? logic.setFavouritesQuery
                                    : logic.setViewsQuery
                            }
                            onClear={
                                isLibrary
                                    ? logic.clearFavouritesQuery
                                    : logic.clearViewsQuery
                            }
                            onBlur={
                                isLibrary
                                    ? logic.handleFavouritesSearchBlur
                                    : logic.handleViewsSearchBlur
                            }
                            onKeyDown={
                                isLibrary
                                    ? logic.handleFavouritesSearchKeyDown
                                    : (event) =>
                                          logic.handleViewsSearchKeyDown(
                                              event,
                                              getViewsMatchingQuery(
                                                  displayedViews,
                                                  viewsQuery,
                                                  viewRowTagEntities,
                                              ),
                                          )
                            }
                            activeDescendantId={
                                !isLibrary && state.highlightedViewId != null
                                    ? getViewRowElementId(
                                          logic.rowElementIdPrefix,
                                          state.highlightedViewId,
                                      )
                                    : undefined
                            }
                        />
                    }
                    leadingControl={row.leadingControl}
                    hoverActions={row.hoverActions}
                    forceHoverActionsVisible
                    data-resource-picker-row-id={row.rowId}
                    data-resource-picker-row-type={row.type}
                    {...row.dataAttributes}
                    onClick={(event) => {
                        event.stopPropagation()
                        logic.selectLibrarySourceRow(
                            event,
                            params.source,
                            params.sectionId,
                            isSelected,
                        )
                    }}
                />
            )
        }
        return (
            <div
                data-section-id={params.sectionId}
                className={cn('-mx-2 mb-2 flex flex-col', undefined)}
            >
                {/* The header's text is not selectable, except while its search field is open. */}
                <div className={isSearchOpen ? undefined : 'select-none'}>
                    <ResourcePickerList
                        rows={[row]}
                        mode="filter"
                        ariaLabel={params.title}
                        filterRows={false}
                        touchMode={props.touchMode}
                        imageResolverBgModules={props.imageResolverBgModules}
                        onSelectRow={(_, event) =>
                            logic.selectLibrarySourceRow(
                                event,
                                params.source,
                                params.sectionId,
                                isSelected,
                            )
                        }
                    />
                </div>
                {/* Not mounted while loading: a panel that mounts folded keeps its content's height until its first close transition, which showed the loading content as a gap. */}
                {params.isLoading ? null : (
                    <FilterSectionPanel
                        filterFolding={props.filterFolding}
                        section={params.sectionId}
                    >
                        <div className={cn('pb-3', undefined)}>
                            {params.children}
                        </div>
                    </FilterSectionPanel>
                )}
            </div>
        )
    }

    const searchOverlay8 = useResponsiveOverlay({
        kind: 'menu',
        isOpen: !!(
            isRelativeTimeRangeOpen && relativeTimeRangeButtonElement != null
        ),
        onClose: logic.closeRelativeTimeRange,
        targetRef: relativeTimeRangeButtonElement,
        placement: 'bottom-start',
        offset: 10,
        portalContainer: undefined,
    })

    const searchOverlay9Logic = useLogic({
        LogicClass: SearchSelectOverlayLogic,
        deps: {},
    })
    const searchOverlay9 = useResponsiveOverlay({
        kind: 'select',
        isOpen: searchOverlay9Logic.state.isOpen,
        onClose: searchOverlay9Logic.logic.close,
    })
    return (
        <div
            ref={setContentElement}
            className={cn(
                'flex min-h-0 min-w-0 flex-1 flex-col overflow-x-clip',
                // Keep touch panning vertical in the mobile sheet.
                props.noTopPadding === true && 'touch-pan-y',
            )}
        >
            <div
                className={cn(
                    'flex min-h-0 min-w-0 flex-1 flex-col p-4',
                    // The mobile sheet passes noTopPadding; it has no sidebar edge, so it needs less side padding.
                    props.noTopPadding === true && 'px-4 pt-4',
                    undefined,
                )}
            >
                <div data-sidebar-group={'library'}>
                    {renderLibrarySourceSection({
                        source: 'library',
                        sectionId: 'favorites',
                        title: 'My Library',
                        isLoading: isLibraryLoading,
                        children: (
                            <>
                                <div
                                    className={cn(
                                        props.locks.isSharedTagsLocked &&
                                            'pointer-events-none select-none',
                                        undefined,
                                    )}
                                >
                                    <TagPicker
                                        displayContext="searchFilters"
                                        noPopout
                                        hideSearchField
                                        edgeToEdgeList
                                        scrollsWithContainer
                                        listVariant="filterSidebar"
                                        query={favouritesQuery}
                                        onQueryChange={logic.setFavouritesQuery}
                                        onSearchHandleChange={
                                            logic.setTagPickerHandle
                                        }
                                        onFavoriteAddPinnedChange={
                                            logic.setFavouritesAddPinned
                                        }
                                        onEscape={logic.escapeFavouritesSearch}
                                        readOnly={
                                            props.locks.isSharedSearchMode
                                        }
                                        libraryResources={
                                            props.values.libraryResources
                                        }
                                        selectedTagIds={sourceSelectedTagIds}
                                        selectedViewId={
                                            props.values.selectedViewId
                                        }
                                        selectCreatedTags={false}
                                        onSelect={(tag) =>
                                            logic.toggleTagIdWithoutSidebarScrollReset(
                                                tag.id,
                                            )
                                        }
                                        onSelectViewId={(viewId) =>
                                            props.actions.selectView(viewId)
                                        }
                                        onAddViewToAIChat={
                                            props.actions.addViewToAIChat
                                        }
                                        onEditView={props.actions.editView}
                                        onDropSearchResultOnTags={(drop) =>
                                            props.actions.addTagsToSearchResult?.(
                                                drop.contentId,
                                                drop.tagIds,
                                            )
                                        }
                                        onDropSearchResultOnTag={(drop) =>
                                            props.actions.addTagToSearchResult?.(
                                                drop.contentId,
                                                drop.tagId,
                                                drop.tagName,
                                            )
                                        }
                                        favoriteAddViews={
                                            props.values.availableViews
                                        }
                                        imageResolverBgModules={
                                            props.imageResolverBgModules
                                        }
                                    />
                                </div>
                            </>
                        ),
                    })}
                    {renderLibrarySourceSection({
                        source: 'views',
                        sectionId: 'views',
                        title: 'Views',
                        isLoading: isViewsLoading,
                        children: (
                            <div
                                className={cn(
                                    'flex flex-col gap-2 pt-1',
                                    undefined,
                                )}
                            >
                                <div
                                    className={cn(
                                        'flex flex-col gap-1',
                                        undefined,
                                    )}
                                >
                                    <ViewOptionsList
                                        context="filterSidebar"
                                        views={displayedViews}
                                        showSearch={false}
                                        query={viewsQuery}
                                        onQueryChange={logic.setViewsQuery}
                                        selectedViewId={
                                            props.values.selectedViewId
                                        }
                                        includeAllContentOption={false}
                                        imageResolverBgModules={
                                            props.imageResolverBgModules
                                        }
                                        touchMode={props.touchMode}
                                        selectedViews={selectedViews}
                                        showSelectedViewsDisclosure={false}
                                        tagEntities={viewRowTagEntities}
                                        selectedTagIds={sourceSelectedTagIds}
                                        rowElementIdPrefix={
                                            logic.rowElementIdPrefix
                                        }
                                        highlightedViewId={
                                            state.highlightedViewId
                                        }
                                        onSelectTagId={
                                            logic.toggleTagIdWithoutSidebarScrollReset
                                        }
                                        selectedViewsExpanded={
                                            areSelectedViewsExpanded
                                        }
                                        onToggleSelectedViewsExpanded={
                                            logic.toggleSelectedViewsExpanded
                                        }
                                        onClearSelectedViews={() =>
                                            props.actions.selectView(undefined)
                                        }
                                        contentScopeFooter={
                                            showViewOwnershipToggle ? (
                                                <SegmentedControl
                                                    aria-label={
                                                        'View ownership filter'
                                                    }
                                                    className={undefined}
                                                >
                                                    {[
                                                        {
                                                            value: 'mine' as const,
                                                            label: 'Mine',
                                                            ariaLabel:
                                                                'Show my views',
                                                            icon: SmileIcon,
                                                        },
                                                        {
                                                            value: 'shared' as const,
                                                            label: 'Others',
                                                            ariaLabel:
                                                                'Show views shared with me',
                                                            icon: UsersIcon,
                                                        },
                                                    ].map((option) => (
                                                        <SegmentedControlItem
                                                            key={option.value}
                                                            data-checked={
                                                                option.value ===
                                                                viewListScope
                                                                    ? ''
                                                                    : undefined
                                                            }
                                                            aria-pressed={
                                                                option.value ===
                                                                viewListScope
                                                            }
                                                            aria-label={
                                                                option.ariaLabel ??
                                                                option.label
                                                            }
                                                            disabled={false}
                                                            onClick={() =>
                                                                logic.selectViewListScope(
                                                                    option.value,
                                                                )
                                                            }
                                                        >
                                                            {option.icon && (
                                                                <SourceIcon
                                                                    icon={
                                                                        option.icon
                                                                    }
                                                                />
                                                            )}
                                                            {option.label}
                                                        </SegmentedControlItem>
                                                    ))}
                                                </SegmentedControl>
                                            ) : null
                                        }
                                        showEmptyMessage={!isViewsLoading}
                                        emptyMessage="No items found"
                                        emptyStateVariant="centered"
                                        onSelectView={props.actions.selectView}
                                        onSelectContentScope={
                                            props.actions.selectContentScope
                                        }
                                        onDropSearchResultOnView={(drop) =>
                                            props.actions.addTagsToSearchResult?.(
                                                drop.contentId,
                                                drop.tagIds,
                                            )
                                        }
                                        onDropSearchResultOnTag={(drop) =>
                                            props.actions.addTagToSearchResult?.(
                                                drop.contentId,
                                                drop.tagId,
                                                drop.tagName,
                                            )
                                        }
                                        canShareViews={props.canShareViews}
                                        onCreateView={props.actions.saveAsView}
                                        onShareView={props.actions.shareView}
                                        onAddViewToAIChat={
                                            props.actions.addViewToAIChat
                                        }
                                        onEditView={props.actions.editView}
                                    />
                                    {shouldTruncateVisibleViews ? (
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            type={'button'}
                                            onClick={
                                                logic.toggleViewsListExpanded
                                            }
                                            className={cn(
                                                'w-max self-start',
                                                undefined,
                                            )}
                                        >
                                            {isViewsListExpanded
                                                ? 'Show less'
                                                : 'Show more'}
                                        </Button>
                                    ) : null}
                                </div>
                            </div>
                        ),
                    })}
                </div>
                <Tree
                    aria-label={'Filters'}
                    data-sidebar-group={'filters'}
                    className={cn(
                        '-mx-2 mb-2',
                        isPageScope && !props.showViewModeFilter && 'hidden',
                    )}
                >
                    <FilterGroupRow
                        filterFolding={props.filterFolding}
                        group={'filters'}
                        title={'Filters'}
                        touchMode={props.touchMode}
                        onToggle={(event) =>
                            logic.handleGroupTitleClick(
                                event.nativeEvent,
                                'filters',
                            )
                        }
                        idleTrailingContent={
                            hasFilterSectionSelections &&
                            props.touchMode !== true
                                ? renderClearButtonCopy(
                                      props.actions
                                          .clearFilterSectionSelections,
                                  )
                                : undefined
                        }
                        hoverActions={
                            <>
                                {!isPageScope &&
                                (props.values.selectedViewId == null ||
                                    hasFilterSectionSelections) &&
                                hasViews &&
                                props.actions.saveAsView ? (
                                    <LazyTooltip
                                        render={
                                            <span className="inline-flex" />
                                        }
                                        content={
                                            'Save the current filters and tag selections into a view'
                                        }
                                    >
                                        <Button
                                            onClick={(event) => {
                                                event.stopPropagation()
                                                props.actions.saveAsView?.()
                                            }}
                                            variant={'outline'}
                                            size={'xs'}
                                        >
                                            <PlusIcon className="shrink-0" />
                                            {'Save'}
                                        </Button>
                                    </LazyTooltip>
                                ) : null}
                                {hasFilterSectionSelections
                                    ? renderClearButton(
                                          'Clear selected filters',
                                          props.actions
                                              .clearFilterSectionSelections,
                                      )
                                    : null}
                            </>
                        }
                    />
                    <FilterGroupContent
                        filterFolding={props.filterFolding}
                        group={'filters'}
                    >
                        {props.showViewModeFilter &&
                            renderFilterSection({
                                group: 'filters',
                                id: 'viewMode',
                                title: 'View Mode',
                                children: (
                                    <div
                                        className={cn(
                                            'grid grid-cols-2 gap-2',
                                            undefined,
                                        )}
                                    >
                                        <Button
                                            onClick={() =>
                                                props.actions.setViewMode(
                                                    'list',
                                                )
                                            }
                                            variant={
                                                props.values.viewMode === 'list'
                                                    ? 'default'
                                                    : 'outline'
                                            }
                                            size={'sm'}
                                            aria-pressed={
                                                props.values.viewMode === 'list'
                                            }
                                        >
                                            <MenuIcon className="shrink-0" />
                                            {'List'}
                                        </Button>
                                        <div
                                            data-active={
                                                props.values.viewMode === 'grid'
                                            }
                                            className={cn(
                                                'relative flex h-8 w-full min-w-0 items-center overflow-hidden',
                                                undefined,
                                            )}
                                        >
                                            <Button
                                                variant="ghost"
                                                size="icon-xs"
                                                type={'button'}
                                                aria-label={
                                                    'Decrease grid columns'
                                                }
                                                title={'Decrease grid columns'}
                                                disabled={
                                                    displayedGridColumnCount <=
                                                    SEARCH_RESULTS_GRID_MIN_COLUMNS
                                                }
                                                onClick={() =>
                                                    props.actions.setGridMaxColumnCount(
                                                        displayedGridColumnCount -
                                                            1,
                                                    )
                                                }
                                                className={cn(
                                                    'absolute top-0 z-1 h-full w-7',
                                                    'left-0',
                                                    undefined,
                                                )}
                                            >
                                                <ChevronDownIcon className="shrink-0" />
                                            </Button>
                                            <Button
                                                variant={
                                                    (props.values.viewMode ===
                                                        'grid') ===
                                                    true
                                                        ? 'default'
                                                        : 'ghost'
                                                }
                                                size="sm"
                                                type={'button'}
                                                aria-pressed={
                                                    props.values.viewMode ===
                                                    'grid'
                                                }
                                                aria-label={`Grid view, ${displayedGridColumnCount} columns`}
                                                onClick={() =>
                                                    props.actions.setViewMode(
                                                        'grid',
                                                    )
                                                }
                                                className={cn(
                                                    'h-full w-full gap-1 px-6',
                                                    undefined,
                                                )}
                                            >
                                                <span>
                                                    {displayedGridColumnCount}
                                                </span>
                                                <span
                                                    className={cn(
                                                        'truncate',
                                                        undefined,
                                                    )}
                                                >
                                                    Grid
                                                </span>
                                            </Button>
                                            <Button
                                                variant="ghost"
                                                size="icon-xs"
                                                type={'button'}
                                                aria-label={
                                                    'Increase grid columns'
                                                }
                                                title={'Increase grid columns'}
                                                disabled={
                                                    displayedGridColumnCount >=
                                                    autoGridColumnCount
                                                }
                                                onClick={() =>
                                                    props.actions.setGridMaxColumnCount(
                                                        Math.min(
                                                            displayedGridColumnCount +
                                                                1,
                                                            autoGridColumnCount,
                                                        ),
                                                    )
                                                }
                                                className={cn(
                                                    'absolute top-0 z-1 h-full w-7',
                                                    'right-0',
                                                    undefined,
                                                )}
                                            >
                                                <ChevronUpIcon className="shrink-0" />
                                            </Button>
                                        </div>
                                    </div>
                                ),
                            })}
                        {selectedViewHasSearchTerms &&
                            renderFilterSection({
                                group: 'filters',
                                id: 'searchTerms',
                                title: 'Search Terms',
                                children: (
                                    <div
                                        className={cn(
                                            'text-sm text-muted-foreground wrap-anywhere',
                                            undefined,
                                        )}
                                    >
                                        {selectedViewSearchTerms}
                                    </div>
                                ),
                            })}
                        {renderFilterSection({
                            group: 'filters',
                            id: 'timeRange',
                            title: 'Time Range',
                            filterTypeLabel: timeRangeFilterOperatorLabel,
                            filterTypeTooltip: 'Selected view time filter',
                            onClear:
                                !isTimeRangeLocked &&
                                (props.values.startDate != null ||
                                    props.values.endDate != null ||
                                    props.values.relativeTimeRange !==
                                        'all-time')
                                    ? () =>
                                          props.actions.clearFilterSection(
                                              'timeRange',
                                          )
                                    : undefined,
                            children: (
                                <div
                                    className={cn(
                                        'flex flex-col gap-2',
                                        undefined,
                                    )}
                                >
                                    <Button
                                        onClick={
                                            logic.toggleRelativeTimeRangeOpen
                                        }
                                        variant={'outline'}
                                        size={'sm'}
                                        disabled={isTimeRangeLocked}
                                        ref={setRelativeTimeRangeButtonElement}
                                        aria-expanded={isRelativeTimeRangeOpen}
                                    >
                                        <ClockIcon className="shrink-0" />
                                        {formatRelativeTimeRangeLabel(
                                            props.values.relativeTimeRange,
                                        )}
                                    </Button>
                                    {isRelativeTimeRangeOpen &&
                                        relativeTimeRangeButtonElement !=
                                            null && (
                                            <Menu
                                                {...searchOverlay8.rootProps}
                                                modal={false}
                                            >
                                                <MenuPopup
                                                    anchor={
                                                        relativeTimeRangeButtonElement
                                                    }
                                                    {...searchOverlay8.positionProps}
                                                    portalProps={
                                                        searchOverlay8.portalProps
                                                    }
                                                    aria-label="Relative time range"
                                                    {...searchOverlay8.popupProps}
                                                    {...searchOverlay8.focusProps}
                                                    {...searchOverlay8.menuPopupProps}
                                                    style={{
                                                        width: relativeTimeRangeMenuWidth,
                                                    }}
                                                >
                                                    {[
                                                        ...RELATIVE_TIME_RANGE_OPTIONS.map(
                                                            (option) => ({
                                                                id: option.id,
                                                                label: option.label,
                                                                selected:
                                                                    option.id ===
                                                                    props.values
                                                                        .relativeTimeRange,
                                                                action: () =>
                                                                    logic.selectRelativeTimeRange(
                                                                        option.id,
                                                                    ),
                                                            }),
                                                        ),
                                                        {
                                                            id: 'custom-relative-range',
                                                            label: 'Last…',
                                                            selected:
                                                                parseCustomSearchFilterRelativeTimeRange(
                                                                    props.values
                                                                        .relativeTimeRange,
                                                                ) != null,
                                                            action: logic.openCustomRelativeTimeRange,
                                                        },
                                                    ].map(
                                                        (
                                                            item: DropdownItem,
                                                            index,
                                                        ) => (
                                                            <MenuItem
                                                                key={
                                                                    item.id ??
                                                                    index
                                                                }
                                                                closeOnClick={
                                                                    false
                                                                }
                                                                disabled={
                                                                    item.disabled
                                                                }
                                                                data-testid={
                                                                    item.testId
                                                                }
                                                                onClick={
                                                                    item.action
                                                                }
                                                            >
                                                                {item.icon && (
                                                                    <SourceIcon
                                                                        icon={
                                                                            item.icon
                                                                        }
                                                                    />
                                                                )}
                                                                {item.label}
                                                                {
                                                                    item.endAdornment
                                                                }
                                                            </MenuItem>
                                                        ),
                                                    )}
                                                </MenuPopup>
                                            </Menu>
                                        )}
                                    {isCustomRelativeTimeRangeOpen ? (
                                        <div
                                            className={cn(
                                                'flex items-center gap-1',
                                                undefined,
                                            )}
                                        >
                                            <span
                                                className={cn(
                                                    'text-xs text-muted-foreground',
                                                    undefined,
                                                )}
                                            >
                                                Last
                                            </span>
                                            <Input
                                                value={customRelativeTimeAmount}
                                                className={cn(
                                                    'min-w-0',
                                                    undefined,
                                                )}
                                                onChange={(event) => {
                                                    event.stopPropagation()
                                                    logic.setCustomRelativeTimeAmount(
                                                        event.target.value,
                                                    )
                                                }}
                                                aria-label={
                                                    'Relative range amount'
                                                }
                                                size={'sm'}
                                                onKeyDown={(event) => {
                                                    event.stopPropagation()
                                                    if (
                                                        !event.nativeEvent
                                                            .isComposing &&
                                                        !event.defaultPrevented &&
                                                        event.key === 'Enter'
                                                    ) {
                                                        logic.applyCustomRelativeTimeRange()
                                                    }
                                                }}
                                            />
                                            <Select
                                                {...searchOverlay9.rootProps}
                                                {...searchOverlay9.modalProps}
                                                onOpenChange={(
                                                    open,
                                                    details,
                                                ) => {
                                                    searchOverlay9.rootProps.onOpenChange(
                                                        open,
                                                        details,
                                                    )
                                                    if (open)
                                                        searchOverlay9Logic.logic.open()
                                                }}
                                                value={customRelativeTimeUnit}
                                                onValueChange={(value) => {
                                                    if (value != null)
                                                        logic.setCustomRelativeTimeUnit(
                                                            value,
                                                        )
                                                }}
                                                disabled={false}
                                            >
                                                <SelectTrigger
                                                    aria-label={
                                                        'Relative range unit'
                                                    }
                                                    size="sm"
                                                    className={cn(
                                                        'min-w-0',
                                                        undefined,
                                                    )}
                                                >
                                                    <SelectValue />
                                                </SelectTrigger>
                                                <SelectPopup
                                                    {...searchOverlay9.positionProps}
                                                    portalProps={
                                                        searchOverlay9.portalProps
                                                    }
                                                    {...searchOverlay9.popupProps}
                                                    {...searchOverlay9.focusProps}
                                                    alignItemWithTrigger={false}
                                                    aria-label="Relative range unit"
                                                >
                                                    {[
                                                        {
                                                            label: 'days',
                                                            value: 'days',
                                                        },
                                                        {
                                                            label: 'weeks',
                                                            value: 'weeks',
                                                        },
                                                        {
                                                            label: 'months',
                                                            value: 'months',
                                                        },
                                                    ].map((option) => (
                                                        <SelectItem
                                                            key={option.value}
                                                            value={option.value}
                                                        >
                                                            {option.label}
                                                        </SelectItem>
                                                    ))}
                                                </SelectPopup>
                                            </Select>
                                            <Button
                                                onClick={
                                                    logic.applyCustomRelativeTimeRange
                                                }
                                                variant={'outline'}
                                                size={'sm'}
                                                disabled={
                                                    Number(
                                                        customRelativeTimeAmount,
                                                    ) < 1
                                                }
                                            >
                                                {'Apply'}
                                            </Button>
                                        </div>
                                    ) : null}
                                    {props.values.relativeTimeRange !==
                                    'all-time' ? (
                                        <div
                                            className={cn(
                                                'text-xs text-muted-foreground',
                                                undefined,
                                            )}
                                        >
                                            {props.values.startDate != null
                                                ? formatViewDate(
                                                      props.values.startDate,
                                                  )
                                                : 'Beginning'}{' '}
                                            –{' '}
                                            {props.values.endDate != null
                                                ? formatViewDate(
                                                      props.values.endDate,
                                                  )
                                                : 'Now'}
                                        </div>
                                    ) : null}
                                    <SearchDateField
                                        label={
                                            props.values.viewTimeRange?.start !=
                                            null
                                                ? `From (view starts ${formatViewDate(props.values.viewTimeRange.start)})`
                                                : 'From'
                                        }
                                        value={props.values.startDate}
                                        boundary="start"
                                        disabled={
                                            props.locks.isSharedStartDateLocked
                                        }
                                        onChange={props.actions.setStartDate}
                                        forceDateOnly={
                                            props.values.relativeTimeRange !==
                                            'all-time'
                                        }
                                    />
                                    <SearchDateField
                                        label={
                                            props.values.viewTimeRange?.end !=
                                            null
                                                ? `Until (view ends ${formatViewDate(props.values.viewTimeRange.end)})`
                                                : 'Until'
                                        }
                                        value={props.values.endDate}
                                        boundary="end"
                                        disabled={
                                            props.locks.isSharedEndDateLocked
                                        }
                                        onChange={props.actions.setEndDate}
                                        forceDateOnly={
                                            props.values.relativeTimeRange !==
                                            'all-time'
                                        }
                                    />
                                    {props.values.viewTimeRangeErrorMessage ? (
                                        <Alert
                                            role="alert"
                                            className={cn('', undefined)}
                                            variant={'error'}
                                        >
                                            {
                                                props.values
                                                    .viewTimeRangeErrorMessage
                                            }
                                        </Alert>
                                    ) : null}
                                </div>
                            ),
                        })}
                        {renderFilterSection({
                            group: 'filters',
                            id: 'contentTypes',
                            title: 'Content Types',
                            filterTypeLabel: contentTypeFilterOperatorLabel,
                            onClear:
                                !props.locks.isSharedSearchMode &&
                                hasActiveContentTypeFilters
                                    ? () =>
                                          props.actions.clearFilterSection(
                                              'contentTypes',
                                          )
                                    : undefined,
                            filterTypeTooltip:
                                'Selected view content-type filter',
                            children: (
                                <MultiSelectContentTypePills
                                    selectedContentTypes={
                                        props.values.contentTypes
                                    }
                                    excludedContentTypes={
                                        props.values.excludedContentTypes
                                    }
                                    disabled={
                                        props.locks.isSharedContentTypesLocked
                                    }
                                    allowedContentTypes={allowedContentTypes}
                                    columnCount={2}
                                    onToggleContentType={
                                        props.actions.toggleContentType
                                    }
                                    xPostRefinements={
                                        props.locks.isSharedTagsLocked
                                            ? undefined
                                            : {
                                                  options:
                                                      xPostRefinementOptions,
                                                  onToggle:
                                                      props.actions
                                                          .toggleXPostSaveTypeTag,
                                              }
                                    }
                                />
                            ),
                        })}
                        {renderFilterSection({
                            group: 'filters',
                            id: 'domains',
                            title: 'Domains',
                            onClear:
                                props.values.selectedDomains.length > 0
                                    ? () =>
                                          props.actions.clearFilterSection(
                                              'domains',
                                          )
                                    : undefined,
                            children: (
                                <div
                                    ref={setDomainListElement}
                                    onScrollCapture={
                                        logic.handleDomainListScroll
                                    }
                                    className="flex min-w-0 flex-col gap-2"
                                >
                                    <FilterOptionSearchField
                                        ariaLabel="Search domains"
                                        placeholder="Search domains"
                                        value={props.values.domainQuery}
                                        touchMode={props.touchMode}
                                        activeDescendantId={
                                            state.highlightedDomain != null
                                                ? `${logic.rowElementIdPrefix}-domain`
                                                : undefined
                                        }
                                        onChange={logic.setDomainQuery}
                                        onKeyDown={
                                            logic.handleDomainSearchKeyDown
                                        }
                                    />
                                    <div className="flex max-h-56 flex-col">
                                        <ScrollArea
                                            overscrollContain
                                            scrollbarGutter={!props.touchMode}
                                            scrollFade
                                        >
                                            <ResourcePickerList
                                                rows={props.values.domainOptions.map(
                                                    (
                                                        domain,
                                                    ): ResourcePickerRow => {
                                                        const isHighlighted =
                                                            state.highlightedDomain ===
                                                            domain
                                                        return {
                                                            id: domain,
                                                            rowId: getDomainRowId(
                                                                domain,
                                                            ),
                                                            type: 'option',
                                                            title: domain,
                                                            selected:
                                                                props.values.selectedDomains.includes(
                                                                    domain,
                                                                ),
                                                            highlighted:
                                                                isHighlighted,
                                                            elementId:
                                                                isHighlighted
                                                                    ? `${logic.rowElementIdPrefix}-domain`
                                                                    : undefined,
                                                            leadingIcon: (
                                                                <ResolvedImage
                                                                    src={getFaviconByUrl(
                                                                        `https://${domain}`,
                                                                        context
                                                                            .services
                                                                            .runtimeConfig,
                                                                    )}
                                                                    bgModules={
                                                                        props.imageResolverBgModules
                                                                    }
                                                                    alt=""
                                                                    className="size-4"
                                                                />
                                                            ),
                                                        }
                                                    },
                                                )}
                                                mode="filter"
                                                ariaLabel="Domains"
                                                filterRows={false}
                                                reserveIconSlot
                                                touchMode={props.touchMode}
                                                imageResolverBgModules={
                                                    props.imageResolverBgModules
                                                }
                                                emptyMessage={
                                                    props.values
                                                        .isLoadingDomains
                                                        ? 'Loading domains...'
                                                        : 'No matching domains'
                                                }
                                                onSelectRow={
                                                    logic.toggleDomainRow
                                                }
                                            />
                                            {/* The loading indicator ends the scrolling list, so it scrolls in with the last domains. */}
                                            {props.values.domainHasMore &&
                                            props.values.isLoadingDomains &&
                                            props.values.domainOptions.length >
                                                0 ? (
                                                <div className="flex justify-center py-1">
                                                    <Spinner
                                                        role="status"
                                                        aria-label="Loading more domains"
                                                    />
                                                </div>
                                            ) : null}
                                        </ScrollArea>
                                    </div>
                                </div>
                            ),
                        })}
                        {props.canUseNamedEntityIndexing !== false &&
                            renderFilterSection({
                                group: 'filters',
                                id: 'namedEntities',
                                title: 'Associated Named Entities',
                                onClear:
                                    props.values.selectedNamedEntityIds.length >
                                    0
                                        ? () =>
                                              props.actions.clearFilterSection(
                                                  'namedEntities',
                                              )
                                        : undefined,
                                children: (
                                    <div className="flex min-w-0 flex-col gap-2">
                                        <FilterOptionSearchField
                                            ariaLabel="Search entities"
                                            placeholder="Search entities"
                                            value={
                                                props.values.namedEntityQuery
                                            }
                                            touchMode={props.touchMode}
                                            activeDescendantId={
                                                state.highlightedNamedEntityId !=
                                                null
                                                    ? `${logic.rowElementIdPrefix}-named-entity`
                                                    : undefined
                                            }
                                            onChange={logic.setNamedEntityQuery}
                                            onKeyDown={
                                                logic.handleNamedEntitySearchKeyDown
                                            }
                                        />
                                        <div
                                            ref={setNamedEntityListElement}
                                            className="flex max-h-56 flex-col"
                                        >
                                            <ScrollArea
                                                overscrollContain
                                                scrollbarGutter={
                                                    !props.touchMode
                                                }
                                                scrollFade
                                            >
                                                <ResourcePickerList
                                                    rows={props.values.namedEntityOptions.map(
                                                        (
                                                            entity: NamedEntityFilterOption,
                                                        ): ResourcePickerRow => {
                                                            const isHighlighted =
                                                                state.highlightedNamedEntityId ===
                                                                entity.id
                                                            return {
                                                                id: entity.id,
                                                                rowId: getNamedEntityRowId(
                                                                    entity.id,
                                                                ),
                                                                type: 'option',
                                                                title: entity.canonicalName,
                                                                selected:
                                                                    props.values.selectedNamedEntityIds.includes(
                                                                        entity.id,
                                                                    ),
                                                                highlighted:
                                                                    isHighlighted,
                                                                elementId:
                                                                    isHighlighted
                                                                        ? `${logic.rowElementIdPrefix}-named-entity`
                                                                        : undefined,
                                                                trailingContent:
                                                                    (
                                                                        <span className="text-muted-foreground text-xs">
                                                                            {`${entity.kind} · ${entity.associationCount}`}
                                                                        </span>
                                                                    ),
                                                            }
                                                        },
                                                    )}
                                                    mode="filter"
                                                    ariaLabel="Named entities"
                                                    filterRows={false}
                                                    touchMode={props.touchMode}
                                                    emptyMessage={
                                                        props.values.namedEntityQuery.trim()
                                                            .length === 1
                                                            ? 'Type 2 characters to search'
                                                            : 'No matching entities'
                                                    }
                                                    onSelectRow={
                                                        logic.toggleNamedEntityRow
                                                    }
                                                />
                                            </ScrollArea>
                                        </div>
                                        {props.values
                                            .loadMoreNamedEntityFiltersError !=
                                            null &&
                                            !props.values
                                                .isLoadingMoreNamedEntities && (
                                                <Alert
                                                    variant="error"
                                                    role="alert"
                                                >
                                                    <AlertDescription>
                                                        Could not load more
                                                        named entities.
                                                    </AlertDescription>
                                                </Alert>
                                            )}
                                        {props.values.namedEntityHasMore ? (
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                type={'button'}
                                                disabled={
                                                    props.values
                                                        .isLoadingMoreNamedEntities
                                                }
                                                onClick={() =>
                                                    props.actions.loadMoreNamedEntities()
                                                }
                                                className="justify-start"
                                            >
                                                {props.values
                                                    .isLoadingMoreNamedEntities
                                                    ? 'Loading...'
                                                    : 'Show more'}
                                            </Button>
                                        ) : null}
                                    </div>
                                ),
                            })}
                        {renderFilterSection({
                            group: 'filters',
                            id: 'tags',
                            title: 'Tags',
                            filterTypeLabel: tagFilterOperatorLabel,
                            onClear:
                                !props.locks.isSharedTagsLocked &&
                                props.values.selectedTagIds.length > 0
                                    ? () =>
                                          props.actions.clearFilterSection(
                                              'tags',
                                          )
                                    : undefined,
                            filterTypeTooltip: 'Selected view tag filter',
                            action: (
                                // The buttons are the row's hover actions, whether the section is folded or not; they do not follow the list's fold.
                                <>
                                    <div
                                        className={cn(
                                            'flex min-w-0 max-w-full flex-wrap items-center justify-end',
                                            'gap-1',

                                            undefined,
                                        )}
                                    >
                                        {/* The mode only matters once a tag is selected. */}
                                        {props.values.selectedTagIds.length >
                                        0 ? (
                                            <LazyTooltip
                                                render={
                                                    <span className="inline-flex" />
                                                }
                                                content={`Tag filter mode: ${tagFilterModeLabel}`}
                                            >
                                                <Button
                                                    disabled={
                                                        props.locks
                                                            .isSharedTagsLocked
                                                    }
                                                    onClick={(event) => {
                                                        event.stopPropagation()
                                                        void props.actions.cycleTagFilterMode()
                                                    }}
                                                    variant="outline"
                                                    size="xs"
                                                    aria-label={`Tag filter mode: ${tagFilterModeLabel}. Click to switch to ${nextTagFilterModeLabel}.`}
                                                >
                                                    {tagFilterModeLabel}
                                                </Button>
                                            </LazyTooltip>
                                        ) : null}
                                    </div>
                                </>
                            ),
                            children: (
                                <TagsFilterSectionPicker
                                    filterFolding={props.filterFolding}
                                    isOpen={props.isOpen}
                                    touchMode={props.touchMode}
                                    surface={props.surface ?? 'sidebar'}
                                    isSharedTagsLocked={
                                        props.locks.isSharedTagsLocked
                                    }
                                    readOnly={props.locks.isSharedSearchMode}
                                    libraryResources={
                                        props.values.libraryResources
                                    }
                                    tagEntities={props.values.tagEntitiesById}
                                    selectedTagIds={props.values.selectedTagIds}
                                    addTagToSearchResult={
                                        props.actions.addTagToSearchResult
                                    }
                                    onSelectTag={
                                        logic.toggleTagIdWithoutSidebarScrollReset
                                    }
                                />
                            ),
                        })}
                    </FilterGroupContent>
                </Tree>
            </div>
        </div>
    )
}

export default SearchFilterSidebarContent
