import { Logic } from '@app/common/features/core/logic/logic'

export interface TagSelectorLogicDependencies {
    onRemoveTag: (tagId: string) => void
}

export interface TagSelectorLogicState {
    isPickerOpen: boolean
    pickerTarget: HTMLElement | null
    hoveringTagId: string | null
}

export class TagSelectorLogic extends Logic<
    object & { initialInputs: TagSelectorLogicDependencies },
    TagSelectorLogicState
> {
    constructor(
        deps: object & { initialInputs: TagSelectorLogicDependencies },
    ) {
        super({
            deps,
            initialState: {
                isPickerOpen: false,
                pickerTarget: null,
                hoveringTagId: null,
            },
        })
    }

    togglePicker = (pickerTarget: HTMLElement): void => {
        this.setState({
            pickerTarget,
            isPickerOpen: !this.state.isPickerOpen,
        })
    }

    togglePickerFromTag = (
        _tagId: string,
        event: { currentTarget: HTMLElement },
    ): void => {
        this.togglePicker(event.currentTarget)
    }

    togglePickerFromTrigger = (event: { currentTarget: HTMLElement }): void => {
        this.togglePicker(event.currentTarget)
    }

    closePicker = (): void => {
        this.setState({ isPickerOpen: false })
    }

    setHoveringTagId = (hoveringTagId: string): void => {
        this.setState({ hoveringTagId })
    }

    clearHoveringTagId = (): void => {
        this.setState({ hoveringTagId: null })
    }

    removeTag = (tagId: string): void => {
        this.currentInputs.onRemoveTag(tagId)
    }

    removeTagFromPicker = (
        tagId: string,
        event: { stopPropagation: () => void },
    ): void => {
        event.stopPropagation()
        this.removeTag(tagId)
    }
}
