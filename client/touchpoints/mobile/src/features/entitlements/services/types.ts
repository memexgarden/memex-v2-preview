import type {
  MobileUpgradeBridgeResult,
  MobileRestorePurchaseBridgeResult,
} from "@app/common/features/entitlements/types";

export interface RevenueCatServiceInterface {
  configure(): Promise<void>;
  syncUser(userId: string | null): Promise<void>;
  presentUpgradeOffer(params: {
    requestId: string;
    source: string;
  }): Promise<MobileUpgradeBridgeResult>;
  restorePurchases(params: {
    requestId: string;
    source: string;
  }): Promise<MobileRestorePurchaseBridgeResult>;
}
