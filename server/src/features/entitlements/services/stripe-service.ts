import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Effect } from "effect";
import type {
  StripeCreditPackCharge,
  StripeModelCreditPaymentContext,
  StripeSavedCard,
  StripeSavedCardChargeResult,
  StripeServiceInterface,
} from "./types";
import {
  createStripeAgenticPayment,
  type StripeAgenticPaymentOptions,
} from "../utils/stripe-agentic-payment";
import {
  readStripeCreditPackCharge,
  readStripeDispute,
  readStripeModelCreditPayment,
} from "../utils/stripe-charge-details";
import {
  buildStripeCheckoutBody,
  buildStripeModelCreditCheckout,
} from "../utils/stripe-checkout-request";
import {
  escapeStripeSearchString,
  fetchStripeJson,
  normalizeStripePriceId,
  ONGOING_STRIPE_SUBSCRIPTION_STATUSES,
  parseStripeErrorMessage,
  STRIPE_API_VERSION,
  STRIPE_REQUEST_TIMEOUT_MS,
  type StripeCardErrorResponse,
  type StripeChargeResponse,
  type StripeCheckoutSessionLineItemsResponse,
  type StripeCheckoutSessionResponse,
  type StripeCustomerListResponse,
  type StripeCustomerResponse,
  type StripeDisputeResponse,
  type StripePaymentIntentResponse,
  type StripePaymentMethodListResponse,
  type StripePriceResponse,
  type StripeSubscriptionResponse,
  type StripeSubscriptionSearchResponse,
} from "../utils/stripe-api-helpers";

export class StripeService implements StripeServiceInterface {
  successRedirectUrl: string;
  cancelRedirectUrl: string;

  constructor(
    private readonly deps: {
      secretKey: string;
      webAppOrigin: string;
      logger: LoggerServiceInterface;
    },
  ) {
    this.successRedirectUrl = `${deps.webAppOrigin}/upgradeSuccessful`;
    this.cancelRedirectUrl = `${deps.webAppOrigin}/dashboard?pricing=1`;
  }

  isConfigured(): boolean {
    return this.deps.secretKey.trim().length > 0;
  }

  private get authHeader() {
    return {
      Authorization: `Bearer ${this.deps.secretKey}`,
    };
  }

  private async createCheckoutSession(
    body: URLSearchParams,
    options: {
      idempotencyKey?: string;
      stripeVersion?: string;
    } = {},
  ): Promise<{ checkoutUrl: string }> {
    const headers: Record<string, string> = {
      ...this.authHeader,
      "Content-Type": "application/x-www-form-urlencoded",
    };
    if (options.idempotencyKey?.trim()) {
      headers["Idempotency-Key"] = options.idempotencyKey.trim();
    }
    if (options.stripeVersion) {
      headers["Stripe-Version"] = options.stripeVersion;
    }

    const response = await fetch(
      "https://api.stripe.com/v1/checkout/sessions",
      {
        method: "POST",
        headers,
        body: body.toString(),
        signal: AbortSignal.timeout(STRIPE_REQUEST_TIMEOUT_MS),
      },
    );

    if (!response.ok) {
      const errorText = await response.text();
      const errorMessage = parseStripeErrorMessage({
        status: response.status,
        statusText: response.statusText,
        responseText: errorText,
      });
      this.deps.logger.error("Stripe API error", {
        status: response.status,
        statusText: response.statusText,
      });
      throw new Error(errorMessage);
    }

    const data = (await response.json()) as StripeCheckoutSessionResponse;
    if (!data.url) {
      this.deps.logger.error("No checkout URL in Stripe session response");
      throw new Error("No checkout URL returned from Stripe");
    }

    return { checkoutUrl: data.url };
  }

  private async fetchStripePrice(
    priceId: string,
  ): Promise<StripePriceResponse> {
    return fetchStripeJson<StripePriceResponse>(
      `prices/${encodeURIComponent(priceId)}`,
      {
        method: "GET",
        headers: this.authHeader,
      },
    );
  }

  private async searchOngoingSubscriptionIdsByUserId(
    userId: string,
  ): Promise<string[]> {
    const normalizedUserId = userId.trim();
    if (!normalizedUserId) {
      throw new Error("userId must be provided");
    }

    const subscriptionIds = new Set<string>();
    let nextPage: string | null | undefined;

    do {
      const searchParams = new URLSearchParams();
      searchParams.set(
        "query",
        `metadata["user_id"]:"${escapeStripeSearchString(normalizedUserId)}"`,
      );
      searchParams.set("limit", "100");
      if (nextPage) {
        searchParams.set("page", nextPage);
      }

      const payload = await fetchStripeJson<StripeSubscriptionSearchResponse>(
        `subscriptions/search?${searchParams.toString()}`,
        {
          method: "GET",
          headers: {
            ...this.authHeader,
            "Stripe-Version": STRIPE_API_VERSION,
          },
        },
      );

      for (const subscription of payload.data ?? []) {
        if (
          subscription.id?.startsWith("sub_") &&
          subscription.status &&
          ONGOING_STRIPE_SUBSCRIPTION_STATUSES.has(subscription.status)
        ) {
          subscriptionIds.add(subscription.id);
        }
      }

      nextPage =
        payload.has_more === true && payload.next_page
          ? payload.next_page
          : null;
    } while (nextPage);

    return Array.from(subscriptionIds);
  }

  private async cancelSubscription(subscriptionId: string): Promise<void> {
    const normalizedSubscriptionId = subscriptionId.trim();
    if (!normalizedSubscriptionId) {
      throw new Error("subscriptionId must be provided");
    }

    await fetchStripeJson<unknown>(
      `subscriptions/${encodeURIComponent(normalizedSubscriptionId)}`,
      {
        method: "DELETE",
        headers: {
          ...this.authHeader,
          "Stripe-Version": STRIPE_API_VERSION,
        },
      },
    );
  }

  async cancelUserSubscriptions(options: {
    userId: string;
    subscriptionId?: string | null;
  }): Promise<void> {
    const subscriptionIds = new Set(
      await this.searchOngoingSubscriptionIdsByUserId(options.userId),
    );
    const knownSubscriptionId = options.subscriptionId?.trim();
    if (knownSubscriptionId?.startsWith("sub_")) {
      subscriptionIds.add(knownSubscriptionId);
    }

    await Promise.all(
      Array.from(subscriptionIds).map((subscriptionId) =>
        this.cancelSubscription(subscriptionId),
      ),
    );
  }

  async hasCustomerWithEmail(email: string): Promise<boolean> {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      return false;
    }

    const searchParams = new URLSearchParams();
    searchParams.set("email", normalizedEmail);
    searchParams.set("limit", "1");
    const customers = await fetchStripeJson<StripeCustomerListResponse>(
      `customers?${searchParams.toString()}`,
      {
        method: "GET",
        headers: {
          ...this.authHeader,
          "Stripe-Version": STRIPE_API_VERSION,
        },
      },
    );
    return (
      customers.data?.some((customer) => customer.id?.startsWith("cus_")) ===
      true
    );
  }

  async listCustomerEmails(): Promise<Set<string>> {
    const emails = new Set<string>();
    let startingAfter: string | null = null;

    do {
      const searchParams = new URLSearchParams();
      searchParams.set("limit", "100");
      if (startingAfter) {
        searchParams.set("starting_after", startingAfter);
      }
      const customers = await fetchStripeJson<StripeCustomerListResponse>(
        `customers?${searchParams.toString()}`,
        {
          method: "GET",
          headers: {
            ...this.authHeader,
            "Stripe-Version": STRIPE_API_VERSION,
          },
        },
      );
      for (const customer of customers.data ?? []) {
        const email = customer.email?.trim().toLowerCase();
        if (email) emails.add(email);
      }
      const lastCustomer = customers.data?.at(-1);
      startingAfter =
        customers.has_more === true && lastCustomer?.id
          ? lastCustomer.id
          : null;
    } while (startingAfter);

    return emails;
  }

  async createCheckout(options: {
    userId: string;
    variantId: string | number;
    productId?: string | number;
    email?: string;
    customerId?: string;
    customData?: Record<string, string>;
    idempotencyKey?: string;
    discountCode?: string;
    creditPack?: {
      name: string;
      amountCents: number;
      stripePriceId?: string;
    };
  }): Promise<{ checkoutUrl: string }> {
    const { variantId, idempotencyKey, creditPack } = options;
    const priceId = String(variantId).trim();
    if (!priceId) {
      throw new Error("variantId must be a non-empty Stripe price id");
    }

    const price = creditPack ? null : await this.fetchStripePrice(priceId);
    const body = buildStripeCheckoutBody({
      ...options,
      priceId,
      price,
      successUrl: this.successRedirectUrl,
      cancelUrl: this.cancelRedirectUrl,
    });

    return this.createCheckoutSession(body, {
      idempotencyKey,
      ...(creditPack ? { stripeVersion: STRIPE_API_VERSION } : {}),
    });
  }

  async createModelCreditCheckout(options: {
    userId: string;
    email?: string;
    purchaseId: string;
    creditAmountMicros: number;
  }): Promise<{ checkoutUrl: string }> {
    const { body, userId, purchaseId } = buildStripeModelCreditCheckout({
      ...options,
      successUrl: this.successRedirectUrl,
      cancelUrl: this.cancelRedirectUrl,
    });

    return this.createCheckoutSession(body, {
      idempotencyKey: `model-credit-topup:${userId}:${purchaseId}`,
      stripeVersion: STRIPE_API_VERSION,
    });
  }

  async getModelCreditPaymentContextForCharge(
    chargeId: string,
  ): Promise<StripeModelCreditPaymentContext | null> {
    const normalizedChargeId = chargeId.trim();
    if (!normalizedChargeId) {
      throw new Error("chargeId must be provided");
    }

    const charge = await fetchStripeJson<StripeChargeResponse>(
      `charges/${encodeURIComponent(normalizedChargeId)}`,
      {
        method: "GET",
        headers: {
          ...this.authHeader,
          "Stripe-Version": STRIPE_API_VERSION,
        },
      },
    );
    return readStripeModelCreditPayment({
      charge,
      requestedChargeId: normalizedChargeId,
    });
  }

  async getCreditPackCharge(
    chargeId: string,
  ): Promise<StripeCreditPackCharge | null> {
    const normalizedChargeId = chargeId.trim();
    if (!normalizedChargeId) {
      throw new Error("chargeId must be provided");
    }

    const charge = await fetchStripeJson<StripeChargeResponse>(
      `charges/${encodeURIComponent(normalizedChargeId)}`,
      {
        method: "GET",
        headers: {
          ...this.authHeader,
          "Stripe-Version": STRIPE_API_VERSION,
        },
      },
    );
    return readStripeCreditPackCharge({
      charge,
      requestedChargeId: normalizedChargeId,
    });
  }

  async getDisputeContext(disputeId: string): Promise<{
    disputeId: string;
    chargeId: string;
    amountCents: number;
    currency: string;
    status: string;
  }> {
    const normalizedDisputeId = disputeId.trim();
    if (!normalizedDisputeId) {
      throw new Error("disputeId must be provided");
    }
    const dispute = await fetchStripeJson<StripeDisputeResponse>(
      `disputes/${encodeURIComponent(normalizedDisputeId)}`,
      {
        method: "GET",
        headers: {
          ...this.authHeader,
          "Stripe-Version": STRIPE_API_VERSION,
        },
      },
    );
    return readStripeDispute(dispute);
  }

  createAgenticPayment(
    options: StripeAgenticPaymentOptions,
  ): Effect.Effect<{ paymentIntentId: string; status: string }, unknown> {
    return createStripeAgenticPayment({
      authHeader: this.authHeader,
      logger: this.deps.logger,
      options,
    });
  }

  async createCustomer(options: {
    userId: string;
    email?: string;
  }): Promise<string> {
    const body = new URLSearchParams();
    if (options.email?.trim()) {
      body.set("email", options.email.trim());
    }
    body.set("metadata[user_id]", options.userId);
    const customer = await fetchStripeJson<StripeCustomerResponse>(
      "customers",
      {
        method: "POST",
        headers: {
          ...this.authHeader,
          "Content-Type": "application/x-www-form-urlencoded",
          "Stripe-Version": STRIPE_API_VERSION,
          "Idempotency-Key": `stripe-customer:${options.userId}`,
        },
        body: body.toString(),
      },
    );
    if (!customer.id?.startsWith("cus_")) {
      throw new Error("Invalid customer response from Stripe");
    }
    return customer.id;
  }

  /** The card saved most recently to the customer, or null when none is saved. */
  getSavedCard(
    customerId: string,
  ): Effect.Effect<StripeSavedCard | null, unknown> {
    return Effect.tryPromise({
      try: (signal) =>
        fetchStripeJson<StripePaymentMethodListResponse>(
          `customers/${encodeURIComponent(customerId)}/payment_methods?type=card&limit=1`,
          {
            method: "GET",
            headers: {
              ...this.authHeader,
              "Stripe-Version": STRIPE_API_VERSION,
            },
            signal: combineSignals(
              signal,
              AbortSignal.timeout(STRIPE_REQUEST_TIMEOUT_MS),
            ),
          },
        ),
      catch: (error) => error,
    }).pipe(
      Effect.map((paymentMethods) => {
        const paymentMethod = paymentMethods.data?.[0];
        if (!paymentMethod?.id || !paymentMethod.card?.last4) {
          return null;
        }
        return {
          paymentMethodId: paymentMethod.id,
          brand: paymentMethod.card.brand ?? "card",
          last4: paymentMethod.card.last4,
        };
      }),
    );
  }

  /**
   * Charges a saved card while the user is not on a Stripe page. A card
   * error (a decline, or a bank that asks for a check) comes back as
   * `card-error`; every other failure throws.
   */
  async chargeSavedCard(options: {
    customerId: string;
    paymentMethodId: string;
    amountCents: number;
    metadata: Record<string, string>;
    idempotencyKey: string;
  }): Promise<StripeSavedCardChargeResult> {
    const body = new URLSearchParams();
    body.set("amount", String(options.amountCents));
    body.set("currency", "usd");
    body.set("customer", options.customerId);
    body.set("payment_method", options.paymentMethodId);
    body.set("off_session", "true");
    body.set("confirm", "true");
    for (const [key, value] of Object.entries(options.metadata)) {
      body.set(`metadata[${key}]`, value);
    }

    const response = await fetch("https://api.stripe.com/v1/payment_intents", {
      method: "POST",
      headers: {
        ...this.authHeader,
        "Content-Type": "application/x-www-form-urlencoded",
        "Stripe-Version": STRIPE_API_VERSION,
        "Idempotency-Key": options.idempotencyKey,
      },
      body: body.toString(),
      signal: AbortSignal.timeout(STRIPE_REQUEST_TIMEOUT_MS),
    });
    const responseText = await response.text();
    if (!response.ok) {
      let cardError: StripeCardErrorResponse["error"] | undefined;
      try {
        cardError = (JSON.parse(responseText) as StripeCardErrorResponse).error;
      } catch {
        cardError = undefined;
      }
      if (cardError?.type === "card_error") {
        return {
          status: "card-error",
          message:
            cardError.message?.trim() || "Your bank did not accept the payment",
        };
      }
      throw new Error(
        `Stripe API error: ${response.status} ${response.statusText} ${responseText}`,
      );
    }

    const paymentIntent = JSON.parse(
      responseText,
    ) as StripePaymentIntentResponse;
    if (!paymentIntent.id || paymentIntent.status !== "succeeded") {
      throw new Error(
        `Stripe payment ${paymentIntent.id ?? ""} ended with status ${paymentIntent.status ?? "unknown"}`,
      );
    }
    return { status: "succeeded", paymentIntentId: paymentIntent.id };
  }

  async getCheckoutSessionPriceIds(sessionId: string): Promise<string[]> {
    const payload =
      await fetchStripeJson<StripeCheckoutSessionLineItemsResponse>(
        `checkout/sessions/${encodeURIComponent(sessionId)}/line_items?limit=10`,
        {
          method: "GET",
          headers: this.authHeader,
        },
      );

    return Array.from(
      new Set(
        (payload.data ?? [])
          .map((item) => normalizeStripePriceId(item.price))
          .filter((value): value is string => value != null),
      ),
    );
  }

  getSubscriptionPriceIds(
    subscriptionId: string,
  ): Effect.Effect<string[], unknown> {
    return Effect.tryPromise({
      try: (signal) =>
        fetchStripeJson<StripeSubscriptionResponse>(
          `subscriptions/${encodeURIComponent(subscriptionId)}`,
          {
            method: "GET",
            headers: this.authHeader,
            signal: combineSignals(
              signal,
              AbortSignal.timeout(STRIPE_REQUEST_TIMEOUT_MS),
            ),
          },
        ),
      catch: (error) => error,
    }).pipe(
      Effect.map((payload) =>
        Array.from(
          new Set(
            (payload.items?.data ?? [])
              .map((item) => normalizeStripePriceId(item.price))
              .filter((value): value is string => value != null),
          ),
        ),
      ),
    );
  }

  async createBillingPortalSession(options: {
    subscriptionId: string;
    returnUrl: string;
  }): Promise<{ portalUrl: string }> {
    const subscription = await fetchStripeJson<StripeSubscriptionResponse>(
      `subscriptions/${encodeURIComponent(options.subscriptionId)}`,
      {
        method: "GET",
        headers: this.authHeader,
      },
    );
    const customerId =
      typeof subscription.customer === "string"
        ? subscription.customer
        : subscription.customer?.id;

    if (!customerId?.trim()) {
      throw new Error("Stripe subscription has no customer");
    }

    const body = new URLSearchParams({
      customer: customerId,
      return_url: options.returnUrl,
    });
    const session = await fetchStripeJson<StripeCheckoutSessionResponse>(
      "billing_portal/sessions",
      {
        method: "POST",
        headers: {
          ...this.authHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
      },
    );

    if (!session.url) {
      throw new Error("No billing portal URL returned from Stripe");
    }

    return { portalUrl: session.url };
  }

  async getSubscriptionUserId(subscriptionId: string): Promise<string | null> {
    const payload = await fetchStripeJson<StripeSubscriptionResponse>(
      `subscriptions/${encodeURIComponent(subscriptionId)}`,
      {
        method: "GET",
        headers: this.authHeader,
      },
    );

    const userId = payload.metadata?.user_id;
    return typeof userId === "string" && userId.trim().length > 0
      ? userId.trim()
      : null;
  }
}
