import type { UsageEntitlement } from '@app/common/features/entitlements/storage/types'
import type {
    RestoreIOSPurchaseOutput,
    SyncMobilePurchaseOutput,
} from '@app/common/features/entitlements/types'
import { Logic } from '@app/common/features/core/logic/logic'
import type { BackendLogicProps } from '../../../functions/types'
import type { UsersAccountLogic } from '../../users/types'

const POLL_TIMEOUT_MS = 3000
const POLL_INTERVAL_MS = 250

function createEmptyEntitlement(): UsageEntitlement {
    return {
        createdAt: 0,
        updatedAt: 0,
        status: 'pristine',
        usageBalancePaygMicros: 0,
        usageBalanceSubscriptionMicros: 0,
    }
}

function hasLocalSubscription(entitlement: UsageEntitlement | null): boolean {
    if (!entitlement) {
        return false
    }

    return (
        entitlement.status === 'active' ||
        (entitlement.usageBalanceSubscriptionMicros ?? 0) > 0
    )
}

type EntitlementsMobilePurchaseLogicDeps = BackendLogicProps<
    never,
    'revenueCat'
> & {
    users: Pick<
        UsersAccountLogic,
        'getEntitlement' | 'patchEntitlementAtomically'
    >
}

export class EntitlementsMobilePurchaseLogic extends Logic<
    EntitlementsMobilePurchaseLogicDeps,
    Record<string, never>
> {
    constructor(deps: EntitlementsMobilePurchaseLogicDeps) {
        super({ deps, initialState: {} })
    }

    private async waitForTransferredEntitlement(
        userId: string,
        initialEntitlement: UsageEntitlement | null,
    ): Promise<UsageEntitlement | null> {
        const startedAt = Date.now()

        while (Date.now() - startedAt < POLL_TIMEOUT_MS) {
            const latestEntitlement =
                await this.deps.users.getEntitlement(userId)
            const didSubscriptionChange =
                (latestEntitlement?.usageBalanceSubscriptionMicros ?? 0) !==
                    (initialEntitlement?.usageBalanceSubscriptionMicros ?? 0) ||
                latestEntitlement?.status !== initialEntitlement?.status

            if (
                didSubscriptionChange &&
                hasLocalSubscription(latestEntitlement)
            ) {
                return latestEntitlement
            }

            await new Promise((resolve) =>
                setTimeout(resolve, POLL_INTERVAL_MS),
            )
        }

        return null
    }

    async restoreIOSPurchase(
        userId: string | null,
    ): Promise<RestoreIOSPurchaseOutput> {
        if (!userId) {
            throw new Error('User must be authenticated')
        }

        const initialEntitlement =
            (await this.deps.users.getEntitlement(userId)) ??
            createEmptyEntitlement()
        const customerState =
            await this.deps.services.revenueCat.getCustomerState(userId)

        if (!customerState.hasActiveAppStoreEntitlement) {
            return {
                outcome: 'no_purchase',
            }
        }

        const currentUserOwnsPurchase =
            customerState.originalAppUserId == null ||
            customerState.originalAppUserId === userId

        if (currentUserOwnsPurchase) {
            if (initialEntitlement.status !== 'active') {
                await this.deps.users.patchEntitlementAtomically({
                    userId,
                    status: 'active',
                    updatedAt: Date.now(),
                })
            }

            return {
                outcome: 'up_to_date',
            }
        }

        if (hasLocalSubscription(initialEntitlement)) {
            return {
                outcome: 'transferred',
            }
        }

        const transferredEntitlement = await this.waitForTransferredEntitlement(
            userId,
            initialEntitlement,
        )

        if (hasLocalSubscription(transferredEntitlement)) {
            return {
                outcome: 'transferred',
            }
        }

        return {
            outcome: 'transfer_pending',
        }
    }

    async syncMobilePurchase(
        userId: string | null,
    ): Promise<SyncMobilePurchaseOutput> {
        if (!userId) {
            throw new Error('User must be authenticated')
        }

        const initialEntitlement =
            (await this.deps.users.getEntitlement(userId)) ??
            createEmptyEntitlement()
        const customerState =
            await this.deps.services.revenueCat.getCustomerState(userId)

        if (!customerState.hasActiveMobileEntitlement) {
            return {
                outcome: 'no_purchase',
                entitlement: initialEntitlement,
            }
        }

        const currentUserOwnsPurchase =
            customerState.originalAppUserId == null ||
            customerState.originalAppUserId === userId

        if (currentUserOwnsPurchase) {
            const nextEntitlement: UsageEntitlement = {
                ...initialEntitlement,
                status: 'active',
            }

            if (initialEntitlement.status !== 'active') {
                await this.deps.users.patchEntitlementAtomically({
                    userId,
                    status: 'active',
                    updatedAt: Date.now(),
                })
            }

            return {
                outcome: 'up_to_date',
                entitlement: nextEntitlement,
            }
        }

        if (hasLocalSubscription(initialEntitlement)) {
            return {
                outcome: 'transferred',
                entitlement: initialEntitlement,
            }
        }

        const transferredEntitlement = await this.waitForTransferredEntitlement(
            userId,
            initialEntitlement,
        )

        if (hasLocalSubscription(transferredEntitlement)) {
            return {
                outcome: 'transferred',
                entitlement: transferredEntitlement,
            }
        }

        return {
            outcome: 'transfer_pending',
            entitlement: initialEntitlement,
        }
    }
}
