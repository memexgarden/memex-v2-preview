import { type UsageListPriceKey } from '@app/common/features/entitlements/constants'
import type { UsageEntitlement } from '@app/common/features/entitlements/storage/types'
import type { CurrentBillingSummary } from '@app/common/features/entitlements/types'
import {
    NEW_USER_TRIAL_USAGE_BALANCE_MICROS,
    USAGE_LIST_PRICE_MICROS,
} from '@app/common/features/entitlements/constants'
import {
    isLifetimeBillingPlan,
    resolveBillingPlanCatalogEntry,
} from '@app/common/features/entitlements/plan-catalog'
import { formatCredits } from '@app/common/features/entitlements/utils/usage-balance'
const FALLBACK_BILLING_URL = 'https://memex.garden/dashboard?pricing=1'
export function formatUsagePriceValue(variableName: UsageListPriceKey): string {
    const credits = formatCredits(USAGE_LIST_PRICE_MICROS[variableName])
    return `${credits} ${credits === '1' ? 'credit' : 'credits'}`
}
export function getFallbackBillingSummary(params: {
    entitlements: UsageEntitlement | null | undefined
}): CurrentBillingSummary {
    const plan = resolveBillingPlanCatalogEntry(
        params.entitlements?.currentPlanId,
    )
    if (plan) {
        const isLifetime = isLifetimeBillingPlan(plan.id)
        return {
            kind: isLifetime
                ? 'lifetime'
                : plan.isSubscription
                  ? 'subscription'
                  : 'payg',
            planName: plan.planName,
            usageBalanceMicrosIncluded: plan.usageBalanceMicrosIncluded,
            manageUrl: FALLBACK_BILLING_URL,
            nextRenewalAt: isLifetime ? getNextMonthStartIso() : null,
            planSubtext:
                plan.billingPeriod === 'monthly' ||
                plan.billingPeriod === 'yearly'
                    ? plan.billingPeriod
                    : null,
        }
    }
    if (
        params.entitlements?.status === 'active' &&
        (params.entitlements.usageBalanceSubscriptionMicros ?? 0) > 0
    ) {
        return {
            kind: 'subscription',
            planName: 'Subscription',
            usageBalanceMicrosIncluded:
                params.entitlements.usageBalanceSubscriptionMicros ?? 0,
            manageUrl: FALLBACK_BILLING_URL,
            nextRenewalAt: null,
            planSubtext: null,
        }
    }
    return {
        kind: 'trial',
        planName: 'Trial',
        usageBalanceMicrosIncluded: NEW_USER_TRIAL_USAGE_BALANCE_MICROS,
        manageUrl: FALLBACK_BILLING_URL,
        nextRenewalAt: null,
        planSubtext: null,
    }
}
export function formatNextRenewal(nextRenewalAt?: string | null): string {
    if (!nextRenewalAt) {
        return 'No renewal'
    }
    const parsed = Date.parse(nextRenewalAt)
    if (!Number.isFinite(parsed)) {
        return 'Unavailable'
    }
    return new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
    }).format(parsed)
}
export function getNextMonthStartIso(now: number = Date.now()): string {
    const currentDate = new Date(now)
    const nextMonthStart = new Date(
        currentDate.getFullYear(),
        currentDate.getMonth() + 1,
        1,
        12,
        0,
        0,
        0,
    )
    return nextMonthStart.toISOString()
}
export function getBillingRenewalLabel(summary: CurrentBillingSummary): string {
    return summary.kind === 'lifetime' ? 'Refreshes at' : 'Next renewal'
}
export function getUserDisplayName(params: {
    name?: string | null
    email?: string | null
}): string {
    const trimmedName = params.name?.trim()
    if (trimmedName) {
        return trimmedName
    }
    return 'Anonymous User'
}
export function getUserInitials(params: {
    name?: string | null
    email?: string | null
}): string {
    const source = params.name?.trim() || params.email?.trim() || 'M'
    const words = source.split(/\s+/).filter((word) => word.length > 0)
    if (words.length >= 2) {
        return `${words[0][0]}${words[1][0]}`.toUpperCase()
    }
    return source.slice(0, 2).toUpperCase()
}
