import { Logic } from '@app/common/features/core/logic/logic'

export interface DashboardAddContentPanelLogicState {
    shouldAutoFocusTextArea: boolean
}

export class DashboardAddContentPanelLogic extends Logic<
    { initialInputs: { isMobile: boolean } },
    DashboardAddContentPanelLogicState
> {
    private autoFocusTimer: number | null = null

    constructor(deps: { initialInputs: { isMobile: boolean } }) {
        const props = deps.initialInputs

        super({
            deps,

            initialState: { shouldAutoFocusTextArea: !props.isMobile },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.scheduleTextAreaAutoFocus()
    }

    protected onInputsChange(previous: { isMobile: boolean }): void {
        if (previous.isMobile !== this.currentInputs.isMobile) {
            this.scheduleTextAreaAutoFocus()
        }
    }

    private scheduleTextAreaAutoFocus(): void {
        this.clearAutoFocusTimer()
        if (!this.currentInputs.isMobile) {
            this.setState({ shouldAutoFocusTextArea: true })
            return
        }

        this.setState({ shouldAutoFocusTextArea: false })
        this.autoFocusTimer = window.setTimeout(() => {
            this.autoFocusTimer = null
            this.setState({ shouldAutoFocusTextArea: true })
        }, 20)
    }

    protected async onCleanup(): Promise<void> {
        this.clearAutoFocusTimer()
    }

    private clearAutoFocusTimer() {
        if (this.autoFocusTimer != null) {
            window.clearTimeout(this.autoFocusTimer)
            this.autoFocusTimer = null
        }
    }
}
