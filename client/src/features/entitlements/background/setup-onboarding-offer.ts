import { OnboardingOfferStorage } from '../storage/onboarding-offer-storage'
import { OnboardingOfferBackground } from './onboarding-offer-background'
import type { OnboardingOfferBackgroundRemoteInterface } from './onboarding-offer-types'

export function setupOnboardingOfferBackground(
    windowObject: Pick<Window, 'localStorage' | 'sessionStorage'>,
): OnboardingOfferBackgroundRemoteInterface {
    return new OnboardingOfferBackground(
        new OnboardingOfferStorage(windowObject),
    )
}
