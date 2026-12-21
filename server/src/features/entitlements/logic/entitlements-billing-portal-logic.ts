import { Logic } from '@app/common/features/core/logic/logic'
import { normalizeMemexPublicOrigin } from '@app/common/features/self-hosting/endpoints'
import type { BackendLogicProps } from '../../../functions/types'
import type { UsersAccountLogic } from '../../users/types'

type BillingPortalDeps = BackendLogicProps<never, 'stripe'> & {
    users: Pick<UsersAccountLogic, 'getUser'>
    webAppOrigin: string
}

export class EntitlementsBillingPortalLogic extends Logic<
    BillingPortalDeps,
    Record<string, never>
> {
    constructor(deps: BillingPortalDeps) {
        super({ deps, initialState: {} })
    }

    async createBillingPortalSession(
        userId: string | null,
    ): Promise<{ portalUrl: string }> {
        const { users, services, webAppOrigin } = this.deps
        if (!userId) {
            throw new Error('User must be authenticated')
        }

        const user = await users.getUser(userId)
        const subscriptionId = user?.entitlements?.lemonsqueezyId?.trim()
        if (!subscriptionId) {
            throw new Error('No Stripe subscription found')
        }

        return services.stripe.createBillingPortalSession({
            subscriptionId,
            returnUrl: normalizeMemexPublicOrigin(webAppOrigin),
        })
    }
}
