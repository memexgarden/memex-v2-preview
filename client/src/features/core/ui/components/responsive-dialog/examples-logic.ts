import { Logic } from '@app/common/features/core/logic/logic'

export class ResponsiveDialogExamplesLogic extends Logic<
    object,
    { isOpen: boolean }
> {
    constructor(deps: object) {
        super({ deps, initialState: { isOpen: false } })
    }

    open = () => {
        this.setState({ isOpen: true })
    }

    close = () => {
        this.setState({ isOpen: false })
    }

    submit = (event: { preventDefault(): void }) => {
        event.preventDefault()
        this.close()
    }
}
