import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  getBillingPlanIncludedUsageBalanceMicros,
  resolveBillingPlanCatalogEntry,
} from "@app/common/features/core/utils/billing/billing-plan-catalog";
import { expect } from "vitest";
import type { TestBackend, TestUser } from "../../core/tests/api";

export const PACK_ID = "credit-pack-1000";
export const SAVED_CARD_EVENT =
  "webhook-payment-intent-succeeded-saved-card-already-processed";
const LISTEN_EVENTS = [
  "checkout.session.completed",
  "payment_intent.succeeded",
  "charge.refunded",
  "charge.dispute.created",
  "charge.dispute.closed",
];
// The billing address the Stripe CLI's checkout fixture uses for its test card.
const TEST_CARD_BILLING = {
  "billing_details[name]": "Jenny Rosen",
  "billing_details[address][line1]": "354 Oyster Point Blvd",
  "billing_details[address][postal_code]": "94080",
  "billing_details[address][city]": "South San Francisco",
  "billing_details[address][state]": "CA",
  "billing_details[address][country]": "US",
};

export interface StripeKeys {
  secretKey: string;
  webhookSecret: string;
}

interface StripeEvent {
  id: string;
  type: string;
  created: number;
  data: { object: Record<string, unknown> & { id: string } };
}

export function readStripeKeys(backend: TestBackend): StripeKeys {
  const file = path.join(backend.stack.homeDir, "provider-keys.env");
  const text = readFileSync(file, "utf8");
  const read = (name: string) =>
    text.match(new RegExp(`^${name}=(.*)$`, "m"))?.[1]?.trim() ?? "";
  const keys = {
    secretKey: read("STRIPE_SECRET_KEY"),
    webhookSecret: read("STRIPE_WEBHOOK_SECRET"),
  };
  if (!keys.secretKey.startsWith("sk_test_")) {
    throw new Error(`${file} needs a test-mode STRIPE_SECRET_KEY.`);
  }
  if (!keys.webhookSecret.startsWith("whsec_")) {
    throw new Error(
      `${file} needs STRIPE_WEBHOOK_SECRET from \`stripe listen --print-secret\`.`,
    );
  }
  return keys;
}

export async function stripeApi<T = Record<string, unknown>>(
  keys: StripeKeys,
  method: "GET" | "POST",
  apiPath: string,
  params: Record<string, string> = {},
): Promise<T> {
  const query = new URLSearchParams(params).toString();
  const url =
    method === "GET" && query
      ? `https://api.stripe.com/v1/${apiPath}?${query}`
      : `https://api.stripe.com/v1/${apiPath}`;
  const response = await fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${keys.secretKey}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    ...(method === "POST" ? { body: query } : {}),
  });
  const body = (await response.json()) as T & {
    error?: Record<string, unknown>;
  };
  if (!response.ok) {
    throw new Error(
      `Stripe ${method} ${apiPath} failed with ${response.status}: ${JSON.stringify(body.error)}`,
    );
  }
  return body;
}

/** Pays an open Checkout Session with a test card, as Stripe's CLI fixture does. */
export async function payCheckoutSession(
  keys: StripeKeys,
  sessionId: string,
  user: TestUser,
  cardToken = "tok_visa",
): Promise<void> {
  const page = await stripeApi<{ total_summary: { due: number } }>(
    keys,
    "GET",
    `payment_pages/${sessionId}`,
  );
  const paymentMethod = await stripeApi<{ id: string }>(
    keys,
    "POST",
    "payment_methods",
    {
      type: "card",
      "card[token]": cardToken,
      "billing_details[email]": user.email,
      ...TEST_CARD_BILLING,
    },
  );
  const confirmed = await stripeApi<{ status: string }>(
    keys,
    "POST",
    `payment_pages/${sessionId}/confirm`,
    {
      payment_method: paymentMethod.id,
      expected_amount: String(page.total_summary.due),
    },
  );
  expect(confirmed.status).toBe("complete");
}

function checkoutSessionId(checkoutUrl: string): string {
  const id = checkoutUrl.match(/\/(cs_test_[A-Za-z0-9]+)/)?.[1];
  if (!id) throw new Error("Checkout URL has no test-mode session id.");
  return id;
}

/** The real event Stripe made for one object, read from Stripe's events API. */
export async function findStripeEvent(
  backend: TestBackend,
  keys: StripeKeys,
  type: string,
  match: (object: Record<string, unknown>) => boolean,
  since: number,
): Promise<StripeEvent> {
  return backend.waitFor(
    async () => {
      const events = await stripeApi<{ data: StripeEvent[] }>(
        keys,
        "GET",
        "events",
        {
          type,
          "created[gte]": String(since - 5),
          limit: "100",
        },
      );
      return events.data.find((event) => match(event.data.object));
    },
    {
      description: `Stripe ${type} event`,
      timeoutMs: 60_000,
      intervalMs: 2_000,
    },
  );
}

/** Reads recorded data as if Stripe had made it for this user and this case. */
export function createReplay(userId: string) {
  const suffix = randomUUID().replaceAll("-", "");
  return (name: string): string => {
    const capture = JSON.parse(
      readFileSync(
        path.join(import.meta.dirname, `../testing/captures/${name}.json`),
        "utf8",
      ),
    ) as { request: { body?: string }; outcome: { body: string } };
    const body = name.startsWith("webhook-")
      ? capture.request.body!
      : capture.outcome.body;
    const recordedUserId = body.match(/"user_id":\s*"([0-9a-f-]{36})"/)![1]!;
    return body
      .replaceAll(recordedUserId, userId)
      .replaceAll(/\b(evt|pi|ch|cs_test)_[A-Za-z0-9]+/g, `$&${suffix}`)
      .replaceAll(/\btest-[0-9a-f-]{36}/g, `test-${suffix}`);
  };
}

export async function creditState(backend: TestBackend, user: TestUser) {
  const { rows: profile } = await backend.db.query<{
    payg: string | null;
    plan: string | null;
  }>(
    `select entitlements->>'usageBalancePaygMicros' as payg,
                entitlements->>'currentPlanId' as plan
         from public.user_profiles where id = $1`,
    [user.id],
  );
  const { rows: events } = await backend.db.query<{
    provider: string;
    event_key: string;
    event_type: string;
    resource_id: string;
    product_id: string | null;
  }>(
    `select provider, event_key, event_type, resource_id, product_id
         from public.billing_webhook_events where user_id = $1
         order by processed_at`,
    [user.id.toString()],
  );
  return {
    paygMicros: Number(profile[0]?.payg ?? 0),
    planId: profile[0]?.plan ?? null,
    events,
  };
}

export async function creditPackDeficitMicros(
  backend: TestBackend,
  user: TestUser,
) {
  const { rows } = await backend.db.query<{ deficit: string | null }>(
    `select entitlements->>'usageBalancePaygDeficitMicros' as deficit
         from public.user_profiles where id = $1`,
    [user.id],
  );
  return Number(rows[0]?.deficit ?? 0);
}

export async function creditPackReversals(
  backend: TestBackend,
  chargeId: string,
) {
  const { rows } = await backend.db.query<{
    reversal_key: string;
    reason: string;
    micros: string;
  }>(
    `select r.reversal_key, r.reason, r.cumulative_reversed_micros::text as micros
         from public.credit_pack_reversals r
         join public.credit_pack_reversal_charges c on c.id = r.charge_record_id
         where c.provider = 'stripe' and c.charge_id = $1
         order by r.reversal_key`,
    [chargeId],
  );
  return rows;
}

interface StripeListen {
  /** Event ids the listener forwarded, with the webhook's HTTP status. */
  deliveries: Map<string, number>;
  stop(): void;
}

/** `stripe listen` forwarding this account's test events to the namespace. */
export async function startStripeListen(
  backend: TestBackend,
  keys: StripeKeys,
): Promise<StripeListen> {
  const child: ChildProcess = spawn(
    "stripe",
    [
      "listen",
      "--skip-update",
      "--events",
      LISTEN_EVENTS.join(","),
      "--forward-to",
      `${backend.stack.functionsUrl}/stripe-webhook`,
    ],
    {
      env: {
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? "",
        STRIPE_API_KEY: keys.secretKey,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const deliveries = new Map<string, number>();
  let ready = false;
  const onOutput = (chunk: Buffer) => {
    const text = chunk.toString();
    if (text.includes("Ready!")) ready = true;
    for (const match of text.matchAll(
      /<--\s+\[(\d{3})\]\s+POST\s+\S+\s+\[(evt_[A-Za-z0-9]+)\]/g,
    )) {
      deliveries.set(match[2]!, Number(match[1]));
    }
  };
  child.stdout?.on("data", onOutput);
  child.stderr?.on("data", onOutput);
  const listen = {
    deliveries,
    stop: () => {
      child.kill("SIGTERM");
    },
  };
  try {
    await backend.waitFor(async () => ready || child.exitCode !== null, {
      description: "stripe listen to be ready",
      timeoutMs: 30_000,
    });
  } catch (error) {
    listen.stop();
    throw error;
  }
  if (!ready) throw new Error("stripe listen exited before it was ready.");
  return listen;
}

export async function createPackCheckout(backend: TestBackend, user: TestUser) {
  const checkout = await backend.callFunction<{ checkoutUrl: string }>(
    "checkout",
    { as: user, body: { variantId: PACK_ID } },
  );
  expect(checkout.status).toBe(200);
  return checkoutSessionId(checkout.body.checkoutUrl);
}

const pack = resolveBillingPlanCatalogEntry(PACK_ID)!;
export const PACK_MICROS = getBillingPlanIncludedUsageBalanceMicros(pack);
