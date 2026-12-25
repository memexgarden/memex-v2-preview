import { Effect } from "effect";
import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import { attempt } from "../../core/utils/attempt";
import { RuntimeEncryption } from "../../core/utils/encryption";
import { readSubscriptionRefreshToken } from "../../core/utils/native-home-bundle";
import type { ProcessLaunchSpec } from "../../provider-execution/types";
import {
  ScriptedProcessExecutor,
  type ProcessScript,
} from "../../provider-models/utils/test-scripted-process";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import { ChatgptIdentityService } from "../services/chatgpt-identity-service";
import { ClaudeIdentityService } from "../services/claude-identity-service";
import { GrokIdentityService } from "../services/grok-identity-service";
import { SubscriptionAuthCoordinator } from "../utils/subscription-auth-coordinator";
import { createLoginBridges } from "./login-bridges";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";

type BridgeParams = Parameters<typeof createLoginBridges>[0];
type LoginName = "chatgpt" | "claude" | "grok";

const HOUR = 60 * 60_000;
const VERIFIER = "v".repeat(43);
const CALLBACK = "https://auth.test/callback";
const CLIENT_SECRET = "test-client-secret-with-32-characters";
const encryption = new RuntimeEncryption("login-bridge-flow-test");
const signingKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
const networkFetch = globalThis.fetch;

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;
let storage: AiRuntimeStorage;
let server: Server | undefined;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());

beforeEach(() => {
  storage = new AiRuntimeStorage({ db: database.db, encryption });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await new Promise((closed) => (server ? server.close(closed) : closed(null)));
  server = undefined;
});

const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

/** The credential file that the CLI of a provider writes after a sign-in. */
function credentialFile(
  name: LoginName,
  subject: string,
  token: string,
  renewedAt = new Date(),
) {
  if (name === "claude")
    return {
      path: ".credentials.json",
      content: JSON.stringify({
        claudeAiOauth: {
          accessToken: "access",
          refreshToken: token,
          expiresAt: Date.now() + HOUR,
          scopes: ["user:profile"],
        },
      }),
    };
  if (name === "grok")
    return {
      path: "auth.json",
      content: JSON.stringify({
        "https://auth.x.ai::client": {
          key: `access-${"k".repeat(32)}`,
          refresh_token: token,
          auth_mode: "oidc",
          oidc_issuer: "https://auth.x.ai",
        },
      }),
    };
  const now = Math.floor(Date.now() / 1000);
  const body = [
    encode({ alg: "RS256", kid: "key-1" }),
    encode({
      iss: "https://auth.openai.com",
      aud: "app_EMoamEEZ73f0CkXaXp7hrann",
      sub: subject,
      email: "person@login.test",
      email_verified: true,
      iat: now,
      exp: now + 3600,
    }),
  ].join(".");
  const signature = sign(
    "RSA-SHA256",
    Buffer.from(body),
    signingKey.privateKey,
  );
  return {
    path: "auth.json",
    content: JSON.stringify({
      auth_mode: "chatgpt",
      last_refresh: renewedAt.toISOString(),
      tokens: {
        id_token: `${body}.${signature.toString("base64url")}`,
        access_token: "access",
        refresh_token: token,
        account_id: subject,
      },
    }),
  };
}

const bundle = (file: ReturnType<typeof credentialFile>) =>
  JSON.stringify({
    version: 1,
    files: [
      {
        path: file.path,
        content: Buffer.from(file.content).toString("base64"),
      },
    ],
  });

/** The provider sites that tell which account a sign-in belongs to. */
function stubProviderSites(subject: string) {
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const { hostname } = new URL(input);
    if (hostname === "127.0.0.1") return networkFetch(input, init);
    const key = signingKey.publicKey.export({ format: "jwk" });
    const answers: Record<string, unknown> = {
      "auth.openai.com": {
        keys: [{ ...key, kid: "key-1", use: "sig", alg: "RS256" }],
      },
      "api.anthropic.com": {
        account: { uuid: subject, email: "person@login.test" },
      },
      "cli-chat-proxy.grok.com": {
        userId: subject,
        email: "person@login.test",
      },
    };
    return Promise.resolve(Response.json(answers[hostname]));
  });
}

/** A provider command that writes its credential file before it prints. */
class SigningInProcess extends ScriptedProcessExecutor {
  constructor(
    script: ProcessScript,
    private readonly file?: ReturnType<typeof credentialFile>,
  ) {
    super(script);
  }

  override async start(spec: ProcessLaunchSpec) {
    if (this.file)
      await writeFile(join(spec.env!.HOME!, this.file.path), this.file.content);
    return super.start(spec);
  }
}

/** One runtime with one provider login, and a browser that uses it. */
async function openLogin(params: {
  name: LoginName;
  signsIn?: ReturnType<typeof credentialFile>;
  beforeStart?: () => Promise<void>;
  authAdmin?: unknown;
}) {
  const { name, signsIn } = params;
  const processes = new SigningInProcess(
    signsIn ? { prints: { lines: [], exitCode: 0 } } : {},
    signsIn,
  );
  const coordinator = new SubscriptionAuthCoordinator(
    processes,
    storage,
    { codex: "codex", claude: "claude", grok: "grok" } as never,
    {} as never,
    () => undefined,
  );
  const env = {
    origin: "https://runtime.test",
    uiUrl: "https://app.test/login",
    allowedUiUrls: ["https://app.test/login"],
    clientId: "client",
    clientSecret: CLIENT_SECRET,
  };
  const [bridge] = createLoginBridges({
    env: {
      authCallbackUrl: CALLBACK,
      additionalAuthCallbackUrls: [],
      chatgptLogin: name === "chatgpt" ? env : null,
      claudeLogin: name === "claude" ? env : null,
      grokLogin: name === "grok" ? env : null,
    },
    subscriptionAuth: {
      start: (login: Parameters<typeof coordinator.start>[0]) =>
        attempt(() => params.beforeStart?.()).pipe(
          Effect.andThen(coordinator.start(login)),
        ),
      get: coordinator.get.bind(coordinator),
      cancel: coordinator.cancel.bind(coordinator),
      submitCode: coordinator.submitCode.bind(coordinator),
    },
    encryption,
    identities: {
      chatgpt: new ChatgptIdentityService(),
      claude: new ClaudeIdentityService(),
      grok: new GrokIdentityService(),
    },
    accounts: {
      capabilities: () => ({}),
      onConnected: () => undefined,
      storage,
      authAdmin: params.authAdmin,
    },
  } as unknown as BridgeParams);

  server = createServer((request, response) => {
    void runRuntimeEffect(bridge.handle(request, response));
  });
  await new Promise<void>((ready) => server!.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}/identity/${name}`;

  const authorize = await networkFetch(
    `${base}/authorize?${new URLSearchParams({
      client_id: "client",
      redirect_uri: CALLBACK,
      response_type: "code",
      state: "state",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(VERIFIER).digest("base64url"),
    })}`,
    { redirect: "manual" },
  );
  const fragment = new URLSearchParams(
    new URL(authorize.headers.get("location")!).hash.slice(1),
  );
  const loginUrl = `${base}/login?id=${fragment.get(`${name}_login`)}`;
  const headers = { Authorization: `Bearer ${fragment.get(`${name}_secret`)}` };
  const answer = async (sent: Promise<Response>) => {
    const response = await sent;
    return {
      status: response.status,
      body: (await response.json()) as Record<string, unknown>,
    };
  };
  const act = (action: string, fields: Record<string, string> = {}) =>
    answer(
      networkFetch(loginUrl, {
        method: "POST",
        headers,
        body: new URLSearchParams({ action, ...fields }),
      }),
    );
  /** The sign-in up to the point where Memex Auth knows the account. */
  const finish = async () => {
    await act("start");
    await vi.waitFor(async () => {
      const { body } = await answer(networkFetch(loginUrl, { headers }));
      expect(body).toMatchObject({ status: "completed" });
    });
    const { body } = await act("continue");
    const token = await answer(
      networkFetch(`${base}/token`, {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: new URL(String(body.redirect)).searchParams.get("code")!,
          redirect_uri: CALLBACK,
          client_id: "client",
          client_secret: CLIENT_SECRET,
          code_verifier: VERIFIER,
        }),
      }),
    );
    expect(token.status).toBe(200);
  };
  return { act, finish, bridge, coordinator, processes };
}

/** A finished sign-in. The first save of its contact fails. */
async function finishLogin(name: "chatgpt" | "claude") {
  const userId = await database.createUser();
  const subject = randomUUID();
  stubProviderSites(subject);
  const updateUserById = vi
    .fn()
    .mockResolvedValue({ data: {}, error: null })
    .mockResolvedValueOnce({ data: {}, error: new Error("auth is down") });
  const identity = {
    provider: `custom:memex-${name}`,
    identity_data: { sub: subject },
  };
  const login = await openLogin({
    name,
    signsIn: credentialFile(name, subject, "first-token"),
    authAdmin: {
      getUserById: async () => ({
        data: { user: { identities: [identity] } },
        error: null,
      }),
      updateUserById,
    },
  });
  await login.finish();
  const storedToken = async () => {
    const [row] = await connections();
    const stored = encryption.decryptText({
      ciphertext: row.credential_ciphertext,
      iv: row.credential_iv,
    });
    return readSubscriptionRefreshToken("codex", stored);
  };
  const connections = () =>
    database.query<{
      id: string;
      status: string;
      credential_ciphertext: string;
      credential_iv: string;
    }>(
      "select id, status, credential_ciphertext, credential_iv from public.ai_runtime_connections where user_id = $1",
      [userId],
    );
  return {
    ...login,
    userId,
    subject,
    updateUserById,
    connections,
    storedToken,
  };
}

/** Uses a database whose answer to the save of a connection can get lost. */
function loseSaveAnswers() {
  const answers = { areLost: false };
  storage = new AiRuntimeStorage({
    db: database.connect(async (request) => {
      const isSave =
        request.method === "POST" &&
        /\/(ai_runtime_connections|save_ai_runtime_connection_credential)$/.test(
          new URL(request.url).pathname,
        );
      const response = await database.answer(request);
      if (isSave && answers.areLost) throw new TypeError("fetch failed");
      return response;
    }),
    encryption,
  });
  return answers;
}

const NAMES: LoginName[] = ["chatgpt", "claude", "grok"];

it.each(NAMES)(
  "stops the %s process of a login that was cancelled during its start",
  async (name) => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const beforeStart = vi.fn(() => held);
    const login = await openLogin({ name, beforeStart });
    const starting = login.act("start");
    await vi.waitFor(() => expect(beforeStart).toHaveBeenCalled());
    expect(await login.act("cancel")).toEqual({
      status: 200,
      body: { cancelled: true },
    });

    release();

    const answer = await starting;
    await vi.waitFor(() => {
      expect(login.processes.running).toBe(0);
      expect(login.coordinator.hasActiveCeremonies()).toBe(false);
    });
    expect(answer).toMatchObject({
      status: 400,
      body: { error_description: "Login expired" },
    });
  },
);

it.each(NAMES)(
  "stops the %s process of a login that expired during its start",
  async (name) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const beforeStart = vi.fn(() => held);
    const login = await openLogin({ name, beforeStart });
    const starting = login.act("start");
    await vi.waitFor(() => expect(beforeStart).toHaveBeenCalled());
    vi.setSystemTime(Date.now() + 16 * 60_000);
    // Each request removes the expired logins first.
    expect((await login.act("start")).status).toBe(400);

    release();

    const answer = await starting;
    await vi.waitFor(() => {
      expect(login.processes.running).toBe(0);
      expect(login.coordinator.hasActiveCeremonies()).toBe(false);
    });
    expect(answer.status).toBe(400);
  },
);

it("keeps a renewed ChatGPT token when the contact is saved again", async () => {
  const login = await finishLogin("chatgpt");
  await expect(
    runRuntimeEffect(login.bridge.claimForUser(login.userId)),
  ).rejects.toThrow("auth is down");
  const [{ id: connectionId }] = await login.connections();
  await runRuntimeEffect(
    storage.saveSubscriptionCredential({
      userId: login.userId,
      connectionId,
      leaseToken: randomUUID(),
      credential: bundle(
        credentialFile("chatgpt", login.subject, "renewed-token"),
      ),
    }),
  );

  await runRuntimeEffect(login.bridge.claimForUser(login.userId));

  expect(await login.storedToken()).toBe("renewed-token");
  expect(login.updateUserById).toHaveBeenLastCalledWith(login.userId, {
    user_metadata: {
      contact_email: "person@login.test",
      contact_email_verified: true,
    },
  });
});

it.each(["a new account", "an account that needs a sign-in"])(
  "keeps a renewed ChatGPT token after a lost answer to the save of %s",
  async (account) => {
    const answers = loseSaveAnswers();
    const login = await finishLogin("chatgpt");
    const save = (token: string, renewedAt?: Date) =>
      runRuntimeEffect(
        storage.connectCodexSubscription({
          userId: login.userId,
          displayName: "ChatGPT",
          credential: bundle(
            credentialFile("chatgpt", login.subject, token, renewedAt),
          ),
          capabilities: {} as never,
        }),
      );
    if (account !== "a new account") {
      await save("rejected-token", new Date(Date.now() - HOUR));
      await database.query(
        "update public.ai_runtime_connections set status = 'reauthentication_required' where user_id = $1",
        [login.userId],
      );
    }
    answers.areLost = true;
    await expect(
      runRuntimeEffect(login.bridge.claimForUser(login.userId)),
    ).rejects.toThrow("fetch failed");
    answers.areLost = false;
    expect(await login.storedToken()).toBe("first-token");
    await save("renewed-token", new Date(Date.now() + 1_000));
    login.updateUserById.mockResolvedValue({ data: {}, error: null });

    await runRuntimeEffect(login.bridge.claimForUser(login.userId)).catch(
      () => undefined,
    );
    await runRuntimeEffect(login.bridge.claimForUser(login.userId));

    expect(await login.storedToken()).toBe("renewed-token");
    expect(await login.connections()).toMatchObject([{ status: "connected" }]);
  },
);

it.each([
  { name: "chatgpt", account: "a new account" },
  { name: "chatgpt", account: "an account that needs a sign-in" },
  { name: "claude", account: "a new account" },
] as const)(
  "keeps $account of $name disconnected after a lost answer to its save",
  async ({ name, account }) => {
    const answers = loseSaveAnswers();
    const login = await finishLogin(name);
    if (account !== "a new account") {
      await runRuntimeEffect(
        storage.connectCodexSubscription({
          userId: login.userId,
          displayName: "ChatGPT",
          credential: bundle(
            credentialFile(
              "chatgpt",
              login.subject,
              "rejected-token",
              new Date(Date.now() - HOUR),
            ),
          ),
          capabilities: {} as never,
        }),
      );
      await database.query(
        "update public.ai_runtime_connections set status = 'reauthentication_required' where user_id = $1",
        [login.userId],
      );
    }
    answers.areLost = true;
    await expect(
      runRuntimeEffect(login.bridge.claimForUser(login.userId)),
    ).rejects.toThrow("fetch failed");
    answers.areLost = false;
    const [{ id, status }] = await login.connections();
    expect(status).toBe("connected");
    await runRuntimeEffect(storage.revokeConnection(login.userId, id));
    login.updateUserById.mockResolvedValue({ data: {}, error: null });

    await runRuntimeEffect(login.bridge.claimForUser(login.userId)).catch(
      () => undefined,
    );
    await runRuntimeEffect(login.bridge.claimForUser(login.userId));

    expect(await login.connections()).toMatchObject([
      { id, status: "revoked" },
    ]);
  },
);

it("keeps a Claude account disconnected when the contact is saved again", async () => {
  const login = await finishLogin("claude");
  await expect(
    runRuntimeEffect(login.bridge.claimForUser(login.userId)),
  ).rejects.toThrow("auth is down");
  const [{ id }] = await login.connections();
  await runRuntimeEffect(storage.revokeConnection(login.userId, id));

  await runRuntimeEffect(login.bridge.claimForUser(login.userId));

  expect(login.updateUserById).toHaveBeenCalledTimes(2);
  expect(
    (await login.connections()).filter(({ status }) => status === "connected"),
  ).toEqual([]);
});

it("connects one account for claims at the same time", async () => {
  const login = await finishLogin("claude");
  login.updateUserById.mockReset().mockResolvedValue({ data: {}, error: null });

  await Promise.all([
    runRuntimeEffect(login.bridge.claimForUser(login.userId)),
    runRuntimeEffect(login.bridge.claimForUser(login.userId)),
  ]);

  expect(await login.connections()).toHaveLength(1);
  expect(login.updateUserById).toHaveBeenCalledTimes(1);
});

it("answers with the error that the login process throws", async () => {
  const login = await openLogin({ name: "claude" });
  await login.act("start");

  expect(await login.act("submit_code", { code: " " })).toEqual({
    status: 400,
    body: {
      error: "invalid_request",
      error_description: "Claude authorization code is invalid",
    },
  });
  login.coordinator.shutdown();
});
