import { Logic } from '@app/common/features/core/logic/logic'
import { focusElementWithoutScroll } from '@/utils/focus-element-without-scroll'

export type UnifiedComposerInputs = {
    onInactiveBodyMouseDown?: (() => void) | undefined
    onActivationMouseDown?: (() => void) | undefined
}

/** Focuses the composer's editor when its body, outside the editor, is pressed. */
export class UnifiedComposerLogic extends Logic<
    { initialInputs: UnifiedComposerInputs },
    Record<string, never>
> {
    private bodyElement: HTMLDivElement | null = null

    constructor(deps: { initialInputs: UnifiedComposerInputs }) {
        super({ deps, initialState: {} })
    }

    setBodyElement = (element: HTMLDivElement | null): void => {
        this.bodyElement = element
    }

    handleBodyMouseDown = (event: {
        target: EventTarget
        preventDefault: () => void
    }): void => {
        const target = event.target
        if (!(target instanceof HTMLElement)) {
            return
        }
        if (
            target.closest(
                'button, a, input, textarea, select, option, [role="button"]',
            )
        ) {
            return
        }
        const directEditorTarget =
            target.closest<HTMLElement>(
                '[contenteditable="true"], [contenteditable=""]',
            ) ?? null
        if (directEditorTarget != null) {
            return
        }
        const { onActivationMouseDown, onInactiveBodyMouseDown } =
            this.currentInputs
        onActivationMouseDown?.()
        const focusTarget =
            this.bodyElement?.querySelector<HTMLElement>(
                'input:not([disabled]), textarea:not([disabled]), [contenteditable="true"], [contenteditable=""]',
            ) ?? null
        if (focusTarget == null) {
            return
        }
        if (
            onInactiveBodyMouseDown != null &&
            document.activeElement !== focusTarget
        ) {
            event.preventDefault()
            onInactiveBodyMouseDown()
            return
        }
        focusElementWithoutScroll(focusTarget, {
            revealWithinContainers: true,
        })
    }
}
