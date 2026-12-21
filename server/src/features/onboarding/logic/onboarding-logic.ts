import { Logic } from '@app/common/features/core/logic/logic'
import type { UsageEntitlement } from '@app/common/features/entitlements/storage/types'
import type { CompleteOnboardingOutput } from '@app/common/features/onboarding/cloud-functions/types'
import type { OnboardingPathDoc } from '@app/common/features/onboarding/types'
import { normalizeOnboardingPath } from '@app/common/features/onboarding/utils'
import type { BackendLogicProps } from '~/functions/types'
import type { UsersAccountLogic } from '~/features/users/types'

type OnboardingLogicDeps = BackendLogicProps & {
    users: Pick<UsersAccountLogic, 'getUser' | 'updateUser'>
}

export class OnboardingLogic extends Logic<
    OnboardingLogicDeps,
    Record<never, never>
> {
    constructor(deps: OnboardingLogicDeps) {
        super({ deps, initialState: {} })
    }

    async complete(userId: string): Promise<CompleteOnboardingOutput> {
        const user = await this.deps.users.getUser(userId)
        if (!user?.onboardingPath || !user.entitlements)
            throw new Error('Onboarding state is not available for this user')
        const path = normalizeOnboardingPath(
            user.onboardingPath as OnboardingPathDoc,
        )
        const entitlements = user.entitlements as UsageEntitlement
        const alreadyGranted =
            path.progress.pricing != null ||
            (user.onboardingPath as { status?: unknown }).status === 'completed'
        const now = new Date().toISOString()
        if (!path.progress.pricing) path.progress.pricing = now
        // Entitlements are not written back here: saves debit credits
        // concurrently, and a stale copy would restore spent balance.
        await this.deps.users.updateUser(userId, {
            onboardingPath: path,
        })
        return {
            path,
            entitlements,
            bonusUsageBalanceMicros: 0,
            usageBalanceMicrosGranted: 0,
            alreadyGranted,
        }
    }
}
