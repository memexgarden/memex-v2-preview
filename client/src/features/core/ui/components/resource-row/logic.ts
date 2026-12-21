import { Logic } from '@app/common/features/core/logic/logic'
import type { ResourceRowMenuAction, ResourceRowProps } from './index'

type RowPointerEvent = Parameters<
    NonNullable<ResourceRowProps['onPointerDown']>
>[0]
type RowKeyEvent = Parameters<NonNullable<ResourceRowProps['onKeyDown']>>[0]
type RowActivateEvent = Parameters<NonNullable<ResourceRowProps['onClick']>>[0]
interface MenuButtonEvent {
    preventDefault(): void
    stopPropagation(): void
    currentTarget: HTMLButtonElement
}

const TOUCH_ACTIONS_LONG_PRESS_MS = 520
const TOUCH_ACTIONS_MOVE_CANCEL_DISTANCE_PX = 10

/**
 * A row activated on pointerup still gets the tap's click afterwards. The
 * activation can re-render the list, for example a created tag takes the
 * place of the "Create Tag" row, and Android WebView sends that click to
 * whatever is under the finger by then. So the click is swallowed for the whole
 * document, whichever element receives it, until the next pointer down. It is
 * not tied to the row: the row may unmount before its click arrives.
 */
function suppressClickOfTap(doc: Document) {
    const swallowClick = (event: MouseEvent) => {
        event.preventDefault()
        event.stopPropagation()
        stop()
    }
    const stop = () => {
        doc.removeEventListener('click', swallowClick, true)
        doc.removeEventListener('pointerdown', stop, true)
    }
    doc.addEventListener('click', swallowClick, true)
    doc.addEventListener('pointerdown', stop, true)
}

export interface ResourceRowState {
    menuTarget?: HTMLElement
    /** The menu mounted once and stays mounted; see `mountMenu`. */
    menuMounted?: boolean
    touchActionsVisible?: boolean
}

export interface ResourceRowDependencies extends ResourceRowProps {}

export class ResourceRowLogic extends Logic<
    object & { initialInputs: ResourceRowDependencies },
    ResourceRowState
> {
    private touchActionsLongPressTimeout?: ReturnType<typeof setTimeout>
    private touchActionsStart?: {
        pointerId: number
        x: number
        y: number
        target: HTMLElement
        didLongPress: boolean
    }
    private shouldSuppressNextClick = false

    constructor(deps: object & { initialInputs: ResourceRowDependencies }) {
        super({ deps, initialState: {} })
    }

    protected async onCleanup() {
        this.clearTouchActionsLongPress()
    }

    /**
     * Mounts the row's own menu, still closed, on the first hover, press or
     * focus of its button, so the click that follows opens a menu that Base UI
     * already knows. A row whose owner opens its own menu never mounts it.
     */
    mountMenu = () => {
        if (
            this.state.menuMounted === true ||
            this.currentInputs.onMenuOpen != null
        ) {
            return
        }
        this.setState({ menuMounted: true })
    }

    openMenu = (event: MenuButtonEvent) => {
        event.preventDefault()
        event.stopPropagation()
        if (this.currentInputs.onMenuOpen != null) {
            this.currentInputs.onMenuOpen(event.currentTarget)
            return
        }
        this.setState({ menuTarget: event.currentTarget, menuMounted: true })
    }

    closeMenu = () => {
        this.setState({ menuTarget: undefined })
    }

    runMenuAction = (action: ResourceRowMenuAction) => {
        this.closeMenu()
        this.currentInputs.onMenuAction?.(action)
    }

    private hasTouchActions() {
        return (
            this.currentInputs.hoverActions != null ||
            ((this.currentInputs.menuActions?.length ?? 0) > 0 &&
                this.currentInputs.onMenuAction != null)
        )
    }

    private clearTouchActionsLongPress() {
        if (this.touchActionsLongPressTimeout != null) {
            clearTimeout(this.touchActionsLongPressTimeout)
            this.touchActionsLongPressTimeout = undefined
        }
        this.touchActionsStart = undefined
    }

    private isInteractiveTarget(target: EventTarget | null): boolean {
        return (
            target != null &&
            'closest' in target &&
            typeof target.closest === 'function' &&
            target.closest(
                'button, a, input, select, textarea, [contenteditable="true"]',
            ) != null
        )
    }

    handlePointerDown = (event: RowPointerEvent) => {
        this.currentInputs.onPointerDown?.(event)
        if (
            event.defaultPrevented ||
            this.currentInputs.disabled ||
            !this.currentInputs.touchMode ||
            event.button !== 0 ||
            this.isInteractiveTarget(event.target)
        ) {
            return
        }

        this.clearTouchActionsLongPress()
        this.touchActionsStart = {
            pointerId: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            target: event.currentTarget,
            didLongPress: false,
        }
        if (this.hasTouchActions()) {
            this.touchActionsLongPressTimeout = setTimeout(() => {
                this.touchActionsLongPressTimeout = undefined
                if (this.touchActionsStart != null) {
                    this.touchActionsStart.didLongPress = true
                }
                this.shouldSuppressNextClick = true
                if (this.currentInputs.onMenuOpen != null) {
                    this.currentInputs.onMenuOpen(
                        this.touchActionsStart?.target ?? event.currentTarget,
                    )
                    return
                }
                this.setState({ touchActionsVisible: true })
            }, TOUCH_ACTIONS_LONG_PRESS_MS)
        }
    }

    handlePointerMove = (event: RowPointerEvent) => {
        this.currentInputs.onPointerMove?.(event)
        if (
            this.touchActionsStart == null ||
            this.touchActionsStart.pointerId !== event.pointerId
        ) {
            return
        }

        const moveDistance = Math.hypot(
            event.clientX - this.touchActionsStart.x,
            event.clientY - this.touchActionsStart.y,
        )
        if (moveDistance >= TOUCH_ACTIONS_MOVE_CANCEL_DISTANCE_PX) {
            this.clearTouchActionsLongPress()
        }
    }

    handlePointerUp = (event: RowPointerEvent) => {
        this.currentInputs.onPointerUp?.(event)
        const touchActionsStart = this.touchActionsStart
        if (
            !event.defaultPrevented &&
            touchActionsStart != null &&
            touchActionsStart.pointerId === event.pointerId &&
            !touchActionsStart.didLongPress &&
            !this.isInteractiveTarget(event.target)
        ) {
            this.clearTouchActionsLongPress()
            this.handleActivate(event)
            suppressClickOfTap(event.currentTarget.ownerDocument)
            return
        }
        this.clearTouchActionsLongPress()
    }

    handlePointerCancel = (event: RowPointerEvent) => {
        this.currentInputs.onPointerCancel?.(event)
        this.clearTouchActionsLongPress()
    }

    handleActivate = (event: RowActivateEvent) => {
        if (
            this.currentInputs.disabled ||
            (event.target !== event.currentTarget &&
                this.isInteractiveTarget(event.target))
        ) {
            return
        }
        if (this.shouldSuppressNextClick && event.type === 'click') {
            this.shouldSuppressNextClick = false
            event.preventDefault()
            event.stopPropagation()
            return
        }
        if (this.currentInputs.touchMode) {
            this.setState({ touchActionsVisible: false })
        }
        this.currentInputs.onClick?.(event)
    }

    handleKeyDown = (event: RowKeyEvent) => {
        this.currentInputs.onKeyDown?.(event)
        if (event.defaultPrevented) {
            return
        }
        if (event.target !== event.currentTarget) {
            return
        }
        if (event.key !== 'Enter' && event.key !== ' ') {
            return
        }
        event.preventDefault()
        this.handleActivate(event)
    }
}
