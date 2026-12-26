import { Effect } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";

interface StripeErrorResponse {
  error?: {
    message?: string;
  };
}

export interface StripePriceResponse {
  id?: string;
  recurring?: {
    interval?: string;
  } | null;
}

export interface StripeCheckoutSessionResponse {
  id?: string;
  url?: string;
}

export interface StripeCheckoutSessionLineItemsResponse {
  data?: Array<{
    price?: string | { id?: string } | null;
  }>;
}

export interface StripeSubscriptionResponse {
  customer?: string | { id?: string } | null;
  metadata?: Record<string, string>;
  items?: {
    data?: Array<{
      price?: string | { id?: string } | null;
    }>;
  };
}

export interface StripeCustomerListResponse {
  data?: Array<{
    id?: string;
    email?: string | null;
  }>;
  has_more?: boolean;
}

export interface StripeSubscriptionSearchResponse {
  data?: Array<{
    id?: string;
    status?: string;
  }>;
  has_more?: boolean;
  next_page?: string | null;
}

export interface StripePaymentIntentResponse {
  id?: string;
  status?: string;
}

export interface StripeCustomerResponse {
  id?: string;
}

export interface StripePaymentMethodListResponse {
  data?: Array<{
    id?: string;
    card?: {
      brand?: string;
      last4?: string;
    } | null;
  }>;
}

interface StripeCardErrorResponse {
  error?: {
    type?: string;
    code?: string;
    message?: string;
  };
}

export interface StripeChargeResponse {
  id?: string;
  amount?: number;
  amount_refunded?: number;
  currency?: string;
  payment_intent?: string | { id?: string } | null;
  metadata?: Record<string, string>;
}

export interface StripeDisputeResponse {
  id?: string;
  amount?: number;
  currency?: string;
  status?: string;
  charge?: string | { id?: string } | null;
}

export const ONGOING_STRIPE_SUBSCRIPTION_STATUSES = new Set([
  "active",
  "trialing",
  "past_due",
  "unpaid",
  "paused",
  "incomplete",
]);

export const STRIPE_API_VERSION = "2026-06-24.dahlia";

// Shared payment tokens are only in Stripe's preview versions, not in STRIPE_API_VERSION.
export const STRIPE_SHARED_PAYMENT_TOKEN_API_VERSION = "2026-09-30.preview";

export const STRIPE_API_URL = "https://api.stripe.com/v1";

const STRIPE_REQUEST_TIMEOUT_MS = 15_000;

export function escapeStripeSearchString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function parseStripeErrorMessage(params: {
  status: number;
  statusText: string;
  responseText: string;
  action?: string;
}): string {
  const action = params.action ?? "create checkout";
  let details = "";

  if (params.responseText.length > 0) {
    try {
      const parsed = JSON.parse(params.responseText) as StripeErrorResponse;
      details = parsed.error?.message?.trim() ?? "";
    } catch {
      details = "";
    }
  }

  if (params.status === 404 && details.length === 0 && !params.action) {
    details = "Stripe could not find the configured price.";
  }

  return details.length > 0
    ? `Failed to ${action}: ${params.status} ${params.statusText}: ${details}`
    : `Failed to ${action}: ${params.status} ${params.statusText}`;
}

export function normalizeStripePriceId(
  price: string | { id?: string } | null | undefined,
): string | null {
  if (typeof price === "string" && price.trim().length > 0) {
    return price.trim();
  }

  if (
    typeof price === "object" &&
    price != null &&
    typeof price.id === "string" &&
    price.id.trim().length > 0
  ) {
    return price.id.trim();
  }

  return null;
}

/** The message of a card error, or null for another answer. */
export function readStripeCardErrorMessage(
  responseText: string,
): string | null {
  let cardError: StripeCardErrorResponse["error"] | undefined;
  try {
    cardError = (JSON.parse(responseText) as StripeCardErrorResponse).error;
  } catch {
    cardError = undefined;
  }
  return cardError?.type === "card_error"
    ? cardError.message?.trim() || "Your bank did not accept the payment"
    : null;
}

export function readUniquePriceIds(
  items: Array<{ price?: string | { id?: string } | null }> | undefined,
): string[] {
  return Array.from(
    new Set(
      (items ?? [])
        .map((item) => normalizeStripePriceId(item.price))
        .filter((value): value is string => value != null),
    ),
  );
}

/** One request to Stripe. It ends with its caller or after the time limit. */
export function fetchStripe(
  path: string,
  init: Omit<RequestInit, "signal"> & { apiUrl: string; signal: AbortSignal },
): Promise<Response> {
  const { apiUrl, signal, ...request } = init;
  return fetch(`${apiUrl}/${path}`, {
    ...request,
    signal: combineSignals(
      signal,
      AbortSignal.timeout(STRIPE_REQUEST_TIMEOUT_MS),
    ),
  });
}

export function fetchStripeJson<T>(
  path: string,
  init: Omit<RequestInit, "signal"> & { apiUrl: string },
): Effect.Effect<T, unknown> {
  return Effect.tryPromise({
    try: async (signal) => {
      const response = await fetchStripe(path, { ...init, signal });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(
          `Stripe API error: ${response.status} ${response.statusText} ${errorText}`,
        );
      }
      return (await response.json()) as T;
    },
    catch: (error) => error,
  });
}
