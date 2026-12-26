import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type RequestListener,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { InstanceSetupStorage } from "../storage/instance-setup-storage";
import type { SelfHostedServerConfig } from "./config";
import { createInstanceAuthAdminService } from "./instance-auth-service";
import { createProviderVerification } from "./provider-verification";
import { createSetupRuntime } from "./setup-runtime";

const ADMIN = { email: "admin@example.com", password: "a-long-password" };
const GITHUB = {
  provider: "github",
  clientId: "github-client",
  clientSecret: "github-secret",
};
const FEATURES = {
  socialProviderMode: "disabled",
  githubClientId: GITHUB.clientId,
  githubClientSecret: GITHUB.clientSecret,
};

async function startServer(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  onTestFinished(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Holds one request to Memex Auth until the test lets it continue. */
type Hold = { arrived: () => void; answer: Promise<void> };

type AuthAnswer = { status: number; body: unknown };

/** The real setup routes, files and Auth calls on a temporary installation. */
async function setup({
  adminEmails = [] as string[],
  authAnswers = {} as Record<string, AuthAnswer>,
} = {}) {
  const root = await mkdtemp(path.join(tmpdir(), "memex-setup-runtime-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const stateRoot = path.join(root, "state");
  const envPath = path.join(root, "memex.env");
  await mkdir(stateRoot);
  await writeFile(envPath, "");

  const authCalls: string[] = [];
  const holds = new Map<string, Hold>();
  const abortedAuthCalls: string[] = [];
  const auth = await startServer((request: IncomingMessage, response) => {
    const call = `${request.method} ${new URL(request.url!, "http://auth").pathname.split("/").at(-1)}`;
    authCalls.push(call);
    response.once("close", () => {
      if (!response.writableFinished) abortedAuthCalls.push(call);
    });
    const hold = holds.get(call);
    hold?.arrived();
    void Promise.resolve(hold?.answer).then(() =>
      answerAuth(call, response, authAnswers[call]),
    );
  });
  const config = {
    allowedCorsOrigins: [],
    allowedExtensionOrigins: [],
    adminEmails,
    upstreams: { auth },
    discovery: {
      publicOrigin: "http://127.0.0.1",
      publishableKey: "pub-key",
      capabilities: { oauthProviders: [] },
    },
  } as unknown as SelfHostedServerConfig;
  const storage = new InstanceSetupStorage({
    stateRoot,
    envPath,
    database: {} as never,
  });
  const authAdmin = createInstanceAuthAdminService(config, "service-key");
  const restart = vi.fn((): Effect.Effect<void, unknown> => Effect.void);
  const runtime = createSetupRuntime({
    config,
    storage,
    authAdmin,
    providerVerification: createProviderVerification(authAdmin),
    restartService: { restart, managedBySystemd: () => Effect.succeed(false) },
  });
  const origin = await startServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    void runtime.handle({ request, response, url });
  });
  const headers = { Authorization: "Bearer valid-token" };
  const call = async (method: string, pathname: string, body?: unknown) => {
    const response = await fetch(`${origin}/api/setup/${pathname}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  /** Sends a request and drops its connection while Auth holds `authCall`. */
  const leaveDuring = async (
    authCall: string,
    [method, pathname, body]: [string, string, unknown?],
  ) => {
    const arrived = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<void>();
    holds.set(authCall, { arrived: arrived.resolve, answer: answer.promise });
    const request = httpRequest(`${origin}/api/setup/${pathname}`, {
      method,
      headers,
    });
    request.on("error", () => undefined);
    request.end(body === undefined ? undefined : JSON.stringify(body));
    await arrived.promise;
    request.destroy();
    return () => {
      holds.delete(authCall);
      answer.resolve();
    };
  };
  return {
    storage,
    restart,
    authCalls,
    abortedAuthCalls,
    call,
    leaveDuring,
    readEnv: () => readFile(envPath, "utf8"),
  };
}

function answerAuth(
  call: string,
  response: ServerResponse,
  answer?: AuthAnswer,
) {
  const answers: Record<string, unknown> = {
    "GET user": {
      id: "admin-1",
      email: ADMIN.email,
      email_confirmed_at: "2026-01-01T00:00:00.000Z",
    },
    "POST users": { id: "admin-1" },
    "POST setup-provider-verification": {
      id: "check-1",
      url: "https://github.com/login/oauth/authorize",
    },
    "GET setup-provider-verification": { status: "verified" },
  };
  response.writeHead(answer?.status ?? 200, {
    "content-type": "application/json",
  });
  response.end(JSON.stringify(answer?.body ?? answers[call]));
}

it("sets up an instance from its admin to its sign-up provider", async () => {
  const { call, readEnv, restart } = await setup();

  expect((await call("GET", "state")).body).toMatchObject({
    needsAdmin: true,
    instanceSetupPending: false,
  });
  expect(await call("POST", "admin", ADMIN)).toEqual({
    status: 201,
    body: { email: ADMIN.email },
  });
  expect((await call("POST", "features", FEATURES)).status).toBe(400);
  expect((await call("POST", "provider-verification", GITHUB)).body.id).toBe(
    "check-1",
  );
  expect(await call("GET", "provider-verification?id=check-1")).toEqual({
    status: 200,
    body: { status: "verified" },
  });
  expect(await call("POST", "features", FEATURES)).toEqual({
    status: 202,
    body: { restarting: true },
  });

  expect(restart).toHaveBeenCalledTimes(1);
  expect(await readEnv()).toContain(GITHUB.clientId);
  expect((await call("GET", "state")).status).toBe(503);
  expect((await call("GET", "unknown")).status).toBe(404);
});

const EXISTING_ACCOUNT = {
  "POST users": { status: 422, body: { message: "Email already registered" } },
  "POST logout": { status: 200, body: {} },
};

it("makes an existing account the admin when its password is right", async () => {
  const { authCalls, call, readEnv } = await setup({
    authAnswers: {
      ...EXISTING_ACCOUNT,
      "POST token": {
        status: 200,
        body: {
          access_token: "token",
          user: { email_confirmed_at: "2026-01-01T00:00:00.000Z" },
        },
      },
    },
  });

  expect((await call("POST", "admin", ADMIN)).status).toBe(201);
  expect(await readEnv()).toContain(ADMIN.email);
  expect(authCalls).toEqual(["POST users", "POST token", "POST logout"]);
});

it.each([
  { authStatus: 400, status: 409, error: "setup_request_failed" },
  { authStatus: 503, status: 502, error: "setup_failed" },
])(
  "does not make an existing account the admin when its sign-in gives $authStatus",
  async ({ authStatus, status, error }) => {
    const { call, readEnv } = await setup({
      authAnswers: {
        ...EXISTING_ACCOUNT,
        "POST token": { status: authStatus, body: {} },
      },
    });

    expect(await call("POST", "admin", ADMIN)).toMatchObject({
      status,
      body: { error },
    });
    expect(await readEnv()).toBe("");
  },
);

it("makes one admin when the browser leaves during the claim", async () => {
  const { authCalls, call, leaveDuring, readEnv, storage } = await setup();

  const continueAuth = await leaveDuring("POST users", [
    "POST",
    "admin",
    ADMIN,
  ]);
  expect((await call("POST", "admin", ADMIN)).status).toBe(409);
  continueAuth();

  await expect.poll(readEnv).toContain(ADMIN.email);
  expect(await Effect.runPromise(storage.isInstanceSetupPending())).toBe(true);
  expect((await call("POST", "admin", ADMIN)).status).toBe(409);
  expect(authCalls).toEqual(["POST users"]);
});

it("keeps the settings step open when the restart fails", async () => {
  const { call, restart, storage } = await setup();
  await call("POST", "admin", ADMIN);
  restart.mockReturnValueOnce(Effect.fail(new Error("no launcher")));

  const failed = await call("POST", "features", {
    socialProviderMode: "disabled",
    openRouterApiKey: "key",
  });

  expect(failed).toMatchObject({
    status: 500,
    body: { error: "setup_restart_failed" },
  });
  expect(await Effect.runPromise(storage.isInstanceSetupPending())).toBe(true);
});

it("stops the provider status check when the browser leaves", async () => {
  const { abortedAuthCalls, call, leaveDuring } = await setup({
    adminEmails: [ADMIN.email],
  });
  await call("POST", "provider-verification", GITHUB);

  await leaveDuring("GET setup-provider-verification", [
    "GET",
    "provider-verification?id=check-1",
  ]);

  await expect
    .poll(() => abortedAuthCalls)
    .toEqual(["GET setup-provider-verification"]);
});
