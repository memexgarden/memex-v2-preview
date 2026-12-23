import type { StripePriceResponse } from "./stripe-api-helpers";
import {
  STRIPE_MODEL_CREDIT_METADATA_KEYS,
  STRIPE_MODEL_CREDIT_TOP_UP_KIND,
} from "./stripe-model-credit-metadata";

interface StripeCheckoutRedirects {
  successUrl: string;
  cancelUrl: string;
}

export function buildStripeCheckoutBody(
  options: StripeCheckoutRedirects & {
    userId: string;
    priceId: string;
    /** The Stripe price, or null for a credit pack, which has no price lookup. */
    price: Pick<StripePriceResponse, "recurring"> | null;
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
  },
): URLSearchParams {
  const {
    userId,
    priceId,
    price,
    email,
    customerId,
    customData = {},
    idempotencyKey,
    discountCode,
    creditPack,
    successUrl,
    cancelUrl,
  } = options;
  const mode = price?.recurring != null ? "subscription" : "payment";
  const metadata: Record<string, string> = {
    user_id: userId,
    price_id: priceId,
    ...customData,
  };
  if (idempotencyKey) {
    metadata.idempotency_key = idempotencyKey;
  }

  const body = new URLSearchParams();
  body.set("mode", mode);
  if (creditPack?.stripePriceId) {
    body.set("line_items[0][price]", creditPack.stripePriceId);
    body.set("adaptive_pricing[enabled]", "false");
  } else if (creditPack) {
    body.set("line_items[0][price_data][currency]", "usd");
    body.set(
      "line_items[0][price_data][unit_amount]",
      String(creditPack.amountCents),
    );
    body.set("line_items[0][price_data][product_data][name]", creditPack.name);
    body.set("adaptive_pricing[enabled]", "false");
  } else {
    body.set("line_items[0][price]", priceId);
  }
  body.set("line_items[0][quantity]", "1");
  body.set("success_url", successUrl);
  body.set("cancel_url", cancelUrl);
  body.set("client_reference_id", userId);
  if (customerId) {
    body.set("customer", customerId);
  } else if (email?.trim()) {
    body.set("customer_email", email.trim());
  }
  for (const [key, value] of Object.entries(metadata)) {
    body.set(`metadata[${key}]`, value);
  }
  if (customerId && mode === "payment") {
    body.set("payment_intent_data[setup_future_usage]", "off_session");
  }

  if (mode === "subscription") {
    for (const [key, value] of Object.entries(metadata)) {
      body.set(`subscription_data[metadata][${key}]`, value);
    }
  } else {
    for (const [key, value] of Object.entries(metadata)) {
      body.set(`payment_intent_data[metadata][${key}]`, value);
    }
  }

  const normalizedDiscountCode = discountCode?.trim();
  if (!creditPack && normalizedDiscountCode) {
    body.set("discounts[0][coupon]", normalizedDiscountCode);
  } else if (!creditPack) {
    body.set("allow_promotion_codes", "true");
  }

  return body;
}

export function buildStripeModelCreditCheckout(
  options: StripeCheckoutRedirects & {
    userId: string;
    email?: string;
    purchaseId: string;
    creditAmountMicros: number;
  },
): { body: URLSearchParams; userId: string; purchaseId: string } {
  const userId = options.userId.trim();
  const purchaseId = options.purchaseId.trim();
  const creditAmountMicros = options.creditAmountMicros;
  const unitAmountCents = creditAmountMicros / 10_000;

  if (!userId) {
    throw new Error("userId must be provided");
  }
  if (!purchaseId) {
    throw new Error("purchaseId must be provided");
  }
  if (
    !Number.isSafeInteger(creditAmountMicros) ||
    !Number.isSafeInteger(unitAmountCents) ||
    unitAmountCents <= 0
  ) {
    throw new Error(
      "creditAmountMicros must be a positive whole number of USD cents",
    );
  }

  const metadata: Record<string, string> = {
    [STRIPE_MODEL_CREDIT_METADATA_KEYS.kind]: STRIPE_MODEL_CREDIT_TOP_UP_KIND,
    [STRIPE_MODEL_CREDIT_METADATA_KEYS.userId]: userId,
    [STRIPE_MODEL_CREDIT_METADATA_KEYS.purchaseId]: purchaseId,
    [STRIPE_MODEL_CREDIT_METADATA_KEYS.creditAmountMicros]:
      String(creditAmountMicros),
  };
  const body = new URLSearchParams();
  body.set("mode", "payment");
  body.set("line_items[0][quantity]", "1");
  body.set("line_items[0][price_data][currency]", "usd");
  body.set("line_items[0][price_data][unit_amount]", String(unitAmountCents));
  body.set("line_items[0][price_data][tax_behavior]", "exclusive");
  body.set(
    "line_items[0][price_data][product_data][name]",
    "Memex model credits",
  );
  body.set(
    "line_items[0][price_data][product_data][description]",
    `$${unitAmountCents / 100} in prepaid model credits`,
  );
  body.set("automatic_tax[enabled]", "true");
  body.set("adaptive_pricing[enabled]", "false");
  body.set("allow_promotion_codes", "false");
  body.set("success_url", options.successUrl);
  body.set("cancel_url", options.cancelUrl);
  body.set("client_reference_id", userId);
  if (options.email?.trim()) {
    body.set("customer_email", options.email.trim());
  }
  for (const [key, value] of Object.entries(metadata)) {
    body.set(`metadata[${key}]`, value);
    body.set(`payment_intent_data[metadata][${key}]`, value);
  }

  return { body, userId, purchaseId };
}
