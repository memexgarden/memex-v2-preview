import { Logic } from '@app/common/features/core/logic/logic'

export interface TypingAnimationLogicDependencies {
    prompts: ReadonlyArray<string>
    options?: {
        typingDelayMs?: number
        deletingDelayMs?: number
        holdDelayMs?: number
        startDelayMs?: number
        isActive?: boolean
        loop?: boolean
        pauseWhenHidden?: boolean
    }
}

export interface TypingAnimationLogicState {
    activePromptIndex: number
    visibleCharacterCount: number
    phase: 'typing' | 'holding' | 'deleting'
    hasStarted: boolean
    motionPaused: boolean
}

export class TypingAnimationLogic extends Logic<
    { initialInputs: TypingAnimationLogicDependencies },
    TypingAnimationLogicState
> {
    private timeout: number | null = null
    private isListeningForVisibility = false
    private hasSynchronizedAnimation = false
    private lastActive: boolean | undefined

    constructor(deps: { initialInputs: TypingAnimationLogicDependencies }) {
        super({
            deps,

            initialState: {
                activePromptIndex: 0,
                visibleCharacterCount: 0,
                phase: 'typing',
                hasStarted: false,
                motionPaused: false,
            },
        })
    }

    getDisplayedText(
        state: Readonly<TypingAnimationLogicState>,
        prompts: ReadonlyArray<string>,
    ): string {
        return (prompts[state.activePromptIndex] ?? '').slice(
            0,
            state.visibleCharacterCount,
        )
    }

    protected async onInitialize(): Promise<void> {
        this.restartAnimationIfNeeded()
    }

    protected onInputsChange(previous: TypingAnimationLogicDependencies): void {
        if (
            previous.options?.isActive !== this.currentInputs.options?.isActive
        ) {
            this.restartAnimationIfNeeded()
        }
    }

    private restartAnimationIfNeeded(): void {
        const isActive = this.currentInputs.options?.isActive
        const shouldRestart =
            !this.hasSynchronizedAnimation ||
            (this.currentInputs.options?.pauseWhenHidden === true &&
                this.lastActive !== isActive) ||
            (this.lastActive === false && isActive !== false)
        this.lastActive = isActive
        this.hasSynchronizedAnimation = true
        if (!shouldRestart) return
        if (this.currentInputs.options?.pauseWhenHidden) {
            if (!this.isListeningForVisibility) {
                document.addEventListener('visibilitychange', this.syncMotion)
                this.isListeningForVisibility = true
            }
            this.syncMotion()
            return
        }
        this.start()
    }

    private start(): void {
        if (this.timeout != null) window.clearTimeout(this.timeout)
        if (this.currentInputs.options?.isActive === false) return
        if (this.state.motionPaused) return
        this.schedule(() => {
            this.setState({ hasStarted: true })
            this.tick()
        }, this.currentInputs.options?.startDelayMs ?? 0)
    }

    private syncMotion = (): void => {
        this.setState({
            motionPaused: document.hidden,
        })
        this.start()
    }

    protected async onCleanup(): Promise<void> {
        this.stopAnimation()
    }

    stopAnimation = (): void => {
        this.hasSynchronizedAnimation = false
        if (this.timeout != null) window.clearTimeout(this.timeout)
        this.timeout = null
        document.removeEventListener('visibilitychange', this.syncMotion)
        this.isListeningForVisibility = false
    }

    private schedule(fn: () => void, delay: number): void {
        if (this.timeout != null) window.clearTimeout(this.timeout)
        this.timeout = window.setTimeout(fn, delay)
    }

    private tick = (): void => {
        const prompts = this.currentInputs.prompts
        if (!this.state.hasStarted || prompts.length === 0) return
        const prompt = prompts[this.state.activePromptIndex] ?? ''
        const options = {
            typingDelayMs: 42,
            deletingDelayMs: 24,
            holdDelayMs: 1800,
            loop: true,
            ...this.currentInputs.options,
        }
        if (
            this.state.phase === 'typing' &&
            this.state.visibleCharacterCount < prompt.length
        ) {
            this.schedule(() => {
                this.setState({
                    visibleCharacterCount: this.state.visibleCharacterCount + 1,
                })
                this.tick()
            }, options.typingDelayMs)
            return
        }
        if (this.state.phase === 'typing') {
            this.schedule(() => {
                this.setState({ phase: 'holding' })
                this.tick()
            }, options.holdDelayMs)
            return
        }
        if (this.state.phase === 'holding') {
            if (
                !options.loop &&
                this.state.activePromptIndex === prompts.length - 1
            )
                return
            this.schedule(() => {
                this.setState({ phase: 'deleting' })
                this.tick()
            }, 0)
            return
        }
        if (this.state.visibleCharacterCount > 0) {
            this.schedule(() => {
                this.setState({
                    visibleCharacterCount: this.state.visibleCharacterCount - 1,
                })
                this.tick()
            }, options.deletingDelayMs)
            return
        }
        this.schedule(() => {
            this.setState({
                activePromptIndex:
                    (this.state.activePromptIndex + 1) % prompts.length,
                phase: 'typing',
            })
            this.tick()
        }, 0)
    }
}
