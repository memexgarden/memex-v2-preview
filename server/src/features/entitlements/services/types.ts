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

export interface StripeServiceInterface {
  isConfigured?(): boolean;
  cancelUserSubscriptions(options: {
    userId: string;
    subscriptionId?: string | null;
  }): Promise<void>;
  hasCustomerWithEmail(email: string): Promise<boolean>;
  listCustomerEmails(): Promise<Set<string>>;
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
  }): Promise<{ checkoutUrl: string }>;
  createBillingPortalSession(options: {
    subscriptionId: string;
    returnUrl: string;
  }): Promise<{ portalUrl: string }>;
  createModelCreditCheckout?(options: {
    userId: string;
    email?: string;
    purchaseId: string;
    creditAmountMicros: number;
  }): Promise<{ checkoutUrl: string }>;
  getModelCreditPaymentContextForCharge?(
    chargeId: string,
  ): Promise<StripeModelCreditPaymentContext | null>;
  getCreditPackCharge?(
    chargeId: string,
  ): Promise<StripeCreditPackCharge | null>;
  getDisputeContext?(disputeId: string): Promise<{
    disputeId: string;
    chargeId: string;
    amountCents: number;
    currency: string;
    status: string;
  }>;
  createAgenticPayment(options: {
    userId: string;
    priceId: string;
    amount: number;
    currency: string;
    sharedPaymentToken: string;
    metadata?: Record<string, string>;
    idempotencyKey?: string;
  }): Effect.Effect<{ paymentIntentId: string; status: string }, unknown>;
  getCheckoutSessionPriceIds(sessionId: string): Promise<string[]>;
  getSubscriptionPriceIds(
    subscriptionId: string,
    signal?: AbortSignal,
  ): Promise<string[]>;
  getSubscriptionUserId(subscriptionId: string): Promise<string | null>;
  createCustomer?(options: { userId: string; email?: string }): Promise<string>;
  getSavedCard?(
    customerId: string,
    signal?: AbortSignal,
  ): Promise<StripeSavedCard | null>;
  chargeSavedCard?(options: {
    customerId: string;
    paymentMethodId: string;
    amountCents: number;
    metadata: Record<string, string>;
    idempotencyKey: string;
  }): Promise<StripeSavedCardChargeResult>;
}

export interface RevenueCatCustomerState {
  originalAppUserId: string | null;
  hasActiveAppStoreEntitlement: boolean;
  hasActiveMobileEntitlement: boolean;
  activeMobileProductIds: string[];
}

export interface RevenueCatServiceInterface {
  getCustomerState(appUserId: string): Promise<RevenueCatCustomerState>;
}
