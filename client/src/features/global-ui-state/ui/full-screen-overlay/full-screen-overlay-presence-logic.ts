import { Logic } from '@app/common/features/core/logic/logic'

export interface FullScreenOverlayPresenceLogicProps {
    isOpen: boolean
    exitDurationMs: number
}

export interface FullScreenOverlayPresenceLogicState {
    shouldRender: boolean
    isClosing: boolean
}

export class FullScreenOverlayPresenceLogic extends Logic<
    Record<never, never> & {
        initialInputs: FullScreenOverlayPresenceLogicProps
    },
    FullScreenOverlayPresenceLogicState
> {
    private exitTimer: number | null = null

    constructor(
        deps: Record<never, never> & {
            initialInputs: FullScreenOverlayPresenceLogicProps
        },
    ) {
        const props = deps.initialInputs
        super({
            deps,
            initialState: {
                shouldRender: props.isOpen,
                isClosing: false,
            },
        })
    }

    protected onInputsChange(
        previous: FullScreenOverlayPresenceLogicProps,
    ): void {
        if (
            previous.isOpen === this.currentInputs.isOpen &&
            previous.exitDurationMs === this.currentInputs.exitDurationMs
        ) {
            return
        }

        this.syncPresenceState()
    }

    protected async onInitialize(): Promise<void> {
        this.syncPresenceState()
    }

    protected async onCleanup(): Promise<void> {
        this.clearExitTimer()
    }

    private syncPresenceState(): void {
        if (this.currentInputs.isOpen) {
            this.clearExitTimer()
            this.setState({
                shouldRender: true,
                isClosing: false,
            })
            return
        }

        if (!this.state.shouldRender) {
            return
        }

        this.setState({ isClosing: true })
        this.clearExitTimer()
        this.exitTimer = window.setTimeout(() => {
            this.setState({
                shouldRender: false,
                isClosing: false,
            })
            this.exitTimer = null
        }, this.currentInputs.exitDurationMs)
    }

    private clearExitTimer(): void {
        if (this.exitTimer == null) {
            return
        }

        window.clearTimeout(this.exitTimer)
        this.exitTimer = null
    }
}
