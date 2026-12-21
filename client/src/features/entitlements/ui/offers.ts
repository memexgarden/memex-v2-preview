import { setupOnboardingOfferBackground } from '../background/setup-onboarding-offer'
import type { OnboardingOfferState } from '../onboarding-offer-types'
export {
    ONBOARDING_OFFER_DURATION_MS,
    ONBOARDING_OFFER_STARTED_AT_STORAGE_KEY,
    ONBOARDING_OFFER_STICKY_TAB_STORAGE_KEY,
    type OnboardingOfferState,
} from '../onboarding-offer-types'

type OfferStorageWindow = Parameters<typeof setupOnboardingOfferBackground>[0]

// Compatibility facade for existing non-production consumers. Production UI
// receives the typed Background remote from its entry composition root.
export function startOnboardingOffer(
    windowObject: OfferStorageWindow,
    now: number = Date.now(),
): void {
    setupOnboardingOfferBackground(windowObject).start(now)
}

export function getStoredOnboardingOfferStartedAt(
    windowObject: OfferStorageWindow,
): number | null {
    return setupOnboardingOfferBackground(windowObject).getStartedAt()
}

export function markOnboardingOfferSticky(
    windowObject: OfferStorageWindow,
    startedAt?: number | null,
): void {
    setupOnboardingOfferBackground(windowObject).markSticky(startedAt)
}

export function getOnboardingOfferState(
    windowObject: OfferStorageWindow,
    now: number = Date.now(),
): OnboardingOfferState {
    return setupOnboardingOfferBackground(windowObject).getState(now)
}
