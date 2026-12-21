import { Logic } from '@app/common/features/core/logic/logic'
import {
    isKeyboardEventFromEditableTarget,
    isKeyboardEventFromMenuItem,
    keyboardEventMatchesShortcut,
} from './utils/keyboard-shortcuts'

type ResultCardHotkeyInputs = {
    items: readonly {
        isDisabled?: boolean
        hotkeys?: string[]
        onHotkey?: () => void | Promise<void>
    }[]
    onCloseMenu: () => void
}

export class ResultCardHotkeyLogic extends Logic<
    { initialInputs: ResultCardHotkeyInputs },
    Record<never, never>
> {
    constructor(deps: { initialInputs: ResultCardHotkeyInputs }) {
        super({ deps, initialState: {} })
    }

    handleActionHotkey = (event: KeyboardEvent): void => {
        if (
            event.defaultPrevented ||
            (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) ||
            // Enter runs the menu item that the arrow keys or the pointer highlighted.
            (event.key === 'Enter' && isKeyboardEventFromMenuItem(event)) ||
            isKeyboardEventFromEditableTarget(event)
        ) {
            return
        }
        const { items, onCloseMenu } = this.currentInputs
        const matchedAction = items.find(
            (item) =>
                item.isDisabled !== true &&
                item.onHotkey != null &&
                item.hotkeys != null &&
                keyboardEventMatchesShortcut(event, item.hotkeys),
        )
        if (matchedAction == null) {
            return
        }
        event.preventDefault()
        event.stopPropagation()
        event.stopImmediatePropagation()
        onCloseMenu()
        void matchedAction.onHotkey?.()
    }
}
