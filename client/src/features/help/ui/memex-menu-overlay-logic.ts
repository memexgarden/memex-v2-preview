import { Logic } from '@app/common/features/core/logic/logic'

export type MemexMenuOverlayView = 'menu' | 'help' | 'feedback' | 'add-credits'

export interface MemexMenuOverlayLogicState {
    view: MemexMenuOverlayView
    isHelpLoading: boolean
}

export interface MemexMenuOverlayLogicInputs {
    openChatWithUsInHelpView: boolean
    onClose: () => void
    /** The mobile sheet sizes itself to the menu, and fills the screen for the other views. */
    onViewChange?: (view: MemexMenuOverlayView) => void
}

type MemexMenuOverlayLogicDeps = { window: Window } & {
    initialInputs: MemexMenuOverlayLogicInputs
}

export class MemexMenuOverlayLogic extends Logic<
    MemexMenuOverlayLogicDeps,
    MemexMenuOverlayLogicState
> {
    constructor(deps: MemexMenuOverlayLogicDeps) {
        super({
            deps,
            initialState: { view: 'menu', isHelpLoading: false },
        })
    }

    private showView(view: MemexMenuOverlayView, isHelpLoading: boolean): void {
        this.setState({ view, isHelpLoading })
        this.currentInputs.onViewChange?.(view)
    }

    openHelp = (): void => {
        this.showView('help', true)
    }

    /** The feedback board: bugs and feature requests, without the support chat. */
    openFeedback = (): void => {
        this.showView('feedback', true)
    }

    showMenu = (): void => {
        this.showView('menu', false)
    }

    openAddCredits = (): void => {
        this.showView('add-credits', false)
    }

    /** Closes the menu or the help or Add Credits view and starts the next opening on the menu. */
    dismiss = (): void => {
        this.showMenu()
        this.currentInputs.onClose()
    }

    markHelpLoaded = (): void => {
        this.setState({ isHelpLoading: false })
    }

    /** Opens the support chat in the help view, or the Featurebase widget and closes the menu. */
    openChatWithUs = (): void => {
        if (this.currentInputs.openChatWithUsInHelpView) {
            this.openHelp()
            return
        }
        const win = this.deps.window as Window & {
            ['Featurebase']?: (command: string) => void
        }
        win.Featurebase?.('show')
        this.currentInputs.onClose()
    }

    openHelpFullscreen = (helpUrl: string): void => {
        this.deps.window.open(helpUrl, '_blank', 'noopener,noreferrer')
    }
}
