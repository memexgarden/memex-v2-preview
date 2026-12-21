import { Logic } from '@app/common/features/core/logic/logic'
import { parseMemexResultCardPayload } from '../result-card-format'

export class ObsidianResultCardPayloadLogic extends Logic<
    { source: string },
    Record<string, never>
> {
    readonly payload = parseMemexResultCardPayload(this.deps.source)

    constructor(deps: { source: string }) {
        super({ deps, initialState: {} })
    }
}
