import { Logic } from '@app/common/features/core/logic/logic'

type SearchComposerKeyDownResult = void | boolean | Promise<boolean>

/**
 * Keyboard handling of the search composer: it stops the key event from
 * reaching the page and leaves the composer when ArrowDown moved the focus
 * to the results.
 */
export class SearchComposerInputLogic extends Logic<
    object & {
        initialInputs: {
            onKeyDown: (event: KeyboardEvent) => SearchComposerKeyDownResult
        }
    },
    Record<never, never>
> {
    constructor(
        deps: object & {
            initialInputs: {
                onKeyDown: (event: KeyboardEvent) => SearchComposerKeyDownResult
            }
        },
    ) {
        super({ deps, initialState: {} })
    }

    handleKeyDown = (event: KeyboardEvent): SearchComposerKeyDownResult => {
        const signal = this.signal
        const handled = this.currentInputs.onKeyDown(event)
        event.stopPropagation()
        event.stopImmediatePropagation()
        if (event.key !== 'ArrowDown') {
            return handled
        }
        if (handled instanceof Promise) {
            return handled.then((result) => {
                if (!signal.aborted && result === true) {
                    this.blurActiveComposerElement()
                }
                return result
            })
        }
        if (handled === true) {
            this.blurActiveComposerElement()
        }
        return handled
    }

    private blurActiveComposerElement(): void {
        const activeElement = document.activeElement
        if (activeElement instanceof HTMLElement) {
            activeElement.blur()
        }
    }
}
