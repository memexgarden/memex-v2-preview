import { Logic } from '@app/common/features/core/logic/logic'

export class DashboardSearchDraftInputLogic extends Logic<
    object & { initialInputs: { value: string } },
    { draftQuery: string }
> {
    constructor(deps: object & { initialInputs: { value: string } }) {
        super({ deps, initialState: { draftQuery: deps.initialInputs.value } })
    }

    protected onInputsChange(previous: Readonly<{ value: string }>): void {
        if (previous.value !== this.currentInputs.value) {
            this.setState({ draftQuery: this.currentInputs.value })
        }
    }

    setDraftQuery = (draftQuery: string): void => this.setState({ draftQuery })
}
