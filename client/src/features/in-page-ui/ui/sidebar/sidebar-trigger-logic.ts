import { Logic } from '@app/common/features/core/logic/logic'

const CORNER_FRACTION = 0.15

interface TriggerInputs {
    position: 'top' | 'bottom'
    isPageSaved: boolean
    noteCount: number
}

const shouldStayVisible = ({ isPageSaved, noteCount }: TriggerInputs) =>
    isPageSaved || noteCount > 0

export class SidebarTriggerLogic extends Logic<
    { initialInputs: TriggerInputs },
    { visible: boolean }
> {
    private showBrain = false

    constructor(deps: { initialInputs: TriggerInputs }) {
        super({
            deps,
            initialState: { visible: shouldStayVisible(deps.initialInputs) },
        })
    }

    protected async onInitialize(): Promise<void> {
        const hover = window.matchMedia('(hover: hover)')
        const reset = () => this.updateVisibility(!hover.matches)
        const move = (event: MouseEvent) => {
            if (!hover.matches) return
            const distanceY =
                this.currentInputs.position === 'top'
                    ? event.clientY
                    : window.innerHeight - event.clientY
            // Keep the entire button reachable even in a narrow window.
            this.updateVisibility(
                window.innerWidth - event.clientX <=
                    Math.max(52, window.innerWidth * CORNER_FRACTION) &&
                    distanceY <=
                        Math.max(52, window.innerHeight * CORNER_FRACTION),
            )
        }

        const { signal } = this
        window.addEventListener('mousemove', move, { capture: true, signal })
        document.documentElement.addEventListener('mouseleave', reset, {
            signal,
        })
        window.addEventListener('blur', reset, { signal })
        hover.addEventListener('change', reset, { signal })
        reset()
    }

    protected onInputsChange(previous: TriggerInputs): void {
        this.updateVisibility(
            previous.position === this.currentInputs.position
                ? this.showBrain
                : !window.matchMedia('(hover: hover)').matches,
        )
    }

    private updateVisibility(showBrain: boolean): void {
        this.showBrain = showBrain
        const visible = showBrain || shouldStayVisible(this.currentInputs)
        if (visible !== this.state.visible) this.setState({ visible })
    }
}
