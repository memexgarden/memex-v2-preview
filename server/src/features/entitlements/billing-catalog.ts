import {
    BILLING_PLAN_CATALOG,
    getAvailablePlans,
    isCreditPackPlanId,
    type BillingCatalogEnvironment,
    type BillingPlanCatalogEntry,
} from '@app/common/features/entitlements/plan-catalog'
import type {
    AvailablePlan,
    AvailablePlansOutput,
    BillingPlanId,
} from '@app/common/features/entitlements/types'

export { BILLING_PLAN_CATALOG }
export type { BillingPlanCatalogEntry as StripePriceEntitlementCatalogEntry } from '@app/common/features/entitlements/plan-catalog'

// Stripe price ids belong to the operator's Stripe account, so they come
// from the deployment: STRIPE_PRICE_IDS is a JSON object of catalog plan id
// to its price ids. A credit pack's checkout uses its first id; every id
// listed is recognised in webhooks, so retired prices of old subscriptions
// stay listed.
export type StripePriceIds = Partial<Record<BillingPlanId, string[]>>

export function parseStripePriceIds(raw: string): StripePriceIds {
    if (!raw.trim()) {
        return {}
    }
    const parsed: unknown = JSON.parse(raw)
    if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('STRIPE_PRICE_IDS must be a JSON object')
    }
    const value: StripePriceIds = {}
    for (const [planId, priceIds] of Object.entries(parsed)) {
        const plan = BILLING_PLAN_CATALOG.find((entry) => entry.id === planId)
        if (!plan) {
            throw new Error(`STRIPE_PRICE_IDS names unknown plan "${planId}"`)
        }
        if (
            !Array.isArray(priceIds) ||
            !priceIds.every(
                (priceId) => typeof priceId === 'string' && priceId.trim(),
            )
        ) {
            throw new Error(
                `STRIPE_PRICE_IDS["${planId}"] must be a list of price ids`,
            )
        }
        value[plan.id] = priceIds.map((priceId: string) => priceId.trim())
    }
    return value
}

/** The configured Stripe price a credit pack's checkout charges, if any. */
export function getCreditPackStripePriceId(
    planId: BillingPlanId,
    stripePriceIds: StripePriceIds,
): string | undefined {
    return stripePriceIds[planId]?.[0]
}

/**
 * The plan of a price id from checkout input, Stripe metadata or a Stripe
 * line item: a credit pack's own plan id, or a configured Stripe price id.
 */
export function resolveBillingPlanByPriceId(
    priceId: string | number | null | undefined,
    stripePriceIds: StripePriceIds,
): BillingPlanCatalogEntry | null {
    const normalizedPriceId = priceId == null ? '' : String(priceId).trim()
    if (!normalizedPriceId) {
        return null
    }

    const creditPack = BILLING_PLAN_CATALOG.find(
        (plan) => plan.id === normalizedPriceId && isCreditPackPlanId(plan.id),
    )
    if (creditPack) {
        return creditPack
    }

    return (
        BILLING_PLAN_CATALOG.find(
            (plan) =>
                stripePriceIds[plan.id]?.includes(normalizedPriceId) === true,
        ) ?? null
    )
}

export interface StripePriceEntitlementInfo {
    usageBalanceMicros: number
    isSubscription: boolean
}

/** Marks a saved-card payment, so the Stripe webhook can add its credits too. */
export const SAVED_CARD_PAYMENT_SOURCE = 'saved-card'

const RECOVERY_HINT =
    'To recover/get API key later, open memex.garden/auth and reset their password; then generate key in Settings.'

export type BillingCatalogConfig = {
    isProductionApp: boolean
    stripePriceIds: StripePriceIds
}

export function resolveBillingCatalog(
    config: Pick<BillingCatalogConfig, 'isProductionApp'>,
): {
    environment: BillingCatalogEnvironment
    isProduction: boolean
} {
    const isProduction = config.isProductionApp
    return {
        environment: isProduction ? 'production' : 'development',
        isProduction,
    }
}

export function resolveAvailablePlanById(
    availablePlans: AvailablePlansOutput,
    planId?: BillingPlanId | null,
): AvailablePlan | null {
    if (!planId) {
        return null
    }

    return availablePlans.plans.find((plan) => plan.id === planId) ?? null
}

export function buildAvailablePlans(
    config: Pick<BillingCatalogConfig, 'isProductionApp'>,
): AvailablePlansOutput {
    const billingCatalog = resolveBillingCatalog(config)
    const plans = getAvailablePlans()

    return {
        environment: billingCatalog.environment,
        isProduction: billingCatalog.isProduction,
        defaultPlanId: 'credit-pack-1000',
        plans,
        recoveryHint: RECOVERY_HINT,
    }
}
