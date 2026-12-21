import { Logic } from '@app/common/features/core/logic/logic'
type CarouselClickEvent = {
    preventDefault: () => void
    stopPropagation: () => void
}

interface InstagramCarouselLogicDependencies {
    initialInputs: { itemCount: number }
}

interface InstagramCarouselLogicState {
    currentIndex: number
    itemCount: number
}

export const getInstagramCarouselView = (
    state: Readonly<InstagramCarouselLogicState>,
): {
    currentIndex: number
    canNavigate: boolean
    canShowNext: boolean
    canShowPrevious: boolean
} => {
    const canNavigate = state.itemCount > 1
    const currentIndex =
        state.itemCount <= 0
            ? 0
            : Math.min(state.currentIndex, state.itemCount - 1)
    return {
        currentIndex,
        canNavigate,
        canShowNext: canNavigate && currentIndex < state.itemCount - 1,
        canShowPrevious: canNavigate && currentIndex > 0,
    }
}

export class InstagramCarouselLogic extends Logic<
    InstagramCarouselLogicDependencies,
    InstagramCarouselLogicState
> {
    constructor(deps: InstagramCarouselLogicDependencies) {
        super({
            deps,
            initialState: {
                currentIndex: 0,
                itemCount: deps.initialInputs.itemCount,
            },
        })
    }

    protected onInputsChange(): void {
        const { itemCount } = this.currentInputs
        if (itemCount !== this.state.itemCount) {
            const { currentIndex } = getInstagramCarouselView({
                ...this.state,
                itemCount,
            })
            this.setState({ itemCount, currentIndex })
        }
    }

    showPrevious = (event: CarouselClickEvent): void => {
        event.preventDefault()
        event.stopPropagation()
        this.setState({
            currentIndex: Math.max(0, this.state.currentIndex - 1),
        })
    }

    showNext = (event: CarouselClickEvent): void => {
        event.preventDefault()
        event.stopPropagation()
        this.setState({
            currentIndex: Math.min(
                this.state.itemCount - 1,
                this.state.currentIndex + 1,
            ),
        })
    }
}
