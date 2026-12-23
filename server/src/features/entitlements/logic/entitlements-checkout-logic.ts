import { Effect } from "effect";
import {
  getBillingPlanIncludedUsageBalanceMicros,
  PRO_YEARLY_BILLING_PLAN_ID,
  resolveBillingPlanCatalogEntry,
  type BillingPlanCatalogEntry,
} from "@app/common/features/core/utils/billing/billing-plan-catalog";
import { isCreditPackPlanId } from "@app/common/features/entitlements/types";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import type {
  CheckoutInput,
  CheckoutOutput,
  GetSavedCardOutput,
  BillingCatalogConfig,
} from "../types";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendLogicProps } from "../../core/handlers/types";
import type { UsersAccountLogic } from "../../users/types";
import {
  signCheckoutLinkToken,
  verifyCheckoutLinkToken,
} from "../utils/checkout-link-token";
import {
  getCreditPackStripePriceId,
  resolveBillingCatalog,
  resolveBillingPlanByPriceId,
  SAVED_CARD_PAYMENT_SOURCE,
} from "../utils/billing-catalog";

const ONBOARDING_CHECKOUT_OFFER_WINDOW_MS = 20 * 60 * 1000;
const CHECKOUT_LINK_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

export const ONBOARDING_OFFER_COUPON_IDS = {
  dev: "memex_onboarding_50_once_v1",
  prod: "memex_onboarding_50_once_v1",
} as const;

function getString(value: unknown): string | undefined {
  return typeof value === "string" ? value.trim() : undefined;
}

export function getOnboardingOfferDiscountCode(
  params: {
    onboardingPath?: OnboardingPathDoc | null;
    now?: number;
    isProduction?: boolean;
    couponId?: string;
    forceApply?: boolean;
  },
  config: Pick<BillingCatalogConfig, "isProductionApp"> & {
    couponIds: { dev: string; prod: string };
  },
): string | undefined {
  const completedAt = params.onboardingPath?.progress.onboarding_complete;
  if (!completedAt) {
    return undefined;
  }

  const completedAtTimestamp = Date.parse(completedAt);
  if (!Number.isFinite(completedAtTimestamp)) {
    return undefined;
  }

  if (!params.forceApply) {
    const now = params.now ?? Date.now();
    const elapsedMs = now - completedAtTimestamp;
    if (elapsedMs < 0 || elapsedMs > ONBOARDING_CHECKOUT_OFFER_WINDOW_MS) {
      return undefined;
    }
  }

  const isProduction = params.isProduction ?? config.isProductionApp;
  const { couponIds } = config;
  const couponId =
    params.couponId ?? (isProduction ? couponIds.prod : couponIds.dev);
  const normalizedDiscountCode = couponId.trim();

  return normalizedDiscountCode.length > 0 ? normalizedDiscountCode : undefined;
}

type CheckoutDeps = BackendLogicProps<"entitlements", "stripe"> & {
  users: Pick<UsersAccountLogic, "getUserEffect" | "getEntitlement">;
  catalog: BillingCatalogConfig;
  checkoutLink: { signingKey: string; webAppOrigin: string };
};

type CheckoutPaymentLink = Extract<CheckoutOutput, { status: "payment_link" }>;

export class EntitlementsCheckoutLogic extends Logic<
  CheckoutDeps,
  Record<string, never>
> {
  constructor(deps: CheckoutDeps) {
    super({ deps, initialState: {} });
  }

  /**
   * The one checkout of a credit pack: a shared payment token is charged
   * right away, `useSavedCard` charges the saved card, otherwise the output
   * is a payment link. `isSignedInSession` must say whether the
   * caller signed in with a session: an API key or a delegated token may
   * not spend the saved card.
   */
  checkout({
    userId,
    payload,
    idempotencyKey,
    isSignedInSession,
  }: {
    userId: string | null;
    payload: CheckoutInput;
    idempotencyKey?: string;
    isSignedInSession: boolean;
  }): Effect.Effect<CheckoutOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!userId) {
        return yield* Effect.fail(new Error("User must be authenticated"));
      }

      const selectedPlan =
        resolveBillingPlanCatalogEntry(payload.planId ?? null) ??
        resolveBillingPlanByPriceId(
          payload.variantId ?? null,
          this.deps.catalog.stripePriceIds,
        );
      if (!selectedPlan || !isCreditPackPlanId(selectedPlan.id)) {
        return yield* Effect.fail(
          new Error("A valid credit pack must be provided"),
        );
      }

      if (payload.payment != null && payload.useSavedCard === true) {
        return yield* Effect.fail(
          new Error("Send either payment or useSavedCard, not both"),
        );
      }

      if (payload.payment != null) {
        // A payment that Stripe took adds its credits before an interruption
        // takes effect.
        return yield* this.chargeSharedPaymentToken({
          userId,
          selectedPlan,
          payment: payload.payment,
          idempotencyKey,
        }).pipe(Effect.uninterruptible);
      }

      if (payload.useSavedCard === true) {
        if (!isSignedInSession) {
          return yield* Effect.fail(
            Object.assign(
              new Error(
                "Paying with the saved card needs a signed-in Memex session; an API key or connected app cannot spend it",
              ),
              { httpStatus: 403 },
            ),
          );
        }
        const purchaseId = getString(payload.purchaseId);
        if (!purchaseId) {
          return yield* Effect.fail(new Error("purchaseId must be provided"));
        }
        return yield* this.chargeSavedCard(userId, selectedPlan, purchaseId);
      }

      // Without a session no person is at a browser yet. The link opens the
      // Stripe page only when a person follows it, so an agent that asks
      // again and again creates no Stripe sessions, and the link outlives
      // the one day that a Stripe session stays open.
      if (!isSignedInSession) {
        return yield* this.createCheckoutLink(userId, selectedPlan);
      }
      return yield* this.createCreditPackCheckout(userId, selectedPlan);
    });
  }

  /** The Stripe page of a link that `checkout` gave out without a session. */
  openCheckoutLink(
    token: unknown,
  ): Effect.Effect<CheckoutPaymentLink, unknown> {
    return Effect.gen({ self: this }, function* () {
      const trimmedToken = typeof token === "string" ? token.trim() : "";
      const claims = trimmedToken
        ? yield* verifyCheckoutLinkToken(
            trimmedToken,
            yield* this.requireCheckoutLinkSigningKey(),
            Date.now(),
          )
        : null;
      const plan = claims
        ? resolveBillingPlanCatalogEntry(claims.planId)
        : null;
      if (!claims || !plan || !isCreditPackPlanId(plan.id)) {
        return yield* Effect.fail(
          Object.assign(
            new Error(
              "This checkout link has expired or is invalid. Ask for a new one.",
            ),
            { httpStatus: 400, errorCode: "checkout_link_invalid" },
          ),
        );
      }
      return yield* this.createCreditPackCheckout(claims.userId, plan);
    });
  }

  private createCheckoutLink(
    userId: string,
    selectedPlan: BillingPlanCatalogEntry,
  ): Effect.Effect<CheckoutPaymentLink, unknown> {
    return Effect.gen({ self: this }, function* () {
      const signingKey = yield* this.requireCheckoutLinkSigningKey();
      const token = yield* signCheckoutLinkToken(
        {
          userId,
          planId: selectedPlan.id,
          expiresAt: Date.now() + CHECKOUT_LINK_LIFETIME_MS,
        },
        signingKey,
      );
      return {
        status: "payment_link",
        planId: selectedPlan.id,
        checkoutUrl: `${this.deps.checkoutLink.webAppOrigin}/checkout#link=${token}`,
      };
    });
  }

  private requireCheckoutLinkSigningKey(): Effect.Effect<string, Error> {
    const { signingKey } = this.deps.checkoutLink;
    if (!signingKey) {
      return Effect.fail(new Error("CHECKOUT_LINK_SIGNING_KEY is not set"));
    }
    return Effect.succeed(signingKey);
  }

  private chargeSharedPaymentToken({
    userId,
    selectedPlan,
    payment: paymentInput,
    idempotencyKey,
  }: {
    userId: string;
    selectedPlan: BillingPlanCatalogEntry;
    payment: NonNullable<CheckoutInput["payment"]>;
    idempotencyKey?: string;
  }): Effect.Effect<CheckoutOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const sharedPaymentToken = getString(paymentInput.sharedPaymentToken);
      if (paymentInput.provider !== "stripe" || !sharedPaymentToken) {
        return yield* Effect.fail(
          new Error("payment.sharedPaymentToken must be provided"),
        );
      }

      const priceId = selectedPlan.id;
      const amountInMinorUnits = Math.round(selectedPlan.amount * 100);
      const payment = yield* this.deps.services.stripe.createAgenticPayment({
        userId,
        priceId,
        amount: amountInMinorUnits,
        currency: selectedPlan.currency.toLowerCase(),
        sharedPaymentToken,
        idempotencyKey,
        metadata: {
          plan_id: selectedPlan.id,
        },
      });

      if (payment.status === "requires_action") {
        return {
          status: "requires_action",
          planId: selectedPlan.id,
          paymentIntentId: payment.paymentIntentId,
        };
      }

      if (payment.status !== "succeeded") {
        return {
          status: "processing",
          planId: selectedPlan.id,
          paymentIntentId: payment.paymentIntentId,
        };
      }

      const usageBalanceMicrosIncluded =
        getBillingPlanIncludedUsageBalanceMicros(selectedPlan);
      const didClaimPayment =
        yield* this.deps.storage.entitlements.applyBillingWebhookEntitlements({
          provider: "stripe-agentic-commerce",
          eventKey: payment.paymentIntentId,
          eventType: "payment_intent.succeeded",
          resourceId: payment.paymentIntentId,
          userId,
          productId: priceId,
          usageBalancePaygMicrosDelta: usageBalanceMicrosIncluded,
          currentPlanId: selectedPlan.id,
          status: "active",
          updatedAtMs: Date.now(),
        });

      return {
        status: "succeeded",
        planId: selectedPlan.id,
        paymentIntentId: payment.paymentIntentId,
        usageBalanceMicrosGranted: didClaimPayment
          ? usageBalanceMicrosIncluded
          : 0,
      };
    });
  }

  /** The Stripe page for a credit pack; it saves the card for later purchases. */
  private createCreditPackCheckout(
    userId: string,
    selectedPlan: BillingPlanCatalogEntry,
    reason?: string,
  ): Effect.Effect<CheckoutPaymentLink, unknown> {
    return Effect.gen({ self: this }, function* () {
      const billingCatalog = resolveBillingCatalog(this.deps.catalog);
      const stripePriceId = getCreditPackStripePriceId(
        selectedPlan.id,
        this.deps.catalog.stripePriceIds,
      );
      if (billingCatalog.isProduction && !stripePriceId) {
        return yield* Effect.fail(
          new Error("This credit pack is not configured in Stripe"),
        );
      }

      const user = yield* this.deps.users.getUserEffect(userId);
      const email = user?.email?.trim();
      const customerId = yield* this.getOrCreateStripeCustomerId(userId, email);
      const { checkoutUrl } = yield* Effect.tryPromise({
        try: () =>
          this.deps.services.stripe.createCheckout({
            userId,
            variantId: selectedPlan.id,
            ...(email?.length ? { email } : {}),
            ...(customerId ? { customerId } : {}),
            creditPack: {
              name: selectedPlan.planName,
              amountCents: selectedPlan.amount * 100,
              stripePriceId,
            },
          }),
        catch: (error) => error,
      });
      return {
        status: "payment_link",
        planId: selectedPlan.id,
        checkoutUrl,
        ...(reason ? { reason } : {}),
      };
    });
  }

  private getOrCreateStripeCustomerId(
    userId: string,
    email?: string,
  ): Effect.Effect<string | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { storage, services } = this.deps;
      const storedCustomerId =
        yield* storage.entitlements.getStripeCustomerId(userId);
      const createCustomer = services.stripe.createCustomer;
      if (storedCustomerId || !createCustomer) {
        return storedCustomerId;
      }

      // A customer that Stripe made is stored before an interruption takes effect.
      return yield* Effect.tryPromise({
        try: () =>
          createCustomer.call(services.stripe, {
            userId,
            ...(email?.length ? { email } : {}),
          }),
        catch: (error) => error,
      }).pipe(
        Effect.flatMap((stripeCustomerId) =>
          storage.entitlements.saveStripeCustomerId({
            userId,
            stripeCustomerId,
          }),
        ),
        Effect.uninterruptible,
      );
    });
  }

  private findSavedCard(userId: string) {
    return Effect.gen({ self: this }, function* () {
      const { storage, services } = this.deps;
      const customerId =
        yield* storage.entitlements.getStripeCustomerId(userId);
      const getSavedCard = services.stripe.getSavedCard;
      if (!customerId || !getSavedCard) {
        return null;
      }
      const card = yield* Effect.tryPromise({
        try: (signal) => getSavedCard.call(services.stripe, customerId, signal),
        catch: (error) => error,
      });
      return card ? { customerId, card } : null;
    });
  }

  getSavedCard(
    userId: string | null,
  ): Effect.Effect<GetSavedCardOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!userId) {
        return yield* Effect.fail(new Error("User must be authenticated"));
      }

      const savedCard = yield* this.findSavedCard(userId);
      return {
        card: savedCard
          ? { brand: savedCard.card.brand, last4: savedCard.card.last4 }
          : null,
      };
    });
  }

  /**
   * Pays for a credit pack with the saved card and adds the credits right
   * away. Without a usable card it returns the Stripe page instead.
   */
  private chargeSavedCard(
    userId: string,
    selectedPlan: BillingPlanCatalogEntry,
    purchaseId: string,
  ): Effect.Effect<CheckoutOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const savedCard = yield* this.findSavedCard(userId);
      const chargeSavedCard = this.deps.services.stripe.chargeSavedCard;
      if (!savedCard || !chargeSavedCard) {
        return yield* this.createCreditPackCheckout(
          userId,
          selectedPlan,
          "No saved card",
        );
      }

      // As for a shared payment token: the charge and its credits are one step.
      const payment = yield* Effect.gen({ self: this }, function* () {
        const charge = yield* Effect.tryPromise({
          try: () =>
            chargeSavedCard.call(this.deps.services.stripe, {
              customerId: savedCard.customerId,
              paymentMethodId: savedCard.card.paymentMethodId,
              amountCents: selectedPlan.amount * 100,
              metadata: {
                user_id: userId,
                price_id: selectedPlan.id,
                source: SAVED_CARD_PAYMENT_SOURCE,
              },
              idempotencyKey: `credit-pack:${userId}:${purchaseId}`,
            }),
          catch: (error) => error,
        });
        return charge.status === "card-error"
          ? charge
          : yield* this.grantSavedCardPayment({
              userId,
              selectedPlan,
              paymentIntentId: charge.paymentIntentId,
            });
      }).pipe(Effect.uninterruptible);
      if (payment.status === "card-error") {
        return yield* this.createCreditPackCheckout(
          userId,
          selectedPlan,
          payment.message,
        );
      }

      return {
        ...payment,
        entitlement: yield* this.readEntitlement(userId),
      };
    });
  }

  private grantSavedCardPayment({
    userId,
    selectedPlan,
    paymentIntentId,
  }: {
    userId: string;
    selectedPlan: BillingPlanCatalogEntry;
    paymentIntentId: string;
  }) {
    return Effect.gen({ self: this }, function* () {
      const usageBalanceMicrosIncluded =
        getBillingPlanIncludedUsageBalanceMicros(selectedPlan);
      const existingPlanId = (yield* this.readEntitlement(userId))
        ?.currentPlanId;
      const didClaimPayment =
        yield* this.deps.storage.entitlements.applyBillingWebhookEntitlements({
          provider: "stripe",
          eventKey: paymentIntentId,
          eventType: "payment_intent.succeeded",
          resourceId: paymentIntentId,
          userId,
          productId: selectedPlan.id,
          usageBalancePaygMicrosDelta: usageBalanceMicrosIncluded,
          currentPlanId:
            existingPlanId == null || isCreditPackPlanId(existingPlanId)
              ? selectedPlan.id
              : null,
          status: "active",
          updatedAtMs: Date.now(),
        });
      return {
        status: "succeeded" as const,
        planId: selectedPlan.id,
        paymentIntentId,
        usageBalanceMicrosGranted: didClaimPayment
          ? usageBalanceMicrosIncluded
          : 0,
      };
    });
  }

  private readEntitlement(userId: string) {
    return Effect.tryPromise({
      try: () => this.deps.users.getEntitlement(userId),
      catch: (error) => error,
    });
  }
}
