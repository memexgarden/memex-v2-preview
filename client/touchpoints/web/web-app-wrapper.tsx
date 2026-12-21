import { getPublicWebApp } from './public-frontend-app'
import { FrontendAppProvider } from '@/features/core/ui/frontend-app-context'
import { getWebsiteContextApp } from './frontend-app'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Spinner } from '@/features/core/ui/coss/spinner'
import type { FC } from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import { ExtUIContextProvider } from '@/ui-scripts/context-provider'
import { OptionsContextProvider } from '@/options-script/context-provider'
import { WebApp } from './app'
import { setupOnboardingOfferBackground } from '@/features/entitlements/background/setup-onboarding-offer'
import { WebAppWrapperLogic } from './web-app-wrapper-logic'
const createOnboardingOfferBackground = () =>
    setupOnboardingOfferBackground(window)

export const WebAppWrapper: FC = () => (
    <FrontendAppProvider app={getPublicWebApp()}>
        <WebAppWrapperInner />
    </FrontendAppProvider>
)
const WebAppWrapperInner: FC = () => {
    const { state } = useLogic({
        LogicClass: WebAppWrapperLogic,
        deps: {
            createOnboardingOfferBackground,
        },
    })
    const { context, onboardingOfferBackground } = state
    if (!context || !onboardingOfferBackground) {
        return (
            <div className={cn('', 'h-screen w-screen bg-background')}>
                <Spinner role={'status'} aria-label={'Loading'} />
            </div>
        )
    }
    return (
        <FrontendAppProvider app={getWebsiteContextApp(context)}>
            <ExtUIContextProvider {...context} globalState={undefined}>
                <OptionsContextProvider>
                    <WebApp
                        {...context}
                        onboardingOfferBackground={onboardingOfferBackground}
                    />
                </OptionsContextProvider>
            </ExtUIContextProvider>
        </FrontendAppProvider>
    )
}
