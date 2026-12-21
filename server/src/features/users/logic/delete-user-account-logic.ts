import type { DeleteUserAccountOutput } from '../functions/types'
import type { UsageEntitlement } from '@app/common/features/entitlements/storage/types'
import type { BackendStorageModules } from '~/storage/types'
import type { BackendServicesModules } from '~/services/types'
import type { UserDeletionSearchIndex } from '../types'

function getStoredStripeSubscriptionId(
    entitlements: UsageEntitlement | null | undefined,
): string | null {
    const billingId = entitlements?.lemonsqueezyId?.trim()
    // This legacy field can also contain one-time checkout IDs.
    if (!billingId?.startsWith('sub_')) {
        return null
    }

    return billingId
}

export class DeleteUserAccountLogic {
    constructor(
        private readonly deps: {
            storage: Pick<BackendStorageModules, 'user' | 'searchQdrant'>
            services: Pick<
                BackendServicesModules,
                'stripe' | 'authAdmin' | 'backendSentry' | 'logger'
            >
            searchIndex: UserDeletionSearchIndex
        },
    ) {}

    async execute(userId: string | null): Promise<DeleteUserAccountOutput> {
        const { storage, services, searchIndex } = this.deps
        if (!userId) {
            throw new Error('User ID not found')
        }

        try {
            if (services.stripe.isConfigured?.() !== false) {
                const user = await storage.user.getUser(userId)
                const subscriptionId = getStoredStripeSubscriptionId(
                    user?.entitlements,
                )
                await services.stripe.cancelUserSubscriptions({
                    userId,
                    subscriptionId:
                        user?.entitlements?.status === 'cancelled'
                            ? null
                            : subscriptionId,
                })
            }

            const searchIndexTargets = storage.searchQdrant
                ? await searchIndex.collectTargets(userId)
                : null

            await storage.user.deleteUserData(userId)
            await services.authAdmin.deleteUser(userId)
            if (searchIndexTargets) {
                await searchIndex.syncAfterDeletion(searchIndexTargets)
            }
            return { success: true }
        } catch (error) {
            services.logger.error('Failed to delete user account', { error })
            services.backendSentry.captureException(error, {
                context: 'delete-user-account',
                extras: { userId },
            })
            throw new Error('Failed to delete user account')
        }
    }
}
