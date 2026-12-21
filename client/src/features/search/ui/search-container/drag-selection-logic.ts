import { Logic } from '@app/common/features/core/logic/logic'
import type { SearchLogic } from './logic'
import type { SearchSelectionController } from './selection-controller'

const DRAG_SELECTION_UPDATE_INTERVAL_MS = 100
const DRAG_SELECTION_MIN_UPDATE_DISTANCE_PX = 6
/** A pointer move beyond this distance turns a mouse down into a drag. */
const DRAG_SELECTION_START_DISTANCE_PX = 5

type Point = { x: number; y: number }

/** The fields of a React mouse down event the drag start reads. */
type DragSelectionMouseDownEvent = {
    target: EventTarget | null
    button: number
    shiftKey: boolean
    clientX: number
    clientY: number
}

export type DragSelectionRect = {
    id: string
    rect: DOMRect
}

const createLassoRect = (params: { start: Point; current: Point }): DOMRect => {
    const left = Math.min(params.start.x, params.current.x)
    const top = Math.min(params.start.y, params.current.y)
    const width = Math.abs(params.start.x - params.current.x)
    const height = Math.abs(params.start.y - params.current.y)
    return {
        left,
        top,
        right: left + width,
        bottom: top + height,
        width,
        height,
        x: left,
        y: top,
        toJSON: () => ({}),
    } as DOMRect
}

const doRectsIntersect = (a: DOMRect, b: DOMRect): boolean =>
    a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

const isDashboardDragSelectionExcludedTarget = (
    target: EventTarget | null,
): boolean => {
    if (!(target instanceof Element)) {
        return false
    }
    return (
        target.closest(
            [
                'button',
                'a',
                'input',
                'select',
                'textarea',
                '.more-button',
                '[role="button"]',
                '[data-content-id]',
                '.result-card-frame',
            ].join(','),
        ) != null
    )
}

export interface SearchDragSelectionLogicDependencies {
    searchLogic: Pick<
        SearchLogic,
        | 'state'
        | 'setDragSelection'
        | 'updateDragSelection'
        | 'finishDragSelection'
        | 'cancelDragSelection'
    >
    /** The search container; the lasso is positioned relative to it. */
    containerRef: { current: HTMLDivElement | null }
}

export interface SearchDragSelectionLogicInputs {
    selectionController: Pick<SearchSelectionController, 'getStateSnapshot'>
}

/**
 * Runs the lasso that selects result cards by dragging over the results: the
 * pending start after a mouse down, the lasso element, the cached card rects
 * and the pointer handling while a drag is active. The drag itself is
 * `SearchLogic` state (`dragSelection`).
 */
export class SearchDragSelectionLogic extends Logic<
    SearchDragSelectionLogicDependencies & {
        initialInputs: SearchDragSelectionLogicInputs
    },
    Record<never, never>
> {
    private lassoElement: HTMLDivElement | null = null
    private rects: DragSelectionRect[] = []
    private pointer: Point | null = null
    private frameId: number | null = null
    private visualFrameId: number | null = null
    private timeoutId: number | null = null
    private containerRect: DOMRect | null = null
    private rectsNeedRebuild = false
    private lastUpdate: { point: Point; timestamp: number } | null = null
    private pendingStartCleanup: (() => void) | null = null

    constructor(
        deps: SearchDragSelectionLogicDependencies & {
            initialInputs: SearchDragSelectionLogicInputs
        },
    ) {
        super({ deps, initialState: {} })
    }

    setLassoElement = (element: HTMLDivElement | null): void => {
        this.lassoElement = element
    }

    /**
     * A mouse down on the results: a drag starts once the pointer moves more
     * than a few pixels before the button is released.
     */
    handleMouseDown = (e: DragSelectionMouseDownEvent): void => {
        if (isDashboardDragSelectionExcludedTarget(e.target)) {
            return
        }
        if (e.button !== 0) {
            return
        }
        const mode: 'append' | 'replace' | 'remove' = e.shiftKey
            ? 'remove'
            : 'append'
        const start = {
            x: e.clientX,
            y: e.clientY,
        }
        const initialSelectedIds =
            this.currentInputs.selectionController.getStateSnapshot()
                .selectedContentIds
        let hasStartedDragSelection = false
        this.clearPendingDragSelectionStart()
        const handlePendingMouseMove = (event: MouseEvent) => {
            if (hasStartedDragSelection) {
                return
            }
            const current = {
                x: event.clientX,
                y: event.clientY,
            }
            const width = Math.abs(start.x - current.x)
            const height = Math.abs(start.y - current.y)
            if (
                width <= DRAG_SELECTION_START_DISTANCE_PX &&
                height <= DRAG_SELECTION_START_DISTANCE_PX
            ) {
                return
            }
            hasStartedDragSelection = true
            event.preventDefault()
            this.pointer = current
            this.containerRect =
                this.deps.containerRef.current?.getBoundingClientRect() ?? null
            this.setDomActive(true)
            this.updateLasso({ start, current })
            this.deps.searchLogic.setDragSelection({
                start,
                current,
                mode,
                initialSelectedIds,
            })
        }
        const handlePendingMouseUp = () => {
            this.clearPendingDragSelectionStart()
            if (hasStartedDragSelection) {
                this.deps.searchLogic.finishDragSelection([])
            }
        }
        this.pendingStartCleanup = () => {
            window.removeEventListener('mousemove', handlePendingMouseMove)
            window.removeEventListener('mouseup', handlePendingMouseUp)
        }
        window.addEventListener('mousemove', handlePendingMouseMove)
        window.addEventListener('mouseup', handlePendingMouseUp)
    }

    clearPendingDragSelectionStart = (): void => {
        const cleanup = this.pendingStartCleanup
        if (cleanup == null) {
            return
        }
        this.pendingStartCleanup = null
        cleanup()
    }

    /**
     * Follows the pointer while a drag is active: window listeners, the lasso
     * and the selection under it. Returns the function that stops it.
     */
    runActiveDrag = (scrollContainer: HTMLDivElement): (() => void) => {
        const { searchLogic } = this.deps
        const initialDragSelection = searchLogic.state.dragSelection
        if (!initialDragSelection) {
            return () => undefined
        }
        this.clearPendingDragSelectionStart()
        this.containerRect =
            this.deps.containerRef.current?.getBoundingClientRect() ?? null
        this.setDomActive(true)
        this.pointer = initialDragSelection.current
        this.lastUpdate = {
            point: initialDragSelection.current,
            timestamp: 0,
        }
        this.updateLasso({
            start: initialDragSelection.start,
            current: initialDragSelection.current,
        })
        this.rebuildRects(scrollContainer)
        const handleMouseMove = (e: MouseEvent) => {
            this.pointer = {
                x: e.clientX,
                y: e.clientY,
            }
            this.scheduleLassoUpdate()
            this.scheduleSelectionUpdate(scrollContainer)
        }
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                e.stopImmediatePropagation()
                searchLogic.cancelDragSelection()
            }
        }
        const handleMouseUp = (e: MouseEvent) => {
            this.finishActiveDrag(e, scrollContainer)
        }
        const handleScroll = () => {
            this.rectsNeedRebuild = true
        }
        window.addEventListener('mousemove', handleMouseMove)
        window.addEventListener('mouseup', handleMouseUp)
        window.addEventListener('keydown', handleKeyDown, true)
        scrollContainer.addEventListener('scroll', handleScroll)
        return () => {
            window.removeEventListener('mousemove', handleMouseMove)
            window.removeEventListener('mouseup', handleMouseUp)
            window.removeEventListener('keydown', handleKeyDown, true)
            scrollContainer.removeEventListener('scroll', handleScroll)
            if (this.frameId != null) {
                window.cancelAnimationFrame(this.frameId)
                this.frameId = null
            }
            if (this.visualFrameId != null) {
                window.cancelAnimationFrame(this.visualFrameId)
                this.visualFrameId = null
            }
            if (this.timeoutId != null) {
                window.clearTimeout(this.timeoutId)
                this.timeoutId = null
            }
            this.rects = []
            this.pointer = null
            this.containerRect = null
            this.rectsNeedRebuild = false
            this.lastUpdate = null
            this.setDomActive(false)
            this.hideLasso()
        }
    }

    private finishActiveDrag(e: MouseEvent, scrollContainer: HTMLElement) {
        const { searchLogic } = this.deps
        const currentDragSelection = searchLogic.state.dragSelection
        if (!currentDragSelection) return
        const start = currentDragSelection.start
        const current = {
            x: e.clientX,
            y: e.clientY,
        }
        const width = Math.abs(start.x - current.x)
        const height = Math.abs(start.y - current.y)

        if (
            width > DRAG_SELECTION_START_DISTANCE_PX ||
            height > DRAG_SELECTION_START_DISTANCE_PX
        ) {
            this.pointer = current
            this.updateLasso({
                start,
                current,
            })
            if (this.timeoutId != null) {
                window.clearTimeout(this.timeoutId)
                this.timeoutId = null
            }
            if (this.frameId != null) {
                window.cancelAnimationFrame(this.frameId)
                this.frameId = null
            }
            this.lastUpdate = null
            this.updateSelection(scrollContainer)
            searchLogic.finishDragSelection([])
        } else {
            searchLogic.setDragSelection(undefined)
        }
    }

    private rebuildRects(scrollContainer: HTMLElement): void {
        const cards = scrollContainer.querySelectorAll<HTMLElement>(
            '[data-bulk-selection-content-id]',
        )
        this.rects = Array.from(cards).flatMap((card) => {
            const id = card.dataset.bulkSelectionContentId
            if (!id) {
                return []
            }
            return [
                {
                    id,
                    rect: card.getBoundingClientRect(),
                },
            ]
        })
    }

    private updateSelection(scrollContainer: HTMLElement): void {
        this.frameId = null
        const currentSelection = this.deps.searchLogic.state.dragSelection
        const currentPointer = this.pointer
        if (!currentSelection || !currentPointer) {
            return
        }
        if (this.rectsNeedRebuild) {
            this.rectsNeedRebuild = false
            this.rebuildRects(scrollContainer)
        }
        const now = Date.now()
        const lastUpdate = this.lastUpdate
        if (lastUpdate != null) {
            const elapsedMs = now - lastUpdate.timestamp
            const movedDistancePx = Math.hypot(
                currentPointer.x - lastUpdate.point.x,
                currentPointer.y - lastUpdate.point.y,
            )
            if (
                movedDistancePx < DRAG_SELECTION_MIN_UPDATE_DISTANCE_PX &&
                elapsedMs < DRAG_SELECTION_UPDATE_INTERVAL_MS
            ) {
                this.scheduleSelectionUpdate(
                    scrollContainer,
                    Math.max(DRAG_SELECTION_UPDATE_INTERVAL_MS - elapsedMs, 1),
                )
                return
            }
        }
        const lassoRect = createLassoRect({
            start: currentSelection.start,
            current: currentPointer,
        })
        const selectedIds = this.rects
            .filter(({ rect }) => doRectsIntersect(rect, lassoRect))
            .map(({ id }) => id)
        this.lastUpdate = {
            point: currentPointer,
            timestamp: now,
        }
        this.deps.searchLogic.updateDragSelection(currentPointer, selectedIds)
    }

    private scheduleSelectionUpdate(
        scrollContainer: HTMLElement,
        delayMs = 0,
    ): void {
        if (this.frameId != null || this.timeoutId != null) {
            return
        }
        if (delayMs > 0) {
            this.timeoutId = window.setTimeout(() => {
                this.timeoutId = null
                this.scheduleSelectionUpdate(scrollContainer)
            }, delayMs)
            return
        }
        this.frameId = window.requestAnimationFrame(() =>
            this.updateSelection(scrollContainer),
        )
    }

    private hideLasso(): void {
        const lassoElement = this.lassoElement
        if (lassoElement == null) {
            return
        }
        lassoElement.style.visibility = 'hidden'
        lassoElement.style.width = '0px'
        lassoElement.style.height = '0px'
    }

    private setDomActive(isActive: boolean): void {
        const containerElement = this.deps.containerRef.current
        if (containerElement == null) {
            return
        }
        if (isActive) {
            containerElement.dataset.dragSelectionActive = 'true'
            return
        }
        delete containerElement.dataset.dragSelectionActive
    }

    private updateLasso(params: { start: Point; current: Point }): void {
        const lassoElement = this.lassoElement
        const containerElement = this.deps.containerRef.current
        if (lassoElement == null || containerElement == null) {
            return
        }
        const containerRect =
            this.containerRect ?? containerElement.getBoundingClientRect()
        this.containerRect = containerRect
        const left =
            Math.min(params.start.x, params.current.x) - containerRect.left
        const top =
            Math.min(params.start.y, params.current.y) - containerRect.top
        const width = Math.abs(params.start.x - params.current.x)
        const height = Math.abs(params.start.y - params.current.y)
        lassoElement.style.visibility = 'visible'
        lassoElement.style.transform = `translate3d(${left}px, ${top}px, 0)`
        lassoElement.style.width = `${width}px`
        lassoElement.style.height = `${height}px`
    }

    private scheduleLassoUpdate(): void {
        if (this.visualFrameId != null) {
            return
        }
        this.visualFrameId = window.requestAnimationFrame(() => {
            this.visualFrameId = null
            const currentSelection = this.deps.searchLogic.state.dragSelection
            const currentPointer = this.pointer
            if (!currentSelection || !currentPointer) {
                this.hideLasso()
                return
            }
            this.updateLasso({
                start: currentSelection.start,
                current: currentPointer,
            })
        })
    }
}
