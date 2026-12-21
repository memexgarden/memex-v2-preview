export const ONBOARDING_OFFER_DURATION_MS = 15 * 60 * 1000
export const ONBOARDING_OFFER_STARTED_AT_STORAGE_KEY =
    'memex:onboarding-offer-started-at'
export const ONBOARDING_OFFER_STICKY_TAB_STORAGE_KEY =
    'memex:onboarding-offer-sticky-tab'

export type OnboardingOfferState =
    | { status: 'countdown'; startedAt: number; remainingMs: number }
    | { status: 'sticky'; startedAt: number }
    | { status: 'expired'; startedAt: number | null }
