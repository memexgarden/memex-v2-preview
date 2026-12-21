import type { UsageEntitlement } from '@app/common/features/entitlements/storage/types'
import { Logic } from '@app/common/features/core/logic/logic'
import type { BackendLogicProps } from '../../../functions/types'

export type V1SubscriberGrantResult =
    | { status: 'not_eligible' | 'already_entitled' | 'already_granted' }
    | { status: 'granted'; expiresAt: number }

function hasActivePaidPlan(
    entitlements: UsageEntitlement | null | undefined,
): boolean {
    return (
        entitlements?.status === 'active' &&
        typeof entitlements.currentPlanId === 'string' &&
        entitlements.currentPlanId.trim().length > 0
    )
}

type V1SubscriberGrantLogicDeps = BackendLogicProps<'entitlements', 'stripe'>

export class V1SubscriberGrantLogic extends Logic<
    V1SubscriberGrantLogicDeps,
    Record<string, never>
> {
    constructor(deps: V1SubscriberGrantLogicDeps) {
        super({ deps, initialState: {} })
    }

    async grantIfEligible(params: {
        userId: string
        email: string
        entitlements: UsageEntitlement | null | undefined
        now: number
        eligibilityConfirmed?: boolean
    }): Promise<V1SubscriberGrantResult> {
        if (hasActivePaidPlan(params.entitlements)) {
            return { status: 'already_entitled' }
        }

        if (params.eligibilityConfirmed !== true) {
            if (this.deps.services.stripe.isConfigured?.() === false) {
                return { status: 'not_eligible' }
            }
            if (
                !(await this.deps.services.stripe.hasCustomerWithEmail(
                    params.email,
                ))
            ) {
                return { status: 'not_eligible' }
            }
        }

        const grant =
            await this.deps.storage.entitlements.grantV1CustomerFreeYear({
                userId: params.userId,
                now: params.now,
            })
        if (!grant.applied) {
            return { status: 'already_granted' }
        }

        return { status: 'granted', expiresAt: grant.expiresAt }
    }
}
