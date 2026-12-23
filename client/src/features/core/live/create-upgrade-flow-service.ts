import { BrowserUpgradeFlowService } from "@/features/entitlements/services/browser-upgrade-flow-service";
import type { UpgradeFlowServiceInterface } from "@/features/entitlements/types";
import { isMobileAppWebView } from "@/features/entitlements/ui/upgrade-flow";

export function createUpgradeFlowService(): UpgradeFlowServiceInterface {
  return new BrowserUpgradeFlowService({ isMobileAppWebView });
}
