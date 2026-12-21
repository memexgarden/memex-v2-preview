import {
    getBillingPlanIncludedUsageBalanceMicros,
    PRO_MONTHLY_BILLING_PLAN_ID,
    PRO_YEARLY_BILLING_PLAN_ID,
    resolveBillingPlanCatalogEntry,
    type BillingPlanCatalogEntry,
} from '@app/common/features/entitlements/plan-catalog'

export function resolveRevenueCatSubscriptionPlan(
    productSignals: string | string[],
): BillingPlanCatalogEntry | null {
    const normalizedSignals = Array.isArray(productSignals)
        ? productSignals
        : [productSignals]
    const productText = normalizedSignals.join(' ').toLowerCase()
    const planId =
        productText.includes('unlimited_yearly') ||
        /(yearly|annual|year)\b/.test(productText)
            ? PRO_YEARLY_BILLING_PLAN_ID
            : productText.includes('unlimited_monthly') ||
                /\bmonthly\b|\bmonth\b/.test(productText)
              ? PRO_MONTHLY_BILLING_PLAN_ID
              : null

    return resolveBillingPlanCatalogEntry(planId)
}

export function resolveRevenueCatSubscriptionUsageBalanceMicros(
    productSignals: string | string[],
): number | null {
    const plan = resolveRevenueCatSubscriptionPlan(productSignals)
    return plan == null ? null : getBillingPlanIncludedUsageBalanceMicros(plan)
}
