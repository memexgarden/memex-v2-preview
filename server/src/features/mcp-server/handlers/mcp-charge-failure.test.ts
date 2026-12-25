import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { RegisteredUnaryFunctionName } from "../../cloud-functions/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { invokeDirectFunction } from "../../core/live/direct-invoke";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { failRequests } from "../../core/tests/failing-request";
import { generateTestApiKey } from "../../core/tests/test-app-paths";
import { createTestBackendServices } from "../../core/tests/test-services";
import { mcpServer } from "./index";

const DEBIT = "/rpc/memex_consume_user_usage_balance";
// API requests are free at this time, and a free request reads no balance.
const PRICE_MICROS = 10_000;

/** Asks for a new tag over MCP, as a user with this balance. */
async function createTag(params: { balance: number; fetch?: typeof fetch }) {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  process.env.CHECKOUT_LINK_SIGNING_KEY = "test-signing-key";
  const user = await backend.createUser();
  const apiKey = await generateTestApiKey(user);
  const granted = await backend.serviceClient.rpc(
    "memex_patch_user_entitlements",
    {
      p_user_id: user.id,
      p_set_usage_balance_payg_micros: params.balance,
      p_set_usage_balance_subscription_micros: 0,
    },
  );
  expect(granted.error).toBeNull();

  const reported: string[] = [];
  const services = createTestBackendServices();
  const context = setupDatabaseDeps({
    services: {
      ...services,
      backendSentry: {
        captureException: (_error, { context }) => {
          reported.push(context);
        },
        captureExceptionAndFlush: () => Effect.succeed(true),
      },
    },
    fetch: params.fetch,
  });
  const { mcpRuntimeWorkflow } = context;
  const deps: FunctionHandlerDeps = {
    ...context,
    mcpRuntimeWorkflow: {
      ...mcpRuntimeWorkflow,
      chargeUsageBalance: (charge) =>
        mcpRuntimeWorkflow.chargeUsageBalance({
          ...charge,
          usageMicros: PRICE_MICROS,
        }),
    },
    userId: null,
    request: new Request(`${backend.stack.baseUrl}/api/mcp`, {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "write",
          arguments: { path: "tags.create", input: { name: "Reading" } },
        },
      }),
    }),
    getApiUrl: () => backend.stack.apiUrl,
    invokeRegisteredFunction: (name, input, options) =>
      invokeDirectFunction(name as RegisteredUnaryFunctionName, input, {
        ...deps,
        userId: options?.userId ?? null,
      }),
  };
  const response = await mcpServer(undefined, deps);
  const { rows } = await backend.db.query(
    "select name from public.user_tags where user_id = $1 and name = 'Reading'",
    [user.id],
  );
  return {
    status: response.status,
    body: await response.json(),
    tags: rows.length,
    reported,
  };
}

it("runs a tool that the balance covers", async () => {
  expect(await createTag({ balance: 10_000_000 })).toMatchObject({
    status: 200,
    tags: 1,
    reported: [],
  });
});

it("asks a user without credits to buy some", async () => {
  expect(await createTag({ balance: 0 })).toEqual({
    status: 402,
    body: {
      error: "Insufficient Usage balance for API request. Please top up.",
      planId: "credit-pack-1000",
      checkoutUrl: expect.stringMatching(/^https?:\/\//),
    },
    tags: 0,
    reported: [],
  });
});

it("asks for another try when the balance cannot be read", async () => {
  expect(
    await createTag({
      balance: 10_000_000,
      fetch: failRequests(({ url }) => url.includes(DEBIT)),
    }),
  ).toEqual({
    status: 503,
    body: {
      error: "Memex could not check your Usage balance. Try again in a moment.",
    },
    tags: 0,
    reported: ["mcp-server:charge"],
  });
});
