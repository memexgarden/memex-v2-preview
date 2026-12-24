/**
 * The requests that StripeService sends and how it reads Stripe's answers.
 * Charge and dispute answers are the recorded test-mode responses in
 * ../testing/captures. A checkout session answer only needs its `url` here.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { StripeService } from "./stripe-service";

const CAPTURES_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../testing/captures",
);
const CHECKOUT_URL = "https://checkout.stripe.com/c/pay/test";
const STRIPE_API_VERSION = "2026-06-24.dahlia";

type Capture = {
  request: { method: string; url: string };
  outcome: { status: number; body: string };
};

type StripeAnswer = { status?: number; body: unknown };

type SentRequest = {
  method: string;
  url: string;
  headers: Record<string, string>;
  form: Record<string, string>;
};

function readCapture(name: string): Capture {
  return JSON.parse(
    readFileSync(path.join(CAPTURES_DIR, `${name}.json`), "utf8"),
  ) as Capture;
}

function captureBody(name: string): Record<string, unknown> {
  return JSON.parse(readCapture(name).outcome.body) as Record<string, unknown>;
}

const logger: LoggerServiceInterface = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

let sent: SentRequest[];
let answers: Map<string, StripeAnswer>;

function createService() {
  return new StripeService({
    secretKey: "sk_test_contract",
    webAppOrigin: "https://memex.garden",
    logger,
  });
}

function answer(method: string, url: string, value: StripeAnswer) {
  answers.set(`${method} ${url}`, value);
}

beforeEach(() => {
  sent = [];
  answers = new Map([
    [
      "POST https://api.stripe.com/v1/checkout/sessions",
      { body: { url: CHECKOUT_URL } },
    ],
  ]);
  vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
    const request = {
      method: init.method ?? "GET",
      url: input,
      headers: Object.fromEntries(new Headers(init.headers)),
      form: Object.fromEntries(new URLSearchParams(String(init.body ?? ""))),
    };
    sent.push(request);
    const found = answers.get(`${request.method} ${request.url}`);
    if (!found) throw new Error(`Unexpected ${request.method} ${request.url}`);
    return new Response(
      typeof found.body === "string" ? found.body : JSON.stringify(found.body),
      { status: found.status ?? 200 },
    );
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("StripeService checkout", () => {
  it("sends a subscription checkout for a recurring price", async () => {
    answer("GET", "https://api.stripe.com/v1/prices/price_pro", {
      body: { id: "price_pro", recurring: { interval: "month" } },
    });

    await expect(
      Effect.runPromise(
        createService().createCheckout({
          userId: "user-1",
          variantId: " price_pro ",
          email: " reader@example.com ",
          customData: { plan: "pro" },
          idempotencyKey: "key-1",
          discountCode: " WELCOME ",
        }),
      ),
    ).resolves.toEqual({ checkoutUrl: CHECKOUT_URL });

    expect(sent).toHaveLength(2);
    expect(sent[1]!.headers).toEqual({
      authorization: "Bearer sk_test_contract",
      "content-type": "application/x-www-form-urlencoded",
      "idempotency-key": "key-1",
    });
    expect(sent[1]!.form).toEqual({
      mode: "subscription",
      "line_items[0][price]": "price_pro",
      "line_items[0][quantity]": "1",
      success_url: "https://memex.garden/upgradeSuccessful",
      cancel_url: "https://memex.garden/dashboard?pricing=1",
      client_reference_id: "user-1",
      customer_email: "reader@example.com",
      "metadata[user_id]": "user-1",
      "metadata[price_id]": "price_pro",
      "metadata[plan]": "pro",
      "metadata[idempotency_key]": "key-1",
      "subscription_data[metadata][user_id]": "user-1",
      "subscription_data[metadata][price_id]": "price_pro",
      "subscription_data[metadata][plan]": "pro",
      "subscription_data[metadata][idempotency_key]": "key-1",
      "discounts[0][coupon]": "WELCOME",
    });
  });

  it("sends a one-time payment checkout with promotion codes for a price that does not recur", async () => {
    answer("GET", "https://api.stripe.com/v1/prices/price_once", {
      body: { id: "price_once", recurring: null },
    });

    await Effect.runPromise(
      createService().createCheckout({
        userId: "user-1",
        variantId: "price_once",
        customerId: "cus_1",
        email: "reader@example.com",
      }),
    );

    expect(sent[1]!.form).toEqual({
      mode: "payment",
      "line_items[0][price]": "price_once",
      "line_items[0][quantity]": "1",
      success_url: "https://memex.garden/upgradeSuccessful",
      cancel_url: "https://memex.garden/dashboard?pricing=1",
      client_reference_id: "user-1",
      customer: "cus_1",
      "metadata[user_id]": "user-1",
      "metadata[price_id]": "price_once",
      "payment_intent_data[setup_future_usage]": "off_session",
      "payment_intent_data[metadata][user_id]": "user-1",
      "payment_intent_data[metadata][price_id]": "price_once",
      allow_promotion_codes: "true",
    });
  });

  it("sends a credit pack without a price lookup, a discount or promotion codes", async () => {
    await Effect.runPromise(
      createService().createCheckout({
        userId: "user-1",
        variantId: "credits-10",
        discountCode: "WELCOME",
        creditPack: { name: "10 credits", amountCents: 1000 },
      }),
    );
    await Effect.runPromise(
      createService().createCheckout({
        userId: "user-1",
        variantId: "credits-10",
        creditPack: {
          name: "10 credits",
          amountCents: 1000,
          stripePriceId: "price_pack",
        },
      }),
    );

    expect(sent.map((request) => request.url)).toEqual([
      "https://api.stripe.com/v1/checkout/sessions",
      "https://api.stripe.com/v1/checkout/sessions",
    ]);
    expect(sent[0]!.headers["stripe-version"]).toBe(STRIPE_API_VERSION);
    const shared = {
      mode: "payment",
      "adaptive_pricing[enabled]": "false",
      "line_items[0][quantity]": "1",
      success_url: "https://memex.garden/upgradeSuccessful",
      cancel_url: "https://memex.garden/dashboard?pricing=1",
      client_reference_id: "user-1",
      "metadata[user_id]": "user-1",
      "metadata[price_id]": "credits-10",
      "payment_intent_data[metadata][user_id]": "user-1",
      "payment_intent_data[metadata][price_id]": "credits-10",
    };
    expect(sent[0]!.form).toEqual({
      ...shared,
      "line_items[0][price_data][currency]": "usd",
      "line_items[0][price_data][unit_amount]": "1000",
      "line_items[0][price_data][product_data][name]": "10 credits",
    });
    expect(sent[1]!.form).toEqual({
      ...shared,
      "line_items[0][price]": "price_pack",
    });
  });

  it("refuses an empty price id before any request", async () => {
    await expect(
      Effect.runPromise(
        createService().createCheckout({ userId: "user-1", variantId: " " }),
      ),
    ).rejects.toThrow("variantId must be a non-empty Stripe price id");
    expect(sent).toEqual([]);
  });

  it("sends a model credit checkout with tax and one key for each purchase", async () => {
    await expect(
      Effect.runPromise(
        createService().createModelCreditCheckout({
          userId: " user-1 ",
          purchaseId: " purchase-1 ",
          email: " reader@example.com ",
          creditAmountMicros: 10_000_000,
        }),
      ),
    ).resolves.toEqual({ checkoutUrl: CHECKOUT_URL });

    expect(sent[0]!.headers).toEqual({
      authorization: "Bearer sk_test_contract",
      "content-type": "application/x-www-form-urlencoded",
      "idempotency-key": "model-credit-topup:user-1:purchase-1",
      "stripe-version": STRIPE_API_VERSION,
    });
    expect(sent[0]!.form).toEqual({
      mode: "payment",
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": "usd",
      "line_items[0][price_data][unit_amount]": "1000",
      "line_items[0][price_data][tax_behavior]": "exclusive",
      "line_items[0][price_data][product_data][name]": "Memex model credits",
      "line_items[0][price_data][product_data][description]":
        "$10 in prepaid model credits",
      "automatic_tax[enabled]": "true",
      "adaptive_pricing[enabled]": "false",
      allow_promotion_codes: "false",
      success_url: "https://memex.garden/upgradeSuccessful",
      cancel_url: "https://memex.garden/dashboard?pricing=1",
      client_reference_id: "user-1",
      customer_email: "reader@example.com",
      "metadata[billing_kind]": "model_credit_topup",
      "metadata[user_id]": "user-1",
      "metadata[purchase_id]": "purchase-1",
      "metadata[model_credit_amount_micros]": "10000000",
      "payment_intent_data[metadata][billing_kind]": "model_credit_topup",
      "payment_intent_data[metadata][user_id]": "user-1",
      "payment_intent_data[metadata][purchase_id]": "purchase-1",
      "payment_intent_data[metadata][model_credit_amount_micros]": "10000000",
    });
  });

  it.each([
    [{ userId: " " }, "userId must be provided"],
    [{ purchaseId: " " }, "purchaseId must be provided"],
    [{ creditAmountMicros: 0 }, "positive whole number of USD cents"],
    [{ creditAmountMicros: 10_001 }, "positive whole number of USD cents"],
  ])("refuses the model credit input %j", async (input, message) => {
    await expect(
      Effect.runPromise(
        createService().createModelCreditCheckout({
          userId: "user-1",
          purchaseId: "purchase-1",
          creditAmountMicros: 10_000_000,
          ...input,
        }),
      ),
    ).rejects.toThrow(message);
    expect(sent).toEqual([]);
  });
});

describe("StripeService charges and disputes", () => {
  it.each([
    "api-charge-refunded-model-credits",
    "api-charge-disputed-model-credits",
  ])("reads the model credit payment of %s", async (name) => {
    const { request } = readCapture(name);
    const charge = captureBody(name) as {
      id: string;
      amount: number;
      amount_refunded: number;
      currency: string;
      metadata: Record<string, string>;
    };
    answer("GET", request.url, { body: charge });

    await expect(
      Effect.runPromise(
        createService().getModelCreditPaymentContextForCharge(` ${charge.id} `),
      ),
    ).resolves.toEqual({
      chargeId: charge.id,
      chargeAmountCents: charge.amount,
      refundedAmountCents: charge.amount_refunded,
      currency: charge.currency,
      userId: charge.metadata.user_id,
      purchaseId: charge.metadata.purchase_id,
      creditAmountMicros: Number(charge.metadata.model_credit_amount_micros),
    });
    expect(sent[0]!.headers["stripe-version"]).toBe(STRIPE_API_VERSION);
    await expect(
      Effect.runPromise(createService().getCreditPackCharge(charge.id)),
    ).resolves.toBeNull();
  });

  it("reads another charge as a credit pack charge, not as a model credit payment", async () => {
    const { request } = readCapture("api-charge-refunded-model-credits");
    const charge = {
      ...captureBody("api-charge-refunded-model-credits"),
      metadata: { user_id: "user-1", price_id: "credits-10" },
    } as unknown as { id: string; amount: number; currency: string };
    answer("GET", request.url, { body: charge });

    await expect(
      Effect.runPromise(
        createService().getModelCreditPaymentContextForCharge(charge.id),
      ),
    ).resolves.toBeNull();
    await expect(
      Effect.runPromise(createService().getCreditPackCharge(charge.id)),
    ).resolves.toEqual({
      requestedChargeId: charge.id,
      chargeId: charge.id,
      chargeAmountCents: charge.amount,
      refundedAmountCents: 1000,
      currency: charge.currency,
      priceId: "credits-10",
      userId: "user-1",
    });
  });

  it.each([
    { amount: 0 },
    { amount_refunded: 1001 },
    { currency: "" },
    { id: "" },
  ])("refuses a model credit charge with %j", async (fault) => {
    const { request } = readCapture("api-charge-refunded-model-credits");
    const charge = captureBody("api-charge-refunded-model-credits");
    answer("GET", request.url, { body: { ...charge, ...fault } });

    await expect(
      Effect.runPromise(
        createService().getModelCreditPaymentContextForCharge(
          String(charge["id"]),
        ),
      ),
    ).rejects.toThrow("has invalid model-credit metadata");
  });

  it.each(["api-dispute-won", "api-dispute-needs-response"])(
    "reads the dispute of %s",
    async (name) => {
      const { request } = readCapture(name);
      const dispute = captureBody(name) as {
        id: string;
        amount: number;
        charge: string;
        currency: string;
        status: string;
      };
      answer("GET", request.url, { body: dispute });

      await expect(
        Effect.runPromise(createService().getDisputeContext(dispute.id)),
      ).resolves.toEqual({
        disputeId: dispute.id,
        chargeId: dispute.charge,
        amountCents: dispute.amount,
        currency: dispute.currency,
        status: dispute.status,
      });
    },
  );

  it.each([{ charge: null }, { amount: 0 }, { status: " " }, { currency: "" }])(
    "refuses a dispute with %j",
    async (fault) => {
      const { request } = readCapture("api-dispute-won");
      const dispute = captureBody("api-dispute-won");
      answer("GET", request.url, { body: { ...dispute, ...fault } });

      await expect(
        Effect.runPromise(
          createService().getDisputeContext(String(dispute["id"])),
        ),
      ).rejects.toThrow("Stripe dispute response is incomplete");
    },
  );

  it("refuses an empty charge or dispute id before any request", async () => {
    const service = createService();
    await expect(
      Effect.runPromise(service.getModelCreditPaymentContextForCharge(" ")),
    ).rejects.toThrow("chargeId must be provided");
    await expect(
      Effect.runPromise(service.getCreditPackCharge(" ")),
    ).rejects.toThrow("chargeId must be provided");
    await expect(
      Effect.runPromise(service.getDisputeContext(" ")),
    ).rejects.toThrow("disputeId must be provided");
    expect(sent).toEqual([]);
  });
});
