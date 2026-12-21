import { Logic } from '@app/common/features/core/logic/logic'

interface Inputs<
    Details extends { isCanceled: boolean; reason: string; cancel(): void },
> {
    open?: boolean
    defaultOpen?: boolean
    onOpenChange?: (open: boolean, details: Details) => void
}

interface State {
    open: boolean
    submenu: string | null
    submenuHost: HTMLDivElement | null
}

export class ResponsivePopupLogic<
    Details extends { isCanceled: boolean; reason: string; cancel(): void },
> extends Logic<{ initialInputs: Inputs<Details> }, State> {
    constructor(deps: { initialInputs: Inputs<Details> }) {
        super({
            deps,
            initialState: {
                open: deps.initialInputs.defaultOpen ?? false,
                submenu: null,
                submenuHost: null,
            },
        })
    }

    protected onInputsChange(previous: Inputs<Details>) {
        if (previous.open && this.currentInputs.open === false) {
            this.setState({ submenu: null })
        }
    }

    changeOpen = (open: boolean, details: Details) => {
        // The enclosing drawer owns outside presses and focus containment.
        if (
            !open &&
            (details.reason === 'outside-press' ||
                details.reason === 'focus-out')
        ) {
            details.cancel()
            return
        }
        this.currentInputs.onOpenChange?.(open, details)
        if (details.isCanceled) return
        if (this.currentInputs.open === undefined) this.setState({ open })
        if (!open) this.setState({ submenu: null })
    }

    showSubmenu = (submenu: string | null) => {
        this.setState({ submenu })
    }

    setSubmenuHost = (submenuHost: HTMLDivElement | null) => {
        this.setState({ submenuHost })
    }
}
