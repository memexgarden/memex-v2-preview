import { Effect } from "effect";
import { calculateCreditReversalMicros } from "../utils/calculate-credit-reversal-micros";
import type { ModelCreditTopUpUsd } from "@app/common/features/entitlements/types";
import {
  MODEL_CREDIT_TOP_UP_PRESET_MICROS,
  USD_MICROS_PER_USD,
} from "@app/common/features/core/utils/billing/ai-billing";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendLogicProps } from "../../core/handlers/types";
import type { StripeModelCreditPaymentContext } from "../services/types";
import type {
  ModelCreditStripeEventResult,
  ModelCreditTopUpMetadata,
  StripeModelCreditWebhookResource,
} from "../types";

const PURCHASE_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
const STRIPE_MODEL_CREDIT_DISPUTE_EVENT_TYPES = new Set([
  "charge.dispute.created",
  "charge.dispute.closed",
]);

function isModelCreditTopUpUsd(
  amountUsd: unknown,
): amountUsd is ModelCreditTopUpUsd {
  return (
    typeof amountUsd === "number" &&
    MODEL_CREDIT_TOP_UP_PRESET_MICROS.some(
      (presetMicros) => presetMicros === amountUsd * USD_MICROS_PER_USD,
    )
  );
}

function assertValidModelCreditTopUp(metadata: ModelCreditTopUpMetadata): void {
  const { userId, purchaseId, creditAmountMicros } = metadata;
  if (
    !userId ||
    !PURCHASE_ID_PATTERN.test(purchaseId) ||
    !Number.isSafeInteger(creditAmountMicros) ||
    !MODEL_CREDIT_TOP_UP_PRESET_MICROS.some(
      (presetMicros) => presetMicros === creditAmountMicros,
    )
  ) {
    throw new Error("Stripe model-credit metadata is invalid");
  }
}

function assertPaidModelCreditCheckout(params: {
  resource: StripeModelCreditWebhookResource;
  metadata: ModelCreditTopUpMetadata;
}): void {
  const expectedSubtotalCents =
    params.metadata.creditAmountMicros / (USD_MICROS_PER_USD / 100);
  if (
    params.resource.payment_status !== "paid" ||
    params.resource.currency?.trim().toLowerCase() !== "usd" ||
    params.resource.amount_subtotal !== expectedSubtotalCents
  ) {
    throw new Error(
      "Paid Stripe model-credit checkout does not match its configured credit amount",
    );
  }
}

function resolveStripeExpandableId(
  value: string | { id?: string } | null | undefined,
): string | null {
  const id = typeof value === "string" ? value : (value?.id ?? undefined);
  const normalizedId = id?.trim();
  return normalizedId ? normalizedId : null;
}

function processedModelCreditEvent(params: {
  userId: string;
  creditAmountMicros: number;
}): ModelCreditStripeEventResult {
  return {
    handled: true,
    shouldClaimEvent: true,
    userId: params.userId,
    productId: `model-credits-${params.creditAmountMicros}`,
    responseMessage: "OK",
  };
}

const IGNORED_MODEL_CREDIT_EVENT: ModelCreditStripeEventResult = {
  handled: false,
  shouldClaimEvent: false,
  userId: null,
  productId: null,
  responseMessage: "Ignored",
};

const getStripeFundingKey = (params: {
  userId: string;
  purchaseId: string;
}): string => `${params.userId}:${params.purchaseId}`;

type ModelCreditTopUpsLogicDeps = BackendLogicProps<"entitlements", "stripe">;

export class ModelCreditTopUpsLogic extends Logic<
  ModelCreditTopUpsLogicDeps,
  Record<string, never>
> {
  constructor(deps: ModelCreditTopUpsLogicDeps) {
    super({ deps, initialState: {} });
  }

  private getModelCreditPaymentContext(
    chargeId: string,
  ): Effect.Effect<StripeModelCreditPaymentContext | null, unknown> {
    const getPaymentContext =
      this.deps.services.stripe.getModelCreditPaymentContextForCharge;
    if (!getPaymentContext) {
      return Effect.fail(
        new Error("Stripe model-credit payment lookup is not configured"),
      );
    }

    return Effect.tryPromise({
      try: () => getPaymentContext(chargeId),
      catch: (error) => error,
    });
  }

  handleModelCreditStripeEvent(params: {
    eventId: string;
    eventType: string;
    resource: StripeModelCreditWebhookResource;
    metadata: ModelCreditTopUpMetadata | null;
  }): Effect.Effect<ModelCreditStripeEventResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { metadata } = params;
      if (metadata) {
        return yield* this.grantPaidTopUp({ ...params, metadata });
      }

      if (params.eventType === "charge.refunded") {
        const chargeId = params.resource.id?.trim();
        if (!chargeId) {
          return yield* Effect.fail(
            new Error("Stripe refund event is missing its charge ID"),
          );
        }

        const payment = yield* this.getModelCreditPaymentContext(chargeId);
        if (!payment) {
          return IGNORED_MODEL_CREDIT_EVENT;
        }
        if (payment.currency !== "usd") {
          return yield* Effect.fail(
            new Error("Stripe model-credit payment must use USD"),
          );
        }

        const reversal =
          yield* this.deps.storage.entitlements.setFundingReversal({
            provider: "stripe",
            fundingKey: getStripeFundingKey(payment),
            reversalKey: `refunds:${payment.chargeId}`,
            cumulativeReversedMicros: calculateCreditReversalMicros({
              payment,
              reversedPaymentAmountCents: payment.refundedAmountCents,
            }),
            reason: "refund",
          });
        if (!reversal.success) {
          return yield* Effect.fail(
            new Error(
              `Could not reverse refunded model credits: ${reversal.reason}`,
            ),
          );
        }

        return processedModelCreditEvent(payment);
      }

      if (!STRIPE_MODEL_CREDIT_DISPUTE_EVENT_TYPES.has(params.eventType)) {
        return IGNORED_MODEL_CREDIT_EVENT;
      }

      const disputeId = params.resource.id?.trim();
      if (!disputeId) {
        return yield* Effect.fail(
          new Error("Stripe dispute event is missing its dispute ID"),
        );
      }
      const getDisputeContext = this.deps.services.stripe.getDisputeContext;
      if (!getDisputeContext) {
        return yield* Effect.fail(
          new Error("Stripe dispute lookup is not configured"),
        );
      }
      const dispute = yield* Effect.tryPromise({
        try: () => getDisputeContext(disputeId),
        catch: (error) => error,
      });

      const payment = yield* this.getModelCreditPaymentContext(
        dispute.chargeId,
      );
      if (!payment) {
        return IGNORED_MODEL_CREDIT_EVENT;
      }
      if (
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
      const reversal = yield* this.deps.storage.entitlements.setFundingReversal(
        {
          provider: "stripe",
          fundingKey: getStripeFundingKey(payment),
          reversalKey: `dispute:${disputeId}`,
          cumulativeReversedMicros: disputeWasRestored
            ? 0
            : calculateCreditReversalMicros({
                payment,
                reversedPaymentAmountCents: dispute.amountCents,
              }),
          reason: "dispute",
        },
      );
      if (!reversal.success) {
        return yield* Effect.fail(
          new Error(
            `Could not update disputed model credits: ${reversal.reason}`,
          ),
        );
      }

      return processedModelCreditEvent(payment);
    });
  }

  private grantPaidTopUp(params: {
    eventId: string;
    eventType: string;
    resource: StripeModelCreditWebhookResource;
    metadata: ModelCreditTopUpMetadata;
  }): Effect.Effect<ModelCreditStripeEventResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { metadata } = params;
      yield* Effect.try({
        try: () => assertValidModelCreditTopUp(metadata),
        catch: (error) => error,
      });

      if (params.eventType === "checkout.session.async_payment_failed") {
        return processedModelCreditEvent(metadata);
      }
      if (params.resource.payment_status !== "paid") {
        return {
          handled: true,
          shouldClaimEvent: false,
          userId: metadata.userId,
          productId: `model-credits-${metadata.creditAmountMicros}`,
          responseMessage: "Payment pending",
        };
      }

      yield* Effect.try({
        try: () =>
          assertPaidModelCreditCheckout({
            resource: params.resource,
            metadata,
          }),
        catch: (error) => error,
      });
      const checkoutSessionId = params.resource.id?.trim();
      const paymentIntentId = resolveStripeExpandableId(
        params.resource.payment_intent,
      );
      if (!checkoutSessionId || !paymentIntentId) {
        return yield* Effect.fail(
          new Error(
            "Stripe model-credit checkout is missing its session or payment ID",
          ),
        );
      }

      const funding = yield* this.deps.storage.entitlements.grantModelCredits({
        userId: metadata.userId,
        provider: "stripe",
        fundingKey: getStripeFundingKey(metadata),
        providerPaymentId: paymentIntentId,
        amountMicros: metadata.creditAmountMicros,
        metadata: {
          checkoutSessionId,
          paymentIntentId,
          stripeEventId: params.eventId,
        },
      });
      if (!funding.success) {
        return yield* Effect.fail(
          new Error(`Could not grant model credits: ${funding.reason}`),
        );
      }

      return processedModelCreditEvent(metadata);
    });
  }

  createModelCreditTopUpCheckout(params: {
    userId: string;
    email?: string;
    amountUsd: unknown;
    purchaseId: unknown;
  }): Effect.Effect<{ checkoutUrl: string }, unknown> {
    const { amountUsd } = params;
    if (!isModelCreditTopUpUsd(amountUsd)) {
      return Effect.fail(
        new Error("Model-credit top-up must be $10, $25, $50, or $100"),
      );
    }

    const purchaseId =
      typeof params.purchaseId === "string" ? params.purchaseId.trim() : "";
    if (!PURCHASE_ID_PATTERN.test(purchaseId)) {
      return Effect.fail(
        new Error(
          "purchaseId must be an 8-128 character identifier containing only letters, numbers, underscores, or hyphens",
        ),
      );
    }

    const createCheckout = this.deps.services.stripe.createModelCreditCheckout;
    if (!createCheckout) {
      return Effect.fail(new Error("Model-credit checkout is not configured"));
    }

    return Effect.tryPromise({
      try: () =>
        createCheckout({
          userId: params.userId,
          ...(params.email ? { email: params.email } : {}),
          purchaseId,
          creditAmountMicros: amountUsd * USD_MICROS_PER_USD,
        }),
      catch: (error) => error,
    });
  }
}
