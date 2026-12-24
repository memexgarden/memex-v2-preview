import type { Effect } from "effect";
import type { ModelCreditActivity } from "@app/common/features/entitlements/types";

export interface EntitlementsStorageInterface {
  grantV1CustomerFreeYear(params: {
    userId: string;
    now: number;
  }): Effect.Effect<
    | { applied: true; expiresAt: number }
    | { applied: false; expiresAt: number | null },
    unknown
  >;
  applyBillingWebhookEntitlements(params: {
    provider?: BillingWebhookProvider;
    eventKey: string;
    eventType: string;
    resourceId: string;
    userId: string;
    productId: string | null;
    usageBalancePaygMicrosDelta?: number;
    setUsageBalanceSubscriptionMicros?: number | null;
    status?: string | null;
    subscriptionId?: string | null;
    currentPlanId?: string | null;
    selfHostPreorderedAtMs?: number | null;
    updatedAtMs?: number;
  }): Effect.Effect<boolean, unknown>;
  setCreditPackFundingReversal(params: {
    provider: BillingWebhookProvider;
    chargeId: string;
    userId: string;
    productId: string;
    grantedMicros: number;
    reversalKey: string;
    cumulativeReversedMicros: number;
    reason: "refund" | "dispute";
    updatedAtMs?: number;
  }): Effect.Effect<
    {
      success: boolean;
      reason: string;
      chargeRecordId: string | null;
      cumulativeReversedMicros: number;
      usageBalancePaygMicros: number;
      usageBalancePaygDeficitMicros: number;
    },
    unknown
  >;
  claimBillingWebhookEvent(params: {
    provider: BillingWebhookProvider;
    eventKey: string;
    eventType: string;
    resourceId?: string | null;
    userId?: string | null;
    productId?: string | null;
    processedAt: string;
  }): Effect.Effect<boolean, unknown>;
  releaseBillingWebhookEventClaim(params: {
    provider: BillingWebhookProvider;
    eventKey: string;
  }): Effect.Effect<void, unknown>;
  getStripeCustomerId(userId: string): Effect.Effect<string | null, unknown>;
  /** Stores the customer unless the user already has one, and returns the stored one. */
  saveStripeCustomerId(params: {
    userId: string;
    stripeCustomerId: string;
  }): Effect.Effect<string, unknown>;
  getContentEntityType(entityId: string): Effect.Effect<string | null, unknown>;
  getModelCreditBalance(
    userId?: string,
  ): Effect.Effect<ModelCreditBalanceRpcRow, unknown>;
  getModelCreditActivity(
    userId: string,
  ): Effect.Effect<ModelCreditActivity, unknown>;
  grantModelCredits(params: {
    userId: string;
    provider: string;
    fundingKey: string;
    providerPaymentId?: string | null;
    amountMicros: number;
    metadata?: Record<string, unknown> | null;
  }): Effect.Effect<ModelCreditFundingRpcRow, unknown>;
  setFundingReversal(params: {
    provider: string;
    fundingKey: string;
    reversalKey: string;
    cumulativeReversedMicros: number;
    reason: "refund" | "dispute";
  }): Effect.Effect<ModelCreditReversalRpcRow, unknown>;
}

export type BillingWebhookProvider =
  "stripe" | "stripe-agentic-commerce" | "revenuecat";

export type ModelCreditBalanceRpcRow = {
  available_micros: number;
  reserved_micros: number;
  deficit_micros: number;
};

export type ModelCreditFundingRpcRow = ModelCreditBalanceRpcRow & {
  success: boolean;
  reason: string;
  funding_lot_id: string | null;
  amount_micros: number;
  available_micros_granted: number;
};

export type ModelCreditReversalRpcRow = ModelCreditBalanceRpcRow & {
  success: boolean;
  reason: string;
  funding_lot_id: string | null;
  cumulative_reversed_micros: number;
};
