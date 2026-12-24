import { Effect } from "effect";
import type { StripeServiceInterface } from "../../entitlements/services/types";
import type { StripeService } from "../../entitlements/services/stripe-service";

export function createLazyStripeService(params: {
  secretKey: string;
  getStripe: () => Promise<StripeService>;
}): StripeServiceInterface {
  const { secretKey, getStripe } = params;
  const withStripe = <A>(
    use: (stripe: StripeService) => Effect.Effect<A, unknown>,
  ): Effect.Effect<A, unknown> =>
    Effect.tryPromise({
      try: () => getStripe(),
      catch: (error) => error,
    }).pipe(Effect.flatMap(use));
  return {
    isConfigured: () => secretKey.length > 0,
    cancelUserSubscriptions: (options) =>
      withStripe((stripe) => stripe.cancelUserSubscriptions(options)),
    hasCustomerWithEmail: (email) =>
      withStripe((stripe) => stripe.hasCustomerWithEmail(email)),
    listCustomerEmails: () =>
      withStripe((stripe) => stripe.listCustomerEmails()),
    createCheckout: (options) =>
      withStripe((stripe) => stripe.createCheckout(options)),
    createBillingPortalSession: (options) =>
      withStripe((stripe) => stripe.createBillingPortalSession(options)),
    createModelCreditCheckout: (options) =>
      withStripe((stripe) => stripe.createModelCreditCheckout(options)),
    getModelCreditPaymentContextForCharge: (chargeId) =>
      withStripe((stripe) =>
        stripe.getModelCreditPaymentContextForCharge(chargeId),
      ),
    getCreditPackCharge: (chargeId) =>
      withStripe((stripe) => stripe.getCreditPackCharge(chargeId)),
    createAgenticPayment: (options) =>
      withStripe((stripe) => stripe.createAgenticPayment(options)),
    getCheckoutSessionPriceIds: (sessionId) =>
      withStripe((stripe) => stripe.getCheckoutSessionPriceIds(sessionId)),
    getSubscriptionPriceIds: (subscriptionId) =>
      withStripe((stripe) => stripe.getSubscriptionPriceIds(subscriptionId)),
    getSubscriptionUserId: (subscriptionId) =>
      withStripe((stripe) => stripe.getSubscriptionUserId(subscriptionId)),
    getDisputeContext: (disputeId) =>
      withStripe((stripe) => stripe.getDisputeContext(disputeId)),
    createCustomer: (options) =>
      withStripe((stripe) => stripe.createCustomer(options)),
    getSavedCard: (customerId) =>
      withStripe((stripe) => stripe.getSavedCard(customerId)),
    chargeSavedCard: (options) =>
      withStripe((stripe) => stripe.chargeSavedCard(options)),
  };
}
