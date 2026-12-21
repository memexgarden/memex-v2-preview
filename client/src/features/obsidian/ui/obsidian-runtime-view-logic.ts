import { Logic } from '@app/common/features/core/logic/logic'
import type { ObsidianRuntime } from '../../../../touchpoints/obsidian/runtime'

export class ObsidianRuntimeViewLogic extends Logic<
    { runtime: ObsidianRuntime },
    Record<string, never>
> {
    constructor(deps: { runtime: ObsidianRuntime }) {
        super({ deps, initialState: {} })
    }

    subscribeRuntime = (onStoreChange: () => void) =>
        this.deps.runtime.subscribeState(onStoreChange)

    getColorTheme = () => this.deps.runtime.getStateSnapshot().colorTheme
}
