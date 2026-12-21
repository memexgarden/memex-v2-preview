import type { LogicStateStore } from '@/features/core/logic/use-logic-state'
import {
    getSpecialTagTypeFromTag,
    type SpecialTagType,
} from '@app/common/features/page-interactions/constants'
import type { TagEntity } from '@app/common/features/page-interactions/types'
import type { FrontendLogicProps } from '@/features/core/logic/types'
import { Logic } from '@app/common/features/core/logic/logic'
import type {
    DashboardLibrarySource,
    FilterSidebarGroupKey,
    FilterSectionKey,
    SearchFilterRelativeTimeRange,
    SearchFilterRelativeTimeUnit,
} from '../search-container/filter-sidebar-model'
import {
    buildCustomSearchFilterRelativeTimeRange,
    parseCustomSearchFilterRelativeTimeRange,
} from '../search-container/filter-sidebar-model'
import type { TagPickerSearchHandle } from '@/features/tag-picker/types'
import type { SearchFilterSidebarContentProps } from './index'
import type { ViewListItem } from '@app/common/features/views/types'
import type { ResourcePickerRow } from '@/features/resource-picker/ui'
import {
    getListKeyboardMove,
    isListKeyboardKey,
    scrollHighlightedRowIntoView,
} from '@/features/resource-picker/ui/list-keyboard'
import {
    FILTER_SIDEBAR_GROUP_SECTION_KEYS,
    getDomainRowId,
    getNamedEntityRowId,
    isBulkCollapseClick,
    isLibraryResourceLoading,
    type SidebarKeyboardEvent,
    type SidebarModifierKeyEvent,
    type SidebarPointerEvent,
    type SidebarScrollEvent,
    type ViewListScope,
    X_POST_SAVE_TYPE_FILTERS,
} from './search-filter-sidebar-helpers'

export {
    getDomainRowId,
    getNamedEntityRowId,
    isLibraryResourceLoading,
    X_POST_SAVE_TYPE_FILTERS,
    type ViewListScope,
}

let nextFilterSidebarId = 0

type XPostRefinementTagIds = Partial<Record<SpecialTagType, string>>

export function getXPostRefinementTagIds(
    tagEntitiesById: Record<string, TagEntity>,
): XPostRefinementTagIds {
    const entities = Object.values(tagEntitiesById)
    const ids: XPostRefinementTagIds = {}
    for (const { type } of X_POST_SAVE_TYPE_FILTERS) {
        const tag = entities.find(
            (entity) => getSpecialTagTypeFromTag(entity) === type,
        )
        if (tag != null) ids[type] = tag.id
    }
    return ids
}

type SearchFilterSidebarLogicDependencies = FrontendLogicProps & {
    initialInputs: SearchFilterSidebarLogicProps
    tagsStore: LogicStateStore<{ tagEntities: Record<string, TagEntity> }>
}

export interface SearchFilterSidebarLogicProps {
    props: SearchFilterSidebarContentProps
}

export interface SearchFilterSidebarLogicState {
    cachedXPostRefinementTagIds: XPostRefinementTagIds
    isRelativeTimeRangeOpen: boolean
    relativeTimeRangeButtonElement: HTMLButtonElement | null
    /** Button width measured when the menu opens; the menu matches it. */
    relativeTimeRangeMenuWidth: number
    isCustomRelativeTimeRangeOpen: boolean
    customRelativeTimeAmount: string
    customRelativeTimeUnit: SearchFilterRelativeTimeUnit
    viewListScope: ViewListScope
    isViewsListExpanded: boolean
    areSelectedViewsExpanded: boolean
    isFavouritesSearchOpen: boolean
    favouritesQuery: string
    /** The favourites "add" menu or popout is open, so the My Library row keeps its plus visible. */
    isFavouritesAddPinned: boolean
    isViewsSearchOpen: boolean
    viewsQuery: string
    /** The rows the arrow keys reached in the Views, Domains and Named Entities search fields. */
    highlightedViewId?: string
    highlightedDomain?: string
    highlightedNamedEntityId?: string
}

export class SearchFilterSidebarLogic extends Logic<
    SearchFilterSidebarLogicDependencies,
    SearchFilterSidebarLogicState
> {
    private contentElement: HTMLDivElement | null = null
    setContentElement = (element: HTMLDivElement | null) => {
        this.contentElement = element
    }

    /** Prefix of the highlighted rows' element ids, unique per sidebar, for the search fields' `aria-activedescendant`. */
    readonly rowElementIdPrefix = `filter-sidebar-${++nextFilterSidebarId}`

    toggleDomainRow = (row: ResourcePickerRow) => {
        void this.currentInputs.props.actions.toggleDomain(row.id)
    }

    toggleNamedEntityRow = (row: ResourcePickerRow) => {
        void this.currentInputs.props.actions.toggleNamedEntityId(row.id)
    }

    private domainListElement: HTMLDivElement | null = null
    setDomainListElement = (element: HTMLDivElement | null) => {
        this.domainListElement = element
    }

    private namedEntityListElement: HTMLDivElement | null = null
    setNamedEntityListElement = (element: HTMLDivElement | null) => {
        this.namedEntityListElement = element
    }

    /** A new query starts its list at the top; the input stays mounted, so it keeps its focus while the user types. */
    setDomainQuery = (query: string) => {
        this.currentInputs.props.actions.setDomainQuery(query)
        this.setState({ highlightedDomain: undefined })
        const viewport = this.domainListElement?.querySelector(
            '[data-slot=scroll-area-viewport]',
        )
        if (viewport != null) {
            viewport.scrollTop = 0
        }
    }

    setNamedEntityQuery = (query: string) => {
        this.currentInputs.props.actions.setNamedEntityQuery(query)
        this.setState({ highlightedNamedEntityId: undefined })
    }

    /** Arrow keys move through the domains; Enter toggles the highlighted one. */
    handleDomainSearchKeyDown = (event: SidebarKeyboardEvent) => {
        event.stopPropagation()
        const { values, actions } = this.currentInputs.props
        this.handleFlatListKey({
            event,
            rowIds: values.domainOptions.map(getDomainRowId),
            highlightedRowId:
                this.state.highlightedDomain != null
                    ? getDomainRowId(this.state.highlightedDomain)
                    : undefined,
            listElement: this.domainListElement,
            onHighlight: (index) =>
                this.setState({
                    highlightedDomain: values.domainOptions[index],
                }),
            onActivate: () => {
                const domain = this.state.highlightedDomain
                if (domain != null) {
                    void actions.toggleDomain(domain)
                }
            },
        })
    }

    /** Arrow keys move through the named entities; Enter toggles the highlighted one. */
    handleNamedEntitySearchKeyDown = (event: SidebarKeyboardEvent) => {
        event.stopPropagation()
        const { values, actions } = this.currentInputs.props
        const ids = values.namedEntityOptions.map((entity) => entity.id)
        this.handleFlatListKey({
            event,
            rowIds: ids.map(getNamedEntityRowId),
            highlightedRowId:
                this.state.highlightedNamedEntityId != null
                    ? getNamedEntityRowId(this.state.highlightedNamedEntityId)
                    : undefined,
            listElement: this.namedEntityListElement,
            onHighlight: (index) =>
                this.setState({ highlightedNamedEntityId: ids[index] }),
            onActivate: () => {
                const id = this.state.highlightedNamedEntityId
                if (id != null) {
                    void actions.toggleNamedEntityId(id)
                }
            },
        })
    }

    /** Applies the shared arrow-key move to a flat list, and Enter to its highlighted row. */
    private handleFlatListKey(params: {
        event: SidebarKeyboardEvent
        rowIds: string[]
        highlightedRowId: string | undefined
        listElement: Element | null
        onHighlight: (index: number) => void
        onActivate: () => void
    }) {
        const { event } = params
        if (event.key === 'Enter') {
            event.preventDefault()
            params.onActivate()
            return
        }
        if (!isListKeyboardKey(event.key)) {
            return
        }
        const move = getListKeyboardMove(
            event.key,
            params.rowIds.map((rowId) => ({ rowId })),
            params.highlightedRowId,
        )
        if (move?.type !== 'highlight') {
            return
        }
        event.preventDefault()
        params.onHighlight(params.rowIds.indexOf(move.rowId))
        scrollHighlightedRowIntoView(params.listElement, move.rowId)
    }

    handleDomainListScroll = (event: SidebarScrollEvent) => {
        // The coss ScrollArea viewport scrolls, so the event target is the scroller.
        const { scrollHeight, scrollTop, clientHeight } =
            event.target as HTMLElement
        if (scrollHeight - scrollTop - clientHeight <= 64) {
            void this.currentInputs.props.actions.loadMoreDomains()
        }
    }

    applySelectionChange = (
        current: string[],
        next: string[],
        toggle: (id: string) => void | Promise<void>,
    ) => {
        const changed = [
            ...next.filter((id) => !current.includes(id)),
            ...current.filter((id) => !next.includes(id)),
        ]
        for (const id of changed) {
            void toggle(id)
        }
    }

    setRelativeTimeRangeButtonElement = (element: HTMLButtonElement | null) => {
        this.setState({ relativeTimeRangeButtonElement: element })
    }

    constructor(deps: SearchFilterSidebarLogicDependencies) {
        const customRelativeRange = parseCustomSearchFilterRelativeTimeRange(
            deps.initialInputs.props.values.relativeTimeRange,
        )
        super({
            deps,
            initialState: {
                cachedXPostRefinementTagIds: getXPostRefinementTagIds(
                    deps.tagsStore.state.tagEntities,
                ),
                isRelativeTimeRangeOpen: false,
                relativeTimeRangeButtonElement: null,
                relativeTimeRangeMenuWidth: 0,
                isCustomRelativeTimeRangeOpen: customRelativeRange != null,
                customRelativeTimeAmount: `${customRelativeRange?.amount ?? 7}`,
                customRelativeTimeUnit: customRelativeRange?.unit ?? 'days',
                viewListScope: 'mine',
                isViewsListExpanded: false,
                areSelectedViewsExpanded: false,
                isFavouritesSearchOpen: false,
                favouritesQuery: '',
                isFavouritesAddPinned: false,
                isViewsSearchOpen: false,
                viewsQuery: '',
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.registerCleanup(
            this.deps.tagsStore.subscribe(this.syncCachedXPostRefinementTagIds),
        )
        this.syncCachedXPostRefinementTagIds()
        this.reconcileWithProps()
    }

    private syncCachedXPostRefinementTagIds = (): void => {
        const previous = this.state.cachedXPostRefinementTagIds
        const next = getXPostRefinementTagIds(
            this.deps.tagsStore.state.tagEntities,
        )
        if (
            X_POST_SAVE_TYPE_FILTERS.some(
                ({ type }) => previous[type] !== next[type],
            )
        ) {
            this.setState({ cachedXPostRefinementTagIds: next })
        }
    }

    protected onInputsChange(): void {
        this.reconcileWithProps()
    }

    handleGroupTitleClick = (
        event: SidebarModifierKeyEvent,
        group: FilterSidebarGroupKey,
    ) => {
        if (isBulkCollapseClick(event)) {
            this.currentInputs.props.actions.toggleCollapsedSections(
                FILTER_SIDEBAR_GROUP_SECTION_KEYS[group],
            )
            return
        }

        this.currentInputs.props.actions.toggleCollapsedGroup(group)
    }

    handleSectionTitleClick = (
        event: SidebarModifierKeyEvent,
        group: FilterSidebarGroupKey,
        section: FilterSectionKey,
    ) => {
        // A section whose data is loading cannot be unfolded; its row shows a spinner instead of the toggle.
        if (this.isSectionLoading(section)) {
            return
        }
        if (isBulkCollapseClick(event)) {
            this.currentInputs.props.actions.toggleCollapsedSections(
                FILTER_SIDEBAR_GROUP_SECTION_KEYS[group],
            )
            return
        }

        this.currentInputs.props.actions.toggleCollapsedSection(section)
    }

    private isSectionLoading(section: FilterSectionKey): boolean {
        const { values } = this.currentInputs.props
        if (section === 'favorites') {
            return isLibraryResourceLoading(values.libraryLoadState)
        }
        if (section === 'views') {
            return isLibraryResourceLoading(values.viewsLoadState)
        }
        return false
    }

    selectLibrarySourceRow = (
        event: SidebarModifierKeyEvent,
        source: DashboardLibrarySource,
        section: FilterSectionKey,
        isSelected: boolean,
    ) => {
        if (source === 'views') {
            this.handleSectionTitleClick(event, 'library', section)
            return
        }
        const { actions } = this.currentInputs.props
        // A click on the already selected My Library folds or unfolds it, like its toggle button.
        if (isSelected) {
            this.handleSectionTitleClick(event, 'library', section)
            return
        }
        if (actions.selectLibrarySource != null) {
            void actions.selectLibrarySource(source)
            return
        }
        this.handleSectionTitleClick(event, 'library', section)
    }

    private expandSectionIfCollapsed(section: FilterSectionKey) {
        const { props } = this.currentInputs
        if (props.filterFolding.state.collapsedSections[section]) {
            props.actions.toggleCollapsedSection(section)
        }
    }

    // The favourites list (TagPicker) owns the keyboard behaviour and the add
    // menu; its handle reaches the row's own search field and plus.
    private tagPickerHandle: TagPickerSearchHandle | null = null
    private favouritesSearchElement: HTMLInputElement | null = null
    private pendingFavouritesAddMenuTarget: HTMLElement | null = null

    setTagPickerHandle = (handle: TagPickerSearchHandle | null) => {
        this.tagPickerHandle = handle
        if (handle == null) {
            return
        }
        handle.setSearchElement(this.favouritesSearchElement)
        const target = this.pendingFavouritesAddMenuTarget
        this.pendingFavouritesAddMenuTarget = null
        if (target != null) {
            handle.openFavoriteAddMenu(target)
        }
    }

    setFavouritesSearchElement = (element: HTMLInputElement | null) => {
        const previous = this.favouritesSearchElement
        this.favouritesSearchElement = element
        this.tagPickerHandle?.setSearchElement(element)
        if (element != null && element !== previous) {
            element.focus()
        }
    }

    setFavouritesAddPinned = (isFavouritesAddPinned: boolean) => {
        this.setState({ isFavouritesAddPinned })
    }

    openFavouritesSearch = () => {
        this.expandSectionIfCollapsed('favorites')
        this.setState({ isFavouritesSearchOpen: true })
    }

    setFavouritesQuery = (favouritesQuery: string) => {
        this.setState({ favouritesQuery })
    }

    clearFavouritesQuery = () => {
        this.setState({ favouritesQuery: '' })
        this.favouritesSearchElement?.focus()
    }

    handleFavouritesSearchBlur = () => {
        if (this.state.favouritesQuery.trim() === '') {
            this.setState({
                isFavouritesSearchOpen: false,
                favouritesQuery: '',
            })
        }
    }

    /** Escape clears the text first; in an empty field it closes the search. */
    escapeFavouritesSearch = () => {
        if (this.state.favouritesQuery !== '') {
            this.setState({ favouritesQuery: '' })
            return
        }
        this.setState({ isFavouritesSearchOpen: false })
    }

    handleFavouritesSearchKeyDown = (
        event: Parameters<TagPickerSearchHandle['handleKeyboardEvent']>[0],
    ) => {
        if (this.tagPickerHandle != null) {
            this.tagPickerHandle.handleKeyboardEvent(event)
        } else if (event.key === 'Escape') {
            event.stopPropagation()
            this.escapeFavouritesSearch()
        }
    }

    /** Opens the favourites add menu on the plus; a collapsed section expands first and the menu opens once its list mounts. */
    openFavouritesAddMenu = (event: SidebarPointerEvent) => {
        event.stopPropagation()
        const target = event.currentTarget
        if (this.tagPickerHandle != null) {
            this.tagPickerHandle.openFavoriteAddMenu(target)
            return
        }
        this.pendingFavouritesAddMenuTarget = target
        this.expandSectionIfCollapsed('favorites')
    }

    openViewsSearch = () => {
        this.expandSectionIfCollapsed('views')
        this.setState({ isViewsSearchOpen: true })
    }

    setViewsQuery = (viewsQuery: string) => {
        this.setState({ viewsQuery, highlightedViewId: undefined })
    }

    private viewsSearchElement: HTMLInputElement | null = null

    setViewsSearchElement = (element: HTMLInputElement | null) => {
        const previous = this.viewsSearchElement
        this.viewsSearchElement = element
        if (element != null && element !== previous) {
            element.focus()
        }
    }

    clearViewsQuery = () => {
        this.setState({ viewsQuery: '' })
        this.viewsSearchElement?.focus()
    }

    handleViewsSearchBlur = () => {
        if (this.state.viewsQuery.trim() === '') {
            this.setState({ isViewsSearchOpen: false, viewsQuery: '' })
        }
    }

    /** `views`: the views the list shows for the current search, in order. */
    handleViewsSearchKeyDown = (
        event: SidebarKeyboardEvent,
        views: ViewListItem[],
    ) => {
        if (event.key !== 'Escape') {
            const rowIds = views.map((view) => `view-${view.id}`)
            this.handleFlatListKey({
                event,
                rowIds,
                highlightedRowId:
                    this.state.highlightedViewId != null
                        ? `view-${this.state.highlightedViewId}`
                        : undefined,
                listElement: this.contentElement,
                onHighlight: (index) =>
                    this.setState({ highlightedViewId: views[index]?.id }),
                onActivate: () => {
                    const viewId = this.state.highlightedViewId
                    if (viewId == null) {
                        return
                    }
                    const { values, actions } = this.currentInputs.props
                    void actions.selectView(
                        viewId === values.selectedViewId ? undefined : viewId,
                    )
                },
            })
            return
        }
        event.stopPropagation()
        if (this.state.viewsQuery !== '') {
            this.setState({ viewsQuery: '' })
            return
        }
        this.setState({ isViewsSearchOpen: false })
    }

    toggleRelativeTimeRangeOpen = () => {
        const isRelativeTimeRangeOpen = !this.state.isRelativeTimeRangeOpen
        const button = this.state.relativeTimeRangeButtonElement
        this.setState({
            isRelativeTimeRangeOpen,
            ...(isRelativeTimeRangeOpen && button != null
                ? {
                      relativeTimeRangeMenuWidth:
                          button.getBoundingClientRect().width,
                  }
                : {}),
        })
    }

    closeRelativeTimeRange = () => {
        if (this.state.isRelativeTimeRangeOpen) {
            this.setState({ isRelativeTimeRangeOpen: false })
        }
    }

    openCustomRelativeTimeRange = () => {
        this.setState({
            isRelativeTimeRangeOpen: false,
            isCustomRelativeTimeRangeOpen: true,
        })
    }

    setCustomRelativeTimeAmount = (value: string) => {
        this.setState({
            customRelativeTimeAmount: value.replace(/\D/g, '').slice(0, 4),
        })
    }

    setCustomRelativeTimeUnit = (value: string | number) => {
        if (value === 'days' || value === 'weeks' || value === 'months') {
            this.setState({ customRelativeTimeUnit: value })
        }
    }

    applyCustomRelativeTimeRange = () => {
        const amount = Number(this.state.customRelativeTimeAmount)
        if (!Number.isSafeInteger(amount) || amount < 1) {
            return
        }

        void this.currentInputs.props.actions.setRelativeTimeRange(
            buildCustomSearchFilterRelativeTimeRange(
                amount,
                this.state.customRelativeTimeUnit,
            ),
        )
    }

    selectRelativeTimeRange = (range: SearchFilterRelativeTimeRange) => {
        this.setState({ isCustomRelativeTimeRangeOpen: false })
        void this.currentInputs.props.actions.setRelativeTimeRange(range)
    }

    selectViewListScope = (value: ViewListScope) => {
        this.setViewListScope(
            value === this.state.viewListScope
                ? value === 'mine'
                    ? 'shared'
                    : 'mine'
                : value,
        )
    }

    setViewListScope = (viewListScope: ViewListScope) => {
        if (this.state.viewListScope === viewListScope) {
            return
        }

        this.setState({ viewListScope, isViewsListExpanded: false })
    }

    toggleViewsListExpanded = () => {
        this.setState({
            isViewsListExpanded: !this.state.isViewsListExpanded,
        })
    }

    toggleSelectedViewsExpanded = () => {
        this.setState({
            areSelectedViewsExpanded: !this.state.areSelectedViewsExpanded,
        })
    }

    toggleTagIdWithoutSidebarScrollReset = (tagId: string) => {
        this.restoreSidebarScrollAfterAction(() =>
            this.currentInputs.props.actions.toggleTagId(tagId),
        )
    }

    private reconcileWithProps(): void {
        const { availableViews } = this.currentInputs.props.values
        const customRelativeRange = parseCustomSearchFilterRelativeTimeRange(
            this.currentInputs.props.values.relativeTimeRange,
        )
        if (
            customRelativeRange != null &&
            (this.state.customRelativeTimeAmount !==
                `${customRelativeRange.amount}` ||
                this.state.customRelativeTimeUnit !== customRelativeRange.unit)
        ) {
            this.setState({
                isCustomRelativeTimeRangeOpen: true,
                customRelativeTimeAmount: `${customRelativeRange.amount}`,
                customRelativeTimeUnit: customRelativeRange.unit,
            })
        }
        const browsableViews = availableViews
        const mineViewCount = browsableViews.filter(
            (view) => view.accessRole === 'owner',
        ).length
        const sharedViewCount = browsableViews.length - mineViewCount

        if (browsableViews.length > 0) {
            if (
                this.state.viewListScope === 'shared' &&
                sharedViewCount === 0
            ) {
                this.setViewListScope('mine')
            } else if (
                this.state.viewListScope === 'mine' &&
                mineViewCount === 0
            ) {
                this.setViewListScope('shared')
            }
        }
    }

    private restoreSidebarScrollAfterAction(
        action: () => void | Promise<void>,
    ) {
        const scrollRoot = this.contentElement?.closest<HTMLElement>(
            '[data-context-sidebar-scroll-root="true"]',
        )
        const scrollTop = scrollRoot?.scrollTop

        const restoreScroll = () => {
            if (
                this.signal.aborted ||
                scrollRoot == null ||
                scrollTop == null
            ) {
                return
            }

            const frame = window.requestAnimationFrame(() => {
                releaseFrame()
                if (this.signal.aborted) return
                scrollRoot.scrollTop = scrollTop
            })
            const releaseFrame = this.registerCleanup(() =>
                window.cancelAnimationFrame(frame),
            )
        }

        const result = action()
        restoreScroll()
        void Promise.resolve(result).finally(restoreScroll)
    }
}
