import type { MobileUpgradeBridgeResult } from "@app/common/features/entitlements/mobile-upgrade-bridge";

export type { OnboardingOfferBackgroundRemoteInterface } from "./logic/onboarding-offer-types";

export {
  MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE,
  MOBILE_UPGRADE_RESULT_EVENT_TYPE,
  type MobileUpgradeBridgeResult,
} from "@app/common/features/entitlements/mobile-upgrade-bridge";
export type { MobileRestorePurchaseBridgeResult } from "@app/common/features/entitlements/mobile-restore-purchase-bridge";

export interface UpgradeFlowRequest {
  source: string;
  userId?: string;
  requestId?: string;
  windowObject?: Window;
  pricingHeaderTitle?: string;
}

export type UpgradeFlowResult =
  | MobileUpgradeBridgeResult
  | {
      requestId: string;
      source: string;
      status: "opened-pricing";
    };

export interface UpgradeFlowServiceInterface {
  hasNativePurchases(): boolean;
  requestUpgradeFlow(params: UpgradeFlowRequest): Promise<UpgradeFlowResult>;
}
