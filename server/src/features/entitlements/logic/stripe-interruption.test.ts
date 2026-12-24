/**
 * Callers that leave while Stripe works on their request. The database and all
 * code up to the address of Stripe are real. A local server gives the answers:
 * the payment is the recorded one in ../testing/captures.
 */
import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
} from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { MEMEX_API_KEY_HEADER } from "@app/common/features/core/utils/public-endpoints";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { AuthAdminService } from "../../auth/services/auth-admin-service";
import { createStripeWebhookWorkflow } from "../../core/live/create-billing-workflows";
import {
  createTestBackend,
  type TestBackend,
  type TestUser,
} from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { DeleteUserAccountLogic } from "../../users/logic/delete-user-account-logic";
import { UsersLogic } from "../../users/logic/users-logic";
import {
  createReplay,
  creditState,
  PACK_ID,
  PACK_MICROS,
  SAVED_CARD_EVENT,
} from "../handlers/test-stripe-billing";
import type { StripeService } from "../services/stripe-service";
import { startTestStripe } from "../services/test-stripe-server";
import { EntitlementsStorage } from "../storage/entitlements-storage";
import type { StripeWebhookEvent } from "../types";
import { EntitlementsCheckoutLogic } from "./entitlements-checkout-logic";

const SUBSCRIPTION_IDS = ["sub_1", "sub_2"];

let backend: TestBackend;
let user: TestUser;

beforeAll(async () => {
  backend = await createTestBackend();
});

afterAll(() => backend.close());

beforeEach(async () => {
  user = await backend.createUser();
});

/** Memex Auth of the test backend, for the last step of an account deletion. */
class TestBackendAuth extends AuthAdminService {
  constructor() {
    super({});
  }

  async deleteUser(userId: string) {
    const { authApiUrl, serviceRoleKey } = backend.stack;
    const response = await fetch(`${authApiUrl}/admin/users/${userId}`, {
      method: "DELETE",
      headers: {
        [MEMEX_API_KEY_HEADER]: serviceRoleKey,
        authorization: `Bearer ${serviceRoleKey}`,
      },
    });
    expect(response.status).toBe(200);
  }
}

function createLogic(stripe: StripeService) {
  const db = backend.serviceClient;
  const userStorage = new UsersStorage({ storage: db });
  const storage = {
    entitlements: new EntitlementsStorage({
      db,
      logger: new MemoryLoggerService(),
    }),
  };
  const users = new UsersLogic({ storage: { user: userStorage } });
  const services = { stripe };
  return {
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
    deleteAccount: new DeleteUserAccountLogic({
      storage: { user: userStorage },
      services: {
        ...createTestBackendServices({ db }),
        stripe,
        authAdmin: new TestBackendAuth(),
        logger: new MemoryLoggerService(),
      },
      searchIndex: {
        collectTargets: () => Promise.reject(new Error("No search index")),
        syncAfterDeletion: () => Promise.reject(new Error("No search index")),
      },
    }),
  };
}

function startCaller(work: Effect.Effect<unknown, unknown>) {
  const controller = new AbortController();
  const exit = Effect.runPromiseExit(work, { signal: controller.signal });
  onTestFinished(() => controller.abort());
  return { exit, leave: () => controller.abort() };
}

it("adds the credits of a charge one time when its caller leaves", async () => {
  const event = JSON.parse(
    createReplay(user.id)(SAVED_CARD_EVENT),
  ) as StripeWebhookEvent;
  const stripe = await startTestStripe(({ route }) => ({
    body: route.startsWith("GET /customers/")
      ? { data: [{ id: "pm_1", card: { brand: "visa", last4: "4242" } }] }
      : event.data!.object,
  }));
  await backend.db.query(
    "insert into public.stripe_customers (user_id, stripe_customer_id) values ($1, $2)",
    [user.id, `cus_${randomUUID().replaceAll("-", "")}`],
  );
  const { checkout, webhook } = createLogic(stripe.service);
  const before = await creditState(backend, user);
  const purchase = checkout.checkout({
    userId: user.id,
    payload: { planId: PACK_ID, useSavedCard: true, purchaseId: randomUUID() },
    isSignedInSession: true,
  });

  const caller = startCaller(purchase);
  await stripe.leaveDuring({
    route: "POST /payment_intents",
    leave: caller.leave,
  });
  await caller.exit;

  const charges = () =>
    stripe.requests.filter(({ route }) => route === "POST /payment_intents");
  expect(charges().map(({ result }) => result)).toEqual(["answered"]);
  const charged = await creditState(backend, user);
  expect(charged.paygMicros - before.paygMicros).toBe(PACK_MICROS);

  // The purchase again, and then the event that Stripe sends for the payment.
  await Effect.runPromise(purchase);
  expect(await Effect.runPromise(webhook.process(event))).toBe(
    "Already processed",
  );
  expect(new Set(charges().map((charge) => charge.idempotencyKey)).size).toBe(
    1,
  );
  expect(await creditState(backend, user)).toEqual(charged);
});

it("cancels each subscription and deletes the account when the caller leaves", async () => {
  const stripe = await startTestStripe(({ route }) => ({
    body: route.startsWith("GET /subscriptions/search")
      ? { data: SUBSCRIPTION_IDS.map((id) => ({ id, status: "active" })) }
      : {},
  }));
  const { deleteAccount } = createLogic(stripe.service);

  const caller = startCaller(deleteAccount.execute(user.id));
  await stripe.leaveDuring({
    route: "DELETE /subscriptions/",
    count: SUBSCRIPTION_IDS.length,
    leave: caller.leave,
  });
  await caller.exit;

  expect(
    stripe.requests
      .filter(({ route }) => route.startsWith("DELETE"))
      .map(({ route, result }) => `${route} ${result}`)
      .sort(),
  ).toEqual(
    SUBSCRIPTION_IDS.map((id) => `DELETE /subscriptions/${id} answered`),
  );
  const { rows } = await backend.db.query(
    `select
       (select count(*)::int from memex_auth."user" where id = $1) as sign_ins,
       (select count(*)::int from public.user_profiles where id = $1) as profiles`,
    [user.id],
  );
  expect(rows).toEqual([{ sign_ins: 0, profiles: 0 }]);
});

it("ends after the other cancellations when one fails", async () => {
  const events: string[] = [];
  const stripe = await startTestStripe(({ route }) => {
    events.push(route);
    if (route.startsWith("GET")) {
      return {
        body: {
          data: SUBSCRIPTION_IDS.map((id) => ({ id, status: "active" })),
        },
      };
    }
    return route.endsWith("sub_1")
      ? { status: 500, body: "Stripe is down" }
      : { body: {} };
  });

  const cancellation = Effect.runPromise(
    stripe.service.cancelUserSubscriptions({ userId: user.id }),
  ).catch((error: unknown) => {
    events.push("ended");
    return error;
  });
  await stripe.leaveDuring({
    route: "DELETE /subscriptions/sub_2",
    leave: () => {},
  });

  expect(await cancellation).toEqual(
    new Error("Stripe API error: 500 Internal Server Error Stripe is down"),
  );
  expect(events).toEqual([
    "GET /subscriptions/search",
    "DELETE /subscriptions/sub_1",
    "DELETE /subscriptions/sub_2",
    "ended",
  ]);
});

describe("a caller of Stripe that leaves", () => {
  const customer = { userId: "user-1", email: "reader@example.com" };

  it.each<{
    route: string;
    call: (service: StripeService) => Effect.Effect<unknown, unknown>;
  }>([
    {
      route: "POST /customers",
      call: (service) => service.createCustomer(customer),
    },
    {
      route: "POST /checkout/sessions",
      call: (service) =>
        service.createCheckout({
          userId: "user-1",
          variantId: PACK_ID,
          creditPack: { name: "10 credits", amountCents: 1000 },
        }),
    },
    {
      route: "POST /billing_portal/sessions",
      call: (service) =>
        service.createBillingPortalSession({
          subscriptionId: "sub_1",
          returnUrl: "https://memex.garden",
        }),
    },
    {
      route: "POST /payment_intents",
      call: (service) =>
        service.chargeSavedCard({
          customerId: "cus_1",
          paymentMethodId: "pm_1",
          amountCents: 1000,
          metadata: {},
          idempotencyKey: "key-1",
        }),
    },
    {
      route: "POST /payment_intents",
      call: (service) =>
        service.createAgenticPayment({
          userId: "user-1",
          priceId: PACK_ID,
          amount: 1000,
          currency: "usd",
          sharedPaymentToken: "token",
        }),
    },
    {
      route: "DELETE /subscriptions/sub_1",
      call: (service) =>
        service.cancelUserSubscriptions({
          userId: "user-1",
          subscriptionId: "sub_1",
        }),
    },
  ])("lets $route finish", async ({ route, call }) => {
    const stripe = await startTestStripe(() => ({
      body: { id: "cus_1", customer: "cus_1", url: "https://stripe.test" },
    }));
    const caller = startCaller(call(stripe.service));

    await stripe.leaveDuring({ route, leave: caller.leave });
    await caller.exit;

    expect(stripe.requests.at(-1)).toMatchObject({ route, result: "answered" });
  });

  it.each<{
    route: string;
    call: (service: StripeService) => Effect.Effect<unknown, unknown>;
  }>([
    {
      route: "GET /customers",
      call: (service) => service.hasCustomerWithEmail(customer.email),
    },
    {
      route: "GET /subscriptions/search",
      call: (service) => service.cancelUserSubscriptions({ userId: "user-1" }),
    },
    {
      route: "GET /subscriptions/sub_1",
      call: (service) =>
        service.createBillingPortalSession({
          subscriptionId: "sub_1",
          returnUrl: "https://memex.garden",
        }),
    },
    {
      route: "GET /charges/ch_1",
      call: (service) => service.getCreditPackCharge("ch_1"),
    },
  ])("stops $route and sends nothing after it", async ({ route, call }) => {
    const stripe = await startTestStripe(() => ({ body: {} }));
    const caller = startCaller(call(stripe.service));

    await stripe.leaveDuring({ route, leave: caller.leave });
    await caller.exit;

    expect(stripe.requests).toEqual([
      expect.objectContaining({ route, result: "stopped" }),
    ]);
  });
});
