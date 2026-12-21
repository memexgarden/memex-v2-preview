import { Effect } from 'effect'
import type { StripeServiceInterface } from '../features/entitlements/services/index'
import type { StripeService } from '../features/entitlements/services/stripe-service'

export function createLazyStripeService(params: {
    secretKey: string
    getStripe: () => Promise<StripeService>
}): StripeServiceInterface {
    const { secretKey, getStripe } = params
    return {
        isConfigured: () => secretKey.length > 0,
        cancelUserSubscriptions: async (options) =>
            (await getStripe()).cancelUserSubscriptions(options),
        hasCustomerWithEmail: async (email) =>
            (await getStripe()).hasCustomerWithEmail(email),
        listCustomerEmails: async () =>
            (await getStripe()).listCustomerEmails(),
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
            Effect.flatMap(
                Effect.tryPromise({
                    try: () => getStripe(),
                    catch: (error) => error,
                }),
                (stripe) => stripe.createAgenticPayment(options),
            ),
        getCheckoutSessionPriceIds: async (sessionId) =>
            (await getStripe()).getCheckoutSessionPriceIds(sessionId),
        getSubscriptionPriceIds: async (subscriptionId) =>
            (await getStripe()).getSubscriptionPriceIds(subscriptionId),
        getSubscriptionUserId: async (subscriptionId) =>
            (await getStripe()).getSubscriptionUserId(subscriptionId),
        getDisputeContext: async (disputeId) =>
            (await getStripe()).getDisputeContext(disputeId),
        createCustomer: async (options) =>
            (await getStripe()).createCustomer(options),
        getSavedCard: async (customerId) =>
            (await getStripe()).getSavedCard(customerId),
        chargeSavedCard: async (options) =>
            (await getStripe()).chargeSavedCard(options),
    }
}
