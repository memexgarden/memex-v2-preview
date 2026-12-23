import type { OnboardingOfferState } from "./onboarding-offer";

export interface OnboardingOfferBackgroundRemoteInterface {
  start(now?: number): void;
  getStartedAt(): number | null;
  markSticky(startedAt?: number | null): void;
  getState(now?: number): OnboardingOfferState;
}
