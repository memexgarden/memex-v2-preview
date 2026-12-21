import { calculateCreditReversalMicros } from '../utils/calculate-credit-reversal-micros'
import type { ModelCreditTopUpUsd } from '@app/common/features/entitlements/types'
import {
    MODEL_CREDIT_TOP_UP_PRESET_MICROS,
    USD_MICROS_PER_USD,
} from '@app/common/features/entitlements/ai-billing'
import { Logic } from '@app/common/features/core/logic/logic'
import type { BackendLogicProps } from '../../../functions/types'
import type { StripeModelCreditPaymentContext } from '../services'
import type {
    ModelCreditStripeEventResult,
    ModelCreditTopUpMetadata,
    StripeModelCreditWebhookResource,
} from '../types'

const PURCHASE_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/
const STRIPE_MODEL_CREDIT_DISPUTE_EVENT_TYPES = new Set([
    'charge.dispute.created',
    'charge.dispute.closed',
])

export function isModelCreditTopUpUsd(
    amountUsd: unknown,
): amountUsd is ModelCreditTopUpUsd {
    return (
        typeof amountUsd === 'number' &&
        MODEL_CREDIT_TOP_UP_PRESET_MICROS.some(
            (presetMicros) => presetMicros === amountUsd * USD_MICROS_PER_USD,
        )
    )
}

function assertValidModelCreditTopUp(metadata: ModelCreditTopUpMetadata): void {
    const { userId, purchaseId, creditAmountMicros } = metadata
    if (
        !userId ||
        !PURCHASE_ID_PATTERN.test(purchaseId) ||
        !Number.isSafeInteger(creditAmountMicros) ||
        !MODEL_CREDIT_TOP_UP_PRESET_MICROS.some(
            (presetMicros) => presetMicros === creditAmountMicros,
        )
    ) {
        throw new Error('Stripe model-credit metadata is invalid')
    }
}

export function assertPaidModelCreditCheckout(params: {
    resource: StripeModelCreditWebhookResource
    metadata: ModelCreditTopUpMetadata
}): void {
    const expectedSubtotalCents =
        params.metadata.creditAmountMicros / (USD_MICROS_PER_USD / 100)
    if (
        params.resource.payment_status !== 'paid' ||
        params.resource.currency?.trim().toLowerCase() !== 'usd' ||
        params.resource.amount_subtotal !== expectedSubtotalCents
    ) {
        throw new Error(
            'Paid Stripe model-credit checkout does not match its configured credit amount',
        )
    }
}

function resolveStripeExpandableId(
    value: string | { id?: string } | null | undefined,
): string | null {
    const id = typeof value === 'string' ? value : (value?.id ?? undefined)
    const normalizedId = id?.trim()
    return normalizedId ? normalizedId : null
}

function processedModelCreditEvent(params: {
    userId: string
    creditAmountMicros: number
}): ModelCreditStripeEventResult {
    return {
        handled: true,
        shouldClaimEvent: true,
        userId: params.userId,
        productId: `model-credits-${params.creditAmountMicros}`,
        responseMessage: 'OK',
    }
}

const getStripeFundingKey = (params: {
    userId: string
    purchaseId: string
}): string => `${params.userId}:${params.purchaseId}`

type ModelCreditTopUpsLogicDeps = BackendLogicProps<'entitlements', 'stripe'>

export class ModelCreditTopUpsLogic extends Logic<
    ModelCreditTopUpsLogicDeps,
    Record<string, never>
> {
    constructor(deps: ModelCreditTopUpsLogicDeps) {
        super({ deps, initialState: {} })
    }

    private async getModelCreditPaymentContext(
        chargeId: string,
    ): Promise<StripeModelCreditPaymentContext | null> {
        const getPaymentContext =
            this.deps.services.stripe.getModelCreditPaymentContextForCharge
        if (!getPaymentContext) {
            throw new Error(
                'Stripe model-credit payment lookup is not configured',
            )
        }

        return getPaymentContext(chargeId)
    }

    async handleModelCreditStripeEvent(params: {
        eventId: string
        eventType: string
        resource: StripeModelCreditWebhookResource
        metadata: ModelCreditTopUpMetadata | null
    }): Promise<ModelCreditStripeEventResult> {
        const { metadata } = params
        if (metadata) {
            assertValidModelCreditTopUp(metadata)

            if (params.eventType === 'checkout.session.async_payment_failed') {
                return processedModelCreditEvent(metadata)
            }
            if (params.resource.payment_status !== 'paid') {
                return {
                    handled: true,
                    shouldClaimEvent: false,
                    userId: metadata.userId,
                    productId: `model-credits-${metadata.creditAmountMicros}`,
                    responseMessage: 'Payment pending',
                }
            }

            assertPaidModelCreditCheckout({
                resource: params.resource,
                metadata,
            })
            const checkoutSessionId = params.resource.id?.trim()
            const paymentIntentId = resolveStripeExpandableId(
                params.resource.payment_intent,
            )
            if (!checkoutSessionId || !paymentIntentId) {
                throw new Error(
                    'Stripe model-credit checkout is missing its session or payment ID',
                )
            }

            const funding =
                await this.deps.storage.entitlements.grantModelCredits({
                    userId: metadata.userId,
                    provider: 'stripe',
                    fundingKey: getStripeFundingKey(metadata),
                    providerPaymentId: paymentIntentId,
                    amountMicros: metadata.creditAmountMicros,
                    metadata: {
                        checkoutSessionId,
                        paymentIntentId,
                        stripeEventId: params.eventId,
                    },
                })
            if (!funding.success) {
                throw new Error(
                    `Could not grant model credits: ${funding.reason}`,
                )
            }

            return processedModelCreditEvent(metadata)
        }

        if (params.eventType === 'charge.refunded') {
            const chargeId = params.resource.id?.trim()
            if (!chargeId) {
                throw new Error('Stripe refund event is missing its charge ID')
            }

            const payment = await this.getModelCreditPaymentContext(chargeId)
            if (!payment) {
                return {
                    handled: false,
                    shouldClaimEvent: false,
                    userId: null,
                    productId: null,
                    responseMessage: 'Ignored',
                }
            }
            if (payment.currency !== 'usd') {
                throw new Error('Stripe model-credit payment must use USD')
            }

            const cumulativeReversedMicros = calculateCreditReversalMicros({
                payment,
                reversedPaymentAmountCents: payment.refundedAmountCents,
            })
            const reversal =
                await this.deps.storage.entitlements.setFundingReversal({
                    provider: 'stripe',
                    fundingKey: getStripeFundingKey(payment),
                    reversalKey: `refunds:${payment.chargeId}`,
                    cumulativeReversedMicros,
                    reason: 'refund',
                })
            if (!reversal.success) {
                throw new Error(
                    `Could not reverse refunded model credits: ${reversal.reason}`,
                )
            }

            return processedModelCreditEvent(payment)
        }

        if (!STRIPE_MODEL_CREDIT_DISPUTE_EVENT_TYPES.has(params.eventType)) {
            return {
                handled: false,
                shouldClaimEvent: false,
                userId: null,
                productId: null,
                responseMessage: 'Ignored',
            }
        }

        const disputeId = params.resource.id?.trim()
        if (!disputeId) {
            throw new Error('Stripe dispute event is missing its dispute ID')
        }
        const getDisputeContext = this.deps.services.stripe.getDisputeContext
        if (!getDisputeContext) {
            throw new Error('Stripe dispute lookup is not configured')
        }
        const dispute = await getDisputeContext(disputeId)

        const payment = await this.getModelCreditPaymentContext(
            dispute.chargeId,
        )
        if (!payment) {
            return {
                handled: false,
                shouldClaimEvent: false,
                userId: null,
                productId: null,
                responseMessage: 'Ignored',
            }
        }
        if (
            dispute.currency !== 'usd' ||
            !Number.isSafeInteger(dispute.amountCents) ||
            dispute.amountCents <= 0
        ) {
            throw new Error('Stripe dispute has an invalid amount or currency')
        }

        const disputeWasRestored = ['won', 'warning_closed'].includes(
            dispute.status,
        )

        const cumulativeReversedMicros = disputeWasRestored
            ? 0
            : calculateCreditReversalMicros({
                  payment,
                  reversedPaymentAmountCents: dispute.amountCents,
              })
        const reversal =
            await this.deps.storage.entitlements.setFundingReversal({
                provider: 'stripe',
                fundingKey: getStripeFundingKey(payment),
                reversalKey: `dispute:${disputeId}`,
                cumulativeReversedMicros,
                reason: 'dispute',
            })
        if (!reversal.success) {
            throw new Error(
                `Could not update disputed model credits: ${reversal.reason}`,
            )
        }

        return processedModelCreditEvent(payment)
    }

    async createModelCreditTopUpCheckout(params: {
        userId: string
        email?: string
        amountUsd: unknown
        purchaseId: unknown
    }): Promise<{ checkoutUrl: string }> {
        if (!isModelCreditTopUpUsd(params.amountUsd)) {
            throw new Error(
                'Model-credit top-up must be $10, $25, $50, or $100',
            )
        }

        const purchaseId =
            typeof params.purchaseId === 'string'
                ? params.purchaseId.trim()
                : ''
        if (!PURCHASE_ID_PATTERN.test(purchaseId)) {
            throw new Error(
                'purchaseId must be an 8-128 character identifier containing only letters, numbers, underscores, or hyphens',
            )
        }

        const createCheckout =
            this.deps.services.stripe.createModelCreditCheckout
        if (!createCheckout) {
            throw new Error('Model-credit checkout is not configured')
        }

        return createCheckout({
            userId: params.userId,
            ...(params.email ? { email: params.email } : {}),
            purchaseId,
            creditAmountMicros: params.amountUsd * USD_MICROS_PER_USD,
        })
    }
}
