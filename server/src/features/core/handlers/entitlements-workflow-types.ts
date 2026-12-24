import type {
  AgentCreateUserLogicInterface,
  EntitlementsBillingPortalLogicInterface,
  EntitlementsBillingSummaryLogicInterface,
  EntitlementsCheckoutLogicInterface,
  EntitlementsMobilePurchaseLogicInterface,
  CheckoutOperations,
  EntitlementsRevenueCatWebhookLogicInterface,
  EntitlementsStripeWebhookLogicInterface,
} from "../../entitlements/types";
import type { AvailablePlansOutput } from "@app/common/features/entitlements/types";

export interface EntitlementsFunctionWorkflowDeps {
  agentCreateUserWorkflow: {
    serviceToken: string;
    logic: Pick<AgentCreateUserLogicInterface, "create">;
  };
  availablePlansWorkflow: {
    getAvailablePlans: () => Promise<AvailablePlansOutput>;
  };
  billingPortalWorkflow: Pick<
    EntitlementsBillingPortalLogicInterface,
    "createBillingPortalSession"
  >;
  billingSummaryWorkflow: Pick<
    EntitlementsBillingSummaryLogicInterface,
    "getCurrentBillingSummary"
  >;
  checkoutWorkflow: Pick<
    EntitlementsCheckoutLogicInterface,
    "checkout" | "openCheckoutLink" | "getSavedCard"
  >;
  mobilePurchaseWorkflow: Pick<
    EntitlementsMobilePurchaseLogicInterface,
    "restoreIOSPurchase" | "syncMobilePurchase"
  >;
  onboardingOfferWorkflow: {
    getOnboardingOfferDiscountCode: (
      params: Parameters<
        CheckoutOperations["getOnboardingOfferDiscountCode"]
      >[0],
    ) => string | undefined;
  };
  revenueCatWebhookWorkflow: {
    expectedToken: string;
    logic: Pick<EntitlementsRevenueCatWebhookLogicInterface, "process">;
  };
  stripeWebhookWorkflow: {
    webhookSecret: string;
    logic: Pick<EntitlementsStripeWebhookLogicInterface, "process">;
  };
}
