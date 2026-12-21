import { Logic } from '@app/common/features/core/logic/logic'

export const CONTEXT_SIDEBAR_WIDTH = 280

export interface ContextSidebarShellInputs {
    width: number | undefined
    outsideClickIgnoreSelector: string | undefined
    containsHoverBoundaryTarget: (target: unknown) => boolean
    onToggleOpen: () => void
    onMouseLeave: (() => void) | undefined
    onWidthChange: ((width: number) => void) | undefined
    onResizeStart: (() => void) | undefined
    onResizeEnd: ((width: number) => void) | undefined
}

export class ContextSidebarShellLogic extends Logic<
    { initialInputs: ContextSidebarShellInputs },
    Record<string, never>
> {
    private container: HTMLElement | null = null

    constructor(deps: { initialInputs: ContextSidebarShellInputs }) {
        super({ deps, initialState: {} })
    }

    setContainerElement = (element: HTMLElement | null): void => {
        this.container = element
    }

    /**
     * Listens for mouse presses outside the sidebar on the document that
     * holds it, and returns the function that stops listening.
     */
    listenForOutsideMouseDown = (): (() => void) => {
        const rootNode = this.container?.getRootNode()
        const documentToUse =
            rootNode instanceof ShadowRoot
                ? (rootNode.host?.ownerDocument ?? document)
                : document
        documentToUse.addEventListener('mousedown', this.handleMouseDownOutside)
        return () => {
            documentToUse.removeEventListener(
                'mousedown',
                this.handleMouseDownOutside,
            )
        }
    }

    private handleMouseDownOutside = (event: MouseEvent): void => {
        const container = this.container
        if (container == null) {
            return
        }
        const inputs = this.currentInputs
        const path = event.composedPath?.() ?? []
        const target = event.target
        const isInsideSidebar = path.some(
            (node) => node instanceof Node && container.contains(node),
        )
        if (isInsideSidebar) {
            return
        }
        const isInsideChildPopout = path.some(
            inputs.containsHoverBoundaryTarget,
        )
        if (isInsideChildPopout) {
            return
        }
        const ignoreSelector = inputs.outsideClickIgnoreSelector
        if (ignoreSelector != null) {
            const isIgnoredTrigger = path.some(
                (node) =>
                    node instanceof Element &&
                    node.closest(ignoreSelector) != null,
            )
            if (isIgnoredTrigger) {
                return
            }
        }
        if (target instanceof Node && container.contains(target)) {
            return
        }
        inputs.onToggleOpen()
    }

    handleMouseLeave = (
        event: React.MouseEvent<HTMLDivElement, MouseEvent>,
    ): void => {
        const inputs = this.currentInputs
        if (inputs.onMouseLeave == null) {
            return
        }
        const container = this.container
        const relatedTarget = event.relatedTarget
        if (
            container != null &&
            relatedTarget instanceof Node &&
            container.contains(relatedTarget)
        ) {
            return
        }
        if (inputs.containsHoverBoundaryTarget(relatedTarget)) {
            return
        }
        if (
            inputs.outsideClickIgnoreSelector != null &&
            relatedTarget instanceof Element &&
            relatedTarget.closest(inputs.outsideClickIgnoreSelector) != null
        ) {
            return
        }
        if (container != null && relatedTarget == null) {
            const { clientX, clientY } = event
            window.requestAnimationFrame(() => {
                const rect = container.getBoundingClientRect()
                const isPointerStillInside =
                    clientX >= rect.left &&
                    clientX <= rect.right &&
                    clientY >= rect.top &&
                    clientY <= rect.bottom
                if (!isPointerStillInside) {
                    this.currentInputs.onMouseLeave?.()
                }
            })
            return
        }
        inputs.onMouseLeave()
    }

    handleResizePointerDown = (
        event: React.PointerEvent<HTMLDivElement>,
    ): void => {
        if (this.currentInputs.onWidthChange == null) {
            return
        }
        const resizeWindow = event.currentTarget.ownerDocument.defaultView
        if (resizeWindow == null) {
            return
        }
        event.preventDefault()
        this.currentInputs.onResizeStart?.()
        const initialWidth = this.currentInputs.width ?? CONTEXT_SIDEBAR_WIDTH
        const initialClientX = event.clientX
        let latestWidth = initialWidth
        const handlePointerMove = (pointerEvent: PointerEvent) => {
            latestWidth = initialWidth + pointerEvent.clientX - initialClientX
            this.currentInputs.onWidthChange?.(latestWidth)
        }
        const stopResize = () => {
            resizeWindow.removeEventListener('pointermove', handlePointerMove)
            resizeWindow.removeEventListener('pointerup', stopResize)
            resizeWindow.removeEventListener('pointercancel', stopResize)
            this.currentInputs.onResizeEnd?.(latestWidth)
        }
        const options = { signal: this.signal }
        resizeWindow.addEventListener('pointermove', handlePointerMove, options)
        resizeWindow.addEventListener('pointerup', stopResize, options)
        resizeWindow.addEventListener('pointercancel', stopResize, options)
    }
}
