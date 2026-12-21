import {
    SIDEBAR_TRANSITION_CLASS,
    SIDEBAR_TRANSITION_MS,
} from '@/features/context-sidebar/ui/transition'

const parseCssPair = (value: string): number[] =>
    value === 'none' || value === ''
        ? []
        : value
              .split(' ')
              .map((part) => Number.parseFloat(part))
              .filter((part) => Number.isFinite(part))

/** Place and size of a grid card; `x` is relative to the grid's centre, in px. */
export type GridCardPosition = {
    x: number
    y: number
    width: number
    height: number
}

export type GridRearrangeSnapshot = {
    isGrid: boolean
    layoutKey: string
    lanes: number
    positions: Map<string, GridCardPosition>
    elementsByKey: Map<string, HTMLElement>
}

type GridRearrangeCommit = Pick<GridRearrangeSnapshot, 'lanes' | 'positions'>

const GRID_REARRANGE_MAX_CARDS = 60
const GRID_REARRANGE_CLASSES = [
    'origin-top-left',
    // Only the slide's own properties: the card's `transform` holds its
    // virtualizer position, and a correction of it must not become a second,
    // later slide.
    'transition-[translate,scale]',
    ...SIDEBAR_TRANSITION_CLASS.split(' '),
]

export class GridRearrangeAnimator {
    private committedGrid: GridRearrangeCommit | null = null
    private lastGridLayoutKey: string | null = null
    private pendingGridRearrange: {
        from: GridRearrangeCommit
        layoutKey: string
        sawLayoutChange: boolean
    } | null = null
    private pendingGridRearrangeFrameId: number | null = null
    private latestGridRearrange: GridRearrangeSnapshot | null = null
    private animatedGridElements = new Map<string, HTMLElement>()
    private gridRearrangeTimeout: number | null = null

    /**
     * Called after each commit of the results grid. When the column count changes, the final layout is
     * already in the DOM, and the cards that stay mounted animate from their
     * old rect to it (FLIP): the old rects come from the layout numbers, the
     * new ones are read once the virtualizer settled the heights, and only
     * the CSS `translate` and `scale` of each card animate, so nothing is
     * laid out or measured per frame.
     */
    sync = (snapshot: GridRearrangeSnapshot): void => {
        this.latestGridRearrange = snapshot
        if (!snapshot.isGrid) {
            this.reset()
            return
        }
        const layoutKeyChanged = this.lastGridLayoutKey !== snapshot.layoutKey
        this.lastGridLayoutKey = snapshot.layoutKey
        const pending = this.pendingGridRearrange
        if (pending != null) {
            if (snapshot.layoutKey !== pending.layoutKey) {
                if (pending.sawLayoutChange) {
                    // The commit after the layout change has the settled
                    // heights, and its layout effect runs before paint.
                    this.play()
                } else {
                    pending.sawLayoutChange = true
                }
            }
        } else if (this.committedGrid != null) {
            const committed = this.committedGrid
            const lanesChanged =
                layoutKeyChanged && committed.lanes !== snapshot.lanes
            if (lanesChanged) {
                this.pendingGridRearrange = {
                    from: committed,
                    layoutKey: snapshot.layoutKey,
                    sawLayoutChange: layoutKeyChanged,
                }
                // Without a later layout change, the frame callback plays it,
                // still before the browser paints this commit.
                this.pendingGridRearrangeFrameId = window.requestAnimationFrame(
                    this.play,
                )
            }
        }
        if (this.pendingGridRearrange == null) {
            this.committedGrid = snapshot
        }
    }

    reset(): void {
        this.committedGrid = null
        this.pendingGridRearrange = null
        this.clearAnimation()
        if (this.pendingGridRearrangeFrameId != null) {
            window.cancelAnimationFrame(this.pendingGridRearrangeFrameId)
            this.pendingGridRearrangeFrameId = null
        }
    }

    private clearAnimation(): void {
        if (this.gridRearrangeTimeout != null) {
            window.clearTimeout(this.gridRearrangeTimeout)
            this.gridRearrangeTimeout = null
        }
        this.animatedGridElements.forEach((element) => {
            // Removing the transition classes does not stop a running
            // transition, so cancel it.
            element.getAnimations().forEach((animation) => animation.cancel())
            element.classList.remove(...GRID_REARRANGE_CLASSES)
            element.style.translate = ''
            element.style.scale = ''
        })
        this.animatedGridElements = new Map()
    }

    private play = (): void => {
        if (this.pendingGridRearrangeFrameId != null) {
            window.cancelAnimationFrame(this.pendingGridRearrangeFrameId)
            this.pendingGridRearrangeFrameId = null
        }
        const pending = this.pendingGridRearrange
        const latest = this.latestGridRearrange
        this.pendingGridRearrange = null
        if (pending == null || latest == null || !latest.isGrid) {
            return
        }
        const from = pending.from
        this.committedGrid = latest
        // A card that is still moving starts from where it is drawn now: its
        // old rect with the `translate` and `scale` it has reached.
        const current = new Map<string, GridCardPosition>()
        this.animatedGridElements.forEach((element, key) => {
            const old = from.positions.get(key)
            if (old == null) {
                return
            }
            const style = window.getComputedStyle(element)
            const [translateX = 0, translateY = 0] = parseCssPair(
                style.translate,
            )
            const [scaleX = 1, scaleY = scaleX] = parseCssPair(style.scale)
            current.set(key, {
                x: old.x + translateX,
                y: translateY + scaleY * old.y,
                width: old.width * scaleX,
                height: old.height * scaleY,
            })
        })
        this.clearAnimation()
        // A single column is placed by another rule, so it only snaps.
        if (from.lanes === 1 || latest.lanes === 1) {
            return
        }
        const moved = new Map<string, HTMLElement>()
        for (const [key, to] of latest.positions) {
            const previous = current.get(key) ?? from.positions.get(key)
            const element = latest.elementsByKey.get(key)
            if (
                previous == null ||
                element == null ||
                moved.size >= GRID_REARRANGE_MAX_CARDS
            ) {
                continue
            }
            // The card keeps its final size and box; scale and translate put
            // it on its old rect (the element's own translateY is scaled too).
            const scaleX = previous.width / to.width
            const scaleY = previous.height / to.height
            const translateX = previous.x - to.x
            const translateY = previous.y - scaleY * to.y
            if (
                Math.abs(translateX) < 0.5 &&
                Math.abs(translateY) < 0.5 &&
                Math.abs(scaleX - 1) < 0.001 &&
                Math.abs(scaleY - 1) < 0.001
            ) {
                continue
            }
            element.style.scale = `${scaleX} ${scaleY}`
            element.style.translate = `${translateX}px ${translateY}px`
            moved.set(key, element)
        }
        if (moved.size === 0) {
            return
        }
        // Flush the inverted positions once, so the transition starts from them.
        void moved.values().next().value?.offsetWidth
        moved.forEach((element) => {
            element.classList.add(...GRID_REARRANGE_CLASSES)
            element.style.translate = ''
            element.style.scale = ''
        })
        this.animatedGridElements = moved
        this.gridRearrangeTimeout = window.setTimeout(
            () => this.clearAnimation(),
            SIDEBAR_TRANSITION_MS + 50,
        )
    }
}
