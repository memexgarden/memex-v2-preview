import type {
  StripeCreditPackCharge,
  StripeModelCreditPaymentContext,
} from "../services/types";
import {
  normalizeStripePriceId,
  type StripeChargeResponse,
  type StripeDisputeResponse,
} from "./stripe-api-helpers";
import {
  STRIPE_MODEL_CREDIT_METADATA_KEYS,
  STRIPE_MODEL_CREDIT_TOP_UP_KIND,
} from "./stripe-model-credit-metadata";

interface StripeChargeInput {
  charge: StripeChargeResponse;
  requestedChargeId: string;
}

/** The model credit payment of a charge, or null for another kind of charge. */
export function readStripeModelCreditPayment({
  charge,
  requestedChargeId,
}: StripeChargeInput): StripeModelCreditPaymentContext | null {
  const metadata = charge.metadata;
  if (
    metadata?.[STRIPE_MODEL_CREDIT_METADATA_KEYS.kind] !==
    STRIPE_MODEL_CREDIT_TOP_UP_KIND
  ) {
    return null;
  }

  const resolvedChargeId = charge.id?.trim();
  const chargeAmountCents = charge.amount;
  const refundedAmountCents = charge.amount_refunded;
  const currency = charge.currency?.trim().toLowerCase();
  const userId = metadata[STRIPE_MODEL_CREDIT_METADATA_KEYS.userId]?.trim();
  const purchaseId =
    metadata[STRIPE_MODEL_CREDIT_METADATA_KEYS.purchaseId]?.trim();
  const creditAmountMicros = Number(
    metadata[STRIPE_MODEL_CREDIT_METADATA_KEYS.creditAmountMicros],
  );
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
    !purchaseId ||
    !Number.isSafeInteger(creditAmountMicros) ||
    creditAmountMicros <= 0
  ) {
    throw new Error(
      `Stripe charge "${requestedChargeId}" has invalid model-credit metadata`,
    );
  }

  return {
    chargeId: resolvedChargeId,
    chargeAmountCents,
    refundedAmountCents,
    currency,
    userId,
    purchaseId,
    creditAmountMicros,
  };
}

/** The charge of a credit pack, or null for a model credit payment. */
export function readStripeCreditPackCharge({
  charge,
  requestedChargeId,
}: StripeChargeInput): StripeCreditPackCharge | null {
  const metadata = charge.metadata;
  if (
    metadata?.[STRIPE_MODEL_CREDIT_METADATA_KEYS.kind] ===
    STRIPE_MODEL_CREDIT_TOP_UP_KIND
  ) {
    return null;
  }

  return {
    requestedChargeId,
    chargeId: charge.id,
    chargeAmountCents: charge.amount,
    refundedAmountCents: charge.amount_refunded,
    currency: charge.currency,
    priceId: metadata?.price_id,
    userId: metadata?.user_id,
  };
}

export function readStripeDispute(dispute: StripeDisputeResponse): {
  disputeId: string;
  chargeId: string;
  amountCents: number;
  currency: string;
  status: string;
} {
  const chargeId = normalizeStripePriceId(dispute.charge);
  const amountCents = dispute.amount;
  const currency = dispute.currency?.trim().toLowerCase() ?? "";
  const status = dispute.status?.trim() ?? "";
  if (
    !dispute.id ||
    !chargeId ||
    !Number.isSafeInteger(amountCents) ||
    (amountCents ?? 0) <= 0 ||
    !currency ||
    !status
  ) {
    throw new Error("Stripe dispute response is incomplete");
  }
  return {
    disputeId: dispute.id,
    chargeId,
    amountCents: amountCents!,
    currency,
    status,
  };
}
