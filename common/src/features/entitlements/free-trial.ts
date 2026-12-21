import type { UsageEntitlement } from './storage/types'
import { getTotalUsageBalanceMicros } from './utils/usage-balance'

// The trial is the one-time signup credit grant: it lasts until the credits
// are used up or the account moves to a plan.
export function isFreeTrialActive(
    entitlement: UsageEntitlement | null | undefined,
): boolean {
    if (entitlement?.status !== 'active' || entitlement.currentPlanId != null) {
        return false
    }

    return getTotalUsageBalanceMicros(entitlement) > 0
}
