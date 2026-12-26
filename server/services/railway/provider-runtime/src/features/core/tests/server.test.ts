import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { LOCAL_LANDING_DEMO_OWNER_USER_ID } from "@app/common/features/demo-mode/types";
import { sendRequest } from "../utils/request-test-helpers";
import {
  connectionRow,
  eventRow,
  executionRow,
} from "../../provider-state/utils/test-recorded-database";

type Rows = Record<string, unknown>[];

type SendArguments =
  Parameters<typeof sendRequest> extends [Server, ...infer Rest] ? Rest : never;

const captured = vi.hoisted(() => ({ server: undefined as unknown }));
// The service must not listen or start its background work in a test.
vi.mock(
  "@app/common/features/core/utils/runtime-idle-sleep",
  async (importOriginal: () => Promise<object>) => ({
    ...(await importOriginal()),
    listenServerWithSocketActivation: (server: Server) => {
      captured.server = server;
    },
  }),
);

const directory = mkdtempSync(join(tmpdir(), "provider-runtime-server-"));
const loginCommand = join(directory, "login.sh");
const signalNames = ["SIGTERM", "SIGINT"] as const;
const signalListeners = signalNames.map((name) => process.listeners(name));
let tables: Record<string, Rows | Promise<Rows>> = {};
let requests: string[] = [];
let authStatus = 200;
let databaseStatus = 200;

async function answerRequest(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  const url = new URL(String(input));
  if (url.origin !== "http://api.test") {
    return new Response(null, { status: 401 });
  }
  if (url.pathname === "/api/v1/auth/user") {
    return Response.json({ id: "user-1" }, { status: authStatus });
  }
  if (databaseStatus !== 200) {
    return new Response(null, { status: databaseStatus });
  }
  const table = url.pathname.split("/").at(-1)!;
  requests.push(`${init?.method ?? "GET"} ${table}`);
  const answer = (await tables[table]) ?? [];
  // Replay reads pages until none is left, so the cursor must work.
  const after = /^gt\.(\d+)$/.exec(url.searchParams.get("sequence") ?? "");
  const rows = answer
    .filter((row) => !after || Number(row.sequence) > Number(after[1]))
    .slice(0, Number(url.searchParams.get("limit") ?? 100));
  if (!new Headers(init?.headers).get("accept")?.includes("pgrst.object")) {
    return Response.json(rows);
  }
  return rows.length
    ? Response.json(rows[0])
    : Response.json(
        { code: "PGRST116", details: "The result contains 0 rows" },
        { status: 406 },
      );
}

const send = (...args: SendArguments) =>
  sendRequest(captured.server as Server, ...args);

/** Sends one request and returns the status, the body and the headers. */
async function call(...args: SendArguments) {
  const { response, chunks, finished } = send(...args);
  await finished;
  const text = chunks.join("");
  return {
    status: response.statusCode,
    headers: response.getHeaders(),
    body: text ? JSON.parse(text) : undefined,
  };
}

/** The one row from which a task selects its account and model. */
const selectionRow = (connection: Record<string, unknown>) => ({
  connections: [connectionRow(connection)],
  legacyConnections: [{ id: "connection-1", provider: "codex" }],
  preferences: [],
});

const preferenceRow = {
  user_id: "user-1",
  task_kind: "chat",
  connection_id: null,
  model_id: "codex::gpt",
  beta_enabled: false,
};

const asService = (userId = "user-1") => ({
  "x-provider-runtime-token": "service-token",
  "x-memex-user-id": userId,
});

beforeAll(async () => {
  // Stands in for each provider's login command: it asks for a code and waits.
  writeFileSync(
    loginCommand,
    "#!/bin/sh\necho 'Open https://login.test/device code: ABCD-1234'\nexec sleep 60\n",
    { mode: 0o755 },
  );
  const env: Record<string, string> = {
    MEMEX_API_URL: "http://api.test",
    MEMEX_PUBLIC_ORIGIN: "",
    AUTH_ORIGIN: "",
    MEMEX_CORS_ALLOWED_ORIGINS: "http://app.test,http://other.test",
    PROVIDER_RUNTIME_ALLOWED_ORIGIN: "",
    PROVIDER_RUNTIME_INTERNAL_TOKEN: "service-token",
    PROVIDER_RUNTIME_ENCRYPTION_KEY: "recorded-database-test",
    PROVIDER_RUNTIME_AUTH_ROOT: join(directory, "auth"),
    PROVIDER_RUNTIME_WORKSPACE_ROOT: join(directory, "workspaces"),
    PROVIDER_RUNTIME_MAX_CONCURRENT_EXECUTIONS: "1",
    MEMEX_ANON_KEY: "anon",
    MEMEX_SERVICE_ROLE_KEY: "service-role",
    MEMEX_AUTH_KEY: "auth-key",
    MEMEX_STORAGE_KEY: "storage-key",
  };
  for (const provider of ["CODEX", "CLAUDE", "GROK", "MUSE", "KIMI", "QWEN"]) {
    env[`PROVIDER_RUNTIME_${provider}_COMMAND`] = loginCommand;
  }
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  vi.stubGlobal("fetch", answerRequest);
  await import("../../../server");
});

afterAll(() => {
  signalNames.forEach((name, index) => {
    for (const listener of process.listeners(name)) {
      if (!signalListeners[index].includes(listener)) {
        process.removeListener(name, listener);
      }
    }
  });
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(directory, { recursive: true, force: true });
});

beforeEach(() => {
  tables = {};
  requests = [];
  authStatus = 200;
  databaseStatus = 200;
});

it("answers preflight and health requests without a login", async () => {
  const preflight = await call("OPTIONS", "/executions", {
    headers: { authorization: "", origin: "http://other.test" },
  });
  expect(preflight).toMatchInlineSnapshot(`
    {
      "body": undefined,
      "headers": {
        "access-control-allow-headers": "authorization, content-type, accept, x-provider-runtime-token, x-memex-user-id, x-memex-user-jwt",
        "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
        "access-control-allow-origin": "http://other.test",
        "vary": "Origin",
        "x-memex-provider-runtime": "1",
      },
      "status": 204,
    }
  `);
  const health = await call("GET", "/health", {
    headers: { authorization: "", origin: "http://unknown.test" },
  });
  expect(health.headers["access-control-allow-origin"]).toBe("http://app.test");
  expect(health).toMatchObject({
    status: 200,
    body: { ok: true, service: "provider-runtime" },
  });
  expect(health.body.providers).toMatchInlineSnapshot(`
    [
      "codex",
      "claude",
      "grok",
      "muse",
      "kimi",
      "qwen",
      "openrouter",
    ]
  `);
  expect(health.body.executionCapacity).toMatchInlineSnapshot(`
    {
      "activeExecutions": 0,
      "activeSummaries": 0,
      "activeSummaryUsers": 0,
      "maxConcurrentExecutions": 1,
      "maxConcurrentExecutionsPerUser": 150,
      "maxConcurrentSummariesPerUser": 50,
    }
  `);
});

it("refuses callers without a valid login and reports a failed login service", async () => {
  await expect(
    call("GET", "/connections", { headers: { authorization: "" } }),
  ).resolves.toMatchObject({
    status: 401,
    body: { error: "Missing bearer token" },
  });
  authStatus = 403;
  await expect(call("GET", "/connections")).resolves.toMatchObject({
    status: 401,
    body: { error: "Invalid bearer token" },
  });
  authStatus = 502;
  await expect(call("GET", "/connections")).resolves.toMatchObject({
    status: 503,
    body: {
      error: "Authentication service failed (502)",
      code: "auth_service_unavailable",
    },
  });
});

it("lets the demo account read its connections and nothing else", async () => {
  const headers = asService(LOCAL_LANDING_DEMO_OWNER_USER_ID);
  await expect(call("GET", "/connections", { headers })).resolves.toMatchObject(
    { status: 200, body: { connections: [] } },
  );
  const refused = await call("GET", "/preferences/chat", { headers });
  expect({ status: refused.status, body: refused.body }).toMatchInlineSnapshot(`
      {
        "body": {
          "code": "READ_ONLY_DEMO_ACCOUNT",
          "error": "This is a read-only demo account. Sign up with your own account to make changes.",
        },
        "status": 403,
      }
    `);
});

it("reads and revokes a connection", async () => {
  tables = { ai_runtime_connections: [connectionRow()] };
  const list = await call("GET", "/connections");
  expect(list.body.connections).toMatchObject([{ id: "connection-1" }]);
  const one = await call("GET", "/connections/connection-1");
  expect(one.body.connection).toMatchObject({ id: "connection-1" });
  expect(JSON.stringify([list.body, one.body])).not.toContain("ciphertext");
  requests = [];
  await expect(
    call("DELETE", "/connections/connection-1"),
  ).resolves.toMatchObject({ status: 200, body: { revoked: true } });
  expect(requests).toMatchInlineSnapshot(`
    [
      "PATCH ai_runtime_connections",
    ]
  `);
});

it("checks an API key before it saves a connection", async () => {
  const connect = (body: object, headers = {}) =>
    call("POST", "/connections/api-key", { body, headers });
  await expect(connect({ provider: "codex" })).resolves.toMatchObject({
    status: 400,
    body: { error: "provider and apiKey are required" },
  });
  await expect(
    connect({ provider: "other", apiKey: "key" }),
  ).resolves.toMatchObject({ status: 400 });
  await expect(
    connect({ provider: "openrouter", apiKey: "key" }),
  ).resolves.toMatchObject({
    status: 403,
    body: { error: "Manage the OpenRouter key through account settings" },
  });
  // The service token passes the check above, so the key itself is refused.
  await expect(
    connect({ provider: "openrouter", apiKey: "key" }, asService()),
  ).resolves.toMatchObject({
    status: 400,
    body: { error: "openrouter rejected the supplied API key" },
  });
  expect(requests).toEqual([]);
});

it("validates a connection and lists or refreshes its models", async () => {
  tables = {
    ai_runtime_connections: [
      connectionRow({ provider: "openrouter", auth_mode: "api_key" }),
    ],
  };
  await expect(
    call("GET", "/connections/connection-1/models"),
  ).resolves.toMatchObject({ status: 200, body: { models: [] } });
  const refresh = await call(
    "POST",
    "/connections/connection-1/models/refresh",
  );
  expect({ status: refresh.status, body: refresh.body }).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "OpenRouter models come from the shared OpenRouter catalog",
        },
        "status": 400,
      }
    `);
  const validate = await call("POST", "/connections/connection-1/validate");
  expect({ status: validate.status, body: validate.body })
    .toMatchInlineSnapshot(`
      {
        "body": {
          "error": "openrouter rejected the supplied API key",
        },
        "status": 400,
      }
    `);

  tables = {
    ai_runtime_connections: [
      connectionRow({
        runtime_metadata: { modelCatalog: { lastError: "Login expired" } },
      }),
    ],
  };
  const pending = await call("GET", "/connections/connection-1/models");
  expect(pending).toMatchObject({
    status: 503,
    body: {
      error: "The model catalog could not be refreshed: Login expired",
      code: "model_catalog_refreshing",
    },
  });
  expect(pending.headers["retry-after"]).toBe("30");
});

it("streams a subscription login until the user cancels it", async () => {
  const start = (body: object) =>
    call("POST", "/connections/subscription/start", { body });
  await expect(start({})).resolves.toMatchObject({
    status: 400,
    body: { error: "provider is required" },
  });
  await expect(start({ provider: "openrouter" })).resolves.toMatchObject({
    status: 400,
    body: { error: "openrouter does not support subscription login" },
  });
  const started = await start({ provider: "claude" });
  expect(started).toMatchObject({
    status: 202,
    body: { ceremony: { provider: "claude", status: "pending" } },
  });
  const path = `/connections/subscription/${started.body.ceremony.id}`;
  const stream = send("GET", path, {
    headers: { accept: "application/x-ndjson" },
  });
  await expect
    .poll(async () => (await call("GET", path)).body.ceremony.status)
    .toBe("waiting_for_user");
  await expect(
    call("POST", `${path}/code`, { body: {} }),
  ).resolves.toMatchObject({
    status: 400,
    body: { error: "Claude authorization code is required" },
  });
  await expect(
    call("POST", `${path}/code`, { body: { code: "1234" } }),
  ).resolves.toMatchObject({ status: 200, body: { submitted: true } });
  await expect(call("POST", `${path}/cancel`)).resolves.toMatchObject({
    status: 200,
    body: { cancelled: true },
  });
  await stream.finished;
  expect(stream.response.getHeader("content-type")).toBe(
    "application/x-ndjson",
  );
  const updates = stream.chunks.map((line) => JSON.parse(line).status);
  expect(updates).toContain("waiting_for_user");
  expect(updates.at(-1)).toBe("cancelled");

  const ended = send("GET", path, {
    headers: { accept: "application/x-ndjson" },
  });
  await ended.finished;
  expect(ended.chunks.map((line) => JSON.parse(line).status)).toEqual([
    "cancelled",
  ]);
  await expect(
    call("GET", path, { headers: asService("user-2") }),
  ).resolves.toMatchObject({
    status: 400,
    body: { error: "Subscription login ceremony not found" },
  });
});

it("reads and saves the preference of a task", async () => {
  await expect(call("GET", "/preferences/other")).resolves.toMatchObject({
    status: 400,
    body: { error: "Invalid task kind" },
  });
  await expect(
    call("GET", "/preferences/other/selection"),
  ).resolves.toMatchObject({ body: { error: "Invalid task kind" } });
  tables = {
    ai_runtime_task_preferences: [preferenceRow],
  };
  await expect(call("GET", "/preferences/chat")).resolves.toMatchObject({
    status: 200,
    body: { preference: { modelId: "codex::gpt" } },
  });
  await expect(
    call("PUT", "/preferences/chat", { body: { modelId: "codex::gpt" } }),
  ).resolves.toMatchObject({
    status: 200,
    body: { preference: { taskKind: "chat" } },
  });
  expect(requests).toMatchInlineSnapshot(`
    [
      "GET ai_runtime_task_preferences",
      "POST ai_runtime_task_preferences",
    ]
  `);
  await expect(call("DELETE", "/preferences/chat")).resolves.toMatchObject({
    status: 404,
  });
});

it("selects the account and model of a task", async () => {
  tables = { user_profiles: [selectionRow({})] };
  const selection = await call(
    "GET",
    "/preferences/chat/selection?connectionId=connection-1&modelId=default",
  );
  expect(selection).toMatchObject({
    status: 200,
    body: { selection: { connection: { id: "connection-1" } } },
  });
  await expect(
    call("GET", "/preferences/chat/selection?connectionId=connection-9"),
  ).resolves.toMatchObject({
    status: 400,
    body: { error: "Runtime account is unavailable" },
  });
  tables = {
    user_profiles: [selectionRow({ status: "reauthentication_required" })],
  };
  const unavailable = await call("GET", "/preferences/chat/selection");
  expect({
    status: unavailable.status,
    body: unavailable.body,
  }).toMatchInlineSnapshot(`
    {
      "body": {
        "code": "connection_unavailable",
        "connectionId": "connection-1",
        "error": "Connect an AI provider subscription or API key before using this feature",
        "provider": "codex",
      },
      "status": 400,
    }
  `);
});

it("reads an execution and replays its events", async () => {
  tables = {
    ai_runtime_executions: [executionRow({ status: "completed" })],
    ai_runtime_events: [
      eventRow({ sequence: 4 }),
      eventRow({ sequence: 5, event_type: "completed", payload: {} }),
    ],
  };
  await expect(call("GET", "/executions/execution-1")).resolves.toMatchObject({
    status: 200,
    body: { execution: { id: "execution-1", status: "completed" } },
  });
  const stream = send("GET", "/executions/execution-1/stream?after=3");
  await stream.finished;
  expect(stream.response.getHeader("content-type")).toBe(
    "application/x-ndjson",
  );
  expect(
    stream.chunks.map((line) => {
      const { sequence, type } = JSON.parse(line);
      return [sequence, type];
    }),
  ).toEqual([
    [4, "status"],
    [5, "completed"],
  ]);
});

it("controls an execution", async () => {
  tables = { ai_runtime_executions: [executionRow()] };
  const control = (path: string, body?: object) =>
    call("POST", `/executions/execution-1/${path}`, { body });
  await expect(control("cancel")).resolves.toMatchObject({
    status: 202,
    body: { accepted: true },
  });
  await expect(
    control("approvals/approval-1/decision", { decision: "later" }),
  ).resolves.toMatchObject({
    status: 400,
    body: { error: "A valid approval decision is required" },
  });
  await expect(
    control("approvals/approval-1/decision", { decision: "approved" }),
  ).resolves.toMatchObject({
    status: 400,
    body: { error: "Active execution not found" },
  });
  await expect(control("steer", { text: " " })).resolves.toMatchObject({
    status: 400,
    body: { error: "Steering text is required" },
  });
  await expect(control("steer", { text: "Shorter" })).resolves.toMatchObject({
    status: 400,
    body: { error: "Active execution not found" },
  });
});

it("marks its answer to a Stop as its own", async () => {
  tables = {};
  const answer = await call("POST", "/executions/execution-1/cancel");
  expect(answer).toMatchObject({ status: 202, body: { accepted: true } });
  expect(answer.headers).toHaveProperty("x-memex-provider-runtime");
});

it("starts an execution, and refuses one above the capacity", async () => {
  await expect(
    call("POST", "/executions", { body: { taskKind: "other" } }),
  ).resolves.toMatchObject({
    status: 400,
    body: { error: "A valid taskKind is required" },
  });
  tables = {
    user_profiles: [selectionRow({})],
    ai_runtime_task_preferences: [preferenceRow],
    // The first run stays in admission, so it keeps the only place.
    ai_runtime_sessions: new Promise(() => undefined),
  };
  const body = { taskKind: "chat", sourceEffectsProtocolVersion: 1 };
  send("POST", "/executions", { body });
  await expect
    .poll(async () => (await call("GET", "/health")).body.executionCapacity)
    .toMatchObject({ activeExecutions: 1 });
  const refused = await call("POST", "/executions", { body });
  expect(refused).toMatchObject({
    status: 429,
    body: { code: "execution_capacity_full" },
  });
  expect(refused.headers["retry-after"]).toMatchInlineSnapshot(`"5"`);
});

it("gives a readable text when the database fails without a message", async () => {
  databaseStatus = 503;
  await expect(
    call("GET", "/preferences/chat", { headers: asService() }),
  ).resolves.toMatchObject({
    status: 400,
    body: { error: "The request failed. Try again." },
  });
});

it("answers other paths with 404", async () => {
  for (const [method, path] of [
    ["GET", "/"],
    ["POST", "/health"],
    ["PUT", "/connections/connection-1"],
    ["POST", "/executions/execution-1"],
  ]) {
    await expect(call(method, path)).resolves.toMatchObject({
      status: 404,
      body: { error: "Not found" },
    });
  }
});

it("returns 400 when an execution ID cannot be decoded", async () => {
  await expect(call("GET", "/executions/%/stream")).resolves.toMatchObject({
    status: 400,
  });
});
