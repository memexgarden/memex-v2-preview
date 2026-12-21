import { Logic } from '@app/common/features/core/logic/logic'
import type { TagEntity } from '@app/common/features/page-interactions/types'

export interface AddContentTagSelectorLogicState {
    isPickerOpen: boolean
    hoveringTagId: string | null
    selectedTagEntitiesById: Record<string, TagEntity>
}

export class AddContentTagSelectorLogic extends Logic<
    { initialInputs: { onSelectTag: (tag: TagEntity) => void } },
    AddContentTagSelectorLogicState
> {
    constructor(deps: {
        initialInputs: { onSelectTag: (tag: TagEntity) => void }
    }) {
        super({
            deps,

            initialState: {
                isPickerOpen: false,
                hoveringTagId: null,
                selectedTagEntitiesById: {},
            },
        })
    }

    openPicker = () => this.setState({ isPickerOpen: true })
    closePicker = () => this.setState({ isPickerOpen: false })
    setHoveringTagId = (hoveringTagId: string | null) => {
        this.setState({ hoveringTagId })
    }

    selectTag = (tag: TagEntity) => {
        this.setState({
            selectedTagEntitiesById: {
                ...this.state.selectedTagEntitiesById,
                [tag.id]: tag,
            },
        })
        this.currentInputs.onSelectTag(tag)
    }
}
