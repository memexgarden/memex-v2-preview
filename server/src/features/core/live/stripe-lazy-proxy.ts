import { Effect } from "effect";
import type { StripeServiceInterface } from "../../entitlements/services/types";
import type { StripeService } from "../../entitlements/services/stripe-service";

export function createLazyStripeService(params: {
  secretKey: string;
  getStripe: () => Promise<StripeService>;
}): StripeServiceInterface {
  const { secretKey, getStripe } = params;
  const loadStripe = Effect.tryPromise({
    try: () => getStripe(),
    catch: (error) => error,
  });
  return {
    isConfigured: () => secretKey.length > 0,
    cancelUserSubscriptions: async (options) =>
      (await getStripe()).cancelUserSubscriptions(options),
    hasCustomerWithEmail: async (email) =>
      (await getStripe()).hasCustomerWithEmail(email),
    listCustomerEmails: async () => (await getStripe()).listCustomerEmails(),
    createCheckout: async (options) =>
      (await getStripe()).createCheckout(options),
    createBillingPortalSession: async (options) =>
      (await getStripe()).createBillingPortalSession(options),
    createModelCreditCheckout: async (options) =>
      (await getStripe()).createModelCreditCheckout(options),
    getModelCreditPaymentContextForCharge: async (chargeId) =>
      (await getStripe()).getModelCreditPaymentContextForCharge(chargeId),
    getCreditPackCharge: async (chargeId) =>
      (await getStripe()).getCreditPackCharge(chargeId),
    createAgenticPayment: (options) =>
      Effect.flatMap(loadStripe, (stripe) =>
        stripe.createAgenticPayment(options),
      ),
    getCheckoutSessionPriceIds: async (sessionId) =>
      (await getStripe()).getCheckoutSessionPriceIds(sessionId),
    getSubscriptionPriceIds: (subscriptionId) =>
      Effect.flatMap(loadStripe, (stripe) =>
        stripe.getSubscriptionPriceIds(subscriptionId),
      ),
    getSubscriptionUserId: async (subscriptionId) =>
      (await getStripe()).getSubscriptionUserId(subscriptionId),
    getDisputeContext: async (disputeId) =>
      (await getStripe()).getDisputeContext(disputeId),
    createCustomer: async (options) =>
      (await getStripe()).createCustomer(options),
    getSavedCard: (customerId) =>
      Effect.flatMap(loadStripe, (stripe) => stripe.getSavedCard(customerId)),
    chargeSavedCard: async (options) =>
      (await getStripe()).chargeSavedCard(options),
  };
}
