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
        await import("../features/entitlements/handlers/stripe-webhook.js");
      return module.stripeWebhook;
    }
    case "revenuecat-webhook": {
      const module =
        await import("../features/entitlements/handlers/revenuecat-webhook.js");
      return module.revenueCatWebhook;
    }
    case "checkout": {
      const module =
        await import("../features/entitlements/handlers/checkout.js");
      return module.checkout;
    }
    case "open-checkout-link": {
      const module =
        await import("../features/entitlements/handlers/open-checkout-link.js");
      return module.openCheckoutLink;
    }
    case "create-billing-portal": {
      const module =
        await import("../features/entitlements/handlers/create-billing-portal.js");
      return module.createBillingPortal;
    }
    case "get-saved-card": {
      const module =
        await import("../features/entitlements/handlers/get-saved-card.js");
      return module.getSavedCard;
    }
    case "get-available-plans": {
      const module =
        await import("../features/entitlements/handlers/get-available-plans.js");
      return module.getAvailablePlans;
    }
    case "get-current-billing-summary": {
      const module =
        await import("../features/entitlements/handlers/get-current-billing-summary.js");
      return module.getCurrentBillingSummary;
    }
    case "restore-ios-purchase": {
      const module =
        await import("../features/entitlements/handlers/restore-ios-purchase.js");
      return module.restoreIOSPurchase;
    }
    case "sync-mobile-purchase": {
      const module =
        await import("../features/entitlements/handlers/sync-mobile-purchase.js");
      return module.syncMobilePurchase;
    }
  }
}
