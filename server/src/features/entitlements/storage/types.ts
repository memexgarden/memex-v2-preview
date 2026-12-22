import type { ModelCreditActivity } from "@app/common/features/entitlements/ai-billing";

export interface EntitlementsStorageInterface {
  grantV1CustomerFreeYear(params: {
    userId: string;
    now: number;
  }): Promise<
    | { applied: true; expiresAt: number }
    | { applied: false; expiresAt: number | null }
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
  }): Promise<boolean>;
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
  }): Promise<{
    success: boolean;
    reason: string;
    chargeRecordId: string | null;
    cumulativeReversedMicros: number;
    usageBalancePaygMicros: number;
    usageBalancePaygDeficitMicros: number;
  }>;
  claimBillingWebhookEvent(params: {
    provider: BillingWebhookProvider;
    eventKey: string;
    eventType: string;
    resourceId?: string | null;
    userId?: string | null;
    productId?: string | null;
    processedAt: string;
  }): Promise<boolean>;
  releaseBillingWebhookEventClaim(params: {
    provider: BillingWebhookProvider;
    eventKey: string;
  }): Promise<void>;
  getStripeCustomerId(userId: string): Promise<string | null>;
  /** Stores the customer unless the user already has one, and returns the stored one. */
  saveStripeCustomerId(params: {
    userId: string;
    stripeCustomerId: string;
  }): Promise<string>;
  getContentEntityType(entityId: string): Promise<string | null>;
  getModelCreditBalance(userId?: string): Promise<ModelCreditBalanceRpcRow>;
  getModelCreditActivity(userId: string): Promise<ModelCreditActivity>;
  grantModelCredits(params: {
    userId: string;
    provider: string;
    fundingKey: string;
    providerPaymentId?: string | null;
    amountMicros: number;
    metadata?: Record<string, unknown> | null;
  }): Promise<ModelCreditFundingRpcRow>;
  setFundingReversal(params: {
    provider: string;
    fundingKey: string;
    reversalKey: string;
    cumulativeReversedMicros: number;
    reason: "refund" | "dispute";
  }): Promise<ModelCreditReversalRpcRow>;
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
