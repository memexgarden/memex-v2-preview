import { Logic } from '@app/common/features/core/logic/logic'
import {
    LANDING_DEMO_TOAST_TITLE_FALLBACK,
    type LandingDemoToastConfig,
} from '../index'

type LandingDemoToastLogicProps = {
    config: LandingDemoToastConfig | null
}
export class LandingDemoToastLogic extends Logic<
    { initialInputs: LandingDemoToastLogicProps },
    {
        isVisible: boolean
    }
> {
    constructor(deps: { initialInputs: LandingDemoToastLogicProps }) {
        super({ deps, initialState: { isVisible: true } })
    }

    protected onInputsChange(previous: LandingDemoToastLogicProps): void {
        if (
            getToastKey(previous.config) !==
            getToastKey(this.currentInputs.config)
        ) {
            this.showToast()
        }
    }

    private showToast(): void {
        this.setState({ isVisible: true })
    }
    close = (): void => this.setState({ isVisible: false })
    getToast(
        state: Readonly<{ isVisible: boolean }>,
        config: LandingDemoToastConfig | null,
    ): LandingDemoToastConfig | null {
        const title = config?.title?.trim() || LANDING_DEMO_TOAST_TITLE_FALLBACK
        const subtitle = config?.subtitle.trim() ?? ''
        return config && subtitle && state.isVisible
            ? { title, subtitle }
            : null
    }
}
function getToastKey(config: LandingDemoToastConfig | null): string {
    return `${config?.title?.trim() || LANDING_DEMO_TOAST_TITLE_FALLBACK}\n${config?.subtitle.trim() ?? ''}`
}
