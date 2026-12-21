import { Logic } from '@app/common/features/core/logic/logic'

interface InPageUiRootLogicState {
    portalRoot: HTMLElement | null
}

export class InPageUiRootLogic extends Logic<
    Record<string, never>,
    InPageUiRootLogicState
> {
    constructor(deps: Record<string, never>) {
        super({
            deps,
            initialState: { portalRoot: null },
        })
    }

    setPortalRoot = (portalRoot: HTMLElement | null): void => {
        if (this.state.portalRoot !== portalRoot) {
            this.setState({ portalRoot })
        }
    }
}
