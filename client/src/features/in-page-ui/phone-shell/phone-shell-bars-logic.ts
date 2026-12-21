import { Logic } from '@app/common/features/core/logic/logic'
import { getTriggerViewportY } from '@/features/core/ui/device-info'

interface StoppableEvent {
    stopPropagation(): void
}

export interface PhoneShellBarsLogicInputs {
    onBack: () => void
    onToggleMenuSheet: (triggerViewportY: number | null) => void
}

/**
 * Handles pointer interactions on the shared phone frame's floating bars so
 * taps on bar controls do not bubble to the underlying page.
 */
export class PhoneShellBarsLogic extends Logic<
    { initialInputs: PhoneShellBarsLogicInputs },
    Record<string, never>
> {
    constructor(deps: { initialInputs: PhoneShellBarsLogicInputs }) {
        super({
            deps,
            initialState: {},
        })
    }

    handleBackClick = (event: StoppableEvent): void => {
        event.stopPropagation()
        this.currentInputs.onBack()
    }

    handleMenuToggleClick = (
        event: StoppableEvent & { currentTarget: Element },
    ): void => {
        event.stopPropagation()
        this.currentInputs.onToggleMenuSheet(
            getTriggerViewportY(event.currentTarget),
        )
    }

    handleActionClick = <TEvent extends StoppableEvent>(
        event: TEvent,
        onClick: (event: TEvent) => void,
    ): void => {
        event.stopPropagation()
        onClick(event)
    }
}
