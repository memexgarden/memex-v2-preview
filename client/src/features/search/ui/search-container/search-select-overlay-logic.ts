import { Logic } from '@app/common/features/core/logic/logic'

export class SearchSelectOverlayLogic extends Logic<
    Record<string, never>,
    { isOpen: boolean }
> {
    constructor(deps: Record<string, never>) {
        super({ deps, initialState: { isOpen: false } })
    }

    open = () => this.setState({ isOpen: true })
    close = () => this.setState({ isOpen: false })
}
