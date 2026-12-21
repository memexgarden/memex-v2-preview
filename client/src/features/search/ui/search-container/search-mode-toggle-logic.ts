import { Logic } from '@app/common/features/core/logic/logic'

export interface SearchModeToggleLogicInputs {
    mode: 'lexical' | 'hybrid'
    onModeChange: (mode: 'lexical' | 'hybrid') => void
    onSelectPageScope?: () => void
    onAskSelected?: () => boolean | void | Promise<boolean | void>
}

export type SearchModeToggleLogicDependencies = {
    initialInputs: SearchModeToggleLogicInputs
}

export interface SearchModeToggleLogicState {
    forcedTooltipValue: 'lexical' | 'hybrid' | 'ask' | null
    askAgentLaunchStatus: 'opening' | 'opened' | null
}

export class SearchModeToggleLogic extends Logic<
    SearchModeToggleLogicDependencies,
    SearchModeToggleLogicState
> {
    private tooltipTimer: ReturnType<typeof setTimeout> | undefined
    private pointerType: string | undefined
    private askAgentLaunchRequestId = 0
    private isAskButtonHovered = false

    constructor(deps: SearchModeToggleLogicDependencies) {
        super({
            deps,
            initialState: {
                askAgentLaunchStatus: null,
                forcedTooltipValue: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.registerCleanup(() => clearTimeout(this.tooltipTimer))
    }

    setPointerType = (pointerType: string) => {
        this.pointerType = pointerType
    }
    showSelectedTooltip = (value: 'lexical' | 'hybrid' | 'ask') => {
        if (this.pointerType !== 'touch') return
        clearTimeout(this.tooltipTimer)
        this.setState({ forcedTooltipValue: value })
        this.tooltipTimer = setTimeout(
            () => this.setState({ forcedTooltipValue: null }),
            2400,
        )
    }

    resolveModeSelection = (
        value: 'lexical' | 'hybrid' | 'ask',
        current: 'lexical' | 'hybrid',
        hasAsk: boolean,
    ) => {
        return !hasAsk && value === current
            ? current === 'lexical'
                ? 'hybrid'
                : 'lexical'
            : value
    }

    startAskAgentLaunch = (): number => {
        this.isAskButtonHovered = true
        this.askAgentLaunchRequestId += 1
        this.setState({ askAgentLaunchStatus: 'opening' })
        return this.askAgentLaunchRequestId
    }

    completeAskAgentLaunch = (
        requestId: number,
        didOpenAgent: boolean,
    ): void => {
        if (
            requestId !== this.askAgentLaunchRequestId ||
            !this.isAskButtonHovered
        ) {
            return
        }

        this.setState({
            askAgentLaunchStatus: didOpenAgent ? 'opened' : null,
        })
    }

    clearAskAgentLaunchTooltip = (): void => {
        this.isAskButtonHovered = false
        this.askAgentLaunchRequestId += 1
        this.setState({ askAgentLaunchStatus: null })
    }

    /** Runs the "Ask" option and shows its launch status in the tooltip. */
    selectAsk = (): void => {
        const { onAskSelected } = this.currentInputs
        if (onAskSelected == null) {
            return
        }
        const requestId = this.startAskAgentLaunch()
        void Promise.resolve()
            .then(() => onAskSelected())
            .then((didOpenAgent) => {
                this.completeAskAgentLaunch(requestId, didOpenAgent === true)
            })
            .catch(() => {
                this.completeAskAgentLaunch(requestId, false)
            })
    }

    selectDropdownValue = (value: unknown): void => {
        if (value === 'page') {
            this.currentInputs.onSelectPageScope?.()
        } else if (value === 'ask') {
            this.selectAsk()
        } else if (value === 'lexical' || value === 'hybrid') {
            this.currentInputs.onModeChange(value)
        }
    }

    clickModeOption = (optionValue: 'lexical' | 'hybrid' | 'ask'): void => {
        const { mode, onAskSelected, onModeChange } = this.currentInputs
        const value = this.resolveModeSelection(
            optionValue,
            mode,
            onAskSelected != null,
        )
        this.showSelectedTooltip(value)
        if (value === 'ask') {
            this.selectAsk()
            return
        }
        onModeChange(value)
    }
}
