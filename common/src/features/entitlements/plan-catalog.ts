import type {
    AvailablePlan,
    BillingPlanId,
    BillingPlanTierId,
    BillingPricingMode,
    BillingPeriod,
    CreditPackPlanId,
} from './types'
import { creditsToUsageMicros } from './utils/usage-balance'

export type BillingCatalogEnvironment = 'development' | 'production'

export const PRO_MONTHLY_BILLING_PLAN_ID = 'unlimited-subscription-monthly'
export const PRO_YEARLY_BILLING_PLAN_ID = 'unlimited-subscription-yearly'
export const LIFETIME_BILLING_PLAN_ID = 'reader-lifetime-one_time'
export const LEGACY_LIFETIME_BILLING_PLAN_ID = 'lifetime'
export const SELF_HOST_PREORDER_PLAN_ID = 'self-host-preorder'
export const PAYG_BILLING_PLAN_ID = 'credits-payg-one_time'
export const CREDIT_PACK_PLAN_IDS: readonly CreditPackPlanId[] = [
    'credit-pack-1000',
    'credit-pack-2625',
    'credit-pack-5500',
    'credit-pack-12500',
]

export const APP_STORE_CREDIT_PACKS = {
    memex_credits_1000: { planId: 'credit-pack-1000', amountUsd: 12 },
    memex_credits_2625: { planId: 'credit-pack-2625', amountUsd: 30 },
    memex_credits_5500: { planId: 'credit-pack-5500', amountUsd: 60 },
    memex_credits_12500: { planId: 'credit-pack-12500', amountUsd: 120 },
} as const satisfies Record<
    string,
    { planId: CreditPackPlanId; amountUsd: number }
>

export function isCreditPackPlanId(id?: BillingPlanId | null): boolean {
    return CREDIT_PACK_PLAN_IDS.some((planId) => planId === id)
}

export const PRO_MONTHLY_CREDITS = 2000
export const LIFETIME_TRANSITION_CREDITS = 100_000

export interface BillingPlanCatalogEntry {
    id: BillingPlanId
    tierId: BillingPlanTierId
    planName: string
    pricingMode: BillingPricingMode
    billingPeriod: BillingPeriod
    currency: 'USD'
    amount: number
    // Undiscounted price, shown struck through next to `amount`.
    listAmount?: number
    usageBalanceMicrosIncluded: number
    isSubscription: boolean
    isPublic?: boolean
    setsCurrentPlan?: boolean
    hasFreeImports?: boolean
    grantsSelfHostPreorder?: boolean
    // Retired plan ids that may still be stored on a profile.
    legacyPlanIds?: BillingPlanId[]
}

const hiddenPlan = {
    isPublic: false,
    setsCurrentPlan: true,
} as const

const publicOneTimePurchase = {
    isPublic: true,
    setsCurrentPlan: false,
} as const

function creditPack(params: {
    id: CreditPackPlanId
    credits: number
    amount: number
}): BillingPlanCatalogEntry {
    return {
        ...publicOneTimePurchase,
        id: params.id,
        tierId: 'credits',
        planName: `${params.credits.toLocaleString('en-US')} credits`,
        pricingMode: 'payg',
        billingPeriod: 'one_time',
        currency: 'USD',
        amount: params.amount,
        usageBalanceMicrosIncluded: creditsToUsageMicros(params.credits),
        isSubscription: false,
    }
}

export const BILLING_PLAN_CATALOG: BillingPlanCatalogEntry[] = [
    {
        ...hiddenPlan,
        id: PRO_MONTHLY_BILLING_PLAN_ID,
        tierId: 'unlimited',
        planName: 'Pro',
        pricingMode: 'subscription',
        billingPeriod: 'monthly',
        currency: 'USD',
        amount: 15,
        usageBalanceMicrosIncluded: creditsToUsageMicros(PRO_MONTHLY_CREDITS),
        isSubscription: true,
        legacyPlanIds: [
            'starter-subscription-monthly',
            'analyst-subscription-monthly',
            'creator-subscription-monthly',
        ],
    },
    {
        ...hiddenPlan,
        id: 'unlimited-subscription-quarterly',
        tierId: 'unlimited',
        planName: 'Pro',
        pricingMode: 'subscription',
        billingPeriod: 'quarterly',
        currency: 'USD',
        amount: 30,
        usageBalanceMicrosIncluded: creditsToUsageMicros(
            PRO_MONTHLY_CREDITS * 3,
        ),
        isSubscription: true,
        legacyPlanIds: ['byok-subscription-quarterly'],
    },
    {
        ...hiddenPlan,
        id: PRO_YEARLY_BILLING_PLAN_ID,
        tierId: 'unlimited',
        planName: 'Pro',
        pricingMode: 'subscription',
        billingPeriod: 'yearly',
        currency: 'USD',
        amount: 120,
        usageBalanceMicrosIncluded: creditsToUsageMicros(
            PRO_MONTHLY_CREDITS * 12,
        ),
        isSubscription: true,
        hasFreeImports: true,
        legacyPlanIds: [
            'starter-subscription-yearly',
            'analyst-subscription-yearly',
            'byok-subscription-yearly',
        ],
    },
    {
        ...hiddenPlan,
        id: LIFETIME_BILLING_PLAN_ID,
        tierId: 'reader',
        planName: 'Lifetime',
        pricingMode: 'lifetime',
        billingPeriod: 'one_time',
        currency: 'USD',
        amount: 450,
        usageBalanceMicrosIncluded: creditsToUsageMicros(
            LIFETIME_TRANSITION_CREDITS,
        ),
        isSubscription: false,
        hasFreeImports: true,
    },
    {
        // Everyone who bought a lifetime plan before credits returned.
        ...hiddenPlan,
        id: LEGACY_LIFETIME_BILLING_PLAN_ID,
        tierId: 'lifetime',
        planName: 'Legacy Lifetime',
        pricingMode: 'lifetime',
        billingPeriod: 'one_time',
        currency: 'USD',
        amount: 450,
        usageBalanceMicrosIncluded: creditsToUsageMicros(
            LIFETIME_TRANSITION_CREDITS,
        ),
        isSubscription: false,
        hasFreeImports: true,
        legacyPlanIds: [
            'starter-lifetime-one_time',
            'analyst-lifetime-one_time',
            'byok-lifetime-one_time',
        ],
    },
    creditPack({
        id: 'credit-pack-1000',
        credits: 1000,
        amount: 10,
    }),
    creditPack({
        id: 'credit-pack-2625',
        credits: 2625,
        amount: 25,
    }),
    creditPack({
        id: 'credit-pack-5500',
        credits: 5500,
        amount: 50,
    }),
    creditPack({
        id: 'credit-pack-12500',
        credits: 12500,
        amount: 100,
    }),
    {
        ...hiddenPlan,
        id: SELF_HOST_PREORDER_PLAN_ID,
        tierId: 'selfhost',
        planName: 'Self Host',
        pricingMode: 'payg',
        billingPeriod: 'one_time',
        currency: 'USD',
        amount: 150,
        usageBalanceMicrosIncluded: 0,
        isSubscription: false,
        grantsSelfHostPreorder: true,
    },
]

export function resolveBillingPlanCatalogEntry(
    planId?: string | null,
): BillingPlanCatalogEntry | null {
    if (!planId) {
        return null
    }

    return (
        BILLING_PLAN_CATALOG.find((plan) => plan.id === planId) ??
        BILLING_PLAN_CATALOG.find(
            (plan) =>
                plan.legacyPlanIds?.some(
                    (legacyPlanId) => legacyPlanId === planId,
                ) === true,
        ) ??
        null
    )
}

export function isLifetimeBillingPlan(planId?: BillingPlanId | null): boolean {
    return resolveBillingPlanCatalogEntry(planId)?.pricingMode === 'lifetime'
}

export function hasFreeImportsBillingPlan(
    planId?: BillingPlanId | null,
): boolean {
    return resolveBillingPlanCatalogEntry(planId)?.hasFreeImports === true
}

export function getBillingPlanIncludedUsageBalanceMicros(
    plan: Pick<BillingPlanCatalogEntry, 'id' | 'usageBalanceMicrosIncluded'>,
): number {
    if (
        typeof plan.usageBalanceMicrosIncluded === 'number' &&
        Number.isFinite(plan.usageBalanceMicrosIncluded) &&
        plan.usageBalanceMicrosIncluded >= 0
    ) {
        return Math.round(plan.usageBalanceMicrosIncluded)
    }

    throw new Error(
        `Billing plan "${plan.id}" does not define a finite usage balance allocation`,
    )
}

// Stripe price ids are per deployment and stay on the server, so the
// catalog's variant id is the plan id.
export function getAvailablePlans(): AvailablePlan[] {
    return BILLING_PLAN_CATALOG.map((plan) => ({
        id: plan.id,
        tierId: plan.tierId,
        planName: plan.planName,
        pricingMode: plan.pricingMode,
        billingPeriod: plan.billingPeriod,
        variantId: plan.id,
        currency: plan.currency,
        amount: plan.amount,
        ...(plan.listAmount != null ? { listAmount: plan.listAmount } : {}),
        usageBalanceMicrosIncluded:
            getBillingPlanIncludedUsageBalanceMicros(plan),
        isSubscription: plan.isSubscription,
        isPublic: plan.isPublic,
        setsCurrentPlan: plan.setsCurrentPlan,
    }))
}
