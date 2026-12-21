import { Logic } from '@app/common/features/core/logic/logic'

type SearchAnnotationCardReadinessState = {
    /** The readiness key of the note content the card last painted. */
    readyKey: string | null
}

type SearchAnnotationCardReadinessInputs = {
    /** The result the card shows; the same across mounts of its card. */
    resultKey: string
    /** The readiness key a card of this result already showed, if any. */
    getRevealedReadinessKey: (resultKey: string) => string | undefined
    rememberRevealedReadinessKey: (
        resultKey: string,
        readinessKey: string,
    ) => void
}

/**
 * The ready state of one note card. Each result card slot owns one, so a note
 * that finishes painting renders only its own card, never the results pane.
 * A note that was already shown starts ready, so the virtualizer mounting its
 * card again does not hide it while the editor builds.
 */
export class SearchAnnotationCardReadinessLogic extends Logic<
    { initialInputs: SearchAnnotationCardReadinessInputs },
    SearchAnnotationCardReadinessState
> {
    constructor(deps: { initialInputs: SearchAnnotationCardReadinessInputs }) {
        const { resultKey, getRevealedReadinessKey } = deps.initialInputs
        super({
            deps,
            initialState: {
                readyKey: getRevealedReadinessKey(resultKey) ?? null,
            },
        })
    }

    /** The note content reports the readiness key it painted. */
    handleAnnotationContentReady = (readinessKey: string): void => {
        const { resultKey, rememberRevealedReadinessKey } = this.currentInputs
        rememberRevealedReadinessKey(resultKey, readinessKey)
        if (this.state.readyKey === readinessKey) {
            return
        }
        this.setState({ readyKey: readinessKey })
    }
}
