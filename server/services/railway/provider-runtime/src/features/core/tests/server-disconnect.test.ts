import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { request as sendHttp, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { AGENT_CHAT_DEFAULT_MODEL_ID } from "@app/common/features/ai-chat/types";
import { MEMEX_PUBLIC_ENDPOINT_PATHS } from "@app/common/features/core/utils/public-endpoints";
import { codexCapabilities } from "../../provider-adapters/adapters/codex-capabilities";
import { createStoredRequest } from "../../provider-execution/utils/test-stored-execution";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import { runRuntimeEffect } from "../utils/runtime-scope";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000 });
const eventually = <Value>(read: () => Value) =>
  expect.poll(read, { timeout: 10_000 });

const captured = vi.hoisted(() => ({ server: undefined as unknown }));
// The service must not start its background work in a test.
vi.mock(
  "@app/common/features/core/utils/runtime-idle-sleep",
  async (importOriginal: () => Promise<object>) => ({
    ...(await importOriginal()),
    listenServerWithSocketActivation: (server: Server) => {
      captured.server = server;
    },
  }),
);

const PROVIDER_MODELS = "https://api.anthropic.com/v1/models";
const KEY_CHECK = "GET models?limit=1";
const DISCOVERY = "GET models?limit=1000";
const signalNames = ["SIGTERM", "SIGINT"] as const;
const signalListeners = signalNames.map((name) => process.listeners(name));

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;
let directory: string;
let server: Server;
/** Each request of the runtime to its database or to a provider. */
let sent: string[] = [];
let held:
  | {
      call: string;
      reached: PromiseWithResolvers<Request>;
      released: PromiseWithResolvers<void>;
    }
  | undefined;

/** Holds the next request with this method and last part of its path. */
function hold(call: string) {
  held = {
    call,
    reached: Promise.withResolvers<Request>(),
    released: Promise.withResolvers<void>(),
  };
  return {
    reached: held.reached.promise,
    release: held.released.resolve,
  };
}

/** The transport of the runtime: the real database, and one provider. */
async function answerRequest(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input);
  url.pathname = url.pathname.replace(
    MEMEX_PUBLIC_ENDPOINT_PATHS.rest,
    "/rest/v1",
  );
  const request = new Request(url, init);
  const isProvider = url.href.startsWith(PROVIDER_MODELS);
  // The check of a key and the discovery of its models differ in their limit.
  const target =
    url.pathname.split("/").at(-1) + (isProvider ? url.search : "");
  const call = `${request.method} ${target}`;
  sent.push(call);
  if (held?.call === call) {
    const { reached, released } = held;
    held = undefined;
    reached.resolve(request);
    await released.promise;
  }
  if (isProvider) return Response.json({ data: [{ id: "claude-new" }] });
  if (url.origin !== database.origin)
    return new Response(null, { status: 404 });
  request.headers.set("apikey", database.secretKey);
  return database.answer(request);
}

/** A client on a real connection. */
function call(
  userId: string,
  method: string,
  path: string,
  body?: Record<string, unknown>,
) {
  const answer = Promise.withResolvers<{ status?: number; body: unknown }>();
  const request = sendHttp(
    {
      port: (server.address() as AddressInfo).port,
      method,
      path,
      headers: {
        "x-provider-runtime-token": "service-token",
        "x-memex-user-id": userId,
      },
    },
    async (response) => {
      let text = "";
      for await (const chunk of response) text += chunk;
      answer.resolve({ status: response.statusCode, body: JSON.parse(text) });
    },
  );
  // A client that leaves gets no answer.
  request.on("error", () => undefined);
  request.end(body && JSON.stringify(body));
  return { answer: answer.promise, leave: () => request.destroy() };
}

const connect = () =>
  createStoredRequest(database, { connection: { provider: "claude" } });

async function storedConnections(userId: string) {
  return database.query<{
    status: string;
    catalog: { refreshState: string; models: { id: string }[] } | null;
  }>(
    "select status, runtime_metadata->'modelCatalog' as catalog from public.ai_runtime_connections where user_id = $1 order by created_at",
    [userId],
  );
}

beforeAll(async () => {
  database = await openIsolatedDatabase();
  directory = await mkdtemp(join(tmpdir(), "provider-runtime-disconnect-"));
  // Stands in for each provider command, which ends without an answer.
  const command = join(directory, "provider.sh");
  await writeFile(command, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const env: Record<string, string> = {
    MEMEX_API_URL: database.origin,
    MEMEX_PUBLIC_ORIGIN: "",
    AUTH_ORIGIN: "",
    PROVIDER_RUNTIME_INTERNAL_TOKEN: "service-token",
    PROVIDER_RUNTIME_ENCRYPTION_KEY: "stored-execution-test",
    PROVIDER_RUNTIME_AUTH_ROOT: join(directory, "auth"),
    PROVIDER_RUNTIME_WORKSPACE_ROOT: join(directory, "workspaces"),
    MEMEX_ANON_KEY: "anon",
    MEMEX_SERVICE_ROLE_KEY: database.secretKey,
    MEMEX_AUTH_KEY: "auth-key",
    MEMEX_STORAGE_KEY: "storage-key",
  };
  for (const provider of ["CODEX", "CLAUDE", "GROK", "MUSE", "KIMI", "QWEN"])
    env[`PROVIDER_RUNTIME_${provider}_COMMAND`] = command;
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  vi.stubGlobal("fetch", answerRequest);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  await import("../../../server");
  server = captured.server as Server;
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
}, 120_000);

afterEach(async () => {
  held?.released.resolve();
  held = undefined;
  sent = [];
  await database.query("delete from public.openrouter_models");
  await database.query("delete from public.ai_model_capability_catalogs");
});

afterAll(async () => {
  server?.closeAllConnections();
  server?.close();
  signalNames.forEach((name, index) => {
    for (const listener of process.listeners(name))
      if (!signalListeners[index].includes(listener))
        process.removeListener(name, listener);
  });
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await rm(directory, { recursive: true, force: true });
  await database?.close();
});

it.each([
  ["GET /connections", "GET ai_runtime_connections"],
  ["GET /connections/:id", "GET ai_runtime_connections"],
  ["GET /connections/:id/models", "GET ai_runtime_connections"],
  ["POST /connections/:id/models/refresh", "GET ai_runtime_connections"],
  ["POST /connections/:id/validate", "GET ai_runtime_connections"],
  ["GET /preferences/chat", "GET ai_runtime_task_preferences"],
  ["GET /preferences/chat/selection", "GET user_profiles"],
  ["GET /executions/:id", "GET ai_runtime_executions"],
  ["GET /executions/:id/stream", "GET ai_runtime_executions"],
])(
  "ends the read of %s from %s when the client leaves",
  async (route, read) => {
    const { userId, request } = await connect();
    const [method, path] = route.split(" ");
    const id = path.startsWith("/executions")
      ? request.executionId
      : request.connectionId;
    const pending = hold(read);
    const client = call(userId, method, path.replace(":id", id));
    const { signal } = await pending.reached;
    expect(signal.aborted).toBe(false);

    client.leave();

    await eventually(() => signal.aborted).toBe(true);
    pending.release();
  },
);

/** A user whose OpenRouter key was just saved, and the start of a chat. */
async function connectOpenRouter() {
  const stored = await connect();
  const { id } = await runRuntimeEffect(
    stored.storage.saveOpenRouterCredential({
      userId: stored.userId,
      credential: "test-key",
      capabilities: codexCapabilities,
      billing: { ciphertext: "text", iv: "iv", keyHint: "-key" },
    }),
  );
  const startChat = () =>
    call(stored.userId, "POST", "/executions", {
      ...chatStart(stored),
      connectionId: id,
    });
  return { ...stored, connectionId: id, startChat };
}

/** What the backend stores when it fills the shared lists. */
async function fillSharedCatalogs(modelId: string) {
  await database.query(
    "insert into public.ai_model_capability_catalogs (source, catalog, refreshed_at) values ('ai_iq', '{}', now())",
  );
  await database.query(
    "insert into public.openrouter_models (id, provider, name, supports_tools) values ($1, 'test', 'Test', true)",
    [modelId],
  );
}
const modelReads = () =>
  sent.filter((read) => read === "GET openrouter_models").length;

it("ends the read of the shared model catalog when the client leaves", async () => {
  const { userId, connectionId } = await connectOpenRouter();
  const pending = hold("GET openrouter_models");
  const client = call(
    userId,
    "GET",
    `/preferences/chat/selection?connectionId=${connectionId}`,
  );
  const { signal } = await pending.reached;
  client.leave();

  await eventually(() => signal.aborted).toBe(true);
  pending.release();
});

it("starts the first chat when the shared model list is filled a moment later", async () => {
  const { userId, startChat } = await connectOpenRouter();
  const { answer } = startChat();
  await eventually(modelReads).toBeGreaterThan(2);
  await fillSharedCatalogs(AGENT_CHAT_DEFAULT_MODEL_ID);

  expect((await answer).status).toBeLessThan(300);
  expect(
    await database.query(
      "select input->'metadata'->>'model' as model from public.ai_runtime_executions where user_id = $1",
      [userId],
    ),
  ).toEqual([{ model: AGENT_CHAT_DEFAULT_MODEL_ID }]);
});

it("waits for the shared model list when a chat asks for its model first", async () => {
  const { userId, connectionId } = await connectOpenRouter();
  const path = `/preferences/chat/selection?connectionId=${connectionId}`;
  const { answer } = call(userId, "GET", path);
  await eventually(modelReads).toBeGreaterThan(2);
  await fillSharedCatalogs(AGENT_CHAT_DEFAULT_MODEL_ID);

  expect(await answer).toMatchObject({
    status: 200,
    body: { selection: { modelId: AGENT_CHAT_DEFAULT_MODEL_ID } },
  });
});

it("does not wait for the shared model list when a search asks for the model", async () => {
  const { userId, connectionId } = await connectOpenRouter();
  const path = `/preferences/chat/selection?connectionId=${connectionId}&waitForFirstFill=false`;
  expect((await call(userId, "GET", path).answer).status).toBe(400);
  expect(modelReads()).toBe(1);
});

it("asks to try again when the shared model list stays empty", async () => {
  const { startChat, storedExecution } = await connectOpenRouter();
  const startedAt = performance.now();
  expect(await startChat().answer).toMatchObject({
    status: 503,
    body: { code: "model_catalog_refreshing" },
  });
  expect(performance.now() - startedAt).toBeLessThan(15_000);
  expect(await storedExecution()).toBeUndefined();
}, 30_000);

it("refuses a chat at once when the filled list has no default model", async () => {
  const { startChat } = await connectOpenRouter();
  await fillSharedCatalogs("test/other-model");
  expect(await startChat().answer).toMatchObject({
    status: 400,
    body: { error: expect.stringContaining("default OpenRouter model") },
  });
  expect(modelReads()).toBeLessThanOrEqual(3);
});

it("stops the wait for the shared model list when the client leaves", async () => {
  const { startChat, storedExecution } = await connectOpenRouter();
  const client = startChat();
  await eventually(modelReads).toBeGreaterThan(2);
  client.leave();
  await delay(200);
  const reads = modelReads();
  await fillSharedCatalogs(AGENT_CHAT_DEFAULT_MODEL_ID);
  await delay(1_500);

  expect(modelReads()).toBe(reads);
  expect(await storedExecution()).toBeUndefined();
});

it("saves a task preference when the client leaves", async () => {
  const { userId, request } = await connect();
  const firstStep = hold("GET ai_runtime_connections");
  const client = call(userId, "PUT", "/preferences/chat", {
    connectionId: request.connectionId,
    modelId: "claude-new",
  });
  const { signal } = await firstStep.reached;
  client.leave();
  await delay(200);
  expect(signal.aborted).toBe(false);
  firstStep.release();

  await eventually(() =>
    database.query(
      "select model_id from public.ai_runtime_task_preferences where user_id = $1",
      [userId],
    ),
  ).toEqual([{ model_id: expect.stringContaining("claude-new") }]);
});

it("saves an accepted API key when the client leaves during its check", async () => {
  const userId = await database.createUser();
  const check = hold(KEY_CHECK);
  const client = call(userId, "POST", "/connections/api-key", {
    provider: "claude",
    apiKey: "test-key",
  });
  const { signal } = await check.reached;
  client.leave();
  await delay(200);
  expect(signal.aborted).toBe(false);
  check.release();

  await eventually(() => storedConnections(userId)).toMatchObject([
    { status: "connected", catalog: { refreshState: "ready" } },
  ]);
});

it("saves the result of a started validation when the client leaves", async () => {
  const { userId, request } = await connect();
  await database.query(
    "update public.ai_runtime_connections set status = 'invalid' where id = $1",
    [request.connectionId],
  );
  const check = hold(KEY_CHECK);
  const client = call(
    userId,
    "POST",
    `/connections/${request.connectionId}/validate`,
  );
  const { signal } = await check.reached;
  client.leave();
  await delay(200);
  expect(signal.aborted).toBe(false);
  check.release();

  await eventually(
    async () => (await storedConnections(userId))[0].status,
  ).toBe("connected");
});

it("saves a Stop when the client leaves", async () => {
  const { storage, userId, request, storedExecution } = await connect();
  const connection = await runRuntimeEffect(
    storage.getConnection(userId, request.connectionId),
  );
  const session = await runRuntimeEffect(
    storage.createSession({ userId, connection, request }),
  );
  await runRuntimeEffect(
    storage.createExecution({ request, connection, session }),
  );
  const firstStep = hold("GET ai_runtime_executions");
  const client = call(
    userId,
    "POST",
    `/executions/${request.executionId}/cancel`,
  );
  await firstStep.reached;
  client.leave();
  await delay(200);
  firstStep.release();

  await eventually(storedExecution).toMatchObject({ status: "cancelled" });
});

/** The body that the backend sends to start a chat. */
const chatStart = ({
  request,
}: Pick<Awaited<ReturnType<typeof connect>>, "request">) => ({
  ...request,
  metadata: { memexThreadId: request.metadata?.memexThreadId },
});

it("saves no run when the client leaves before the choice of its account", async () => {
  const stored = await connect();
  const choice = hold("GET user_profiles");
  const client = call(stored.userId, "POST", "/executions", chatStart(stored));
  await choice.reached;
  client.leave();
  await delay(200);
  choice.release();

  await delay(1_000);
  expect(await stored.storedExecution()).toBeUndefined();
});

it("starts an admitted run when the client leaves before it is saved", async () => {
  const stored = await connect();
  const save = hold("POST ai_runtime_executions");
  const client = call(stored.userId, "POST", "/executions", chatStart(stored));
  await save.reached;
  client.leave();
  await delay(200);
  save.release();

  // The provider command ends at once, so a run that started also fails.
  await eventually(async () => (await stored.storedExecution())?.status).toBe(
    "failed",
  );
  expect((await stored.storedMessages()).map(({ role }) => role)).toContain(
    "user",
  );
});

it("gives the shared prices to another reader when the first one leaves", async () => {
  const { userId, request, storage } = await connect();
  await runRuntimeEffect(
    storage.replaceConnectionModelCatalog({
      userId,
      connectionId: request.connectionId,
      catalog: {
        version: 1,
        refreshState: "ready",
        models: [{ id: "claude-new", name: "New", provider: "claude" }],
      },
    }),
  );
  const path = `/connections/${request.connectionId}/models`;
  const prices = hold("GET openrouter_models");
  const first = call(userId, "GET", path);
  const { signal } = await prices.reached;
  const second = call(userId, "GET", path);
  await eventually(() =>
    sent.filter((read) => read === "GET ai_runtime_connections"),
  ).toHaveLength(2);
  first.leave();
  await delay(200);
  expect(signal.aborted).toBe(false);
  prices.release();

  await expect(second.answer).resolves.toMatchObject({
    status: 200,
    body: { models: [{ id: "claude-new" }] },
  });
  expect(sent.filter((read) => read === "GET openrouter_models")).toHaveLength(
    1,
  );
});

it("saves a shared model refresh when the client that began it leaves", async () => {
  const { userId, request } = await connect();
  const path = `/connections/${request.connectionId}/models/refresh`;
  const discovery = hold(DISCOVERY);
  const first = call(userId, "POST", path);
  const { signal } = await discovery.reached;
  const reads = sent.length;
  const second = call(userId, "POST", path);
  await eventually(() => sent.length).toBeGreaterThan(reads);
  first.leave();
  await delay(200);
  expect(signal.aborted).toBe(false);
  discovery.release();

  await expect(second.answer).resolves.toMatchObject({
    status: 200,
    body: { models: [{ id: "claude-new" }] },
  });
  expect(sent.filter((read) => read === DISCOVERY)).toHaveLength(1);
  expect((await storedConnections(userId))[0].catalog).toMatchObject({
    refreshState: "ready",
    models: [{ id: "claude-new" }],
  });
});
