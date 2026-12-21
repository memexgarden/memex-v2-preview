import { Logic } from '@app/common/features/core/logic/logic'

export class HydratedOnlyLogic extends Logic<object, { hasHydrated: boolean }> {
    constructor(deps: object) {
        super({ deps, initialState: { hasHydrated: false } })
    }
    protected async onInitialize(): Promise<void> {
        this.setState({ hasHydrated: true })
    }
}
