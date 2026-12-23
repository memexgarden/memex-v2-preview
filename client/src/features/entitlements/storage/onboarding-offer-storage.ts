import {
  ONBOARDING_OFFER_STARTED_AT_STORAGE_KEY,
  ONBOARDING_OFFER_STICKY_TAB_STORAGE_KEY,
} from "../utils/onboarding-offer";

export class OnboardingOfferStorage {
  constructor(
    private readonly deps: {
      windowObject: Pick<Window, "localStorage" | "sessionStorage">;
    },
  ) {}

  setStartedAt(startedAt: number): void {
    this.deps.windowObject.localStorage.setItem(
      ONBOARDING_OFFER_STARTED_AT_STORAGE_KEY,
      `${startedAt}`,
    );
  }

  getStartedAt(): string | null {
    return this.deps.windowObject.localStorage.getItem(
      ONBOARDING_OFFER_STARTED_AT_STORAGE_KEY,
    );
  }

  clearStickyStartedAt(): void {
    this.deps.windowObject.sessionStorage.removeItem(
      ONBOARDING_OFFER_STICKY_TAB_STORAGE_KEY,
    );
  }

  setStickyStartedAt(startedAt: number): void {
    this.deps.windowObject.sessionStorage.setItem(
      ONBOARDING_OFFER_STICKY_TAB_STORAGE_KEY,
      `${startedAt}`,
    );
  }

  getStickyStartedAt(): string | null {
    return this.deps.windowObject.sessionStorage.getItem(
      ONBOARDING_OFFER_STICKY_TAB_STORAGE_KEY,
    );
  }
}
