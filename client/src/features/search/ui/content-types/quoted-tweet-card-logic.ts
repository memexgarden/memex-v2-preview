import { Logic } from '@app/common/features/core/logic/logic'

interface QuotedTweetCardDependencies {
    window: Window
    initialHeight: number
    aspectRatioWidth: number
    aspectRatioHeight: number
    initialInputs: {
        /** Render knows the collapsed height from the card width, so there is nothing to measure. */
        hasKnownCollapsedHeight: boolean
    }
}

// The quote sits in the media column of a grid card: the card's border and
// padding (1 + 4 px a side) and the media card's border (1 px a side).
const QUOTED_TWEET_HORIZONTAL_INSET_PX = 12

/**
 * The collapsed height of a quoted post (the media aspect ratio of its
 * width), from the width of the card that holds it. Null when that width is
 * not known yet; the quote then measures its own width after mount.
 */
export const getQuotedTweetCollapsedHeight = (params: {
    cardWidthPx: number | undefined
    aspectRatioWidth: number
    aspectRatioHeight: number
}): number | null => {
    const width =
        params.cardWidthPx == null
            ? 0
            : params.cardWidthPx - QUOTED_TWEET_HORIZONTAL_INSET_PX
    if (!Number.isFinite(width) || width <= 0) {
        return null
    }
    return Math.round(
        (width * params.aspectRatioHeight) / params.aspectRatioWidth,
    )
}

export class QuotedTweetCardLogic extends Logic<
    QuotedTweetCardDependencies,
    { collapsedHeight: number }
> {
    readonly quoteContainerRef: { current: HTMLDivElement | null } = {
        current: null,
    }
    private measureFrame: number | null = null

    constructor(deps: QuotedTweetCardDependencies) {
        super({
            deps,
            initialState: { collapsedHeight: deps.initialHeight },
        })
    }

    cancelMeasure(): void {
        if (this.measureFrame != null) {
            this.deps.window.cancelAnimationFrame(this.measureFrame)
            this.measureFrame = null
        }
    }

    protected async onInitialize(): Promise<void> {
        if (!this.currentInputs.hasKnownCollapsedHeight) {
            this.scheduleMeasure()
        }
    }

    protected async onCleanup(): Promise<void> {
        this.cancelMeasure()
    }

    scheduleMeasure(): void {
        this.cancelMeasure()
        this.measureFrame = this.deps.window.requestAnimationFrame(() => {
            this.measureFrame = null
            const element = this.quoteContainerRef.current
            if (element == null) {
                return
            }
            const width = Math.max(
                element.offsetWidth,
                element.getBoundingClientRect().width,
            )
            if (!Number.isFinite(width) || width <= 0) {
                return
            }
            const collapsedHeight = Math.round(
                (width * this.deps.aspectRatioHeight) /
                    this.deps.aspectRatioWidth,
            )
            if (collapsedHeight !== this.state.collapsedHeight) {
                this.setState({ collapsedHeight })
            }
        })
    }
}
