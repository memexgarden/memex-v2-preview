import { isNativeHostCapabilityAvailable } from '@/features/ui-environment/host-environment'

export function isMobileAppWebView(windowObject: Window): boolean {
    return isNativeHostCapabilityAvailable(windowObject, 'nativePurchases')
}
