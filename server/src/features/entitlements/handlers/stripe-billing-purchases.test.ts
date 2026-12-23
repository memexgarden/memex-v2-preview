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
  PACK_ID,
  PACK_MICROS,
  createPackCheckout,
  creditState,
  findStripeEvent,
  payCheckoutSession,
  readStripeKeys,
  startStripeListen,
} from "./test-stripe-billing";
import { deliver } from "./test-stripe-webhook-delivery";

describe("Stripe credit purchases (real test-mode payments)", () => {
  it("a credit pack paid on the Stripe page adds its credits once, delivered by stripe listen", async () => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const keys = readStripeKeys(backend);
    const listen = await startStripeListen(backend, keys);
    onTestFinished(() => listen.stop());
    const user = await backend.createUser();
    const before = await creditState(backend, user);
    const since = Math.floor(Date.now() / 1000);

    const sessionId = await createPackCheckout(backend, user);
    const { rows: customers } = await backend.db.query(
      "select stripe_customer_id from public.stripe_customers where user_id = $1",
      [user.id],
    );
    expect(customers).toHaveLength(1);
    await payCheckoutSession(keys, sessionId, user);

    const event = await findStripeEvent(
      backend,
      keys,
      "checkout.session.completed",
      (object) => object.id === sessionId,
      since,
    );
    await backend.waitFor(async () => listen.deliveries.get(event.id) === 200, {
      description: `stripe listen to deliver ${event.id}`,
      timeoutMs: 60_000,
    });
    const after = await creditState(backend, user);
    expect(after.paygMicros - before.paygMicros).toBe(PACK_MICROS);
    expect(after.planId).toBe(PACK_ID);
    expect(after.events.filter((row) => row.resource_id === sessionId)).toEqual(
      [
        {
          provider: "stripe",
          event_key: sessionId,
          event_type: "checkout.session.completed",
          resource_id: sessionId,
          product_id: PACK_ID,
        },
      ],
    );

    // Stripe delivers an event again when it did not see a 2xx in time.
    const rawBody = JSON.stringify(event);
    const again = await deliver(
      backend,
      rawBody,
      signStripePayload(rawBody, keys.webhookSecret),
    );
    expect(again.status).toBe(200);
    expect(again.body).toBe("Already processed");
    expect(await creditState(backend, user)).toEqual(after);
  }, 180_000);

  it("a pack bought with the saved card adds its credits once, also when payment_intent.succeeded arrives", async () => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const keys = readStripeKeys(backend);
    const user = await backend.createUser();
    const since = Math.floor(Date.now() / 1000);

    // First purchase on the Stripe page saves the card to the customer.
    const sessionId = await createPackCheckout(backend, user);
    await payCheckoutSession(keys, sessionId, user);
    const checkoutEvent = await findStripeEvent(
      backend,
      keys,
      "checkout.session.completed",
      (object) => object.id === sessionId,
      since,
    );
    const checkoutBody = JSON.stringify(checkoutEvent);
    expect(
      (
        await deliver(
          backend,
          checkoutBody,
          signStripePayload(checkoutBody, keys.webhookSecret),
        )
      ).body,
    ).toBe("OK");
    const savedCard = await backend.callFunction<{
      card: { brand: string; last4: string } | null;
    }>("get-saved-card", { as: user });
    expect(savedCard.status).toBe(200);
    expect(savedCard.body.card).toEqual({ brand: "visa", last4: "4242" });
    const before = await creditState(backend, user);

    const purchaseId = randomUUID();
    const bought = await backend.callFunction<{ status: string }>("checkout", {
      as: user,
      body: { planId: PACK_ID, purchaseId, useSavedCard: true },
    });
    expect(bought.status).toBe(200);
    expect(bought.body.status).toBe("succeeded");
    const afterBuy = await creditState(backend, user);
    expect(afterBuy.paygMicros - before.paygMicros).toBe(PACK_MICROS);
    const newEvents = afterBuy.events.slice(before.events.length);
    expect(newEvents).toHaveLength(1);
    expect(newEvents[0]).toMatchObject({
      provider: "stripe",
      event_type: "payment_intent.succeeded",
      product_id: PACK_ID,
    });
    const paymentIntentId = newEvents[0]!.resource_id;
    expect(paymentIntentId).toMatch(/^pi_/);

    // The same purchase again (a retried request) charges nothing new.
    const retried = await backend.callFunction<{ status: string }>("checkout", {
      as: user,
      body: { planId: PACK_ID, purchaseId, useSavedCard: true },
    });
    expect(retried.status).toBe(200);
    expect(await creditState(backend, user)).toEqual(afterBuy);

    const paymentEvent = await findStripeEvent(
      backend,
      keys,
      "payment_intent.succeeded",
      (object) => object.id === paymentIntentId,
      since,
    );
    expect(
      (paymentEvent.data.object.metadata as Record<string, string>).source,
    ).toBe("saved-card");
    const paymentBody = JSON.stringify(paymentEvent);
    const webhook = await deliver(
      backend,
      paymentBody,
      signStripePayload(paymentBody, keys.webhookSecret),
      "payment-intent-succeeded-saved-card-already-processed",
    );
    expect(webhook.status).toBe(200);
    expect(webhook.body).toBe("Already processed");
    expect(await creditState(backend, user)).toEqual(afterBuy);
  }, 240_000);
});
