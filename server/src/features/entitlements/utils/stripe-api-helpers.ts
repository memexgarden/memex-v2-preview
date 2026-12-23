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

export interface StripeCardErrorResponse {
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

export const STRIPE_REQUEST_TIMEOUT_MS = 15_000;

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

export async function fetchStripeJson<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const timeout = AbortSignal.timeout(STRIPE_REQUEST_TIMEOUT_MS);
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    ...init,
    signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(
      `Stripe API error: ${response.status} ${response.statusText} ${errorText}`,
    );
  }

  return (await response.json()) as T;
}
