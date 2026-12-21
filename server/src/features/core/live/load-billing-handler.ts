type BillingFunctionName =
  | "stripe-webhook"
  | "revenuecat-webhook"
  | "checkout"
  | "open-checkout-link"
  | "create-billing-portal"
  | "get-saved-card"
  | "get-available-plans"
  | "get-current-billing-summary"
  | "restore-ios-purchase"
  | "sync-mobile-purchase";

/** The handlers of the credit and payment functions, loaded when one is called. */
export async function loadBillingHandler(name: BillingFunctionName) {
  switch (name) {
    case "stripe-webhook": {
      const module =
        await import("../../entitlements/handlers/stripe-webhook.js");
      return module.stripeWebhook;
    }
    case "revenuecat-webhook": {
      const module =
        await import("../../entitlements/handlers/revenuecat-webhook.js");
      return module.revenueCatWebhook;
    }
    case "checkout": {
      const module = await import("../../entitlements/handlers/checkout.js");
      return module.checkout;
    }
    case "open-checkout-link": {
      const module =
        await import("../../entitlements/handlers/open-checkout-link.js");
      return module.openCheckoutLink;
    }
    case "create-billing-portal": {
      const module =
        await import("../../entitlements/handlers/create-billing-portal.js");
      return module.createBillingPortal;
    }
    case "get-saved-card": {
      const module =
        await import("../../entitlements/handlers/get-saved-card.js");
      return module.getSavedCard;
    }
    case "get-available-plans": {
      const module =
        await import("../../entitlements/handlers/get-available-plans.js");
      return module.getAvailablePlans;
    }
    case "get-current-billing-summary": {
      const module =
        await import("../../entitlements/handlers/get-current-billing-summary.js");
      return module.getCurrentBillingSummary;
    }
    case "restore-ios-purchase": {
      const module =
        await import("../../entitlements/handlers/restore-ios-purchase.js");
      return module.restoreIOSPurchase;
    }
    case "sync-mobile-purchase": {
      const module =
        await import("../../entitlements/handlers/sync-mobile-purchase.js");
      return module.syncMobilePurchase;
    }
  }
}
