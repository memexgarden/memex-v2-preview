import { Logic } from '@app/common/features/core/logic/logic'
import type { FrontendLogicProps } from '@/features/core/logic/types'
import type { DomHost } from '@/features/core/logic/dom-host'

type SearchResultsScrollInputs = {
    fadeBrand: boolean
    onScrolled?: (scrolled: boolean) => void
    onOffset?: (top: number) => void
}

type SearchResultsScrollDependencies = FrontendLogicProps & {
    container: DomHost<HTMLDivElement>
    initialInputs: SearchResultsScrollInputs
}

export class SearchResultsScrollLogic extends Logic<
    SearchResultsScrollDependencies,
    Record<never, never>
> {
    private lastScroll: { element: HTMLDivElement; top: number } | null = null

    constructor(deps: SearchResultsScrollDependencies) {
        super({ deps, initialState: {} })
    }

    protected onInputsChange(): void {
        this.reportCurrentScroll()
    }

    reportCurrentScroll = (): void => {
        const last = this.lastScroll
        const top =
            last != null && last.element === this.deps.container.getElement()
                ? last.top
                : 0
        this.reportScroll(top)
    }

    hasScrolled = (element: HTMLDivElement): boolean =>
        this.lastScroll?.element === element && this.lastScroll.top > 0

    resetScroll = (): void => {
        this.lastScroll = null
        this.reportScroll(0)
    }

    handleSearchResultsScroll = (event: {
        target: EventTarget
        currentTarget: HTMLDivElement
    }): void => {
        if (event.target !== event.currentTarget) return
        const top = event.currentTarget.scrollTop
        this.lastScroll = { element: event.currentTarget, top }
        this.reportScroll(top)
    }

    private reportScroll(top: number): void {
        const { fadeBrand, onScrolled, onOffset } = this.currentInputs
        onScrolled?.(top > 0)
        onOffset?.(fadeBrand ? top : 0)
    }
}
