import { Effect } from 'effect'
import type { StripePriceEntitlementInfo } from '../features/entitlements/billing-catalog'
import type { StripeServiceInterface } from '../features/entitlements/services'

export type TestStripeServiceOptions = {
    isConfigured?: boolean
    priceEntitlementInfoById?: Record<string, StripePriceEntitlementInfo | null>
    checkoutUrl?: string
    checkoutSessionPriceIdsById?: Record<string, string[]>
    subscriptionPriceIdsById?: Record<string, string[]>
    subscriptionUserIdById?: Record<string, string | null>
    cancelUserSubscriptions?: (options: {
        userId: string
        subscriptionId?: string | null
    }) => Promise<void>
    getPriceEntitlementInfo?: (
        priceId: string,
    ) => Promise<StripePriceEntitlementInfo | null>
    createCheckout?: (options: {
        userId: string
        variantId: string | number
        productId?: string | number
        email?: string
        customData?: Record<string, string>
        idempotencyKey?: string
        discountCode?: string
    }) => Promise<{ checkoutUrl: string }>
    createAgenticPayment?: (options: {
        userId: string
        priceId: string
        amount: number
        currency: string
        sharedPaymentToken: string
        metadata?: Record<string, string>
        idempotencyKey?: string
    }) =>
        | Promise<{ paymentIntentId: string; status: string }>
        | Effect.Effect<{ paymentIntentId: string; status: string }, unknown>
    getCheckoutSessionPriceIds?: (sessionId: string) => Promise<string[]>
    getSubscriptionPriceIds?: (subscriptionId: string) => Promise<string[]>
    getSubscriptionUserId?: (subscriptionId: string) => Promise<string | null>
}

export class TestStripeService implements StripeServiceInterface {
    private priceEntitlementInfoById = new Map<
        string,
        StripePriceEntitlementInfo | null
    >()
    private checkoutSessionPriceIdsById = new Map<string, string[]>()

    async createBillingPortalSession(): Promise<{ portalUrl: string }> {
        return { portalUrl: 'https://billing.stripe.com/p/session/test' }
    }
    private subscriptionPriceIdsById = new Map<string, string[]>()
    private subscriptionUserIdById = new Map<string, string | null>()

    constructor(private options: TestStripeServiceOptions = {}) {
        for (const [priceId, info] of Object.entries(
            options.priceEntitlementInfoById ?? {},
        )) {
            this.priceEntitlementInfoById.set(priceId, info)
        }

        for (const [sessionId, priceIds] of Object.entries(
            options.checkoutSessionPriceIdsById ?? {},
        )) {
            this.checkoutSessionPriceIdsById.set(sessionId, priceIds)
        }

        for (const [subscriptionId, priceIds] of Object.entries(
            options.subscriptionPriceIdsById ?? {},
        )) {
            this.subscriptionPriceIdsById.set(subscriptionId, priceIds)
        }

        for (const [subscriptionId, userId] of Object.entries(
            options.subscriptionUserIdById ?? {},
        )) {
            this.subscriptionUserIdById.set(subscriptionId, userId)
        }
    }

    isConfigured(): boolean {
        return this.options.isConfigured ?? true
    }

    setPriceEntitlementInfo(params: {
        priceId: string
        info: StripePriceEntitlementInfo | null
    }) {
        this.priceEntitlementInfoById.set(params.priceId, params.info)
    }

    async getPriceEntitlementInfo(
        priceId: string,
    ): Promise<StripePriceEntitlementInfo | null> {
        if (this.options.getPriceEntitlementInfo) {
            return this.options.getPriceEntitlementInfo(priceId)
        }

        return (
            this.priceEntitlementInfoById.get(priceId) ?? {
                usageBalanceMicros: 10_000_000,
                isSubscription: false,
            }
        )
    }

    async cancelUserSubscriptions(options: {
        userId: string
        subscriptionId?: string | null
    }): Promise<void> {
        if (this.options.cancelUserSubscriptions) {
            return this.options.cancelUserSubscriptions(options)
        }
    }

    async hasCustomerWithEmail(): Promise<boolean> {
        return false
    }

    async listCustomerEmails(): Promise<Set<string>> {
        return new Set()
    }

    async createCheckout(options: {
        userId: string
        variantId: string | number
        productId?: string | number
        email?: string
        customData?: Record<string, string>
        idempotencyKey?: string
        discountCode?: string
    }): Promise<{ checkoutUrl: string }> {
        if (this.options.createCheckout) {
            return this.options.createCheckout(options)
        }

        return {
            checkoutUrl:
                this.options.checkoutUrl ??
                `https://checkout.test/${options.userId}/${options.variantId}`,
        }
    }

    createAgenticPayment(options: {
        userId: string
        priceId: string
        amount: number
        currency: string
        sharedPaymentToken: string
        metadata?: Record<string, string>
        idempotencyKey?: string
    }): Effect.Effect<{ paymentIntentId: string; status: string }, unknown> {
        const override = this.options.createAgenticPayment
        if (override) {
            return Effect.suspend(() => {
                const result = override(options)
                return Effect.isEffect(result)
                    ? result
                    : Effect.tryPromise({
                          try: () => result,
                          catch: (error) => error,
                      })
            })
        }

        return Effect.succeed({
            paymentIntentId: `pi_${options.userId}_${options.priceId}`,
            status: 'succeeded',
        })
    }

    async getCheckoutSessionPriceIds(sessionId: string): Promise<string[]> {
        if (this.options.getCheckoutSessionPriceIds) {
            return this.options.getCheckoutSessionPriceIds(sessionId)
        }

        return this.checkoutSessionPriceIdsById.get(sessionId) ?? []
    }

    async getSubscriptionPriceIds(subscriptionId: string): Promise<string[]> {
        if (this.options.getSubscriptionPriceIds) {
            return this.options.getSubscriptionPriceIds(subscriptionId)
        }

        return this.subscriptionPriceIdsById.get(subscriptionId) ?? []
    }

    async getSubscriptionUserId(
        subscriptionId: string,
    ): Promise<string | null> {
        if (this.options.getSubscriptionUserId) {
            return this.options.getSubscriptionUserId(subscriptionId)
        }

        return this.subscriptionUserIdById.get(subscriptionId) ?? null
    }
}
