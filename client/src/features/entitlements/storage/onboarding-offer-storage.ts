import {
    ONBOARDING_OFFER_STARTED_AT_STORAGE_KEY,
    ONBOARDING_OFFER_STICKY_TAB_STORAGE_KEY,
} from '../onboarding-offer-types'

export class OnboardingOfferStorage {
    constructor(
        private readonly windowObject: Pick<
            Window,
            'localStorage' | 'sessionStorage'
        >,
    ) {}

    setStartedAt(startedAt: number): void {
        this.windowObject.localStorage.setItem(
            ONBOARDING_OFFER_STARTED_AT_STORAGE_KEY,
            `${startedAt}`,
        )
    }

    getStartedAt(): string | null {
        return this.windowObject.localStorage.getItem(
            ONBOARDING_OFFER_STARTED_AT_STORAGE_KEY,
        )
    }

    clearStickyStartedAt(): void {
        this.windowObject.sessionStorage.removeItem(
            ONBOARDING_OFFER_STICKY_TAB_STORAGE_KEY,
        )
    }

    setStickyStartedAt(startedAt: number): void {
        this.windowObject.sessionStorage.setItem(
            ONBOARDING_OFFER_STICKY_TAB_STORAGE_KEY,
            `${startedAt}`,
        )
    }

    getStickyStartedAt(): string | null {
        return this.windowObject.sessionStorage.getItem(
            ONBOARDING_OFFER_STICKY_TAB_STORAGE_KEY,
        )
    }
}
