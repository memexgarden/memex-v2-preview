import { isNativeHostCapabilityAvailable } from "@/features/core/utils/host-environment";

export function isMobileAppWebView(windowObject: Window): boolean {
  return isNativeHostCapabilityAvailable(windowObject, "nativePurchases");
}
