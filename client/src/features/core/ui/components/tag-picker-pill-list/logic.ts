import { Logic } from '@app/common/features/core/logic/logic'

export class TagPickerPillListLogic extends Logic<
    object,
    { focusedTagId: string | null }
> {
    constructor(deps: object) {
        super({ deps, initialState: { focusedTagId: null } })
    }

    focusTag = (tagId: string): void => {
        this.setState({ focusedTagId: tagId })
    }

    blurTag = (event: {
        currentTarget: HTMLElement
        relatedTarget: Node | null
    }): void => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
            this.setState({ focusedTagId: null })
        }
    }
}
