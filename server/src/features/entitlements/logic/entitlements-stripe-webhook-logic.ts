import type { StripeCreditPackCharge } from '../services'
import {
    getBillingPlanIncludedUsageBalanceMicros,
    isCreditPackPlanId,
    isLifetimeBillingPlan,
    LEGACY_LIFETIME_BILLING_PLAN_ID,
} from '@app/common/features/entitlements/plan-catalog'
import { creditsToUsageMicros } from '@app/common/features/entitlements/utils/usage-balance'
import { Logic } from '@app/common/features/core/logic/logic'
import type { BackendLogicProps } from '../../../functions/types'
import type { UsersAccountLogic } from '../../users/types'
import {
    resolveBillingPlanByPriceId,
    SAVED_CARD_PAYMENT_SOURCE,
    type StripePriceIds,
} from '../billing-catalog'
import type {
    ModelCreditStripeEventResult,
    StripeWebhookResource,
} from '../types'
import { calculateCreditReversalMicros } from '../utils/calculate-credit-reversal-micros'

const STRIPE_CREDIT_PACK_DISPUTE_EVENT_TYPES = new Set([
    'charge.dispute.created',
    'charge.dispute.closed',
])

export interface StripeWebhookEvent {
    id?: string
    type?: string
    data?: { object?: StripeWebhookResource }
}

function resolveCreditPackPaymentContext(
    charge: StripeCreditPackCharge | null,
    stripePriceIds: StripePriceIds,
) {
    if (!charge) return null

    const priceId = charge.priceId?.trim()
    const pack = resolveBillingPlanByPriceId(priceId, stripePriceIds)
    if (!pack || !isCreditPackPlanId(pack.id)) {
        return null
    }

    const resolvedChargeId = charge.chargeId?.trim()
    const chargeAmountCents = charge.chargeAmountCents
    const refundedAmountCents = charge.refundedAmountCents
    const currency = charge.currency?.trim().toLowerCase()
    const userId = charge.userId?.trim()
    const creditAmountMicros = getBillingPlanIncludedUsageBalanceMicros(pack)
    if (
        !resolvedChargeId ||
        typeof chargeAmountCents !== 'number' ||
        !Number.isSafeInteger(chargeAmountCents) ||
        chargeAmountCents <= 0 ||
        typeof refundedAmountCents !== 'number' ||
        !Number.isSafeInteger(refundedAmountCents) ||
        refundedAmountCents < 0 ||
        refundedAmountCents > chargeAmountCents ||
        !currency ||
        !userId ||
        !Number.isSafeInteger(creditAmountMicros) ||
        creditAmountMicros <= 0
    ) {
        throw new Error(
            `Stripe charge "${charge.requestedChargeId}" has invalid credit-pack metadata`,
        )
    }

    return {
        chargeId: resolvedChargeId,
        chargeAmountCents,
        refundedAmountCents,
        currency,
        userId,
        packId: pack.id,
        creditAmountMicros,
    }
}

type EntitlementsStripeWebhookLogicDeps = BackendLogicProps<
    'entitlements',
    'stripe'
> & {
    users: Pick<UsersAccountLogic, 'getEntitlement'>
    stripePriceIds: StripePriceIds
    handleModelCreditStripeEvent: (params: {
        eventId: string
        eventType: string
        resource: StripeWebhookResource
    }) => Promise<ModelCreditStripeEventResult>
}

export class EntitlementsStripeWebhookLogic extends Logic<
    EntitlementsStripeWebhookLogicDeps,
    Record<string, never>
> {
    constructor(deps: EntitlementsStripeWebhookLogicDeps) {
        super({ deps, initialState: {} })
    }

    private async applyLegacySubscription(params: {
        eventId: string
        eventType: string
        resourceId: string
        userId: string
        periodStart?: number | null
    }): Promise<string> {
        const { eventId, eventType, resourceId, userId, periodStart } = params
        const stripe = this.deps.services.stripe
        const priceIds = await stripe.getSubscriptionPriceIds(resourceId)
        const plan = priceIds
            .map((priceId) =>
                resolveBillingPlanByPriceId(priceId, this.deps.stripePriceIds),
            )
            .find((item) => item?.isSubscription)
        if (!plan) return 'Ignored'

        const ended = eventType === 'customer.subscription.deleted'
        if (!ended && !Number.isFinite(periodStart)) {
            throw new Error(
                `Stripe subscription event ${eventId} is missing its billing period`,
            )
        }
        if (
            ended &&
            isLifetimeBillingPlan(
                (await this.deps.users.getEntitlement(userId))?.currentPlanId,
            )
        ) {
            return 'Ignored'
        }

        const applied =
            await this.deps.storage.entitlements.applyBillingWebhookEntitlements(
                {
                    eventKey: ended
                        ? eventId
                        : `${resourceId}:period:${periodStart}`,
                    eventType,
                    resourceId,
                    userId,
                    productId: priceIds[0] ?? null,
                    setUsageBalanceSubscriptionMicros: ended
                        ? 0
                        : getBillingPlanIncludedUsageBalanceMicros(plan),
                    status: ended ? 'cancelled' : 'active',
                    subscriptionId: ended ? null : resourceId,
                    currentPlanId: ended ? null : plan.id,
                    updatedAtMs: Date.now(),
                },
            )
        return applied ? 'OK' : 'Already processed'
    }

    private async applyCreditPackReversal(params: {
        eventId: string
        eventType: string
        resourceId: string
    }): Promise<string> {
        const { eventId, eventType, resourceId } = params
        const getCharge = this.deps.services.stripe.getCreditPackCharge
        if (!getCharge) {
            throw new Error(
                'Stripe credit-pack payment lookup is not configured',
            )
        }

        if (eventType === 'charge.refunded') {
            const payment = resolveCreditPackPaymentContext(
                await getCharge(resourceId),
                this.deps.stripePriceIds,
            )
            if (!payment) {
                return 'Ignored'
            }
            if (payment.currency !== 'usd') {
                throw new Error('Stripe credit-pack payment must use USD')
            }

            const cumulativeReversedMicros = calculateCreditReversalMicros({
                payment,
                reversedPaymentAmountCents: payment.refundedAmountCents,
            })
            const reversal =
                await this.deps.storage.entitlements.setCreditPackFundingReversal(
                    {
                        provider: 'stripe',
                        chargeId: payment.chargeId,
                        userId: payment.userId,
                        productId: payment.packId,
                        grantedMicros: payment.creditAmountMicros,
                        reversalKey: `refunds:${payment.chargeId}`,
                        cumulativeReversedMicros,
                        reason: 'refund',
                        updatedAtMs: Date.now(),
                    },
                )
            if (!reversal.success) {
                throw new Error(
                    `Could not reverse refunded credit pack: ${reversal.reason}`,
                )
            }

            const didClaimEvent =
                await this.deps.storage.entitlements.claimBillingWebhookEvent({
                    provider: 'stripe',
                    eventKey: eventId,
                    eventType,
                    resourceId,
                    userId: payment.userId,
                    productId: payment.packId,
                    processedAt: new Date().toISOString(),
                })
            return didClaimEvent ? 'OK' : 'Already processed'
        }

        const getDisputeContext = this.deps.services.stripe.getDisputeContext
        if (!getDisputeContext) {
            throw new Error('Stripe dispute lookup is not configured')
        }
        const dispute = await getDisputeContext(resourceId)
        const payment = resolveCreditPackPaymentContext(
            await getCharge(dispute.chargeId),
            this.deps.stripePriceIds,
        )
        if (!payment) {
            return 'Ignored'
        }
        if (
            payment.currency !== 'usd' ||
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
            await this.deps.storage.entitlements.setCreditPackFundingReversal({
                provider: 'stripe',
                chargeId: payment.chargeId,
                userId: payment.userId,
                productId: payment.packId,
                grantedMicros: payment.creditAmountMicros,
                reversalKey: `dispute:${resourceId}`,
                cumulativeReversedMicros,
                reason: 'dispute',
                updatedAtMs: Date.now(),
            })
        if (!reversal.success) {
            throw new Error(
                `Could not update disputed credit pack: ${reversal.reason}`,
            )
        }

        const didClaimEvent =
            await this.deps.storage.entitlements.claimBillingWebhookEvent({
                provider: 'stripe',
                eventKey: eventId,
                eventType,
                resourceId,
                userId: payment.userId,
                productId: payment.packId,
                processedAt: new Date().toISOString(),
            })
        return didClaimEvent ? 'OK' : 'Already processed'
    }

    async process(event: StripeWebhookEvent): Promise<string> {
        const eventId = event.id?.trim()
        const eventType = event.type?.trim()
        const resource = event.data?.object
        const resourceId = resource?.id?.trim()
        const userId =
            resource?.metadata?.user_id?.trim() ||
            resource?.client_reference_id?.trim() ||
            null
        if (!eventId || !eventType || !resource || !resourceId) {
            return 'Ignored'
        }

        const modelCreditEvent = await this.deps.handleModelCreditStripeEvent({
            eventId,
            eventType,
            resource,
        })
        if (modelCreditEvent.handled) {
            if (modelCreditEvent.shouldClaimEvent) {
                const didClaimEvent =
                    await this.deps.storage.entitlements.claimBillingWebhookEvent(
                        {
                            provider: 'stripe',
                            eventKey: eventId,
                            eventType,
                            resourceId,
                            userId: modelCreditEvent.userId,
                            productId: modelCreditEvent.productId,
                            processedAt: new Date().toISOString(),
                        },
                    )
                if (!didClaimEvent) {
                    return 'Already processed'
                }
            }

            return modelCreditEvent.responseMessage
        }

        if (
            eventType === 'charge.refunded' ||
            STRIPE_CREDIT_PACK_DISPUTE_EVENT_TYPES.has(eventType)
        ) {
            return this.applyCreditPackReversal({
                eventId,
                eventType,
                resourceId,
            })
        }

        if (userId && eventType.startsWith('customer.subscription.')) {
            return this.applyLegacySubscription({
                eventId,
                eventType,
                resourceId,
                userId,
                periodStart:
                    resource.current_period_start ??
                    resource.items?.data?.[0]?.current_period_start,
            })
        }

        const agentic =
            eventType === 'payment_intent.succeeded' &&
            resource.metadata?.source === 'agentic-commerce'
        // Saved-card payments add their credits in checkout; this catches
        // one whose request failed after Stripe took the payment.
        const savedCard =
            eventType === 'payment_intent.succeeded' &&
            resource.metadata?.source === SAVED_CARD_PAYMENT_SOURCE
        const checkout =
            eventType === 'checkout.session.completed' ||
            eventType === 'checkout.session.async_payment_succeeded'
        if (
            !agentic &&
            !savedCard &&
            (!checkout || resource.payment_status !== 'paid')
        ) {
            return 'Ignored'
        }

        const priceId = resource.metadata?.price_id
        const pack = resolveBillingPlanByPriceId(
            priceId,
            this.deps.stripePriceIds,
        )
        if (pack && isCreditPackPlanId(pack.id)) {
            const amountCents =
                agentic || savedCard
                    ? resource.amount
                    : resource.amount_subtotal
            if (
                !userId ||
                resource.currency !== 'usd' ||
                amountCents !== pack.amount * 100
            ) {
                throw new Error(
                    `Invalid Stripe credit pack payment ${resourceId}`,
                )
            }

            const existingPlanId = (
                await this.deps.users.getEntitlement(userId)
            )?.currentPlanId

            const applied =
                await this.deps.storage.entitlements.applyBillingWebhookEntitlements(
                    {
                        provider: agentic
                            ? 'stripe-agentic-commerce'
                            : 'stripe',
                        eventKey: resourceId,
                        eventType,
                        resourceId,
                        userId,
                        productId: pack.id,
                        usageBalancePaygMicrosDelta:
                            getBillingPlanIncludedUsageBalanceMicros(pack),
                        currentPlanId:
                            existingPlanId == null ||
                            isCreditPackPlanId(existingPlanId)
                                ? pack.id
                                : null,
                        status: 'active',
                        updatedAtMs: Date.now(),
                    },
                )
            return applied ? 'OK' : 'Already processed'
        }

        if (!checkout || !userId) {
            return 'Ignored'
        }

        const priceIds =
            await this.deps.services.stripe.getCheckoutSessionPriceIds(
                resourceId,
            )
        const legacyPlan = priceIds
            .map((id) =>
                resolveBillingPlanByPriceId(id, this.deps.stripePriceIds),
            )
            .find(
                (plan) =>
                    plan &&
                    (plan.isSubscription ||
                        isLifetimeBillingPlan(plan.id) ||
                        plan.grantsSelfHostPreorder),
            )
        if (!legacyPlan) {
            return 'Ignored'
        }

        const applied =
            await this.deps.storage.entitlements.applyBillingWebhookEntitlements(
                {
                    eventKey:
                        eventType === 'checkout.session.completed'
                            ? eventId
                            : resourceId,
                    eventType,
                    resourceId,
                    userId,
                    productId: priceIds[0] ?? null,
                    setUsageBalanceSubscriptionMicros: isLifetimeBillingPlan(
                        legacyPlan.id,
                    )
                        ? creditsToUsageMicros(
                              legacyPlan.id === LEGACY_LIFETIME_BILLING_PLAN_ID
                                  ? 10_000
                                  : 2_000,
                          )
                        : null,
                    currentPlanId: legacyPlan.id,
                    selfHostPreorderedAtMs: legacyPlan.grantsSelfHostPreorder
                        ? Date.now()
                        : null,
                    status: 'active',
                    updatedAtMs: Date.now(),
                },
            )
        return applied ? 'OK' : 'Already processed'
    }
}
