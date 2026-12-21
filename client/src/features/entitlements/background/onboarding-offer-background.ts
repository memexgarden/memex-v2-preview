import type { OnboardingOfferStorage } from '../storage/onboarding-offer-storage'
import {
    ONBOARDING_OFFER_DURATION_MS,
    type OnboardingOfferState,
} from '../onboarding-offer-types'
import type { OnboardingOfferBackgroundRemoteInterface } from './onboarding-offer-types'

export class OnboardingOfferBackground implements OnboardingOfferBackgroundRemoteInterface {
    constructor(private readonly storage: OnboardingOfferStorage) {}

    start(now: number = Date.now()): void {
        this.storage.setStartedAt(now)
        this.storage.clearStickyStartedAt()
    }

    getStartedAt(): number | null {
        const rawValue = this.storage.getStartedAt()
        if (rawValue == null) {
            return null
        }
        const parsedValue = Number(rawValue)
        return Number.isFinite(parsedValue) && parsedValue > 0
            ? parsedValue
            : null
    }

    markSticky(startedAt?: number | null): void {
        const resolvedStartedAt = startedAt ?? this.getStartedAt()
        if (resolvedStartedAt != null) {
            this.storage.setStickyStartedAt(resolvedStartedAt)
        }
    }

    getState(now: number = Date.now()): OnboardingOfferState {
        const startedAt = this.getStartedAt()
        if (startedAt == null) {
            return { status: 'expired', startedAt: null }
        }

        const expiresAt = startedAt + ONBOARDING_OFFER_DURATION_MS
        const remainingMs = Math.min(
            Math.max(expiresAt - now, 0),
            ONBOARDING_OFFER_DURATION_MS,
        )
        if (remainingMs > 0) {
            return { status: 'countdown', startedAt, remainingMs }
        }
        if (this.storage.getStickyStartedAt() === `${startedAt}`) {
            return { status: 'sticky', startedAt }
        }
        return { status: 'expired', startedAt }
    }
}
