import { mkdtemp, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { MEMEX_PUBLIC_ENDPOINT_PATHS } from "@app/common/features/core/utils/public-endpoints";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import type { CreateConnectionParams } from "../../provider-state/types";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import { RuntimeEncryption } from "../utils/encryption";
import { sendRequest } from "../utils/request-test-helpers";
import { runRuntimeEffect } from "../utils/runtime-scope";

const captured = vi.hoisted(() => ({
  server: undefined as unknown,
  startBackgroundWork: () => {},
}));
// The service must not listen in a test.
vi.mock(
  "@app/common/features/core/utils/runtime-idle-sleep",
  async (importOriginal: () => Promise<object>) => ({
    ...(await importOriginal()),
    listenServerWithSocketActivation: (
      server: Server,
      _params: object,
      onListening: (target: object) => void,
    ) => {
      captured.server = server;
      captured.startBackgroundWork = () =>
        onListening({ kind: "port", port: 0 });
    },
  }),
);

const claudeLogin = (refreshToken: string) =>
  JSON.stringify({
    claudeAiOauth: { accessToken: "access", refreshToken, expiresAt: 1 },
  });
const signalNames = ["SIGTERM", "SIGINT"] as const;
const earlierListeners = signalNames.map((name) => process.listeners(name));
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
  const env: Record<string, string> = {
    MEMEX_API_URL: database.origin,
    MEMEX_PUBLIC_ORIGIN: "",
    AUTH_ORIGIN: "",
    PROVIDER_RUNTIME_INTERNAL_TOKEN: "service-token",
    PROVIDER_RUNTIME_ENCRYPTION_KEY: "server-shutdown-test",
    PROVIDER_RUNTIME_AUTH_ROOT: join(directory, "auth"),
    PROVIDER_RUNTIME_WORKSPACE_ROOT: join(directory, "workspaces"),
    PROVIDER_RUNTIME_CLAUDE_COMMAND: loginCommand,
    MEMEX_ANON_KEY: "anon",
    MEMEX_SERVICE_ROLE_KEY: database.secretKey,
    MEMEX_AUTH_KEY: "auth-key",
    MEMEX_STORAGE_KEY: "storage-key",
  };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  vi.stubGlobal("fetch", answerRequest);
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
  await import("../../../server");
}, 120_000);

afterAll(async () => {
  signalNames.forEach((name, index) => {
    for (const listener of process.listeners(name)) {
      if (!earlierListeners[index].includes(listener)) {
        process.removeListener(name, listener);
      }
    }
  });
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await rm(directory, { recursive: true, force: true });
  await database.close();
});

it("exits only after a renewed credential and a finished login are saved", async () => {
  const exit = vi
    .spyOn(process, "exit")
    .mockImplementation(() => undefined as never);
  captured.startBackgroundWork();
  await refreshSave.reached;
  sendRequest(
    captured.server as Server,
    "POST",
    "/connections/subscription/start",
    {
      body: { provider: "claude" },
      headers: {
        "x-provider-runtime-token": "service-token",
        "x-memex-user-id": userId,
      },
    },
  );
  await loginSave.reached;
  const stop = process
    .listeners("SIGTERM")
    .find((listener) => !earlierListeners[0].includes(listener))!;
  stop("SIGTERM");

  await delay(300);
  expect(exit).not.toHaveBeenCalled();
  refreshSave.release();
  await expect.poll(storedCredentials).toEqual(["renewed"]);
  await delay(300);
  expect(exit).not.toHaveBeenCalled();
  loginSave.release();
  await expect.poll(() => exit.mock.calls).toEqual([[0]]);
  expect(await storedCredentials()).toEqual(["renewed", "login"]);
}, 30_000);
