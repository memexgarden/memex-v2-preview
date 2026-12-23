import { Logic } from "@app/common/features/core/logic/logic";
import type { OnboardingOfferStorage } from "../storage/onboarding-offer-storage";
import {
  ONBOARDING_OFFER_DURATION_MS,
  type OnboardingOfferState,
} from "../utils/onboarding-offer";
import type { OnboardingOfferBackgroundRemoteInterface } from "../utils/onboarding-offer-remote-interface";

type OnboardingOfferBackgroundLogicDeps = {
  storage: { onboardingOffer: OnboardingOfferStorage };
};

export class OnboardingOfferBackgroundLogic
  extends Logic<OnboardingOfferBackgroundLogicDeps, Record<string, never>>
  implements OnboardingOfferBackgroundRemoteInterface
{
  constructor(deps: OnboardingOfferBackgroundLogicDeps) {
    super({ deps, initialState: {} });
  }

  start(now: number = Date.now()): void {
    this.deps.storage.onboardingOffer.setStartedAt(now);
    this.deps.storage.onboardingOffer.clearStickyStartedAt();
  }

  getStartedAt(): number | null {
    const rawValue = this.deps.storage.onboardingOffer.getStartedAt();
    if (rawValue == null) {
      return null;
    }
    const parsedValue = Number(rawValue);
    return Number.isFinite(parsedValue) && parsedValue > 0 ? parsedValue : null;
  }

  markSticky(startedAt?: number | null): void {
    const resolvedStartedAt = startedAt ?? this.getStartedAt();
    if (resolvedStartedAt != null) {
      this.deps.storage.onboardingOffer.setStickyStartedAt(resolvedStartedAt);
    }
  }

  getState(now: number = Date.now()): OnboardingOfferState {
    const startedAt = this.getStartedAt();
    if (startedAt == null) {
      return { status: "expired", startedAt: null };
    }

    const expiresAt = startedAt + ONBOARDING_OFFER_DURATION_MS;
    const remainingMs = Math.min(
      Math.max(expiresAt - now, 0),
      ONBOARDING_OFFER_DURATION_MS,
    );
    if (remainingMs > 0) {
      return { status: "countdown", startedAt, remainingMs };
    }
    if (
      this.deps.storage.onboardingOffer.getStickyStartedAt() === `${startedAt}`
    ) {
      return { status: "sticky", startedAt };
    }
    return { status: "expired", startedAt };
  }
}
