import type { MobileUpgradeBridgeResult } from '@/features/entitlements/ui/mobile-upgrade-bridge'
import type { MobileRestorePurchaseBridgeResult } from '@/features/entitlements/ui/mobile-restore-purchase-bridge'

export interface RevenueCatServiceInterface {
    configure(): Promise<void>
    syncUser(userId: string | null): Promise<void>
    presentUpgradeOffer(params: {
        requestId: string
        source: string
    }): Promise<MobileUpgradeBridgeResult>
    restorePurchases(params: {
        requestId: string
        source: string
    }): Promise<MobileRestorePurchaseBridgeResult>
}
