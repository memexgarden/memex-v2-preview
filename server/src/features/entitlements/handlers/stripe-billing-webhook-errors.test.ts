/**
 * Backend entry (webhook, no UI): Stripe credit purchases with real test-mode
 * data (coverage-plan/backend-only.md, entitlements: Stripe webhook).
 *
 * Every payment here is a real Stripe test-mode payment on Memex's own
 * checkout or PaymentIntent, made by the product's functions
 * (`checkout`); the test completes the Stripe page
 * the way the Stripe CLI's own `checkout.session.completed` fixture does
 * (`payment_pages/<id>/confirm` with the test card `tok_visa`). Events are the
 * real events Stripe made for those payments: delivered by `stripe listen`, or
 * read back from Stripe's events API and delivered again with the namespace's
 * webhook secret (the secret `stripe listen` signs with).
 *
 * Needs, in `.cache/e2e/<namespace>/provider-keys.env`: a test-mode
 * `STRIPE_SECRET_KEY` (sk_test_) and `STRIPE_WEBHOOK_SECRET` from
 * `stripe listen --print-secret`; and the Stripe CLI on PATH.
 */
import { randomUUID } from "node:crypto";
import { describe, expect, it, onTestFinished } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import { signStripePayload } from "./stripe-billing-test-helpers";
import {
  PACK_MICROS,
  createPackCheckout,
  creditState,
  findStripeEvent,
  payCheckoutSession,
  readStripeKeys,
} from "./test-stripe-billing";
import { deliver } from "./test-stripe-webhook-delivery";

describe("Stripe credit purchases (real test-mode payments)", () => {
  it("refuses an event with a wrong signature and writes nothing, then accepts the same event once", async () => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const keys = readStripeKeys(backend);
    const user = await backend.createUser();
    const since = Math.floor(Date.now() / 1000);
    // No listener runs here: the event reaches the webhook only below.
    const sessionId = await createPackCheckout(backend, user);
    await payCheckoutSession(keys, sessionId, user);
    const event = await findStripeEvent(
      backend,
      keys,
      "checkout.session.completed",
      (object) => object.id === sessionId,
      since,
    );
    const before = await creditState(backend, user);
    const rawBody = JSON.stringify(event);

    const wrongSecret = await deliver(
      backend,
      rawBody,
      signStripePayload(rawBody, `whsec_${randomUUID().replaceAll("-", "")}`),
    );
    expect(wrongSecret.status).toBe(401);
    const unsigned = await backend.callFunction("stripe-webhook", {
      rawBody,
    });
    expect(unsigned.status).toBe(401);
    expect(await creditState(backend, user)).toEqual(before);
    const { rows: claimed } = await backend.db.query(
      "select 1 from public.billing_webhook_events where event_key in ($1, $2)",
      [sessionId, event.id],
    );
    expect(claimed).toHaveLength(0);

    const signature = signStripePayload(rawBody, keys.webhookSecret);
    const first = await deliver(
      backend,
      rawBody,
      signature,
      "checkout-session-completed-credit-pack",
    );
    expect(first.status).toBe(200);
    expect(first.body).toBe("OK");
    const second = await deliver(backend, rawBody, signature);
    expect(second.status).toBe(200);
    expect(second.body).toBe("Already processed");
    const after = await creditState(backend, user);
    expect(after.paygMicros - before.paygMicros).toBe(PACK_MICROS);
    expect(after.events.map((row) => row.event_key)).toEqual([sessionId]);
  }, 180_000);

  it("refuses a correctly signed event whose signature timestamp is an hour old", async () => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const keys = readStripeKeys(backend);
    const user = await backend.createUser();
    const since = Math.floor(Date.now() / 1000);
    const sessionId = await createPackCheckout(backend, user);
    await payCheckoutSession(keys, sessionId, user);
    const event = await findStripeEvent(
      backend,
      keys,
      "checkout.session.completed",
      (object) => object.id === sessionId,
      since,
    );
    const before = await creditState(backend, user);
    const rawBody = JSON.stringify(event);

    const stale = await deliver(
      backend,
      rawBody,
      signStripePayload(
        rawBody,
        keys.webhookSecret,
        Math.floor(Date.now() / 1000) - 3600,
      ),
    );
    expect(await creditState(backend, user)).toEqual(before);
    expect(stale.status).toBeGreaterThanOrEqual(400);
  }, 180_000);

  it("a webhook event that fails while processing answers a generic 500, without Stripe error details, and claims nothing", async () => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const keys = readStripeKeys(backend);
    // A signed dispute event whose dispute does not exist in Stripe: the
    // webhook's Stripe read of the dispute fails.
    const disputeId = `dp_${randomUUID().replaceAll("-", "")}`;
    const eventId = `evt_${randomUUID().replaceAll("-", "")}`;
    const rawBody = JSON.stringify({
      id: eventId,
      object: "event",
      type: "charge.dispute.closed",
      data: { object: { id: disputeId, object: "dispute" } },
    });

    const result = await backend.callFunction<string>("stripe-webhook", {
      rawBody,
      headers: {
        "Stripe-Signature": signStripePayload(rawBody, keys.webhookSecret),
      },
    });
    expect(result.status).toBe(500);
    expect(result.body).toBe("Webhook processing failed");
    const { rows: claimed } = await backend.db.query(
      "select 1 from public.billing_webhook_events where event_key = $1",
      [eventId],
    );
    expect(claimed).toHaveLength(0);
  }, 60_000);
});
