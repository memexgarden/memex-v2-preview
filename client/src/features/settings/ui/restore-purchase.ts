import type { UserDoc } from '@app/common/features/users/types'
import type { MobileRestorePurchaseBridgeResult } from '@/features/entitlements/ui/mobile-restore-purchase-bridge'
import { isNativeHostCapabilityAvailable } from '@/features/ui-environment/host-environment'
export function shouldShowIOSRestorePurchase(params: {
    user: UserDoc | null
    windowObject?: Window
}): boolean {
    if (!params.user?.id) {
        return false
    }
    return (
        params.windowObject != null &&
        isNativeHostCapabilityAvailable(
            params.windowObject,
            'nativeRestorePurchases',
        )
    )
}
export function getRestorePurchaseStatusText(
    result: MobileRestorePurchaseBridgeResult | null,
): string | null {
    if (!result) {
        return null
    }
    switch (result.outcome) {
        case 'up_to_date':
            return "Restore purchase successful. This Apple ID's Memex purchase is already linked to this Memex account, so there was nothing else to restore."
        case 'transferred':
            return 'Restore purchase successful. The Memex purchase on the Apple ID currently signed in has been transferred to this Memex account.'
        case 'transfer_pending':
            return 'The Apple ID currently signed in has a Memex purchase on a different Memex account. We are transferring it now, and your credits should appear here shortly.'
        case 'no_purchase':
            return 'No Memex App Store purchase was found for the Apple ID that was just checked. If you upgraded on the web, there is nothing to restore here. If you bought Memex with another Apple ID, tap Restore purchase again and sign into that Apple ID when iOS asks.'
        case 'error':
            return result.error ?? 'Restore purchase failed.'
        default:
            return null
    }
}
