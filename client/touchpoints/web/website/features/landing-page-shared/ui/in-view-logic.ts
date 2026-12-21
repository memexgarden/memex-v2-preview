import { Logic } from '@app/common/features/core/logic/logic'

export class InViewLogic extends Logic<
    { initialInputs: { initial: boolean } },
    { isInView: boolean }
> {
    constructor(deps: { initialInputs: { initial: boolean } }) {
        const inputs = deps.initialInputs
        super({ deps, initialState: { isInView: inputs.initial } })
    }

    setInView = (isInView: boolean): void => {
        if (this.state.isInView === isInView) {
            return
        }

        this.setState({ isInView })
    }
}
