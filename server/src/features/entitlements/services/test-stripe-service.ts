import { Effect } from "effect";
import type { StripePriceEntitlementInfo } from "../utils/billing-catalog";
import type { StripeServiceInterface } from "./types";

export type TestStripeServiceOptions = {
  isConfigured?: boolean;
  priceEntitlementInfoById?: Record<string, StripePriceEntitlementInfo | null>;
  checkoutUrl?: string;
  checkoutSessionPriceIdsById?: Record<string, string[]>;
  subscriptionPriceIdsById?: Record<string, string[]>;
  subscriptionUserIdById?: Record<string, string | null>;
  cancelUserSubscriptions?: (options: {
    userId: string;
    subscriptionId?: string | null;
  }) => Promise<void>;
  getPriceEntitlementInfo?: (
    priceId: string,
  ) => Promise<StripePriceEntitlementInfo | null>;
  createCheckout?: (options: {
    userId: string;
    variantId: string | number;
    productId?: string | number;
    email?: string;
    customData?: Record<string, string>;
    idempotencyKey?: string;
    discountCode?: string;
  }) => Promise<{ checkoutUrl: string }>;
  createAgenticPayment?: (options: {
    userId: string;
    priceId: string;
    amount: number;
    currency: string;
    sharedPaymentToken: string;
    metadata?: Record<string, string>;
    idempotencyKey?: string;
  }) =>
    | Promise<{ paymentIntentId: string; status: string }>
    | Effect.Effect<{ paymentIntentId: string; status: string }, unknown>;
  getCheckoutSessionPriceIds?: (sessionId: string) => Promise<string[]>;
  getSubscriptionPriceIds?: (subscriptionId: string) => Promise<string[]>;
  getSubscriptionUserId?: (subscriptionId: string) => Promise<string | null>;
};

const answer = <A>(read: () => A | Promise<A>): Effect.Effect<A, unknown> =>
  Effect.tryPromise({
    try: async () => read(),
    catch: (error) => error,
  });

export class TestStripeService implements StripeServiceInterface {
  private priceEntitlementInfoById = new Map<
    string,
    StripePriceEntitlementInfo | null
  >();
  private checkoutSessionPriceIdsById = new Map<string, string[]>();

  createBillingPortalSession(): Effect.Effect<{ portalUrl: string }, unknown> {
    return Effect.succeed({
      portalUrl: "https://billing.stripe.com/p/session/test",
    });
  }
  private subscriptionPriceIdsById = new Map<string, string[]>();
  private subscriptionUserIdById = new Map<string, string | null>();

  constructor(private options: TestStripeServiceOptions = {}) {
    for (const [priceId, info] of Object.entries(
      options.priceEntitlementInfoById ?? {},
    )) {
      this.priceEntitlementInfoById.set(priceId, info);
    }

    for (const [sessionId, priceIds] of Object.entries(
      options.checkoutSessionPriceIdsById ?? {},
    )) {
      this.checkoutSessionPriceIdsById.set(sessionId, priceIds);
    }

    for (const [subscriptionId, priceIds] of Object.entries(
      options.subscriptionPriceIdsById ?? {},
    )) {
      this.subscriptionPriceIdsById.set(subscriptionId, priceIds);
    }

    for (const [subscriptionId, userId] of Object.entries(
      options.subscriptionUserIdById ?? {},
    )) {
      this.subscriptionUserIdById.set(subscriptionId, userId);
    }
  }

  isConfigured(): boolean {
    return this.options.isConfigured ?? true;
  }

  setPriceEntitlementInfo(params: {
    priceId: string;
    info: StripePriceEntitlementInfo | null;
  }) {
    this.priceEntitlementInfoById.set(params.priceId, params.info);
  }

  async getPriceEntitlementInfo(
    priceId: string,
  ): Promise<StripePriceEntitlementInfo | null> {
    if (this.options.getPriceEntitlementInfo) {
      return this.options.getPriceEntitlementInfo(priceId);
    }

    return (
      this.priceEntitlementInfoById.get(priceId) ?? {
        usageBalanceMicros: 10_000_000,
        isSubscription: false,
      }
    );
  }

  cancelUserSubscriptions(options: {
    userId: string;
    subscriptionId?: string | null;
  }): Effect.Effect<void, unknown> {
    return answer(() => this.options.cancelUserSubscriptions?.(options));
  }

  hasCustomerWithEmail(): Effect.Effect<boolean, unknown> {
    return Effect.succeed(false);
  }

  listCustomerEmails(): Effect.Effect<Set<string>, unknown> {
    return Effect.succeed(new Set());
  }

  createCheckout(options: {
    userId: string;
    variantId: string | number;
    productId?: string | number;
    email?: string;
    customData?: Record<string, string>;
    idempotencyKey?: string;
    discountCode?: string;
  }): Effect.Effect<{ checkoutUrl: string }, unknown> {
    return answer(
      () =>
        this.options.createCheckout?.(options) ?? {
          checkoutUrl:
            this.options.checkoutUrl ??
            `https://checkout.test/${options.userId}/${options.variantId}`,
        },
    );
  }

  createAgenticPayment(options: {
    userId: string;
    priceId: string;
    amount: number;
    currency: string;
    sharedPaymentToken: string;
    metadata?: Record<string, string>;
    idempotencyKey?: string;
  }): Effect.Effect<{ paymentIntentId: string; status: string }, unknown> {
    const override = this.options.createAgenticPayment;
    if (override) {
      return Effect.suspend(() => {
        const result = override(options);
        return Effect.isEffect(result)
          ? result
          : Effect.tryPromise({
              try: () => result,
              catch: (error) => error,
            });
      });
    }

    return Effect.succeed({
      paymentIntentId: `pi_${options.userId}_${options.priceId}`,
      status: "succeeded",
    });
  }

  getCheckoutSessionPriceIds(
    sessionId: string,
  ): Effect.Effect<string[], unknown> {
    return answer(
      () =>
        this.options.getCheckoutSessionPriceIds?.(sessionId) ??
        this.checkoutSessionPriceIdsById.get(sessionId) ??
        [],
    );
  }

  getSubscriptionPriceIds(
    subscriptionId: string,
  ): Effect.Effect<string[], unknown> {
    return answer(
      () =>
        this.options.getSubscriptionPriceIds?.(subscriptionId) ??
        this.subscriptionPriceIdsById.get(subscriptionId) ??
        [],
    );
  }

  getSubscriptionUserId(
    subscriptionId: string,
  ): Effect.Effect<string | null, unknown> {
    return answer(
      () =>
        this.options.getSubscriptionUserId?.(subscriptionId) ??
        this.subscriptionUserIdById.get(subscriptionId) ??
        null,
    );
  }
}
