import {
    APP_STORE_CREDIT_PACKS,
    getBillingPlanIncludedUsageBalanceMicros,
    resolveBillingPlanCatalogEntry,
} from '@app/common/features/entitlements/plan-catalog'
import { Logic } from '@app/common/features/core/logic/logic'
import type { BackendLogicProps } from '../../../functions/types'
import type { UsersAccountLogic } from '../../users/types'

const USER_ID_PATTERN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export interface RevenueCatWebhookEvent {
    type: string
    app_user_id?: string | null
    original_app_user_id?: string | null
    aliases?: string[] | null
    product_id?: string | null
    transaction_id?: string | null
    store?: string | null
    environment?: string | null
}

type EntitlementsRevenueCatWebhookLogicDeps = BackendLogicProps<
    'entitlements',
    never
> & {
    users: Pick<UsersAccountLogic, 'getUser'>
    allowSandboxPurchases: boolean
}

export class EntitlementsRevenueCatWebhookLogic extends Logic<
    EntitlementsRevenueCatWebhookLogicDeps,
    Record<string, never>
> {
    constructor(deps: EntitlementsRevenueCatWebhookLogicDeps) {
        super({ deps, initialState: {} })
    }

    async process(event: RevenueCatWebhookEvent): Promise<void> {
        if (
            event.type !== 'NON_RENEWING_PURCHASE' ||
            event.store !== 'APP_STORE'
        ) {
            return
        }

        if (
            event.environment !== 'PRODUCTION' &&
            !(
                this.deps.allowSandboxPurchases &&
                event.environment === 'SANDBOX'
            )
        ) {
            return
        }

        const productId = event.product_id?.trim() ?? ''
        if (!Object.hasOwn(APP_STORE_CREDIT_PACKS, productId)) {
            return
        }
        const { planId } =
            APP_STORE_CREDIT_PACKS[
                productId as keyof typeof APP_STORE_CREDIT_PACKS
            ]
        const pack = resolveBillingPlanCatalogEntry(planId)
        const transactionId = event.transaction_id?.trim()
        if (!pack || !transactionId) {
            throw new Error(
                `Invalid RevenueCat credit pack purchase for ${productId}`,
            )
        }

        const userIds = new Set([
            event.app_user_id,
            event.original_app_user_id,
            ...(event.aliases ?? []),
        ])
        for (const candidate of userIds) {
            if (
                typeof candidate !== 'string' ||
                !USER_ID_PATTERN.test(candidate)
            )
                continue

            const user = await this.deps.users.getUser(candidate)
            if (!user?.id) continue

            await this.deps.storage.entitlements.applyBillingWebhookEntitlements(
                {
                    provider: 'revenuecat',
                    eventKey: `app-store:${event.environment}:${transactionId}`,
                    eventType: event.type,
                    resourceId: transactionId,
                    userId: user.id,
                    productId,
                    usageBalancePaygMicrosDelta:
                        getBillingPlanIncludedUsageBalanceMicros(pack),
                    currentPlanId: pack.id,
                    status: 'active',
                    updatedAtMs: Date.now(),
                },
            )
            return
        }

        throw new Error(
            `Unable to resolve account for RevenueCat credit pack purchase ${transactionId}`,
        )
    }
}
