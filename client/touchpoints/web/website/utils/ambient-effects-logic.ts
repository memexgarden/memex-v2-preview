import { Logic } from '@app/common/features/core/logic/logic'

const MOBILE_BREAKPOINT_PX = 968

interface AmbientEffectsLogicState {
    isEnabled: boolean
}

export class AmbientEffectsLogic extends Logic<
    Record<string, never>,
    AmbientEffectsLogicState
> {
    private mobileQuery: MediaQueryList | null = null
    private reducedMotionQuery: MediaQueryList | null = null

    constructor(deps: Record<string, never>) {
        super({ deps, initialState: { isEnabled: false } })
    }

    protected async onInitialize(): Promise<void> {
        if (typeof window === 'undefined' || !window.matchMedia) {
            this.setState({ isEnabled: true })
            return
        }

        this.mobileQuery = window.matchMedia(
            `(max-width: ${MOBILE_BREAKPOINT_PX}px)`,
        )
        this.reducedMotionQuery = window.matchMedia(
            '(prefers-reduced-motion: reduce)',
        )
        this.updateEnabledState()
        this.mobileQuery.addEventListener('change', this.updateEnabledState)
        this.reducedMotionQuery.addEventListener(
            'change',
            this.updateEnabledState,
        )
    }

    protected async onCleanup(): Promise<void> {
        this.mobileQuery?.removeEventListener('change', this.updateEnabledState)
        this.reducedMotionQuery?.removeEventListener(
            'change',
            this.updateEnabledState,
        )
        this.mobileQuery = null
        this.reducedMotionQuery = null
    }

    private updateEnabledState = (): void => {
        this.setState({
            isEnabled: Boolean(
                this.mobileQuery &&
                this.reducedMotionQuery &&
                !this.mobileQuery.matches &&
                !this.reducedMotionQuery.matches,
            ),
        })
    }
}
