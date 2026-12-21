import { Logic } from '@app/common/features/core/logic/logic'
type MediaClickEvent = {
    preventDefault: () => void
    stopPropagation: () => void
}

interface YoutubeCardMediaLogicState {
    isPlaying: boolean
}

/** Swaps the YouTube card thumbnail for the playing embed. */
export class YoutubeCardMediaLogic extends Logic<
    Record<string, never>,
    YoutubeCardMediaLogicState
> {
    constructor(deps: Record<string, never>) {
        super({ deps, initialState: { isPlaying: false } })
    }

    play = (event: MediaClickEvent): void => {
        event.preventDefault()
        event.stopPropagation()
        this.setState({ isPlaying: true })
    }
}
