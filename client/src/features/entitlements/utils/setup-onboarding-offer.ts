import { OnboardingOfferStorage } from "../storage/onboarding-offer-storage";
import { OnboardingOfferBackgroundLogic } from "../logic/onboarding-offer-background-logic";
import type { OnboardingOfferBackgroundRemoteInterface } from "../logic/onboarding-offer-types";

export function setupOnboardingOfferBackground(
  windowObject: Pick<Window, "localStorage" | "sessionStorage">,
): OnboardingOfferBackgroundRemoteInterface {
  return new OnboardingOfferBackgroundLogic({
    storage: { onboardingOffer: new OnboardingOfferStorage({ windowObject }) },
  });
}
