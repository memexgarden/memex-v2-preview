import { Logic } from '@app/common/features/core/logic/logic'

type DragOrigin = {
    pointerX: number
    pointerY: number
    startOffsetX: number
    startOffsetY: number
}

export interface DraggableOverlayLogicState {
    offsetX: number
    offsetY: number
    isDragging: boolean
}

export class DraggableOverlayLogic extends Logic<
    { browserWindow: Window | null },
    DraggableOverlayLogicState
> {
    private dragOrigin: DragOrigin | null = null

    constructor(deps: { browserWindow: Window | null }) {
        super({
            deps,
            initialState: {
                offsetX: 0,
                offsetY: 0,
                isDragging: false,
            },
        })
    }

    handleMouseDown = (
        event: Pick<
            MouseEvent,
            'target' | 'clientX' | 'clientY' | 'preventDefault'
        >,
    ): void => {
        const target = event.target
        if (!(target instanceof HTMLElement)) {
            return
        }

        if (
            target.closest(
                'button, a, input, textarea, select, option, [role="button"], [data-drag-exclude="true"]',
            )
        ) {
            return
        }

        this.dragOrigin = {
            pointerX: event.clientX,
            pointerY: event.clientY,
            startOffsetX: this.state.offsetX,
            startOffsetY: this.state.offsetY,
        }
        this.setState({ isDragging: true })
        this.getBrowserWindow().addEventListener(
            'mousemove',
            this.handleMouseMove,
        )
        this.getBrowserWindow().addEventListener('mouseup', this.handleMouseUp)
        event.preventDefault()
    }

    protected async onCleanup(): Promise<void> {
        if (this.deps.browserWindow) {
            this.dragOrigin = null
            this.deps.browserWindow.removeEventListener(
                'mousemove',
                this.handleMouseMove,
            )
            this.deps.browserWindow.removeEventListener(
                'mouseup',
                this.handleMouseUp,
            )
        }
    }

    private handleMouseMove = (event: MouseEvent): void => {
        if (!this.dragOrigin) {
            return
        }

        this.setState({
            offsetX:
                this.dragOrigin.startOffsetX +
                (event.clientX - this.dragOrigin.pointerX),
            offsetY:
                this.dragOrigin.startOffsetY -
                (event.clientY - this.dragOrigin.pointerY),
        })
    }

    private handleMouseUp = (): void => {
        this.stopDragging()
    }

    private stopDragging(): void {
        this.dragOrigin = null
        this.getBrowserWindow().removeEventListener(
            'mousemove',
            this.handleMouseMove,
        )
        this.getBrowserWindow().removeEventListener(
            'mouseup',
            this.handleMouseUp,
        )
        if (this.state.isDragging) {
            this.setState({ isDragging: false })
        }
    }

    private getBrowserWindow(): Window {
        if (!this.deps.browserWindow) {
            throw new Error(
                'Draggable onboarding overlay requires a browser window',
            )
        }
        return this.deps.browserWindow
    }
}
