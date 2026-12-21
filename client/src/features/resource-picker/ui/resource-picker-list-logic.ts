import { toastManager } from '@/features/core/ui/coss/toast'
import type { ExtDependencies } from '@/types'
import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type { FrontendLogicProps } from '@/features/core/logic/types'
import type { ResourcePickerListProps, ResourcePickerRow } from './index'
import { ResourcePickerRowIdentity } from './row-identity'

export interface ResourcePickerListState {
    query: string
    selectRowState: TaskState
    selectRowError: string | null
    expandedRowIds: Record<string, boolean>
    /**
     * What scrolls the rows: the nearest scrolling or fixed-position
     * ancestor, or the document's scrolling element when only the page scrolls.
     */
    scrollElement: Element | null
    /** Offset of the rows container from the scroll element's content start. */
    scrollMargin: number
}

export interface ResourcePickerListDependencies extends ResourcePickerListProps {}

function rowMatchesQuery(row: ResourcePickerRow, query: string): boolean {
    const normalizedQuery = query.trim().toLowerCase()
    if (!normalizedQuery) {
        return true
    }

    return [
        row.title,
        row.subtitle,
        row.searchText,
        row.view?.description,
        ...(row.viewTagRows ?? []).map((tagRow) => tagRow.title),
    ]
        .filter((value): value is string => typeof value === 'string')
        .some((value) => value.toLowerCase().includes(normalizedQuery))
}

function getComposedParentElement(element: Element): Element | null {
    if (element.parentElement != null) {
        return element.parentElement
    }
    const root = element.getRootNode()
    return root instanceof ShadowRoot ? root.host : null
}

function findScrollElement(element: HTMLElement): Element {
    const ownerDocument = element.ownerDocument
    let current = getComposedParentElement(element)
    while (
        current != null &&
        current !== ownerDocument.body &&
        current !== ownerDocument.documentElement
    ) {
        const style = getComputedStyle(current)
        if (
            style.overflowY === 'auto' ||
            style.overflowY === 'scroll' ||
            style.overflowY === 'overlay' ||
            style.position === 'fixed'
        ) {
            return current
        }
        current = getComposedParentElement(current)
    }
    return ownerDocument.scrollingElement ?? ownerDocument.documentElement
}

function measureScrollMargin(
    rowsElement: HTMLElement,
    scrollElement: Element,
): number {
    const rowsTop = rowsElement.getBoundingClientRect().top
    const viewportTop =
        scrollElement === scrollElement.ownerDocument.scrollingElement
            ? 0
            : scrollElement.getBoundingClientRect().top +
              scrollElement.clientTop
    return rowsTop - viewportTop + scrollElement.scrollTop
}

/**
 * While content above the list resizes (a section animating open), the rows'
 * offset changes every frame. The virtualizer uses the offset only to pick
 * the rendered rows, and renders `RESOURCE_PICKER_VIRTUAL_OVERSCAN` (8) rows
 * of about 40px beyond the viewport, so an offset off by less than this still
 * renders every visible row. Smaller changes wait until the size settles.
 */
const SCROLL_MARGIN_RESIZE_TOLERANCE_PX = 160
/** Quiet time after the last resize before the exact offset is stored. */
const SCROLL_MARGIN_SETTLE_DELAY_MS = 150

type RowCallback<Name extends keyof ResourcePickerListProps> = NonNullable<
    ResourcePickerListProps[Name]
>

export type ResourcePickerListLogicDeps = FrontendLogicProps & {
    errorHandling: ExtDependencies['bgModules']['errorHandling']
}
export type ResourcePickerListLogicProps = ResourcePickerListDependencies

export class ResourcePickerListLogic extends Logic<
    ResourcePickerListLogicDeps & {
        initialInputs: ResourcePickerListLogicProps
    },
    ResourcePickerListState
> {
    private rowsElement: HTMLElement | null = null
    /** Hands out the same object for a row that did not change. */
    readonly rowIdentity = new ResourcePickerRowIdentity()
    private releaseScrollContentObserver: (() => void) | null = null

    constructor(
        deps: ResourcePickerListLogicDeps & {
            initialInputs: ResourcePickerListLogicProps
        },
    ) {
        super({
            deps,
            initialState: {
                query: '',
                selectRowState: 'pristine',
                selectRowError: null,
                expandedRowIds: {},
                scrollElement: null,
                scrollMargin: 0,
            },
        })
    }

    protected onInputsChange(previous: ResourcePickerListLogicProps): void {
        if (previous.rows !== this.currentInputs.rows) {
            this.rowIdentity.retainRows(this.currentInputs.rows)
        }
    }

    /**
     * Attaches the rendered rows container. Finds the element that scrolls the
     * rows and keeps the rows' offset inside it current when content around
     * the list changes size.
     */
    setRowsElement = (element: HTMLElement | null) => {
        this.releaseScrollContentObserver?.()
        this.releaseScrollContentObserver = null
        this.rowsElement = element
        if (element == null) {
            return
        }
        const scrollElement = findScrollElement(element)
        if (scrollElement !== this.state.scrollElement) {
            this.setState({ scrollElement })
        }
        const view = element.ownerDocument.defaultView
        if (view?.ResizeObserver != null) {
            const scrollContent =
                scrollElement === element.ownerDocument.scrollingElement
                    ? element.ownerDocument.body
                    : scrollElement
            // Measure in the next frame, never inside the observer callback:
            // the resulting re-render changes the observed elements' layout,
            // which would raise "ResizeObserver loop completed". During a
            // resize the offset is stored only when it drifted far; the exact
            // offset follows once the resizes stop.
            let frame: number | null = null
            let settleTimeout: number | null = null
            const scheduleMeasure = () => {
                if (settleTimeout != null) {
                    view.clearTimeout(settleTimeout)
                }
                settleTimeout = view.setTimeout(() => {
                    settleTimeout = null
                    this.measureScrollMargin()
                }, SCROLL_MARGIN_SETTLE_DELAY_MS)
                if (frame != null) {
                    return
                }
                frame = view.requestAnimationFrame(() => {
                    frame = null
                    this.measureScrollMargin(SCROLL_MARGIN_RESIZE_TOLERANCE_PX)
                })
            }
            const observer = new view.ResizeObserver(scheduleMeasure)
            observer.observe(scrollContent)
            for (const child of Array.from(scrollContent.children)) {
                observer.observe(child)
            }
            this.releaseScrollContentObserver = this.registerCleanup(() => {
                observer.disconnect()
                if (frame != null) {
                    view.cancelAnimationFrame(frame)
                }
                if (settleTimeout != null) {
                    view.clearTimeout(settleTimeout)
                }
            })
        }
        this.measureScrollMargin()
    }

    /** Stores the rows' offset when it moved by at least `tolerancePx`. */
    measureScrollMargin = (tolerancePx = 0.5) => {
        const rowsElement = this.rowsElement
        const scrollElement = this.state.scrollElement
        // A list that is not rendered (a collapsed section keeps it mounted)
        // has no position; it keeps the offset from when it was shown.
        if (
            rowsElement == null ||
            scrollElement == null ||
            rowsElement.getClientRects().length === 0
        ) {
            return
        }
        const scrollMargin = measureScrollMargin(rowsElement, scrollElement)
        if (Math.abs(scrollMargin - this.state.scrollMargin) < tolerancePx) {
            return
        }
        this.setState({ scrollMargin })
    }

    get query(): string {
        return this.currentInputs.query ?? this.state.query
    }

    setQuery = (query: string) => {
        if (this.currentInputs.onQueryChange) {
            this.currentInputs.onQueryChange(query)
            return
        }
        this.setState({ query })
    }

    isRowExpanded(
        row: ResourcePickerRow,
        expandedRowIds = this.state.expandedRowIds,
    ): boolean {
        return row.expanded ?? expandedRowIds[row.rowId] === true
    }

    toggleRowExpansion = (row: ResourcePickerRow) => {
        const expandedRowIds = { ...this.state.expandedRowIds }
        if (expandedRowIds[row.rowId]) {
            delete expandedRowIds[row.rowId]
        } else {
            expandedRowIds[row.rowId] = true
        }
        this.setState({ expandedRowIds })
        this.currentInputs.onToggleRowExpansion?.(row)
    }

    // The rows call the list's latest callbacks through these, so new
    // callbacks alone leave the rows' props the same and render no row.
    selectRow: RowCallback<'onSelectRow'> = async (row, event) => {
        const signal = this.signal
        await this.executeTask('selectRow', async () => {
            try {
                await this.currentInputs.onSelectRow?.(row, event)
            } catch (error) {
                this.deps.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'resource-picker:select-row',
                        errorClass: 'yellow',
                    },
                })
                if (!signal.aborted) {
                    toastManager.add({
                        type: 'error',
                        title: 'Could not select this item',
                    })
                }
                throw error
            }
        })
    }
    runMenuAction: RowCallback<'onMenuAction'> = (row, second) =>
        this.currentInputs.onMenuAction?.(row, second)
    openMenu: RowCallback<'onMenuOpen'> = (row, second) =>
        this.currentInputs.onMenuOpen?.(row, second)
    addFolderChild: RowCallback<'onAddFolderChild'> = (row, second) =>
        this.currentInputs.onAddFolderChild?.(row, second)
    startReorder: RowCallback<'onReorderHandlePointerDown'> = (row, second) =>
        this.currentInputs.onReorderHandlePointerDown?.(row, second)
    enterRow: RowCallback<'onRowMouseEnter'> = (row) =>
        this.currentInputs.onRowMouseEnter?.(row)
    leaveRow: RowCallback<'onRowMouseLeave'> = (row) =>
        this.currentInputs.onRowMouseLeave?.(row)
    dragStartRow: RowCallback<'onRowDragStart'> = (row, second) =>
        this.currentInputs.onRowDragStart?.(row, second)
    dragOverRow: RowCallback<'onRowDragOver'> = (row, second) =>
        this.currentInputs.onRowDragOver?.(row, second)
    dragLeaveRow: RowCallback<'onRowDragLeave'> = (row, second) =>
        this.currentInputs.onRowDragLeave?.(row, second)
    dropOnRow: RowCallback<'onRowDrop'> = (row, second) =>
        this.currentInputs.onRowDrop?.(row, second)
    dragEndRow: RowCallback<'onRowDragEnd'> = (row, second) =>
        this.currentInputs.onRowDragEnd?.(row, second)

    getVisibleRows(): ResourcePickerRow[] {
        if (this.currentInputs.filterRows === false) {
            return this.currentInputs.rows
        }

        const query = this.query
        const rows = this.currentInputs.rows.filter((row) =>
            rowMatchesQuery(row, query),
        )
        if (!query.trim() && this.currentInputs.visibleRowLimit != null) {
            const pinnedRows = rows.filter((row) => row.pinned === true)
            const limitedRows = rows
                .filter((row) => row.pinned !== true)
                .slice(0, this.currentInputs.visibleRowLimit)
            return [...pinnedRows, ...limitedRows]
        }

        return rows
    }
}
