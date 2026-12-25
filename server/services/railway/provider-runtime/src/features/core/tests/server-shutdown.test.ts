import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { MEMEX_PUBLIC_ENDPOINT_PATHS } from "@app/common/features/core/utils/public-endpoints";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import type { CreateConnectionParams } from "../../provider-state/types";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import { RuntimeEncryption } from "../utils/encryption";
import { createProviderRuntime } from "../live/create-provider-runtime";
import { stopProviderRuntime } from "../live/stop-provider-runtime";
import { createRuntimeScope, runRuntimeEffect } from "../utils/runtime-scope";

const claudeLogin = (refreshToken: string) =>
  JSON.stringify({
    claudeAiOauth: { accessToken: "access", refreshToken, expiresAt: 1 },
  });
const encryption = new RuntimeEncryption("server-shutdown-test");

/** A request that waits until the test lets it reach the database. */
function createHold(isHeld: (request: Request) => boolean) {
  const reached = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  return {
    reached: reached.promise,
    release: () => released.resolve(),
    pass: async (request: Request) => {
      if (!isHeld(request)) return;
      reached.resolve();
      await released.promise;
    },
  };
}
const refreshSave = createHold(({ url }) =>
  url.endsWith("/rpc/update_ai_runtime_subscription_auth"),
);
const loginSave = createHold(
  ({ url, method }) =>
    method === "POST" &&
    new URL(url).pathname.endsWith("/ai_runtime_connections"),
);

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;
let directory: string;
let runtime: ReturnType<typeof createProviderRuntime>;
const processScope = createRuntimeScope();
let userId: string;

/** The gateway gives the paths and the key of the database library back. */
async function answerRequest(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname === "platform.claude.com") {
    return Response.json({
      access_token: "access",
      refresh_token: "renewed",
      expires_in: 3_600,
    });
  }
  if (url.origin !== database.origin)
    return new Response(null, { status: 404 });
  if (url.pathname.startsWith(MEMEX_PUBLIC_ENDPOINT_PATHS.functions)) {
    return Response.json({});
  }
  url.pathname = url.pathname.replace(
    MEMEX_PUBLIC_ENDPOINT_PATHS.rest,
    "/rest/v1",
  );
  const request = new Request(url, init);
  request.headers.set("apikey", database.secretKey);
  await refreshSave.pass(request);
  await loginSave.pass(request);
  return database.answer(request);
}

const storedCredentials = async () => {
  const rows = await database.query<{ ciphertext: string; iv: string }>(
    "select credential_ciphertext as ciphertext, credential_iv as iv from public.ai_runtime_connections where user_id = $1 order by created_at",
    [userId],
  );
  return rows.map((row) => {
    const [file] = JSON.parse(encryption.decryptText(row)).files;
    return JSON.parse(Buffer.from(file.content, "base64").toString())
      .claudeAiOauth.refreshToken;
  });
};

beforeAll(async () => {
  database = await openIsolatedDatabase();
  userId = await database.createUser();
  directory = await mkdtemp(join(tmpdir(), "provider-runtime-shutdown-"));
  // Stands in for the login command of the provider, which ends at once.
  const loginCommand = join(directory, "login.sh");
  await writeFile(
    loginCommand,
    `#!/bin/sh\necho '${claudeLogin("login")}' > "$CLAUDE_CONFIG_DIR/.credentials.json"\n`,
    { mode: 0o755 },
  );
  runtime = createProviderRuntime(
    {
      port: 0,
      idleSleepMinutes: null,
      allowedOrigins: [],
      internalServiceToken: "service-token",
      apiUrl: database.origin,
      authOrigin: "http://auth.test",
      storageKey: "storage-key",
      authCallbackUrl: "http://app.test/callback",
      additionalAuthCallbackUrls: [],
      publishableKey: "publishable-key",
      serviceRoleKey: database.secretKey,
      authKey: "auth-key",
      encryptionKey: "server-shutdown-test",
      stateRoot: join(directory, "state"),
      authRoot: join(directory, "auth"),
      workspaceRoot: join(directory, "workspaces"),
      codexCommand: "unused",
      openRouterBaseUrl: "http://127.0.0.1:9",
      claudeCommand: loginCommand,
      grokCommand: "unused",
      museCommand: "unused",
      kimiCommand: "unused",
      qwenCommand: "unused",
      memexMcpUrl: "http://mcp.test",
      maxConcurrentSummariesPerUser: 1,
      maxConcurrentExecutionsPerUser: 1,
      maxConcurrentExecutions: 1,
      chatgptLogin: null,
      claudeLogin: null,
      grokLogin: null,
    },
    { processScope, fetch: answerRequest },
  );
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await runRuntimeEffect(
    new AiRuntimeStorage({ db: database.db, encryption }).createConnection({
      userId,
      provider: "claude",
      authMode: "subscription",
      displayName: "Claude",
      credential: JSON.stringify({
        version: 1,
        files: [
          {
            path: ".credentials.json",
            content: Buffer.from(claudeLogin("used")).toString("base64"),
          },
        ],
      }),
      capabilities: {} as CreateConnectionParams["capabilities"],
    }),
  );
}, 120_000);

afterAll(async () => {
  vi.restoreAllMocks();
  await rm(directory, { recursive: true, force: true });
  await database.close();
});

it("ends only after a renewed credential and a finished login are saved", async () => {
  runtime.subscriptionKeepAlive.start();
  await refreshSave.reached;
  await runRuntimeEffect(
    runtime.subscriptionAuth.start({
      userId,
      provider: "claude",
      displayName: "Claude",
    }),
  );
  await loginSave.reached;
  const stopped = vi.fn();
  void runRuntimeEffect(
    stopProviderRuntime({
      runtime,
      server: createServer(),
      pendingRequests: new Set(),
      processScope,
    }),
  ).then(stopped);

  await delay(300);
  expect(stopped).not.toHaveBeenCalled();
  refreshSave.release();
  await expect.poll(storedCredentials).toEqual(["renewed"]);
  await delay(300);
  expect(stopped).not.toHaveBeenCalled();
  loginSave.release();
  await expect.poll(() => stopped.mock.calls.length).toBe(1);
  expect(await storedCredentials()).toEqual(["renewed", "login"]);
}, 30_000);
