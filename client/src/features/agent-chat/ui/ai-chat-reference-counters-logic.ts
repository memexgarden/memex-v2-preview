import { Logic } from '@app/common/features/core/logic/logic'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { getExternalReferenceCounters } from '../utils/reference-counters'

export type AIChatReferenceCountersInputs = {
    referenceMap: Record<string, number>
    contentEntities: Record<string, ContentEntity>
}

export type AIChatReferenceCountersState = {
    counters: Record<string, number>
}

function sameCounters(
    a: Record<string, number>,
    b: Record<string, number>,
): boolean {
    const keys = Object.keys(a)
    if (keys.length !== Object.keys(b).length) return false
    return keys.every((key) => Object.hasOwn(b, key) && a[key] === b[key])
}

/**
 * The chat's reference counters, also under the other ids of each cached
 * entity. Recomputed when the reference map or the content cache changes, and
 * the same object while the counters stay equal, so the editors' counter
 * context does not change on every chat or cache update.
 */
export class AIChatReferenceCountersLogic extends Logic<
    { initialInputs: AIChatReferenceCountersInputs },
    AIChatReferenceCountersState
> {
    constructor(deps: { initialInputs: AIChatReferenceCountersInputs }) {
        super({
            deps,
            initialState: {
                counters: getExternalReferenceCounters(deps.initialInputs),
            },
        })
    }

    protected onInputsChange(previous: AIChatReferenceCountersInputs): void {
        if (
            previous.referenceMap !== this.currentInputs.referenceMap ||
            previous.contentEntities !== this.currentInputs.contentEntities
        ) {
            this.recompute()
        }
    }

    private recompute(): void {
        const counters = getExternalReferenceCounters(this.currentInputs)
        if (!sameCounters(counters, this.state.counters)) {
            this.setState({ counters })
        }
    }
}
