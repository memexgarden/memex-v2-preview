import { OnboardingOfferStorage } from "@/features/entitlements/storage/onboarding-offer-storage";
import { OnboardingOfferBackgroundLogic } from "@/features/entitlements/logic/onboarding-offer-background-logic";
import type { OnboardingOfferBackgroundRemoteInterface } from "@/features/entitlements/utils/onboarding-offer-remote-interface";

export function setupOnboardingOfferBackground(
  windowObject: Pick<Window, "localStorage" | "sessionStorage">,
): OnboardingOfferBackgroundRemoteInterface {
  return new OnboardingOfferBackgroundLogic({
    storage: { onboardingOffer: new OnboardingOfferStorage({ windowObject }) },
  });
}
