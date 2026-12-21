import type { DragEndEvent, DragMoveEvent } from '@dnd-kit/core'
import { Logic } from '@app/common/features/core/logic/logic'

interface FloatingSidebarPositionState {
    /** How far the panel is from its corner, in pixels, including a drag in progress. */
    offsetX: number
    offsetY: number
    isDragging: boolean
}

/** How far to move the span start..end so that it lies in 0..size; the start wins when it cannot fit. */
const shiftInside = (start: number, end: number, size: number) =>
    Math.max(-start, Math.min(size - end, 0))

/**
 * Keeps where the person dragged the floating sidebar panel, inside the window.
 * dnd-kit's drag deltas already have the window-edge modifier applied. The
 * panel follows them through its offset rather than dnd-kit's transform, so
 * that a drop changes no style value and the open/close transition has
 * nothing to animate.
 */
export class FloatingSidebarPositionLogic extends Logic<
    Record<string, never>,
    FloatingSidebarPositionState
> {
    private dragStart = { offsetX: 0, offsetY: 0 }

    constructor(deps: Record<string, never>) {
        super({
            deps,
            initialState: { offsetX: 0, offsetY: 0, isDragging: false },
        })
    }

    startDrag = (): void => {
        const { offsetX, offsetY } = this.state
        this.dragStart = { offsetX, offsetY }
        this.setState({ isDragging: true })
    }

    moveDrag = ({ delta }: DragMoveEvent): void => {
        this.setState({
            offsetX: this.dragStart.offsetX + delta.x,
            offsetY: this.dragStart.offsetY + delta.y,
        })
    }

    endDrag = ({ delta }: DragEndEvent): void => {
        this.setState({
            offsetX: this.dragStart.offsetX + delta.x,
            offsetY: this.dragStart.offsetY + delta.y,
            isDragging: false,
        })
    }

    cancelDrag = (): void => {
        this.setState({ ...this.dragStart, isDragging: false })
    }

    /** Moves the panel back inside a window that shrank since the last drag. */
    keepInsideWindow = (panel: HTMLElement | null): void => {
        if (panel == null || this.state.isDragging) {
            return
        }
        // The bottom-right corner is the transform origin, so the closed panel's scale does not move it; offsetWidth and offsetHeight are the unscaled size.
        const { right, bottom } = panel.getBoundingClientRect()
        const dx = shiftInside(
            right - panel.offsetWidth,
            right,
            window.innerWidth,
        )
        const dy = shiftInside(
            bottom - panel.offsetHeight,
            bottom,
            window.innerHeight,
        )
        if (dx === 0 && dy === 0) {
            return
        }
        this.setState({
            offsetX: this.state.offsetX + dx,
            offsetY: this.state.offsetY + dy,
        })
    }
}
