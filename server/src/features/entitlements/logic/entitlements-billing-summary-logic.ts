import type {
    AvailablePlan,
    CurrentBillingSummary,
} from '@app/common/features/entitlements/types'
import { Logic } from '@app/common/features/core/logic/logic'
import { normalizeMemexPublicOrigin } from '@app/common/features/self-hosting/endpoints'
import type { BackendLogicProps } from '../../../functions/types'
import type { UsersAccountLogic } from '../../users/types'
import {
    buildAvailablePlans,
    type BillingCatalogConfig,
    resolveAvailablePlanById,
    resolveBillingPlanByPriceId,
} from '../billing-catalog'
import {
    isLifetimeBillingPlan,
    PAYG_BILLING_PLAN_ID,
} from '@app/common/features/entitlements/plan-catalog'
import { NEW_USER_TRIAL_USAGE_BALANCE_MICROS } from '@app/common/features/entitlements/constants'
import type { UsageEntitlement } from '@app/common/features/entitlements/storage/types'
import { isFreeTrialActive } from '@app/common/features/entitlements/free-trial'

function buildTrialSummary(
    manageUrl: string,
    entitlement?: UsageEntitlement | null,
): CurrentBillingSummary {
    return {
        kind: 'trial',
        planName:
            entitlement == null || isFreeTrialActive(entitlement)
                ? 'Free trial'
                : 'Free trial ended',
        usageBalanceMicrosIncluded: NEW_USER_TRIAL_USAGE_BALANCE_MICROS,
        trialEndsAt: null,
        manageUrl,
        nextRenewalAt: null,
    }
}

function getPlanSubtext(
    plan: AvailablePlan | null,
): CurrentBillingSummary['planSubtext'] {
    return plan?.billingPeriod === 'monthly' || plan?.billingPeriod === 'yearly'
        ? plan.billingPeriod
        : null
}

function buildSummaryFromPlan(params: {
    plan: AvailablePlan
    manageUrl: string
    nextRenewalAt?: string | null
}): CurrentBillingSummary {
    return {
        kind: isLifetimeBillingPlan(params.plan.id)
            ? 'lifetime'
            : params.plan.isSubscription
              ? 'subscription'
              : 'payg',
        planName: isLifetimeBillingPlan(params.plan.id)
            ? params.plan.planName
            : params.plan.isSubscription
              ? params.plan.planName
              : 'Pay as you go',
        planSubtext: getPlanSubtext(params.plan),
        usageBalanceMicrosIncluded: params.plan.usageBalanceMicrosIncluded,
        nextRenewalAt: params.nextRenewalAt ?? null,
        manageUrl: params.manageUrl,
    }
}

type BillingSummaryDeps = BackendLogicProps<never, 'stripe'> & {
    users: Pick<UsersAccountLogic, 'getUser'>
    catalog: BillingCatalogConfig
    webAppOrigin: string
}

export class EntitlementsBillingSummaryLogic extends Logic<
    BillingSummaryDeps,
    Record<string, never>
> {
    constructor(deps: BillingSummaryDeps) {
        super({ deps, initialState: {} })
    }

    async getCurrentBillingSummary(
        userId: string | null,
    ): Promise<CurrentBillingSummary> {
        const { users, services, catalog, webAppOrigin } = this.deps

        if (!userId) {
            throw new Error('User must be authenticated')
        }

        const manageUrl = `${normalizeMemexPublicOrigin(webAppOrigin)}/dashboard?pricing=1`
        const user = await users.getUser(userId)
        if (!user) {
            return buildTrialSummary(manageUrl)
        }

        if (user.entitlements?.currentPlanId === PAYG_BILLING_PLAN_ID) {
            return {
                kind: 'payg',
                planName: 'Pay as you go',
                usageBalanceMicrosIncluded: 0,
                manageUrl,
                nextRenewalAt: null,
            }
        }

        const availablePlans = buildAvailablePlans(catalog)
        const storedPlan = resolveAvailablePlanById(
            availablePlans,
            user.entitlements?.currentPlanId,
        )

        const billingId = user.entitlements?.lemonsqueezyId?.trim()

        if (billingId && (storedPlan == null || storedPlan.isSubscription)) {
            const priceIds =
                await services.stripe.getSubscriptionPriceIds(billingId)
            const stripePlan = priceIds
                .map((priceId) =>
                    resolveAvailablePlanById(
                        availablePlans,
                        resolveBillingPlanByPriceId(
                            priceId,
                            catalog.stripePriceIds,
                        )?.id,
                    ),
                )
                .find((plan): plan is AvailablePlan => plan != null)

            if (stripePlan) {
                return buildSummaryFromPlan({
                    plan: stripePlan,
                    manageUrl,
                })
            }
        }

        if (storedPlan) {
            return buildSummaryFromPlan({
                plan: storedPlan,
                manageUrl,
            })
        }

        return buildTrialSummary(manageUrl, user.entitlements)
    }
}
