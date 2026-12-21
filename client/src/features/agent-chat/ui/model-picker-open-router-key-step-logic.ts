import { Logic } from '@app/common/features/core/logic/logic'

export interface ModelPickerOpenRouterKeyStepInputs {
    hasSavedKey: boolean
    onSaveOpenRouterKey: () => void
    onRemoveOpenRouterKey: () => void
}

/** The OpenRouter key field: Enter saves a new key or removes the saved one. */
export class ModelPickerOpenRouterKeyStepLogic extends Logic<
    { initialInputs: ModelPickerOpenRouterKeyStepInputs },
    Record<string, never>
> {
    constructor(deps: { initialInputs: ModelPickerOpenRouterKeyStepInputs }) {
        super({ deps, initialState: {} })
    }

    handleKeyDown = (event: {
        stopPropagation: () => void
        defaultPrevented: boolean
        nativeEvent: { isComposing: boolean }
        key: string
    }): void => {
        event.stopPropagation()
        if (event.defaultPrevented || event.nativeEvent.isComposing) return
        if (event.key === 'Enter') {
            const { hasSavedKey, onRemoveOpenRouterKey, onSaveOpenRouterKey } =
                this.currentInputs
            ;(hasSavedKey ? onRemoveOpenRouterKey : onSaveOpenRouterKey)?.()
        }
    }
}
