import type { ContentBillingLogic } from './logic/content-billing-logic'
import type { V1SubscriberGrantLogic } from './logic/v1-subscriber-grant-logic'

export * from '@app/common/features/entitlements/types'

export type EntitlementsAiBillingStorage = Pick<
    import('./storage/entitlements-storage').EntitlementsStorage,
    'grantModelCredits' | 'setFundingReversal'
>
export interface StripeModelCreditWebhookResource {
    id?: string
    amount_subtotal?: number | null
    currency?: string | null
    payment_intent?: string | { id?: string } | null
    payment_status?: string | null
}

export interface StripeWebhookResource extends StripeModelCreditWebhookResource {
    amount?: number | null
    charge?: string | { id?: string } | null
    client_reference_id?: string | null
    current_period_start?: number | null
    customer_email?: string | null
    items?: { data?: Array<{ current_period_start?: number }> }
    metadata?: Record<string, string | undefined> | null
    status?: string | null
}

export interface ModelCreditTopUpMetadata {
    userId: string
    purchaseId: string
    creditAmountMicros: number
}

export interface ModelCreditStripeEventResult {
    handled: boolean
    shouldClaimEvent: boolean
    userId: string | null
    productId: string | null
    responseMessage: string
}

export type GrantV1Subscriber = V1SubscriberGrantLogic['grantIfEligible']

export type ContentBillingWorkflow = Pick<
    ContentBillingLogic,
    | 'getTotalRemainingUsageBalanceMicros'
    | 'resolveLibrarySaveChargeMicros'
    | 'getMaxBillablePdfPages'
    | 'assertCanStartSaveStep'
    | 'chargeUsageBalance'
>
