/**
 * Billing work that is interrupted at each of its network requests, on the
 * isolated backend. The webhook events, the payment and the refunded charge are
 * the recorded test-mode data in ../testing/captures, with new ids.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { Effect, Exit } from "effect";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { ensureMcpApiKeyEffect } from "../../agent-actions/utils/ensure-mcp-api-key";
import { AuthAdminService } from "../../auth/services/auth-admin-service";
import type { BackendDatabase } from "../../core/database/database";
import { createStripeWebhookWorkflow } from "../../core/live/create-billing-workflows";
import {
  createTestBackend,
  type TestBackend,
  type TestUser,
} from "../../core/tests/api";
import { UsersLogic } from "../../users/logic/users-logic";
import {
  creditState,
  PACK_ID,
  PACK_MICROS,
} from "../handlers/test-stripe-billing";
import { TestStripeService } from "../services/test-stripe-service";
import { EntitlementsStorage } from "../storage/entitlements-storage";
import type { StripeWebhookEvent } from "../types";
import { readStripeModelCreditPayment } from "../utils/stripe-charge-details";
import { AgentCreateUserLogic } from "./agent-create-user-logic";
import { EntitlementsCheckoutLogic } from "./entitlements-checkout-logic";

const SAVED_CARD_EVENT =
  "webhook-payment-intent-succeeded-saved-card-already-processed";

type Phase = "sent" | "answered";

let backend: TestBackend;
let user: TestUser;
let onRequest: ((phase: Phase) => void) | null = null;

/** Reports each request of the billing code, to Stripe and to the database. */
async function send<T>(request: () => Promise<T>): Promise<T> {
  onRequest?.("sent");
  const answer = await request();
  onRequest?.("answered");
  return answer;
}

/** Stripe in one case: it takes a payment one time for each idempotency key. */
class ReplayedStripe extends TestStripeService {
  readonly payments = new Map<string, string>();
  paymentIntentId = "";
  refundedCharge = "";

  getSavedCard() {
    return Effect.promise(() =>
      send(async () => ({
        paymentMethodId: "pm_card_visa",
        brand: "visa",
        last4: "4242",
      })),
    );
  }

  chargeSavedCard({ idempotencyKey }: { idempotencyKey: string }) {
    return send(async () => {
      const paymentIntentId =
        this.payments.get(idempotencyKey) ?? this.paymentIntentId;
      this.payments.set(idempotencyKey, paymentIntentId);
      return { status: "succeeded" as const, paymentIntentId };
    });
  }

  getModelCreditPaymentContextForCharge = (requestedChargeId: string) =>
    send(async () =>
      readStripeModelCreditPayment({
        charge: JSON.parse(this.refundedCharge),
        requestedChargeId,
      }),
    );
}

/** Memex Auth for an agent sign-up: it makes a real account without a profile. */
class AgentSignUpAuth extends AuthAdminService {
  account: TestUser | null = null;

  constructor() {
    super({});
  }

  async listUsers() {
    return { users: [], page: 1, totalPages: 1, error: null };
  }

  createUser() {
    return send(async () => {
      const { id, email } = (this.account = await backend.createUser({
        initialize: false,
      }));
      return {
        user: {
          id,
          email,
          aud: "authenticated",
          app_metadata: {},
          user_metadata: {},
          created_at: new Date().toISOString(),
        },
        error: null,
      };
    });
  }
}

beforeAll(async () => {
  backend = await createTestBackend();
  user = await backend.createUser();
  await backend.db.query(
    "insert into public.stripe_customers (user_id, stripe_customer_id) values ($1, $2)",
    [user.id, `cus_${randomUUID().replaceAll("-", "")}`],
  );
});

afterAll(() => backend.close());

beforeEach(() => {
  onRequest = null;
});

function createLogic() {
  const db = createClient<BackendDatabase>(
    backend.stack.baseUrl,
    backend.stack.serviceRoleKey,
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: withMemexApiRequests(
          (input, init) => send(() => fetch(input, init)),
          [backend.stack.baseUrl],
        ),
      },
    },
  );
  const stripe = new ReplayedStripe();
  const storage = {
    entitlements: new EntitlementsStorage({
      db,
      logger: new MemoryLoggerService(),
    }),
  };
  const services = { stripe };
  const users = new UsersLogic({
    storage: { user: new UsersStorage({ storage: db }) },
  });
  return {
    users,
    stripe,
    checkout: new EntitlementsCheckoutLogic({
      storage,
      services,
      users,
      catalog: { isProductionApp: false, stripePriceIds: {} },
      checkoutLink: { signingKey: "", webAppOrigin: backend.stack.baseUrl },
    }),
    webhook: createStripeWebhookWorkflow({
      storage,
      services,
      users,
      stripePriceIds: {},
    }).logic,
  };
}

/** Reads recorded data as if Stripe had made it for this user and this case. */
function createReplay() {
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
      .replaceAll(recordedUserId, user.id)
      .replaceAll(/\b(evt|pi|ch|cs_test)_[A-Za-z0-9]+/g, `$&${suffix}`)
      .replaceAll(/\btest-[0-9a-f-]{36}/g, `test-${suffix}`);
  };
}

const readEvent = (body: string) => JSON.parse(body) as StripeWebhookEvent;

/** Runs the work and interrupts it at one phase of one request. */
async function runInterrupted(
  work: Effect.Effect<unknown, unknown>,
  at: { request: number; phase: Phase },
) {
  const caller = new AbortController();
  const seen = { sent: 0, answered: 0 };
  onRequest = (phase) => {
    seen[phase] += 1;
    if (phase === at.phase && seen[phase] === at.request) caller.abort();
  };
  const exit = await Effect.runPromiseExit(work, { signal: caller.signal });
  onRequest = null;
  return { exit, reached: caller.signal.aborted };
}

async function interruptEachRequest(
  runCase: (at: { request: number; phase: Phase }) => Promise<boolean>,
): Promise<number> {
  let interruptions = 0;
  for (let request = 1; ; request += 1) {
    for (const phase of ["sent", "answered"] as const) {
      if (!(await runCase({ request, phase }))) return interruptions;
      interruptions += 1;
    }
  }
}

async function modelCredits() {
  const { rows } = await backend.db.query<{
    granted: string;
    remaining: string;
    reversed: string;
  }>(
    `select coalesce(sum(amount_micros), 0)::text as granted,
            coalesce(sum(remaining_micros), 0)::text as remaining,
            coalesce(sum(reversed_micros), 0)::text as reversed
       from public.model_credit_funding_lots where user_id = $1`,
    [user.id],
  );
  return {
    granted: Number(rows[0]!.granted),
    remaining: Number(rows[0]!.remaining),
    reversed: Number(rows[0]!.reversed),
  };
}

describe("billing that is interrupted at each request", () => {
  it("adds the credits of each saved-card payment one time", async () => {
    const interruptions = await interruptEachRequest(async (at) => {
      const event = readEvent(createReplay()(SAVED_CARD_EVENT));
      const { stripe, checkout, webhook } = createLogic();
      stripe.paymentIntentId = event.data!.object!.id!;
      const before = await creditState(backend, user);
      const purchase = checkout.checkout({
        userId: user.id,
        payload: {
          planId: PACK_ID,
          useSavedCard: true,
          purchaseId: randomUUID(),
        },
        isSignedInSession: true,
      });

      const { reached } = await runInterrupted(purchase, at);
      const interrupted = await creditState(backend, user);
      expect(interrupted.paygMicros - before.paygMicros).toBe(
        stripe.payments.size * PACK_MICROS,
      );

      await Effect.runPromise(purchase);
      expect(await Effect.runPromise(webhook.process(event))).toBe(
        "Already processed",
      );
      const after = await creditState(backend, user);
      expect(stripe.payments.size).toBe(1);
      expect(after.paygMicros - before.paygMicros).toBe(PACK_MICROS);
      expect(after.events).toHaveLength(before.events.length + 1);
      return reached;
    });

    expect(interruptions).toBeGreaterThan(0);
  });

  it.each(["webhook-checkout-session-completed-credit-pack", SAVED_CARD_EVENT])(
    "adds the credits of %s one time",
    async (name) => {
      const { webhook } = createLogic();

      const interruptions = await interruptEachRequest(async (at) => {
        const event = readEvent(createReplay()(name));
        const before = await creditState(backend, user);

        const { reached } = await runInterrupted(webhook.process(event), at);
        const interrupted = await creditState(backend, user);
        expect(interrupted.paygMicros - before.paygMicros).toBe(PACK_MICROS);

        expect(await Effect.runPromise(webhook.process(event))).toBe(
          "Already processed",
        );
        expect(await creditState(backend, user)).toEqual(interrupted);
        return reached;
      });

      expect(interruptions).toBeGreaterThan(0);
    },
  );

  it("grants a model-credit top-up and takes back its refund one time", async () => {
    const { stripe, webhook } = createLogic();

    const interruptions = await interruptEachRequest(async (at) => {
      const replay = createReplay();
      const paid = readEvent(
        replay("webhook-checkout-session-completed-model-credits"),
      );
      const refunded = readEvent(
        replay("webhook-charge-refunded-model-credits"),
      );
      stripe.refundedCharge = replay("api-charge-refunded-model-credits");
      const before = await modelCredits();

      const grant = await runInterrupted(webhook.process(paid), at);
      const granted = await modelCredits();
      expect(granted.granted).toBeGreaterThan(before.granted);
      const amount = granted.granted - before.granted;
      await Effect.runPromise(webhook.process(paid));
      expect(await modelCredits()).toEqual(granted);

      const refund = await runInterrupted(webhook.process(refunded), at);
      const reversed = await modelCredits();
      expect(reversed).toEqual({
        granted: granted.granted,
        remaining: before.remaining,
        reversed: before.reversed + amount,
      });
      await Effect.runPromise(webhook.process(refunded));
      expect(await modelCredits()).toEqual(reversed);
      return grant.reached || refund.reached;
    });

    expect(interruptions).toBeGreaterThan(0);
  });

  it("gives each account that an agent makes a profile and an API key", async () => {
    let accounts = 0;
    await interruptEachRequest(async (at) => {
      const auth = new AgentSignUpAuth();
      const { users } = createLogic();
      const logic = new AgentCreateUserLogic({
        storage: {},
        services: { authAdmin: auth },
        users,
        getServerTimestamp: () => Date.now(),
        ensureMcpApiKey: (userId) => ensureMcpApiKeyEffect(userId, users),
        initializeUser: () =>
          send(() =>
            backend.callFunction("initialize-user", { as: auth.account! }),
          ),
      });

      const { reached } = await runInterrupted(
        logic.create({ targetUserEmail: `agent-${randomUUID()}@example.com` }),
        at,
      );

      if (auth.account) {
        accounts += 1;
        const { rows } = await backend.db.query(
          `select settings->'mcpServer'->'config'->>'apiKey' as api_key
             from public.user_profiles where id = $1`,
          [auth.account.id],
        );
        expect(rows).toEqual([{ api_key: expect.any(String) }]);
      }
      return reached;
    });

    expect(accounts).toBeGreaterThan(1);
  });

  it("stops a saved-card read when its caller leaves", async () => {
    const { checkout } = createLogic();

    const { exit } = await runInterrupted(checkout.getSavedCard(user.id), {
      request: 1,
      phase: "sent",
    });

    expect(Exit.hasInterrupts(exit)).toBe(true);
  });
});
