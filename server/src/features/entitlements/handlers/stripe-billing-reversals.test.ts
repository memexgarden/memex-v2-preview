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
  creditPackDeficitMicros,
  creditPackReversals,
  creditState,
  findStripeEvent,
  payCheckoutSession,
  readStripeKeys,
  stripeApi,
} from "./test-stripe-billing";
import { deliver } from "./test-stripe-webhook-delivery";

describe("Stripe credit purchases (real test-mode payments)", () => {
  it("a refunded credit pack reverses its usage credits once, and tracks spent balance as deficit settled by later packs", async () => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const keys = readStripeKeys(backend);
    const user = await backend.createUser();
    const before = await creditState(backend, user);
    const since = Math.floor(Date.now() / 1000);

    const sessionId = await createPackCheckout(backend, user);
    await payCheckoutSession(keys, sessionId, user);
    const completed = await findStripeEvent(
      backend,
      keys,
      "checkout.session.completed",
      (object) => object.id === sessionId,
      since,
    );
    const completedBody = JSON.stringify(completed);
    expect(
      (
        await deliver(
          backend,
          completedBody,
          signStripePayload(completedBody, keys.webhookSecret),
        )
      ).body,
    ).toBe("OK");
    expect((await creditState(backend, user)).paygMicros).toBe(
      before.paygMicros + PACK_MICROS,
    );

    const paymentIntentId = completed.data.object.payment_intent as string;
    const paymentIntent = await stripeApi<{ latest_charge: string }>(
      keys,
      "GET",
      `payment_intents/${paymentIntentId}`,
    );
    await stripeApi(keys, "POST", "refunds", {
      payment_intent: paymentIntentId,
    });
    const refunded = await findStripeEvent(
      backend,
      keys,
      "charge.refunded",
      (object) => object.id === paymentIntent.latest_charge,
      since,
    );
    const refundedBody = JSON.stringify(refunded);
    const refundSignature = signStripePayload(refundedBody, keys.webhookSecret);
    const firstRefund = await deliver(backend, refundedBody, refundSignature);
    expect({ status: firstRefund.status, body: firstRefund.body }).toEqual({
      status: 200,
      body: "OK",
    });
    const secondRefund = await deliver(backend, refundedBody, refundSignature);
    expect({
      status: secondRefund.status,
      body: secondRefund.body,
    }).toEqual({
      status: 200,
      body: "Already processed",
    });

    expect((await creditState(backend, user)).paygMicros).toBe(
      before.paygMicros,
    );
    expect(await creditPackDeficitMicros(backend, user)).toBe(0);
    expect(
      await creditPackReversals(backend, paymentIntent.latest_charge),
    ).toEqual([
      {
        reversal_key: `refunds:${paymentIntent.latest_charge}`,
        reason: "refund",
        micros: String(PACK_MICROS),
      },
    ]);

    // Buy a second pack with the saved card, spend most of it, refund it,
    // and verify the spent portion becomes a deficit settled by the next pack.
    const secondBuy = await backend.callFunction<{ status: string }>(
      "checkout",
      {
        as: user,
        body: {
          planId: PACK_ID,
          purchaseId: randomUUID(),
          useSavedCard: true,
        },
      },
    );
    expect(secondBuy.status).toBe(200);
    expect(secondBuy.body.status).toBe("succeeded");
    const afterSecondBuy = await creditState(backend, user);
    expect(afterSecondBuy.paygMicros).toBe(before.paygMicros + PACK_MICROS);
    const savedCardPi = afterSecondBuy.events.find(
      (event) => event.event_type === "payment_intent.succeeded",
    )!.resource_id;

    const spentFromPack = 6_000_000;
    const { rows: consumed } = await backend.db.query<{ success: boolean }>(
      "select success from public.memex_consume_user_usage_balance($1, $2, $3)",
      [user.id, before.paygMicros + spentFromPack, Date.now()],
    );
    expect(consumed[0]?.success).toBe(true);
    expect((await creditState(backend, user)).paygMicros).toBe(
      PACK_MICROS - spentFromPack,
    );

    const savedCardIntent = await stripeApi<{ latest_charge: string }>(
      keys,
      "GET",
      `payment_intents/${savedCardPi}`,
    );
    await stripeApi(keys, "POST", "refunds", {
      payment_intent: savedCardPi,
    });
    const savedCardRefunded = await findStripeEvent(
      backend,
      keys,
      "charge.refunded",
      (object) => object.id === savedCardIntent.latest_charge,
      since,
    );
    const savedCardRefundBody = JSON.stringify(savedCardRefunded);
    const savedCardRefundRes = await deliver(
      backend,
      savedCardRefundBody,
      signStripePayload(savedCardRefundBody, keys.webhookSecret),
    );
    expect({
      status: savedCardRefundRes.status,
      body: savedCardRefundRes.body,
    }).toEqual({ status: 200, body: "OK" });
    expect((await creditState(backend, user)).paygMicros).toBe(0);
    expect(await creditPackDeficitMicros(backend, user)).toBe(spentFromPack);

    const thirdBuy = await backend.callFunction<{ status: string }>(
      "checkout",
      {
        as: user,
        body: {
          planId: PACK_ID,
          purchaseId: randomUUID(),
          useSavedCard: true,
        },
      },
    );
    expect(thirdBuy.status).toBe(200);
    expect(thirdBuy.body.status).toBe("succeeded");
    expect(await creditPackDeficitMicros(backend, user)).toBe(0);
    expect((await creditState(backend, user)).paygMicros).toBe(
      PACK_MICROS - spentFromPack,
    );
  }, 300_000);

  it("a disputed credit pack reverses spent and unspent balance into deficit, and restores when the dispute is won", async () => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const keys = readStripeKeys(backend);
    const user = await backend.createUser();
    const before = await creditState(backend, user);
    const since = Math.floor(Date.now() / 1000);

    const sessionId = await createPackCheckout(backend, user);
    await payCheckoutSession(keys, sessionId, user, "tok_createDispute");
    const completed = await findStripeEvent(
      backend,
      keys,
      "checkout.session.completed",
      (object) => object.id === sessionId,
      since,
    );
    const completedBody = JSON.stringify(completed);
    expect(
      (
        await deliver(
          backend,
          completedBody,
          signStripePayload(completedBody, keys.webhookSecret),
        )
      ).body,
    ).toBe("OK");
    expect((await creditState(backend, user)).paygMicros).toBe(
      before.paygMicros + PACK_MICROS,
    );

    const spentFromPack = 6_000_000;
    const remainingBeforeDispute = PACK_MICROS - spentFromPack;
    const { rows: consumed } = await backend.db.query<{ success: boolean }>(
      "select success from public.memex_consume_user_usage_balance($1, $2, $3)",
      [user.id, before.paygMicros + spentFromPack, Date.now()],
    );
    expect(consumed[0]?.success).toBe(true);
    expect((await creditState(backend, user)).paygMicros).toBe(
      remainingBeforeDispute,
    );

    const paymentIntentId = completed.data.object.payment_intent as string;
    const paymentIntent = await stripeApi<{ latest_charge: string }>(
      keys,
      "GET",
      `payment_intents/${paymentIntentId}`,
    );
    const created = await findStripeEvent(
      backend,
      keys,
      "charge.dispute.created",
      (object) => object.charge === paymentIntent.latest_charge,
      since,
    );
    const disputeId = created.data.object.id;
    const createdBody = JSON.stringify(created);
    const createdSignature = signStripePayload(createdBody, keys.webhookSecret);
    const firstDispute = await deliver(backend, createdBody, createdSignature);
    expect({
      status: firstDispute.status,
      body: firstDispute.body,
    }).toEqual({ status: 200, body: "OK" });
    const secondDispute = await deliver(backend, createdBody, createdSignature);
    expect({
      status: secondDispute.status,
      body: secondDispute.body,
    }).toEqual({ status: 200, body: "Already processed" });

    expect((await creditState(backend, user)).paygMicros).toBe(0);
    expect(await creditPackDeficitMicros(backend, user)).toBe(spentFromPack);
    expect(
      await creditPackReversals(backend, paymentIntent.latest_charge),
    ).toEqual([
      {
        reversal_key: `dispute:${disputeId}`,
        reason: "dispute",
        micros: String(PACK_MICROS),
      },
    ]);

    await stripeApi(keys, "POST", `disputes/${disputeId}`, {
      "evidence[uncategorized_text]": "winning_evidence",
      submit: "true",
    });
    const closed = await findStripeEvent(
      backend,
      keys,
      "charge.dispute.closed",
      (object) => object.id === disputeId,
      since,
    );
    expect(closed.data.object.status).toBe("won");
    const closedBody = JSON.stringify(closed);
    const closedSignature = signStripePayload(closedBody, keys.webhookSecret);
    const firstClosed = await deliver(backend, closedBody, closedSignature);
    expect({ status: firstClosed.status, body: firstClosed.body }).toEqual({
      status: 200,
      body: "OK",
    });
    const secondClosed = await deliver(backend, closedBody, closedSignature);
    expect({
      status: secondClosed.status,
      body: secondClosed.body,
    }).toEqual({ status: 200, body: "Already processed" });

    expect(await creditPackDeficitMicros(backend, user)).toBe(0);
    expect((await creditState(backend, user)).paygMicros).toBe(
      remainingBeforeDispute,
    );
    expect(
      await creditPackReversals(backend, paymentIntent.latest_charge),
    ).toEqual([
      {
        reversal_key: `dispute:${disputeId}`,
        reason: "dispute",
        micros: "0",
      },
    ]);
  }, 420_000);
});
