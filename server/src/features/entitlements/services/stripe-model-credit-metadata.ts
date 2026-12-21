import type { ModelCreditTopUpMetadata } from '../types'

export const STRIPE_MODEL_CREDIT_METADATA_KEYS = {
    kind: 'billing_kind',
    userId: 'user_id',
    purchaseId: 'purchase_id',
    creditAmountMicros: 'model_credit_amount_micros',
} as const

export const STRIPE_MODEL_CREDIT_TOP_UP_KIND = 'model_credit_topup'

const STRIPE_MODEL_CREDIT_CHECKOUT_EVENT_TYPES = new Set([
    'checkout.session.completed',
    'checkout.session.async_payment_succeeded',
    'checkout.session.async_payment_failed',
])

export function readStripeModelCreditMetadata(params: {
    eventType: string
    metadata: Record<string, string | undefined> | null | undefined
}): ModelCreditTopUpMetadata | null {
    const { eventType, metadata } = params
    if (
        !STRIPE_MODEL_CREDIT_CHECKOUT_EVENT_TYPES.has(eventType) ||
        metadata?.[STRIPE_MODEL_CREDIT_METADATA_KEYS.kind] !==
            STRIPE_MODEL_CREDIT_TOP_UP_KIND
    ) {
        return null
    }

    return {
        userId:
            metadata[STRIPE_MODEL_CREDIT_METADATA_KEYS.userId]?.trim() ?? '',
        purchaseId:
            metadata[STRIPE_MODEL_CREDIT_METADATA_KEYS.purchaseId]?.trim() ??
            '',
        creditAmountMicros: Number(
            metadata[STRIPE_MODEL_CREDIT_METADATA_KEYS.creditAmountMicros],
        ),
    }
}
