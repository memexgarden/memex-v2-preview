import { Logic } from '@app/common/features/core/logic/logic'

export interface OnboardingOverlayCardLogicState {
    expandedOptionId: string | null
}

export class OnboardingOverlayCardLogic extends Logic<
    Record<never, never> & {
        initialInputs: { currentHref: string; optionStateSignature: string }
    },
    OnboardingOverlayCardLogicState
> {
    constructor(
        deps: Record<never, never> & {
            initialInputs: { currentHref: string; optionStateSignature: string }
        },
    ) {
        super({
            deps,
            initialState: { expandedOptionId: null },
        })
    }

    protected onInputsChange(previous: {
        currentHref: string
        optionStateSignature: string
    }): void {
        if (
            previous.currentHref !== this.currentInputs.currentHref ||
            previous.optionStateSignature !==
                this.currentInputs.optionStateSignature
        ) {
            this.collapseOption()
        }
    }

    private collapseOption(): void {
        this.setState({ expandedOptionId: null })
    }

    expandOption = (expandedOptionId: string): void => {
        this.setState({ expandedOptionId })
    }
}
