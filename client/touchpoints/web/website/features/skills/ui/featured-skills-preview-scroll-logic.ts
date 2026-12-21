import { Logic } from '@app/common/features/core/logic/logic'
import { observeResize } from '@/features/core/logic/observe-resize'

export type PreviewScrollDirection = 'left' | 'right'

export interface PreviewScrollState {
    canScrollLeft: boolean
    canScrollRight: boolean
}

export interface FeaturedSkillsPreviewScrollState extends PreviewScrollState {
    refreshKey: number
}

const scrollAvailabilityThreshold = 2
const mobileScrollDistanceRatio = 0.8
const desktopScrollDistanceRatio = 0.5
const mobileScrollBreakpointPx = 640

function getPreviewScrollState(scroller: HTMLDivElement): PreviewScrollState {
    const maxScrollLeft = scroller.scrollWidth - scroller.clientWidth

    return {
        canScrollLeft: scroller.scrollLeft > scrollAvailabilityThreshold,
        canScrollRight:
            scroller.scrollLeft < maxScrollLeft - scrollAvailabilityThreshold,
    }
}

type FeaturedSkillsPreviewScrollLogicProps = { refreshKey: number }

export class FeaturedSkillsPreviewScrollLogic extends Logic<
    { initialInputs: FeaturedSkillsPreviewScrollLogicProps },
    FeaturedSkillsPreviewScrollState
> {
    private scroller: HTMLDivElement | null = null
    private unobserveScrollerResize: (() => void) | null = null
    private animationFrameId: number | null = null

    constructor(deps: {
        initialInputs: FeaturedSkillsPreviewScrollLogicProps
    }) {
        const props = deps.initialInputs
        super({
            deps,

            initialState: {
                canScrollLeft: false,
                canScrollRight: false,
                refreshKey: props.refreshKey,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.refreshScroller()
    }

    protected onInputsChange(
        previous: FeaturedSkillsPreviewScrollLogicProps,
    ): void {
        if (previous.refreshKey !== this.currentInputs.refreshKey) {
            this.refreshScroller()
        }
    }

    protected async onCleanup(): Promise<void> {
        this.stopObservingScroller()
    }

    private refreshScroller(): void {
        this.stopObservingScroller()
        this.setState({ refreshKey: this.currentInputs.refreshKey })
        this.observeScroller()
    }

    setScroller = (scroller: HTMLDivElement | null) => {
        if (this.scroller === scroller) return
        this.stopObservingScroller()
        this.scroller = scroller
        this.observeScroller()
    }

    scrollByDirection = (direction: PreviewScrollDirection) => {
        const scroller = this.scroller
        if (scroller == null) return

        const viewportWidth =
            window.innerWidth || document.documentElement.clientWidth
        const distanceRatio =
            viewportWidth <= mobileScrollBreakpointPx
                ? mobileScrollDistanceRatio
                : desktopScrollDistanceRatio
        const distance = viewportWidth * distanceRatio

        scroller.scrollBy({
            left: direction === 'left' ? -distance : distance,
            behavior: 'smooth',
        })
    }

    private updateScrollState = () => {
        if (this.scroller == null) return
        const nextState = getPreviewScrollState(this.scroller)
        if (
            nextState.canScrollLeft !== this.state.canScrollLeft ||
            nextState.canScrollRight !== this.state.canScrollRight
        ) {
            this.setState(nextState)
        }
    }

    private observeScroller() {
        if (this.scroller == null) return
        this.updateScrollState()
        this.animationFrameId = window.requestAnimationFrame(
            this.updateScrollState,
        )
        this.scroller.addEventListener('scroll', this.updateScrollState, {
            passive: true,
        })
        window.addEventListener('resize', this.updateScrollState)
        this.unobserveScrollerResize = observeResize(
            this.scroller,
            this.updateScrollState,
        )
    }

    private stopObservingScroller() {
        if (this.animationFrameId != null) {
            window.cancelAnimationFrame(this.animationFrameId)
            this.animationFrameId = null
        }
        this.scroller?.removeEventListener('scroll', this.updateScrollState)
        window.removeEventListener('resize', this.updateScrollState)
        this.unobserveScrollerResize?.()
        this.unobserveScrollerResize = null
    }
}
