/**
 * The answers of the webhook and agent sign-up handlers, over the real Logic
 * and database. A local server in place of Stripe gives the recorded charge in
 * ../testing/captures.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { AuthAdminService } from "../../auth/services/auth-admin-service";
import {
  runFunctionHandler,
  type FunctionHandlerReturn,
} from "../../core/handlers/handler-effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  createRevenueCatWebhookWorkflow,
  createStripeWebhookWorkflow,
} from "../../core/live/create-billing-workflows";
import {
  createTestBackend,
  type TestBackend,
  type TestUser,
} from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { UsersLogic } from "../../users/logic/users-logic";
import { AgentCreateUserLogic } from "../logic/agent-create-user-logic";
import { startTestStripe } from "../services/test-stripe-server";
import { EntitlementsStorage } from "../storage/entitlements-storage";
import { agentCreateUser } from "./agent-create-user";
import { revenueCatWebhook } from "./revenuecat-webhook";
import { signStripePayload } from "./stripe-billing-test-helpers";
import { stripeWebhook } from "./stripe-webhook";
import { createReplay } from "./test-stripe-billing";

const SECRET = "whsec_local";

let backend: TestBackend;
let user: TestUser;

beforeAll(async () => {
  backend = await createTestBackend();
  user = await backend.createUser();
});

afterAll(() => backend.close());

function createDeps() {
  const db = backend.serviceClient;
  const logger = new MemoryLoggerService();
  return {
    logger,
    storage: { entitlements: new EntitlementsStorage({ db, logger }) },
    users: new UsersLogic({
      storage: { user: new UsersStorage({ storage: db }) },
    }),
  };
}

/** Runs a handler as the server does, with only the parts that it uses. */
function call<Input>(params: {
  handler: (
    input: Input,
    deps: FunctionHandlerDeps,
  ) => FunctionHandlerReturn<unknown>;
  input: Input;
  headers: Record<string, string>;
  body?: string;
  deps: Partial<FunctionHandlerDeps>;
  logger?: MemoryLoggerService;
}) {
  const { handler, input, headers, body, deps, logger } = params;
  return runFunctionHandler({
    handler,
    input,
    deps: {
      ...deps,
      services: {
        ...createTestBackendServices({ db: backend.serviceClient }),
        logger: logger ?? new MemoryLoggerService(),
      },
      request: new Request("http://memex.test", {
        method: "POST",
        headers,
        body,
      }),
    } as FunctionHandlerDeps,
  });
}

async function readAnswer(answer: unknown) {
  if (!(answer instanceof Response)) throw new Error("Not a Response");
  return { status: answer.status, body: await answer.text() };
}

async function reversedMicros() {
  const { rows } = await backend.db.query<{ reversed: string }>(
    `select coalesce(sum(reversed_micros), 0)::text as reversed
       from public.model_credit_funding_lots where user_id = $1`,
    [user.id],
  );
  return Number(rows[0]!.reversed);
}

it("answers a delivery that Stripe sends again as before", async () => {
  const replay = createReplay(user.id);
  let isDown = true;
  const stripe = await startTestStripe(() =>
    isDown
      ? { status: 500, body: "Stripe is down" }
      : { body: replay("api-charge-refunded-model-credits") },
  );
  const { logger, storage, users } = createDeps();
  const { logic } = createStripeWebhookWorkflow({
    storage,
    services: { stripe: stripe.service },
    users,
    stripePriceIds: {},
  });
  const deliver = async (body: string, secret = SECRET) =>
    readAnswer(
      await call({
        handler: stripeWebhook,
        input: null,
        headers: { "Stripe-Signature": signStripePayload(body, secret) },
        body,
        deps: { stripeWebhookWorkflow: { webhookSecret: SECRET, logic } },
        logger,
      }),
    );
  const paid = replay("webhook-checkout-session-completed-model-credits");
  const refunded = replay("webhook-charge-refunded-model-credits");

  expect(await deliver(paid, "whsec_other")).toEqual({
    status: 401,
    body: "Invalid signature",
  });
  expect(await deliver(paid)).toEqual({ status: 200, body: "OK" });
  expect(await deliver(paid)).toEqual({
    status: 200,
    body: "Already processed",
  });

  const failed = { status: 500, body: "Webhook processing failed" };
  expect(await deliver(refunded)).toEqual(failed);
  expect(await reversedMicros()).toBe(0);
  // The Logic throws a TypeError for this body.
  expect(await deliver("null")).toEqual(failed);
  expect(await deliver("{")).toEqual(failed);
  expect(
    logger.entries
      .filter(({ message }) => message === "Stripe webhook processing failed")
      .map(({ fields }) => (fields?.error as Error | undefined)?.name),
  ).toEqual(["Error", "TypeError", "SyntaxError"]);

  isDown = false;
  expect(await deliver(refunded)).toEqual({ status: 200, body: "OK" });
  const reversed = await reversedMicros();
  expect(reversed).toBeGreaterThan(0);
  expect(await deliver(refunded)).toEqual({
    status: 200,
    body: "Already processed",
  });
  expect(await reversedMicros()).toBe(reversed);
});

it("answers the deliveries of RevenueCat", async () => {
  const { storage, users } = createDeps();
  const { logic } = createRevenueCatWebhookWorkflow({
    storage,
    users,
    isProductionApp: false,
  });
  const deliver = (body: string, authorization = "Bearer token") =>
    call({
      handler: revenueCatWebhook,
      input: null,
      headers: { authorization },
      body,
      deps: { revenueCatWebhookWorkflow: { expectedToken: "token", logic } },
    });

  expect(await readAnswer(await deliver("{}", "Bearer other"))).toEqual({
    status: 401,
    body: '{"error":"Unauthorized"}',
  });
  expect(await readAnswer(await deliver("{}"))).toEqual({
    status: 400,
    body: '{"error":"Invalid RevenueCat event payload"}',
  });
  expect(await readAnswer(await deliver('{"event":{"type":"TEST"}}'))).toEqual({
    status: 200,
    body: '{"success":true}',
  });
  await expect(deliver("{")).rejects.toBeInstanceOf(SyntaxError);
  await expect(
    deliver(
      JSON.stringify({
        event: {
          type: "NON_RENEWING_PURCHASE",
          store: "APP_STORE",
          environment: "PRODUCTION",
          product_id: "unknown",
        },
      }),
    ),
  ).resolves.toBeInstanceOf(Response);
});

it("refuses an agent sign-up without the token or for an existing account", async () => {
  class NoSignIns extends AuthAdminService {
    async listUsers() {
      return { users: [], page: 1, totalPages: 1, error: null };
    }
  }
  const { users } = createDeps();
  const logic = new AgentCreateUserLogic({
    storage: {},
    services: { authAdmin: new NoSignIns({}) },
    users,
    getServerTimestamp: () => Date.now(),
    ensureMcpApiKey: () => {
      throw new Error("No account is made");
    },
    initializeUser: () => Promise.reject(new Error("No account is made")),
  });
  const signUp = async (token: string) =>
    readAnswer(
      await call({
        handler: agentCreateUser,
        input: { targetUserEmail: user.email },
        headers: { "x-agent-service-token": token },
        deps: { agentCreateUserWorkflow: { serviceToken: "token", logic } },
      }),
    );

  expect(await signUp(randomUUID())).toEqual({
    status: 401,
    body: '{"error":"Unauthorized"}',
  });
  const refused = await signUp("token");
  expect(refused.status).toBe(409);
  expect(JSON.parse(refused.body)).toMatchObject({
    error: "USER_ALREADY_EXISTS",
    userEmail: user.email,
  });
});
