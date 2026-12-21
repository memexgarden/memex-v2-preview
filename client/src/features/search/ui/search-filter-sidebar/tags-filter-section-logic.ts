import type { FrontendLogicProps } from '@/features/core/logic/types'
import { Logic } from '@app/common/features/core/logic/logic'
import type { LogicStateStore } from '@/features/core/logic/use-logic-state'
import type { SearchFilterFoldingState } from '../search-container/filter-folding-logic'
import type { TagEntity } from '@app/common/features/page-interactions/types'
import type { SearchFilterSidebarContentProps } from './index'

export interface TagsFilterSectionDependencies extends FrontendLogicProps {
    filterFolding: LogicStateStore<SearchFilterFoldingState>
}

export interface TagsFilterSectionInputs {
    isSidebarOpen: boolean
    /** Focus the tag search when the section opens again (not on touch). */
    focusSearchOnReopen: boolean
    onSelectTag: (tagId: string) => void
    addTagToSearchResult: SearchFilterSidebarContentProps['actions']['addTagToSearchResult']
}

export interface TagsFilterSectionState {
    /**
     * The section opened since the sidebar opened, so the picker is mounted
     * and stays mounted, hidden, while the section is collapsed.
     */
    hasOpened: boolean
}

/** The tag picker's search field, which the picker focuses as it mounts. */
const TAG_SEARCH_FIELD_SELECTOR = '[data-feature-part="TagSearchField"]'

/**
 * Keeps the Tags filter section's picker mounted after the section first
 * opens. Opening the section again then shows the mounted rows instead of
 * mounting them all again. The picker keeps following the tag data while it
 * is hidden, so it is current when the section opens.
 */
export class TagsFilterSectionLogic extends Logic<
    TagsFilterSectionDependencies & { initialInputs: TagsFilterSectionInputs },
    TagsFilterSectionState
> {
    private contentElement: HTMLElement | null = null
    private wasCollapsed: boolean
    private hasPassedFirstPaint = false

    constructor(
        deps: TagsFilterSectionDependencies & {
            initialInputs: TagsFilterSectionInputs
        },
    ) {
        const isCollapsed = deps.filterFolding.state.collapsedSections.tags
        super({
            deps,
            initialState: { hasOpened: false },
        })
        this.wasCollapsed = isCollapsed
    }

    setContentElement = (element: HTMLElement | null) => {
        this.contentElement = element
    }

    // The picker's callbacks keep their identity across renders and call the
    // sidebar's latest ones, so new sidebar callbacks alone do not render the
    // picker again.
    selectTag = (tag: TagEntity) => {
        this.currentInputs.onSelectTag(tag.id)
    }

    dropSearchResultOnTag = (drop: {
        contentId: string
        tagId: string
        tagName: string
    }) =>
        this.currentInputs.addTagToSearchResult?.(
            drop.contentId,
            drop.tagId,
            drop.tagName,
        )

    protected async onInitialize(): Promise<void> {
        this.registerCleanup(
            this.deps.filterFolding.subscribe(() => this.handleFoldingChange()),
        )
        this.handleFoldingChange()
        this.allowPickerMountAfterFirstPaint()
    }

    protected onInputsChange(): void {
        this.updatePickerMount()
    }

    private updatePickerMount(): void {
        if (
            this.hasPassedFirstPaint &&
            this.currentInputs.isSidebarOpen &&
            !this.deps.filterFolding.state.collapsedSections.tags
        ) {
            this.setState({ hasOpened: true })
        }
    }

    private allowPickerMountAfterFirstPaint(): void {
        const view = this.contentElement?.ownerDocument.defaultView ?? window
        let frame = 0
        const release = this.registerCleanup(() =>
            view.cancelAnimationFrame(frame),
        )
        frame = view.requestAnimationFrame(() => {
            frame = view.requestAnimationFrame(() => {
                release()
                this.hasPassedFirstPaint = true
                this.updatePickerMount()
            })
        })
    }

    private handleFoldingChange(): void {
        const isCollapsed = this.deps.filterFolding.state.collapsedSections.tags
        if (isCollapsed === this.wasCollapsed) {
            return
        }
        this.wasCollapsed = isCollapsed
        if (isCollapsed || !this.currentInputs.isSidebarOpen) {
            return
        }
        if (!this.state.hasOpened) {
            this.updatePickerMount()
            return
        }
        if (this.currentInputs.focusSearchOnReopen) {
            this.focusSearchAfterOpen()
        }
    }

    /** After the commit that shows the panel, as the picker does on mount. */
    private focusSearchAfterOpen(): void {
        const view = this.contentElement?.ownerDocument.defaultView
        if (view == null) {
            return
        }
        let frame = 0
        const release = this.registerCleanup(() =>
            view.cancelAnimationFrame(frame),
        )
        frame = view.requestAnimationFrame(() => {
            release()
            this.contentElement
                ?.querySelector<HTMLElement>(TAG_SEARCH_FIELD_SELECTOR)
                ?.focus({ preventScroll: true })
        })
    }
}
