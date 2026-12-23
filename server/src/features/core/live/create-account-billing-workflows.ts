import { EntitlementsBillingPortalLogic } from "~/features/entitlements/logic/entitlements-billing-portal-logic";
import { EntitlementsBillingSummaryLogic } from "~/features/entitlements/logic/entitlements-billing-summary-logic";
import { EntitlementsMobilePurchaseLogic } from "~/features/entitlements/logic/entitlements-mobile-purchase-logic";
import {
  getConfiguredMemexWebAppOrigin,
  getDefaultMemexWebAppOrigin,
} from "~/features/core/utils/web-app-origin";
import type { EntitlementsFunctionWorkflowDeps } from "../handlers/entitlements-workflow-types";

export function getBillingWebAppOrigin(): string {
  return getConfiguredMemexWebAppOrigin() || getDefaultMemexWebAppOrigin();
}

export function createBillingPortalWorkflow(
  deps: ConstructorParameters<typeof EntitlementsBillingPortalLogic>[0],
): EntitlementsFunctionWorkflowDeps["billingPortalWorkflow"] {
  return new EntitlementsBillingPortalLogic(deps);
}

export function createBillingSummaryWorkflow(
  deps: ConstructorParameters<typeof EntitlementsBillingSummaryLogic>[0],
): EntitlementsFunctionWorkflowDeps["billingSummaryWorkflow"] {
  return new EntitlementsBillingSummaryLogic(deps);
}

export function createMobilePurchaseWorkflow(
  deps: ConstructorParameters<typeof EntitlementsMobilePurchaseLogic>[0],
): EntitlementsFunctionWorkflowDeps["mobilePurchaseWorkflow"] {
  return new EntitlementsMobilePurchaseLogic(deps);
}
