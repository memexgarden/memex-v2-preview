import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Effect } from "effect";
import type {
  StripeCreditPackCharge,
  StripeDisputeContext,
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
  fetchStripe,
  fetchStripeJson,
  ONGOING_STRIPE_SUBSCRIPTION_STATUSES,
  parseStripeErrorMessage,
  readStripeCardErrorMessage,
  readUniquePriceIds,
  STRIPE_API_URL,
  STRIPE_API_VERSION,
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

const FORM_CONTENT_TYPE = {
  "Content-Type": "application/x-www-form-urlencoded",
};

/** Requests that change something at Stripe finish also when their caller leaves. */
export class StripeService implements StripeServiceInterface {
  successRedirectUrl: string;
  cancelRedirectUrl: string;

  constructor(
    private readonly deps: {
      secretKey: string;
      webAppOrigin: string;
      logger: LoggerServiceInterface;
      apiUrl?: string;
    },
  ) {
    this.successRedirectUrl = `${deps.webAppOrigin}/upgradeSuccessful`;
    this.cancelRedirectUrl = `${deps.webAppOrigin}/dashboard?pricing=1`;
  }

  isConfigured(): boolean {
    return this.deps.secretKey.trim().length > 0;
  }

  private get apiUrl() {
    return this.deps.apiUrl ?? STRIPE_API_URL;
  }

  private get authHeader() {
    return {
      Authorization: `Bearer ${this.deps.secretKey}`,
    };
  }

  private get versionedHeaders() {
    return { ...this.authHeader, "Stripe-Version": STRIPE_API_VERSION };
  }

  private request<T>(
    path: string,
    init: { method: string; headers: Record<string, string>; body?: string },
  ): Effect.Effect<T, unknown> {
    return fetchStripeJson<T>(path, { ...init, apiUrl: this.apiUrl });
  }

  /** Reads an object in the API version of the Stripe account. */
  private read<T>(path: string): Effect.Effect<T, unknown> {
    return this.request<T>(path, { method: "GET", headers: this.authHeader });
  }

  private readVersioned<T>(path: string): Effect.Effect<T, unknown> {
    return this.request<T>(path, {
      method: "GET",
      headers: this.versionedHeaders,
    });
  }

  private createCheckoutSession(
    body: URLSearchParams,
    options: {
      idempotencyKey?: string;
      stripeVersion?: string;
    } = {},
  ): Effect.Effect<{ checkoutUrl: string }, unknown> {
    return Effect.gen({ self: this }, function* () {
      const headers: Record<string, string> = {
        ...this.authHeader,
        ...FORM_CONTENT_TYPE,
      };
      if (options.idempotencyKey?.trim()) {
        headers["Idempotency-Key"] = options.idempotencyKey.trim();
      }
      if (options.stripeVersion) {
        headers["Stripe-Version"] = options.stripeVersion;
      }

      const response = yield* Effect.tryPromise({
        try: (signal) =>
          fetchStripe("checkout/sessions", {
            apiUrl: this.apiUrl,
            method: "POST",
            headers,
            body: body.toString(),
            signal,
          }),
        catch: (error) => error,
      });

      if (!response.ok) {
        const responseText = yield* Effect.tryPromise({
          try: () => response.text(),
          catch: (error) => error,
        });
        const { status, statusText } = response;
        this.deps.logger.error("Stripe API error", { status, statusText });
        return yield* Effect.fail(
          new Error(
            parseStripeErrorMessage({ status, statusText, responseText }),
          ),
        );
      }

      const data = yield* Effect.tryPromise({
        try: () => response.json() as Promise<StripeCheckoutSessionResponse>,
        catch: (error) => error,
      });
      if (!data.url) {
        this.deps.logger.error("No checkout URL in Stripe session response");
        return yield* Effect.fail(
          new Error("No checkout URL returned from Stripe"),
        );
      }

      return { checkoutUrl: data.url };
    }).pipe(Effect.uninterruptible);
  }

  private searchOngoingSubscriptionIdsByUserId(
    userId: string,
  ): Effect.Effect<string[], unknown> {
    return Effect.gen({ self: this }, function* () {
      const normalizedUserId = userId.trim();
      if (!normalizedUserId) {
        return yield* Effect.fail(new Error("userId must be provided"));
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

        const payload: StripeSubscriptionSearchResponse =
          yield* this.readVersioned<StripeSubscriptionSearchResponse>(
            `subscriptions/search?${searchParams.toString()}`,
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
    });
  }

  cancelUserSubscriptions(options: {
    userId: string;
    subscriptionId?: string | null;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const subscriptionIds = new Set(
        yield* this.searchOngoingSubscriptionIdsByUserId(options.userId),
      );
      const knownSubscriptionId = options.subscriptionId?.trim();
      if (knownSubscriptionId?.startsWith("sub_")) {
        subscriptionIds.add(knownSubscriptionId);
      }

      // A failed cancellation does not stop the other cancellations.
      yield* Effect.forEach(
        subscriptionIds,
        (subscriptionId) =>
          this.request<unknown>(
            `subscriptions/${encodeURIComponent(subscriptionId)}`,
            { method: "DELETE", headers: this.versionedHeaders },
          ).pipe(Effect.uninterruptible),
        { concurrency: "unbounded", discard: true },
      ).pipe(Effect.uninterruptible);
    });
  }

  hasCustomerWithEmail(email: string): Effect.Effect<boolean, unknown> {
    return Effect.gen({ self: this }, function* () {
      const normalizedEmail = email.trim().toLowerCase();
      if (!normalizedEmail) {
        return false;
      }

      const searchParams = new URLSearchParams();
      searchParams.set("email", normalizedEmail);
      searchParams.set("limit", "1");
      const customers = yield* this.readVersioned<StripeCustomerListResponse>(
        `customers?${searchParams.toString()}`,
      );
      return (
        customers.data?.some((customer) => customer.id?.startsWith("cus_")) ===
        true
      );
    });
  }

  listCustomerEmails(): Effect.Effect<Set<string>, unknown> {
    return Effect.gen({ self: this }, function* () {
      const emails = new Set<string>();
      let startingAfter: string | null = null;

      do {
        const searchParams = new URLSearchParams();
        searchParams.set("limit", "100");
        if (startingAfter) {
          searchParams.set("starting_after", startingAfter);
        }
        const customers: StripeCustomerListResponse =
          yield* this.readVersioned<StripeCustomerListResponse>(
            `customers?${searchParams.toString()}`,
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
    });
  }

  createCheckout(options: {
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
  }): Effect.Effect<{ checkoutUrl: string }, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { variantId, idempotencyKey, creditPack } = options;
      const priceId = String(variantId).trim();
      if (!priceId) {
        return yield* Effect.fail(
          new Error("variantId must be a non-empty Stripe price id"),
        );
      }

      const price = creditPack
        ? null
        : yield* this.read<StripePriceResponse>(
            `prices/${encodeURIComponent(priceId)}`,
          );
      const body = buildStripeCheckoutBody({
        ...options,
        priceId,
        price,
        successUrl: this.successRedirectUrl,
        cancelUrl: this.cancelRedirectUrl,
      });

      return yield* this.createCheckoutSession(body, {
        idempotencyKey,
        ...(creditPack ? { stripeVersion: STRIPE_API_VERSION } : {}),
      });
    });
  }

  createModelCreditCheckout(options: {
    userId: string;
    email?: string;
    purchaseId: string;
    creditAmountMicros: number;
  }): Effect.Effect<{ checkoutUrl: string }, unknown> {
    return Effect.try({
      try: () =>
        buildStripeModelCreditCheckout({
          ...options,
          successUrl: this.successRedirectUrl,
          cancelUrl: this.cancelRedirectUrl,
        }),
      catch: (error) => error,
    }).pipe(
      Effect.flatMap(({ body, userId, purchaseId }) =>
        this.createCheckoutSession(body, {
          idempotencyKey: `model-credit-topup:${userId}:${purchaseId}`,
          stripeVersion: STRIPE_API_VERSION,
        }),
      ),
    );
  }

  /** Reads one charge with `readPayment`, which throws for incomplete data. */
  private readCharge<T>(
    chargeId: string,
    readPayment: (params: {
      charge: StripeChargeResponse;
      requestedChargeId: string;
    }) => T,
  ): Effect.Effect<T, unknown> {
    return Effect.gen({ self: this }, function* () {
      const requestedChargeId = chargeId.trim();
      if (!requestedChargeId) {
        return yield* Effect.fail(new Error("chargeId must be provided"));
      }

      const charge = yield* this.readVersioned<StripeChargeResponse>(
        `charges/${encodeURIComponent(requestedChargeId)}`,
      );
      return yield* Effect.try({
        try: () => readPayment({ charge, requestedChargeId }),
        catch: (error) => error,
      });
    });
  }

  getModelCreditPaymentContextForCharge(
    chargeId: string,
  ): Effect.Effect<StripeModelCreditPaymentContext | null, unknown> {
    return this.readCharge(chargeId, readStripeModelCreditPayment);
  }

  getCreditPackCharge(
    chargeId: string,
  ): Effect.Effect<StripeCreditPackCharge | null, unknown> {
    return this.readCharge(chargeId, readStripeCreditPackCharge);
  }

  getDisputeContext(
    disputeId: string,
  ): Effect.Effect<StripeDisputeContext, unknown> {
    return Effect.gen({ self: this }, function* () {
      const normalizedDisputeId = disputeId.trim();
      if (!normalizedDisputeId) {
        return yield* Effect.fail(new Error("disputeId must be provided"));
      }
      const dispute = yield* this.readVersioned<StripeDisputeResponse>(
        `disputes/${encodeURIComponent(normalizedDisputeId)}`,
      );
      return yield* Effect.try({
        try: () => readStripeDispute(dispute),
        catch: (error) => error,
      });
    });
  }

  createAgenticPayment(
    options: StripeAgenticPaymentOptions,
  ): Effect.Effect<{ paymentIntentId: string; status: string }, unknown> {
    return createStripeAgenticPayment({
      apiUrl: this.apiUrl,
      authHeader: this.authHeader,
      logger: this.deps.logger,
      options,
    });
  }

  createCustomer(options: {
    userId: string;
    email?: string;
  }): Effect.Effect<string, unknown> {
    return Effect.gen({ self: this }, function* () {
      const body = new URLSearchParams();
      if (options.email?.trim()) {
        body.set("email", options.email.trim());
      }
      body.set("metadata[user_id]", options.userId);
      const customer = yield* this.request<StripeCustomerResponse>(
        "customers",
        {
          method: "POST",
          headers: {
            ...this.versionedHeaders,
            ...FORM_CONTENT_TYPE,
            "Idempotency-Key": `stripe-customer:${options.userId}`,
          },
          body: body.toString(),
        },
      );
      if (!customer.id?.startsWith("cus_")) {
        return yield* Effect.fail(
          new Error("Invalid customer response from Stripe"),
        );
      }
      return customer.id;
    }).pipe(Effect.uninterruptible);
  }

  /** The card saved most recently to the customer, or null when none is saved. */
  getSavedCard(
    customerId: string,
  ): Effect.Effect<StripeSavedCard | null, unknown> {
    return this.readVersioned<StripePaymentMethodListResponse>(
      `customers/${encodeURIComponent(customerId)}/payment_methods?type=card&limit=1`,
    ).pipe(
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
   * `card-error`; every other failure is an error of the Effect.
   */
  chargeSavedCard(options: {
    customerId: string;
    paymentMethodId: string;
    amountCents: number;
    metadata: Record<string, string>;
    idempotencyKey: string;
  }): Effect.Effect<StripeSavedCardChargeResult, unknown> {
    return Effect.gen({ self: this }, function* () {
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

      const response = yield* Effect.tryPromise({
        try: (signal) =>
          fetchStripe("payment_intents", {
            apiUrl: this.apiUrl,
            method: "POST",
            headers: {
              ...this.versionedHeaders,
              ...FORM_CONTENT_TYPE,
              "Idempotency-Key": options.idempotencyKey,
            },
            body: body.toString(),
            signal,
          }),
        catch: (error) => error,
      });
      const responseText = yield* Effect.tryPromise({
        try: () => response.text(),
        catch: (error) => error,
      });
      if (!response.ok) {
        const cardErrorMessage = readStripeCardErrorMessage(responseText);
        if (cardErrorMessage) {
          return {
            status: "card-error" as const,
            message: cardErrorMessage,
          };
        }
        return yield* Effect.fail(
          new Error(
            `Stripe API error: ${response.status} ${response.statusText} ${responseText}`,
          ),
        );
      }

      const paymentIntent = yield* Effect.try({
        try: () => JSON.parse(responseText) as StripePaymentIntentResponse,
        catch: (error) => error,
      });
      if (!paymentIntent.id || paymentIntent.status !== "succeeded") {
        return yield* Effect.fail(
          new Error(
            `Stripe payment ${paymentIntent.id ?? ""} ended with status ${paymentIntent.status ?? "unknown"}`,
          ),
        );
      }
      return {
        status: "succeeded" as const,
        paymentIntentId: paymentIntent.id,
      };
    }).pipe(Effect.uninterruptible);
  }

  getCheckoutSessionPriceIds(
    sessionId: string,
  ): Effect.Effect<string[], unknown> {
    return this.read<StripeCheckoutSessionLineItemsResponse>(
      `checkout/sessions/${encodeURIComponent(sessionId)}/line_items?limit=10`,
    ).pipe(Effect.map((payload) => readUniquePriceIds(payload.data)));
  }

  getSubscriptionPriceIds(
    subscriptionId: string,
  ): Effect.Effect<string[], unknown> {
    return this.readSubscription(subscriptionId).pipe(
      Effect.map((payload) => readUniquePriceIds(payload.items?.data)),
    );
  }

  createBillingPortalSession(options: {
    subscriptionId: string;
    returnUrl: string;
  }): Effect.Effect<{ portalUrl: string }, unknown> {
    return Effect.gen({ self: this }, function* () {
      const subscription = yield* this.readSubscription(options.subscriptionId);
      const customerId =
        typeof subscription.customer === "string"
          ? subscription.customer
          : subscription.customer?.id;

      if (!customerId?.trim()) {
        return yield* Effect.fail(
          new Error("Stripe subscription has no customer"),
        );
      }

      const session = yield* this.request<StripeCheckoutSessionResponse>(
        "billing_portal/sessions",
        {
          method: "POST",
          headers: { ...this.authHeader, ...FORM_CONTENT_TYPE },
          body: new URLSearchParams({
            customer: customerId,
            return_url: options.returnUrl,
          }).toString(),
        },
      ).pipe(Effect.uninterruptible);

      if (!session.url) {
        return yield* Effect.fail(
          new Error("No billing portal URL returned from Stripe"),
        );
      }

      return { portalUrl: session.url };
    });
  }

  getSubscriptionUserId(
    subscriptionId: string,
  ): Effect.Effect<string | null, unknown> {
    return this.readSubscription(subscriptionId).pipe(
      Effect.map((payload) => {
        const userId = payload.metadata?.user_id;
        return typeof userId === "string" && userId.trim().length > 0
          ? userId.trim()
          : null;
      }),
    );
  }

  private readSubscription(subscriptionId: string) {
    return this.read<StripeSubscriptionResponse>(
      `subscriptions/${encodeURIComponent(subscriptionId)}`,
    );
  }
}
