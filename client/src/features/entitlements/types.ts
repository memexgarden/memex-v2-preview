import type { ReactNode } from "@/features/core/logic/react-types";
import type { MemexPrices } from "@app/common/features/memex-services/types";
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

export interface AddCreditsViewProps {
  /** Without it, the view offers no way back from the packs. */
  onBack?: () => void;
  onPaid?: () => void;
  /** Below the packs, in place of the prices of hosted content. */
  packsFooter?: ReactNode;
  /**
   * In the mobile sheet: the view fills the sheet and scrolls as a whole, and
   * the Cancel and Go back buttons sit at the sheet's bottom edge.
   */
  pinActionsToBottom?: boolean;
}

export interface SelfHostedCreditPricesProps {
  /** The prices that memex.garden publishes. */
  prices: MemexPrices;
}
