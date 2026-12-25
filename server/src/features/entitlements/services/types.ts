import type { Effect } from "effect";

export interface StripeSavedCard {
  paymentMethodId: string;
  brand: string;
  last4: string;
}

export type StripeSavedCardChargeResult =
  | { status: "succeeded"; paymentIntentId: string }
  | { status: "card-error"; message: string };

export interface StripeModelCreditPaymentContext {
  chargeId: string;
  chargeAmountCents: number;
  refundedAmountCents: number;
  currency: string;
  userId: string;
  purchaseId: string;
  creditAmountMicros: number;
}

export interface StripeCreditPackCharge {
  requestedChargeId: string;
  chargeId?: string;
  chargeAmountCents?: number;
  refundedAmountCents?: number;
  currency?: string;
  priceId?: string;
  userId?: string;
}

export interface StripeDisputeContext {
  disputeId: string;
  chargeId: string;
  amountCents: number;
  currency: string;
  status: string;
}

export interface StripeServiceInterface {
  isConfigured?(): boolean;
  cancelUserSubscriptions(options: {
    userId: string;
    subscriptionId?: string | null;
  }): Effect.Effect<void, unknown>;
  hasCustomerWithEmail(email: string): Effect.Effect<boolean, unknown>;
  listCustomerEmails(): Effect.Effect<Set<string>, unknown>;
  createCheckout(options: {
    userId: string;
    variantId: string | number;
    productId?: string | number;
    email?: string;
    /** Saves the card to this customer for later credit pack purchases. */
    customerId?: string;
    customData?: Record<string, string>;
    idempotencyKey?: string;
    discountCode?: string;
    creditPack?: {
      name: string;
      amountCents: number;
      stripePriceId?: string;
    };
  }): Effect.Effect<{ checkoutUrl: string }, unknown>;
  createBillingPortalSession(options: {
    subscriptionId: string;
    returnUrl: string;
  }): Effect.Effect<{ portalUrl: string }, unknown>;
  createModelCreditCheckout?(options: {
    userId: string;
    email?: string;
    purchaseId: string;
    creditAmountMicros: number;
  }): Effect.Effect<{ checkoutUrl: string }, unknown>;
  getModelCreditPaymentContextForCharge?(
    chargeId: string,
  ): Effect.Effect<StripeModelCreditPaymentContext | null, unknown>;
  getCreditPackCharge?(
    chargeId: string,
  ): Effect.Effect<StripeCreditPackCharge | null, unknown>;
  getDisputeContext?(
    disputeId: string,
  ): Effect.Effect<StripeDisputeContext, unknown>;
  createAgenticPayment(options: {
    userId: string;
    priceId: string;
    amount: number;
    currency: string;
    sharedPaymentToken: string;
    metadata?: Record<string, string>;
    idempotencyKey?: string;
  }): Effect.Effect<{ paymentIntentId: string; status: string }, unknown>;
  getCheckoutSessionPriceIds(
    sessionId: string,
  ): Effect.Effect<string[], unknown>;
  getSubscriptionPriceIds(
    subscriptionId: string,
  ): Effect.Effect<string[], unknown>;
  getSubscriptionUserId(
    subscriptionId: string,
  ): Effect.Effect<string | null, unknown>;
  createCustomer?(options: {
    userId: string;
    email?: string;
  }): Effect.Effect<string, unknown>;
  getSavedCard?(
    customerId: string,
  ): Effect.Effect<StripeSavedCard | null, unknown>;
  chargeSavedCard?(options: {
    customerId: string;
    paymentMethodId: string;
    amountCents: number;
    metadata: Record<string, string>;
    idempotencyKey: string;
  }): Effect.Effect<StripeSavedCardChargeResult, unknown>;
}

export interface RevenueCatCustomerState {
  originalAppUserId: string | null;
  hasActiveAppStoreEntitlement: boolean;
  hasActiveMobileEntitlement: boolean;
  activeMobileProductIds: string[];
}

export interface RevenueCatServiceInterface {
  getCustomerState(
    appUserId: string,
  ): Effect.Effect<RevenueCatCustomerState, unknown>;
}
