/**
 * A chat without streaming whose caller leaves. The database and all code up to
 * the OpenRouter address are real. A local server answers for OpenRouter.
 */
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { afterAll, beforeAll, expect, it, onTestFinished } from "vitest";
import { llmRequestNonStreaming } from "../../ai-chat/handlers/chat";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createAiChatWorkflow } from "../../core/live/create-ai-model-workflows";
import { openIsolatedDatabase } from "../../core/tests/isolated-database";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../../core/utils/boundary-effect";
import { OpenRouterChatLogic } from "../../open-router/logic/open-router-chat-logic";
import { OpenRouterService } from "../../open-router/services/open-router-service";
import { createDirectOpenRouterBillingGateway } from "../utils/direct-open-router-billing";
import {
  createCredentials,
  saveAcceptedKey,
} from "../utils/test-open-router-credentials";

const ACCOUNT_READS = [
  "/rest/v1/model_provider_credentials",
  "/rest/v1/user_profiles",
];
const REJECTED_KEY_ANSWER = {
  error: { message: "Missing Authentication header", code: 401 },
};
const BALANCE = {
  currentPlanId: "free",
  status: "active",
  usageBalancePaygMicros: 5_000_000,
};
const UNCHANGED = {
  key_status: "valid",
  entitlements: BALANCE,
  billing_rows: 0,
};

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);

afterAll(() => database?.close());

/** OpenRouter, which holds its answer until `answer`. */
async function startOpenRouter(status: number, body: object) {
  const asked = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  let requestCount = 0;
  const server = createServer((_request, response) => {
    requestCount += 1;
    response.on("close", () => closed.resolve());
    asked.resolve();
    void answer.promise.then(() =>
      response
        .writeHead(status, { "Content-Type": "application/json" })
        .end(JSON.stringify(body)),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => {
    answer.resolve();
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/chat/completions`,
    asked: asked.promise,
    closed: closed.promise,
    answer: () => answer.resolve(),
    getRequestCount: () => requestCount,
  };
}

/** A user with a balance and an accepted key of their own. */
async function createUserWithKey() {
  const { db, query } = database;
  const userId = await database.createUser();
  await query(
    "update public.user_profiles set entitlements = $2 where id = $1",
    [userId, JSON.stringify(BALANCE)],
  );
  await saveAcceptedKey(
    db,
    userId,
    await createCredentials(db).prepareCredential(`test-${randomUUID()}`),
  );
  return userId;
}

async function setUp({
  status = 200,
  body = { choices: [{ message: { content: "answer" } }] } as object,
} = {}) {
  const { db, query, requests } = database;
  const openRouter = await startOpenRouter(status, body);
  const userId = await createUserWithKey();
  const users = new UsersStorage({ storage: db });
  const credentials = createCredentials(db);
  const chat = new OpenRouterChatLogic({
    storage: {},
    services: {
      openRouterChat: new OpenRouterService({
        apiKey: "server-key",
        chatCompletionsUrl: openRouter.url,
      }),
    },
    billingGateway: createDirectOpenRouterBillingGateway({
      users,
      credentials,
    }),
  });
  const controller = new AbortController();
  const deps = {
    userId,
    request: new Request("http://functions.test", {
      method: "POST",
      signal: controller.signal,
    }),
    aiChatWorkflow: createAiChatWorkflow({
      storage: { openRouterCredentials: credentials, user: users } as never,
      services: {
        openRouter: {
          chat: (options: Parameters<typeof chat.chat>[0]) =>
            runBoundaryEffect(chat.chat(options), { signal: options.signal }),
        },
      } as never,
    }),
  } as unknown as FunctionHandlerDeps;
  requests.length = 0;
  return {
    openRouter,
    leave: () => controller.abort(),
    ask: () =>
      llmRequestNonStreaming(
        {
          messages: [{ role: "user", content: "question" }],
          modelSelection: { kind: "auto" },
        } as Parameters<typeof llmRequestNonStreaming>[0],
        deps,
      ),
    readAccount: async () => {
      const [account] = await query(
        `select k.status as key_status, p.entitlements,
            (select count(*)::int from public.ai_action_authorizations where user_id = $1) +
            (select count(*)::int from public.model_credit_ledger_entries where user_id = $1)
              as billing_rows
           from public.user_profiles p
           join public.model_provider_credentials k on k.user_id = p.id
          where p.id = $1`,
        [userId],
      );
      return account;
    },
  };
}

it("answers a caller that stays", async () => {
  const { ask, openRouter, readAccount } = await setUp();
  openRouter.answer();
  await expect(ask()).resolves.toBe("answer");
  expect(await readAccount()).toEqual(UNCHANGED);
});

it("names the balance of the user's own key when OpenRouter refuses it", async () => {
  const { ask, openRouter, readAccount } = await setUp({
    status: 402,
    body: { error: { message: "refused" } },
  });
  openRouter.answer();
  await expect(ask()).rejects.toThrow(/OpenRouter/);
  expect(openRouter.getRequestCount()).toBe(1);
  expect(await readAccount()).toEqual(UNCHANGED);
});

it("sends no paid request for a caller that left during the account reads", async () => {
  const { ask, leave, openRouter, readAccount } = await setUp();
  openRouter.answer();
  const release = await database.hold();
  const outcome = ask().catch((error: unknown) => error);
  await expect.poll(() => database.requests.toSorted()).toEqual(ACCOUNT_READS);
  leave();
  await release();
  expect(await outcome).toBeInstanceOf(RequestCancelledError);
  // This read comes after the held reads, so a later request would show here.
  expect(await readAccount()).toEqual(UNCHANGED);
  expect(database.requests.toSorted()).toEqual(ACCOUNT_READS);
  expect(openRouter.getRequestCount()).toBe(0);
});

it("ends the paid request of a caller that leaves and keeps the key valid", async () => {
  const { ask, leave, openRouter, readAccount } = await setUp();
  const outcome = ask().catch((error: unknown) => error);
  await openRouter.asked;
  leave();
  await openRouter.closed;
  expect(await outcome).toBeInstanceOf(RequestCancelledError);
  expect(openRouter.getRequestCount()).toBe(1);
  expect(await readAccount()).toEqual(UNCHANGED);
});

it("ends only after a rejected key is saved when the caller leaves", async () => {
  const { ask, leave, openRouter, readAccount } = await setUp({
    status: 401,
    body: REJECTED_KEY_ANSWER,
  });
  let isEnded = false;
  const outcome = ask()
    .catch((error: unknown) => error)
    .finally(() => {
      isEnded = true;
    });
  await openRouter.asked;
  const release = await database.hold();
  openRouter.answer();
  await expect
    .poll(() => database.requests.at(-1))
    .toBe("/rest/v1/rpc/invalidate_openrouter_credential");
  leave();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(isEnded).toBe(false);
  await release();
  expect(await outcome).toBeInstanceOf(Error);
  expect(await readAccount()).toEqual({ ...UNCHANGED, key_status: "invalid" });
});
