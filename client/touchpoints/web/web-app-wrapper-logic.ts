import { startWebsiteContextApp } from './frontend-app'
import { Logic } from '@app/common/features/core/logic/logic'
import type { OptionsContextType } from '@/options-script/types'
import type { OnboardingOfferBackgroundRemoteInterface } from '@/features/entitlements/types'
import { setupWebPlatformContext } from './web-platform-setup'

export interface WebAppWrapperLogicState {
    context: OptionsContextType | null
    onboardingOfferBackground: OnboardingOfferBackgroundRemoteInterface | null
}

interface WebAppWrapperDeps {
    createOnboardingOfferBackground(): OnboardingOfferBackgroundRemoteInterface
}

export class WebAppWrapperLogic extends Logic<
    WebAppWrapperDeps,
    WebAppWrapperLogicState
> {
    constructor(deps: WebAppWrapperDeps) {
        super({
            deps,
            initialState: { context: null, onboardingOfferBackground: null },
        })
    }

    protected async onInitialize(): Promise<void> {
        const signal = this.signal
        const context = await setupWebPlatformContext()
        if (signal.aborted) {
            return
        }
        const runtime = startWebsiteContextApp(context)
        this.registerCleanup(runtime.dispose)
        this.setState({
            context,
            onboardingOfferBackground:
                this.deps.createOnboardingOfferBackground(),
        })
    }
}
