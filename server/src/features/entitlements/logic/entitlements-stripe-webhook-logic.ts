import { Effect } from "effect";
import type { StripeCreditPackCharge } from "../services/types";
import {
  getBillingPlanIncludedUsageBalanceMicros,
  isLifetimeBillingPlan,
  LEGACY_LIFETIME_BILLING_PLAN_ID,
} from "@app/common/features/core/utils/billing/billing-plan-catalog";
import { isCreditPackPlanId } from "@app/common/features/entitlements/types";
import { creditsToUsageMicros } from "@app/common/features/core/utils/billing/usage-balance";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendLogicProps } from "../../core/handlers/types";
import type { UsersAccountLogic } from "../../users/types";
import {
  resolveBillingPlanByPriceId,
  SAVED_CARD_PAYMENT_SOURCE,
} from "../utils/billing-catalog";
import type {
  ModelCreditStripeEventResult,
  StripeWebhookResource,
  StripePriceIds,
  StripeWebhookEvent,
} from "../types";
import { calculateCreditReversalMicros } from "../utils/calculate-credit-reversal-micros";

const STRIPE_CREDIT_PACK_DISPUTE_EVENT_TYPES = new Set([
  "charge.dispute.created",
  "charge.dispute.closed",
]);

function resolveCreditPackPaymentContext(
  charge: StripeCreditPackCharge | null,
  stripePriceIds: StripePriceIds,
) {
  if (!charge) return null;

  const priceId = charge.priceId?.trim();
  const pack = resolveBillingPlanByPriceId(priceId, stripePriceIds);
  if (!pack || !isCreditPackPlanId(pack.id)) {
    return null;
  }

  const resolvedChargeId = charge.chargeId?.trim();
  const chargeAmountCents = charge.chargeAmountCents;
  const refundedAmountCents = charge.refundedAmountCents;
  const currency = charge.currency?.trim().toLowerCase();
  const userId = charge.userId?.trim();
  const creditAmountMicros = getBillingPlanIncludedUsageBalanceMicros(pack);
  if (
    !resolvedChargeId ||
    typeof chargeAmountCents !== "number" ||
    !Number.isSafeInteger(chargeAmountCents) ||
    chargeAmountCents <= 0 ||
    typeof refundedAmountCents !== "number" ||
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
    );
  }

  return {
    chargeId: resolvedChargeId,
    chargeAmountCents,
    refundedAmountCents,
    currency,
    userId,
    packId: pack.id,
    creditAmountMicros,
  };
}

type EntitlementsStripeWebhookLogicDeps = BackendLogicProps<
  "entitlements",
  "stripe"
> & {
  users: Pick<UsersAccountLogic, "getEntitlement">;
  stripePriceIds: StripePriceIds;
  handleModelCreditStripeEvent: (params: {
    eventId: string;
    eventType: string;
    resource: StripeWebhookResource;
  }) => Effect.Effect<ModelCreditStripeEventResult, unknown>;
};

export class EntitlementsStripeWebhookLogic extends Logic<
  EntitlementsStripeWebhookLogicDeps,
  Record<string, never>
> {
  constructor(deps: EntitlementsStripeWebhookLogicDeps) {
    super({ deps, initialState: {} });
  }

  private readCurrentPlanId(userId: string) {
    return Effect.tryPromise({
      try: () => this.deps.users.getEntitlement(userId),
      catch: (error) => error,
    }).pipe(Effect.map((entitlement) => entitlement?.currentPlanId));
  }

  private applyLegacySubscription(params: {
    eventId: string;
    eventType: string;
    resourceId: string;
    userId: string;
    periodStart?: number | null;
  }): Effect.Effect<string, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { eventId, eventType, resourceId, userId, periodStart } = params;
      const priceIds = yield* Effect.tryPromise({
        try: () =>
          this.deps.services.stripe.getSubscriptionPriceIds(resourceId),
        catch: (error) => error,
      });
      const plan = priceIds
        .map((priceId) =>
          resolveBillingPlanByPriceId(priceId, this.deps.stripePriceIds),
        )
        .find((item) => item?.isSubscription);
      if (!plan) return "Ignored";

      const ended = eventType === "customer.subscription.deleted";
      if (!ended && !Number.isFinite(periodStart)) {
        return yield* Effect.fail(
          new Error(
            `Stripe subscription event ${eventId} is missing its billing period`,
          ),
        );
      }
      if (
        ended &&
        isLifetimeBillingPlan(yield* this.readCurrentPlanId(userId))
      ) {
        return "Ignored";
      }

      const applied =
        yield* this.deps.storage.entitlements.applyBillingWebhookEntitlements({
          eventKey: ended ? eventId : `${resourceId}:period:${periodStart}`,
          eventType,
          resourceId,
          userId,
          productId: priceIds[0] ?? null,
          setUsageBalanceSubscriptionMicros: ended
            ? 0
            : getBillingPlanIncludedUsageBalanceMicros(plan),
          status: ended ? "cancelled" : "active",
          subscriptionId: ended ? null : resourceId,
          currentPlanId: ended ? null : plan.id,
          updatedAtMs: Date.now(),
        });
      return applied ? "OK" : "Already processed";
    });
  }

  private readCreditPackPayment(chargeId: string) {
    return Effect.tryPromise({
      try: async () => {
        const getCharge = this.deps.services.stripe.getCreditPackCharge;
        if (!getCharge) {
          throw new Error(
            "Stripe credit-pack payment lookup is not configured",
          );
        }
        return resolveCreditPackPaymentContext(
          await getCharge(chargeId),
          this.deps.stripePriceIds,
        );
      },
      catch: (error) => error,
    });
  }

  private applyCreditPackReversal(params: {
    eventId: string;
    eventType: string;
    resourceId: string;
  }): Effect.Effect<string, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { eventId, eventType, resourceId } = params;

      if (eventType === "charge.refunded") {
        const payment = yield* this.readCreditPackPayment(resourceId);
        if (!payment) {
          return "Ignored";
        }
        if (payment.currency !== "usd") {
          return yield* Effect.fail(
            new Error("Stripe credit-pack payment must use USD"),
          );
        }

        const reversal =
          yield* this.deps.storage.entitlements.setCreditPackFundingReversal({
            provider: "stripe",
            chargeId: payment.chargeId,
            userId: payment.userId,
            productId: payment.packId,
            grantedMicros: payment.creditAmountMicros,
            reversalKey: `refunds:${payment.chargeId}`,
            cumulativeReversedMicros: calculateCreditReversalMicros({
              payment,
              reversedPaymentAmountCents: payment.refundedAmountCents,
            }),
            reason: "refund",
            updatedAtMs: Date.now(),
          });
        if (!reversal.success) {
          return yield* Effect.fail(
            new Error(
              `Could not reverse refunded credit pack: ${reversal.reason}`,
            ),
          );
        }

        return yield* this.claimReversalEvent({ ...params, payment });
      }

      const getDisputeContext = this.deps.services.stripe.getDisputeContext;
      if (!getDisputeContext) {
        return yield* Effect.fail(
          new Error("Stripe dispute lookup is not configured"),
        );
      }
      const dispute = yield* Effect.tryPromise({
        try: () => getDisputeContext(resourceId),
        catch: (error) => error,
      });
      const payment = yield* this.readCreditPackPayment(dispute.chargeId);
      if (!payment) {
        return "Ignored";
      }
      if (
        payment.currency !== "usd" ||
        dispute.currency !== "usd" ||
        !Number.isSafeInteger(dispute.amountCents) ||
        dispute.amountCents <= 0
      ) {
        return yield* Effect.fail(
          new Error("Stripe dispute has an invalid amount or currency"),
        );
      }

      const disputeWasRestored = ["won", "warning_closed"].includes(
        dispute.status,
      );
      const reversal =
        yield* this.deps.storage.entitlements.setCreditPackFundingReversal({
          provider: "stripe",
          chargeId: payment.chargeId,
          userId: payment.userId,
          productId: payment.packId,
          grantedMicros: payment.creditAmountMicros,
          reversalKey: `dispute:${resourceId}`,
          cumulativeReversedMicros: disputeWasRestored
            ? 0
            : calculateCreditReversalMicros({
                payment,
                reversedPaymentAmountCents: dispute.amountCents,
              }),
          reason: "dispute",
          updatedAtMs: Date.now(),
        });
      if (!reversal.success) {
        return yield* Effect.fail(
          new Error(
            `Could not update disputed credit pack: ${reversal.reason}`,
          ),
        );
      }

      return yield* this.claimReversalEvent({ ...params, payment });
    });
  }

  private claimReversalEvent(params: {
    eventId: string;
    eventType: string;
    resourceId: string;
    payment: { userId: string; packId: string };
  }): Effect.Effect<string, unknown> {
    return Effect.suspend(() =>
      this.deps.storage.entitlements.claimBillingWebhookEvent({
        provider: "stripe",
        eventKey: params.eventId,
        eventType: params.eventType,
        resourceId: params.resourceId,
        userId: params.payment.userId,
        productId: params.payment.packId,
        processedAt: new Date().toISOString(),
      }),
    ).pipe(Effect.map((claimed) => (claimed ? "OK" : "Already processed")));
  }

  /** One accepted delivery. It runs to its end, so Stripe learns its result. */
  process(event: StripeWebhookEvent): Effect.Effect<string, unknown> {
    return this.applyEvent(event).pipe(Effect.uninterruptible);
  }

  private applyEvent(
    event: StripeWebhookEvent,
  ): Effect.Effect<string, unknown> {
    return Effect.gen({ self: this }, function* () {
      const eventId = event.id?.trim();
      const eventType = event.type?.trim();
      const resource = event.data?.object;
      const resourceId = resource?.id?.trim();
      const userId =
        resource?.metadata?.user_id?.trim() ||
        resource?.client_reference_id?.trim() ||
        null;
      if (!eventId || !eventType || !resource || !resourceId) {
        return "Ignored";
      }

      const modelCreditEvent = yield* this.deps.handleModelCreditStripeEvent({
        eventId,
        eventType,
        resource,
      });
      if (modelCreditEvent.handled) {
        if (modelCreditEvent.shouldClaimEvent) {
          const didClaimEvent =
            yield* this.deps.storage.entitlements.claimBillingWebhookEvent({
              provider: "stripe",
              eventKey: eventId,
              eventType,
              resourceId,
              userId: modelCreditEvent.userId,
              productId: modelCreditEvent.productId,
              processedAt: new Date().toISOString(),
            });
          if (!didClaimEvent) {
            return "Already processed";
          }
        }

        return modelCreditEvent.responseMessage;
      }

      if (
        eventType === "charge.refunded" ||
        STRIPE_CREDIT_PACK_DISPUTE_EVENT_TYPES.has(eventType)
      ) {
        return yield* this.applyCreditPackReversal({
          eventId,
          eventType,
          resourceId,
        });
      }

      if (userId && eventType.startsWith("customer.subscription.")) {
        return yield* this.applyLegacySubscription({
          eventId,
          eventType,
          resourceId,
          userId,
          periodStart:
            resource.current_period_start ??
            resource.items?.data?.[0]?.current_period_start,
        });
      }

      const agentic =
        eventType === "payment_intent.succeeded" &&
        resource.metadata?.source === "agentic-commerce";
      // Saved-card payments add their credits in checkout; this catches
      // one whose request failed after Stripe took the payment.
      const savedCard =
        eventType === "payment_intent.succeeded" &&
        resource.metadata?.source === SAVED_CARD_PAYMENT_SOURCE;
      const checkout =
        eventType === "checkout.session.completed" ||
        eventType === "checkout.session.async_payment_succeeded";
      if (
        !agentic &&
        !savedCard &&
        (!checkout || resource.payment_status !== "paid")
      ) {
        return "Ignored";
      }

      const priceId = resource.metadata?.price_id;
      const pack = resolveBillingPlanByPriceId(
        priceId,
        this.deps.stripePriceIds,
      );
      if (pack && isCreditPackPlanId(pack.id)) {
        const amountCents =
          agentic || savedCard ? resource.amount : resource.amount_subtotal;
        if (
          !userId ||
          resource.currency !== "usd" ||
          amountCents !== pack.amount * 100
        ) {
          return yield* Effect.fail(
            new Error(`Invalid Stripe credit pack payment ${resourceId}`),
          );
        }

        const existingPlanId = yield* this.readCurrentPlanId(userId);
        const applied =
          yield* this.deps.storage.entitlements.applyBillingWebhookEntitlements(
            {
              provider: agentic ? "stripe-agentic-commerce" : "stripe",
              eventKey: resourceId,
              eventType,
              resourceId,
              userId,
              productId: pack.id,
              usageBalancePaygMicrosDelta:
                getBillingPlanIncludedUsageBalanceMicros(pack),
              currentPlanId:
                existingPlanId == null || isCreditPackPlanId(existingPlanId)
                  ? pack.id
                  : null,
              status: "active",
              updatedAtMs: Date.now(),
            },
          );
        return applied ? "OK" : "Already processed";
      }

      if (!checkout || !userId) {
        return "Ignored";
      }

      const priceIds = yield* Effect.tryPromise({
        try: () =>
          this.deps.services.stripe.getCheckoutSessionPriceIds(resourceId),
        catch: (error) => error,
      });
      const legacyPlan = priceIds
        .map((id) => resolveBillingPlanByPriceId(id, this.deps.stripePriceIds))
        .find(
          (plan) =>
            plan &&
            (plan.isSubscription ||
              isLifetimeBillingPlan(plan.id) ||
              plan.grantsSelfHostPreorder),
        );
      if (!legacyPlan) {
        return "Ignored";
      }

      const applied =
        yield* this.deps.storage.entitlements.applyBillingWebhookEntitlements({
          eventKey:
            eventType === "checkout.session.completed" ? eventId : resourceId,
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
          status: "active",
          updatedAtMs: Date.now(),
        });
      return applied ? "OK" : "Already processed";
    });
  }
}
