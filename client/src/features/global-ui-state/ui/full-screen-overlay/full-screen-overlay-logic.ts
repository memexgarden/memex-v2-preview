import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'

export interface FullScreenOverlayLogicProps {
    onClose?: () => void
    shouldClose?: () => boolean
    portalContainer?: 'shadow-root' | 'document-body'
    dismissible?: boolean
    closing?: boolean
    exitDurationMs?: number
}

export interface FullScreenOverlayLogicState {
    internalCloseRequested: boolean
    overlayZIndex?: number
    closeState: TaskState
    closeError: string | null
}

export interface FullScreenOverlayGlobalLogic {
    hideFullScreenOverlay: () => void
    registerOverlay: (overlay: { id: string; close: () => void }) => void
    unregisterOverlay: (id: string) => void
    getOverlayZIndex?: (id: string) => number
    shouldHandleEscape?: () => boolean
}

export interface FullScreenOverlayLogicDependencies extends FullScreenOverlayLogicProps {
    shadowRoot?: ShadowRoot
    globalLogic: FullScreenOverlayGlobalLogic
}

export class FullScreenOverlayLogic extends Logic<
    Pick<FullScreenOverlayLogicDependencies, 'globalLogic'> & {
        initialInputs: Omit<
            FullScreenOverlayLogicDependencies,
            keyof Pick<FullScreenOverlayLogicDependencies, 'globalLogic'>
        >
    },
    FullScreenOverlayLogicState
> {
    private closeTimer: number | null = null
    private closeRequest = 0

    registerOverlay = (id: string, close: () => void): void =>
        this.deps.globalLogic.registerOverlay({ id, close })
    unregisterOverlay = (id: string): void =>
        this.deps.globalLogic.unregisterOverlay(id)
    getOverlayZIndex = (id: string): number =>
        this.deps.globalLogic.getOverlayZIndex!(id)
    shouldHandleEscape = (): boolean =>
        this.deps.globalLogic.shouldHandleEscape?.() !== false

    constructor(
        deps: Pick<FullScreenOverlayLogicDependencies, 'globalLogic'> & {
            initialInputs: Omit<
                FullScreenOverlayLogicDependencies,
                keyof Pick<FullScreenOverlayLogicDependencies, 'globalLogic'>
            >
        },
    ) {
        super({
            deps,
            initialState: {
                internalCloseRequested: false,
                overlayZIndex: undefined,
                closeState: 'pristine',
                closeError: null,
            },
        })
    }

    protected onInputsChange(
        previous: Omit<
            FullScreenOverlayLogicDependencies,
            keyof Pick<FullScreenOverlayLogicDependencies, 'globalLogic'>
        >,
    ): void {
        if (previous.closing && !this.currentInputs.closing) {
            this.closeRequest++
            this.clearCloseTimer()
            this.setState({
                internalCloseRequested: false,
                closeState: 'pristine',
                closeError: null,
            })
        }
    }

    protected async onCleanup(): Promise<void> {
        this.closeRequest++
        this.clearCloseTimer()
    }

    getPortalRoot(
        props = this.currentInputs,
    ): HTMLElement | ShadowRoot | undefined {
        if (props.portalContainer !== 'shadow-root') {
            return undefined
        }

        return props.shadowRoot
    }

    getIsClosing(): boolean {
        return (
            this.state.internalCloseRequested ||
            this.currentInputs.closing === true
        )
    }

    handleClose = () => {
        if (this.currentInputs.dismissible === false || this.getIsClosing()) {
            return
        }

        if (this.currentInputs.shouldClose?.() === false) {
            return
        }

        this.setState({ internalCloseRequested: true })
        this.clearCloseTimer()
        const closeRequest = ++this.closeRequest
        this.closeTimer = window.setTimeout(() => {
            void this.finalizeClose(closeRequest)
        }, this.currentInputs.exitDurationMs ?? 180)
    }

    private async finalizeClose(closeRequest: number): Promise<void> {
        this.clearCloseTimer()
        this.setState({ closeState: 'running', closeError: null })

        try {
            if (this.currentInputs.onClose) {
                await this.currentInputs.onClose()
            } else {
                this.deps.globalLogic.hideFullScreenOverlay()
            }
            if (closeRequest === this.closeRequest) {
                this.setState({ closeState: 'success' })
            }
        } catch (error) {
            if (closeRequest === this.closeRequest) {
                this.setState({
                    closeState: 'error',
                    closeError:
                        error instanceof Error ? error.message : String(error),
                })
            }
            throw error
        } finally {
            if (!this.signal.aborted && closeRequest === this.closeRequest) {
                this.closeTimer = window.setTimeout(() => {
                    this.closeTimer = null
                    if (closeRequest === this.closeRequest) {
                        this.setState({ internalCloseRequested: false })
                    }
                }, 0)
            }
        }
    }

    private clearCloseTimer(): void {
        if (this.closeTimer == null) {
            return
        }

        window.clearTimeout(this.closeTimer)
        this.closeTimer = null
    }
}
