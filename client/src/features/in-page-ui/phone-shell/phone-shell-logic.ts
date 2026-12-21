import { Logic } from '@app/common/features/core/logic/logic'
import type { PhoneShellMenuItem } from './types'

interface StoppableEvent {
    stopPropagation(): void
}

export interface PhoneShellLogicInputs {
    isRouteSheetOpen: boolean
    isTagSheetOpen: boolean
    isMenuSheetOpen: boolean
    /** Owned by the host; the frame only reads it. */
    isToolsSheetOpen: boolean
    hasToolsSheet: boolean
    onToggleMenuSheet: (triggerViewportY: number | null) => void
    onCloseMenuSheet: () => void
    onToggleToolsSheet: () => void
    onCloseToolsSheet: () => void
}

/**
 * Coordinates the shared phone frame's sheets: the host owns the Tools sheet
 * open state, and the frame asks it to close Tools when another sheet or
 * action takes over.
 */
export class PhoneShellLogic extends Logic<
    { initialInputs: PhoneShellLogicInputs },
    Record<string, never>
> {
    constructor(deps: { initialInputs: PhoneShellLogicInputs }) {
        super({
            deps,
            initialState: {},
        })
    }

    protected onInputsChange(previous: PhoneShellLogicInputs): void {
        const current = this.currentInputs
        if (!current.isToolsSheetOpen) {
            return
        }
        const anotherSheetOpened =
            (!previous.isRouteSheetOpen && current.isRouteSheetOpen) ||
            (!previous.isTagSheetOpen && current.isTagSheetOpen) ||
            (!previous.isMenuSheetOpen && current.isMenuSheetOpen)
        if (!current.hasToolsSheet || anotherSheetOpened) {
            current.onCloseToolsSheet()
        }
    }

    private closeToolsSheetIfOpen(): void {
        if (this.currentInputs.isToolsSheetOpen) {
            this.currentInputs.onCloseToolsSheet()
        }
    }

    closeToolsSheet = (): void => {
        this.closeToolsSheetIfOpen()
    }

    toggleMenuSheet = (triggerViewportY: number | null): void => {
        this.closeToolsSheetIfOpen()
        this.currentInputs.onToggleMenuSheet(triggerViewportY)
    }

    handleToolsClick = (event: StoppableEvent): void => {
        event.stopPropagation()
        if (!this.currentInputs.hasToolsSheet) {
            this.closeToolsSheetIfOpen()
            return
        }
        this.currentInputs.onToggleToolsSheet()
    }

    handleActionClick = <TEvent>(
        event: TEvent,
        onClick: (event: TEvent) => void,
    ): void => {
        this.closeToolsSheetIfOpen()
        onClick(event)
    }

    handleMenuItemSelect = (item: PhoneShellMenuItem): void => {
        this.currentInputs.onCloseMenuSheet()
        item.onSelect()
    }
}
