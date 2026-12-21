import { Logic } from '@app/common/features/core/logic/logic'

export class HighlightColorPickerLogic extends Logic<
    Record<string, never>,
    { buttonElement: HTMLButtonElement | null }
> {
    constructor(deps: Record<string, never>) {
        super({ deps, initialState: { buttonElement: null } })
    }
    setButtonElement = (buttonElement: HTMLButtonElement | null) =>
        this.setState({ buttonElement })
}
