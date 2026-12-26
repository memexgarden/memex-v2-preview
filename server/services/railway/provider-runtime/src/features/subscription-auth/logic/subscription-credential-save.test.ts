import { App } from "@supabase/lite";
import { createClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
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
import { openTestDatabase } from "../../../../../../../../testing/e2e/pglite/database";
import { RuntimeEncryption } from "../../core/utils/encryption";
import { readSubscriptionRefreshToken } from "../../core/utils/native-home-bundle";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import type { CreateConnectionParams } from "../../provider-state/types";
import { loadDatabaseTemplate } from "../../provider-state/utils/test-database-template";
import { SubscriptionCredentialFiles } from "../../provider-state/utils/subscription-credential-files";
import { SubscriptionTokenRefreshService } from "../services/subscription-token-refresh-service";
import { SubscriptionCredentialLogic } from "./subscription-credential-logic";

const ORIGIN = "http://127.0.0.1:54321";
const CLAIM_PATH = "/rpc/claim_ai_runtime_subscription_refresh";
const SAVE_PATH = "/rpc/update_ai_runtime_subscription_auth";
const HOUR = 60 * 60_000;
const encryption = new RuntimeEncryption("credential-save-test");

type Send = () => Promise<Response>;

let connection: Awaited<ReturnType<typeof openTestDatabase>>;
let storage: AiRuntimeStorage;
let root: string;
let tokens: string[] = [];
let output: ReturnType<typeof vi.spyOn>;
/** The network between the runtime and the database, for each save. */
let onSave: (send: Send, attempt: number) => Promise<Response>;
let saveTimes: number[];
/** The same network, for each claim of the refresh. */
let onClaim: (send: Send) => Promise<Response>;
let connectionId: string;
/** Calls of the database and the files, which run in real time. */
let realWork = 0;

async function inRealTime<T>(work: () => Promise<T>): Promise<T> {
  realWork += 1;
  try {
    return await work();
  } finally {
    realWork -= 1;
  }
}

class TimedCredentialFiles extends SubscriptionCredentialFiles {
  override prepare(path: string) {
    return inRealTime(() => super.prepare(path));
  }
  override persist(path: string, credential: string) {
    return inRealTime(() => super.persist(path, credential));
  }
  override read(path: string) {
    return inRealTime(() => super.read(path));
  }
  override remove(path: string) {
    return inRealTime(() => super.remove(path));
  }
}

beforeAll(async () => {
  connection = await openTestDatabase(await loadDatabaseTemplate());
  const secretKey = `sb_secret_${randomUUID().replaceAll("-", "")}`;
  const app = new App({
    connection,
    auth: {
      enabled: true,
      jwt_secret: randomUUID() + randomUUID(),
      publishable_key: "sb_publishable_memex_pglite",
      secret_key: secretKey,
      site_url: ORIGIN,
      email: { enable_confirmations: false },
    },
    options: { server: { disableFallback: true } },
  });
  await app.init();
  const db = createClient(ORIGIN, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const request = new Request(input, init);
        const send = () => inRealTime(async () => app.fetch(request));
        const isClaim = request.url.endsWith(CLAIM_PATH);
        if (!isClaim && !request.url.endsWith(SAVE_PATH)) return send();
        // The refresh of a failed test can still run during the next test.
        if (JSON.parse(String(init?.body)).p_connection_id !== connectionId)
          return send();
        if (isClaim) return onClaim(send);
        saveTimes.push(Date.now());
        return onSave(send, saveTimes.length);
      },
    },
  });
  storage = new AiRuntimeStorage({ db, encryption });
  // The first inserts of a new database can take seconds on a busy computer.
  await connectClaude();
}, 60_000);
afterAll(() => connection?.close());

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "memex-credential-save-test-"));
  tokens = [];
  saveTimes = [];
  onSave = (send) => send();
  onClaim = (send) => send();
  output = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});

afterEach(async () => {
  const written = JSON.stringify(output.mock.calls);
  for (const token of tokens) expect(written).not.toContain(token);
  vi.useRealTimers();
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

function runRefresh(
  logic: SubscriptionCredentialLogic,
  params: Parameters<SubscriptionCredentialLogic["refreshIfNeeded"]>[0],
) {
  return runRuntimeEffect(logic.refreshIfNeeded(params));
}

function credential(expiresAt: number): { token: string; bundle: string } {
  const token = `token-${randomUUID()}`;
  const content = Buffer.from(
    JSON.stringify({
      claudeAiOauth: { accessToken: "access", refreshToken: token, expiresAt },
    }),
  ).toString("base64");
  tokens.push(token, content);
  return {
    token,
    bundle: JSON.stringify({
      version: 1,
      files: [{ path: ".credentials.json", content }],
    }),
  };
}

async function query<Row>(sql: string, values: unknown[]): Promise<Row[]> {
  return (await connection.driver.query<Row>(sql, values)).rows;
}

async function connectClaude() {
  const userId = randomUUID();
  const email = `${userId}@example.com`;
  await query(
    'insert into memex_auth."user" (id, name, email, "emailVerified") values ($1, $2, $2, true)',
    [userId, email],
  );
  await query(
    "insert into public.user_profiles (id, email) values ($1, $2) on conflict (id) do nothing",
    [userId, email],
  );
  const first = credential(Date.now() + 1_000);
  const { id } = await runRuntimeEffect(
    storage.createConnection({
      userId,
      provider: "claude",
      authMode: "subscription",
      displayName: "Claude",
      credential: first.bundle,
      capabilities: {} as CreateConnectionParams["capabilities"],
    }),
  );
  connectionId = id;
  const readRow = async () => {
    const [row] = await query<{
      credential_ciphertext: string;
      credential_iv: string;
      runtime_metadata: { credentialVersion?: number };
      status: string;
    }>("select * from public.ai_runtime_connections where id = $1", [id]);
    return {
      status: row.status,
      version: row.runtime_metadata.credentialVersion ?? 0,
      token: readSubscriptionRefreshToken(
        "claude",
        encryption.decryptText({
          ciphertext: row.credential_ciphertext,
          iv: row.credential_iv,
        }),
      ),
    };
  };
  const readClaim = async () => {
    const [row] = await query<{ claim: unknown }>(
      "select runtime_metadata -> 'subscriptionRefreshClaim' as claim from public.ai_runtime_connections where id = $1",
      [id],
    );
    return row.claim ?? undefined;
  };
  /** The lease of a stopped runtime runs out. */
  const endLease = () =>
    query(
      "update public.ai_runtime_connections set runtime_metadata = runtime_metadata - 'subscriptionRefreshClaim' where id = $1",
      [id],
    );
  return {
    owner: { userId, connectionId: id },
    first,
    readRow,
    readClaim,
    endLease,
  };
}

/** One runtime process. All processes share the database and the volume. */
function startRuntime() {
  const renewed = credential(Date.now() + 10 * HOUR);
  const refresh = vi.fn((_params: { credential: string }) =>
    Effect.succeed(renewed.bundle),
  );
  const logic = new SubscriptionCredentialLogic({
    storage,
    files: new TimedCredentialFiles(root, encryption),
    refresher: { refresh },
  });
  return { logic, refresh, renewed };
}

/** Lets time pass in small steps while the database and the files are idle. */
async function settle<T>(work: Promise<T>): Promise<T> {
  let done = false;
  const finish = () => {
    done = true;
  };
  work.then(finish, finish);
  let idle = 0;
  while (true) {
    if (done) return work;
    await new Promise((resolve) => setImmediate(resolve));
    idle = realWork > 0 ? 0 : idle + 1;
    if (idle < 10) continue;
    await vi.advanceTimersByTimeAsync(50);
    idle = 0;
  }
}

async function recoveryFiles(): Promise<string[]> {
  const entries = await readdir(root, { recursive: true });
  return entries.filter((entry) => entry.endsWith("credential-recovery.json"));
}

const unreachable = async (): Promise<Response> => {
  throw new TypeError("fetch failed");
};

it.each<[string, (send: Send) => Promise<Response>]>([
  ["the connection fails", unreachable],
  ["the database does not answer", () => new Promise(() => undefined)],
  [
    "the answer of a stored save is lost",
    async (send) => {
      expect((await send()).ok).toBe(true);
      return unreachable();
    },
  ],
])("stores the renewed token one time when %s", async (_name, fail) => {
  const { owner, readRow } = await connectClaude();
  const { logic, refresh, renewed } = startRuntime();
  onSave = (send, attempt) => (attempt === 1 ? fail(send) : send());

  const result = await settle(runRefresh(logic, owner));

  expect(await readRow()).toEqual({
    status: "connected",
    version: 1,
    token: renewed.token,
  });
  expect(result.refreshed).toBe(true);
  expect(result.credential).toMatchObject({
    credential: renewed.bundle,
    credentialVersion: 1,
  });
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(await recoveryFiles()).toEqual([]);
});

it("finishes the save when the runtime shuts down between two attempts", async () => {
  const { owner, readRow } = await connectClaude();
  const { logic, renewed } = startRuntime();
  onSave = async (send, attempt) => {
    if (attempt > 1) return send();
    logic.shutdown();
    return unreachable();
  };

  await settle(runRefresh(logic, owner));

  expect((await readRow()).token).toBe(renewed.token);
});

/** A runtime whose real refresh service waits for the answer of Claude. */
function startRuntimeWithClaude() {
  const requests: string[] = [];
  const asked = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<Response>();
  const logic = new SubscriptionCredentialLogic({
    storage,
    files: new TimedCredentialFiles(root, encryption),
    refresher: new SubscriptionTokenRefreshService({
      fetch: (_url, init) => {
        requests.push(String(init!.body));
        init!.signal!.addEventListener("abort", () =>
          answer.reject(init!.signal!.reason),
        );
        asked.resolve();
        return answer.promise;
      },
    }),
  });
  const renewed = credential(0).token;
  const renew = () =>
    answer.resolve(
      Response.json({
        access_token: "access",
        refresh_token: renewed,
        expires_in: 3_600,
      }),
    );
  return { logic, asked: asked.promise, renew, renewed, requests };
}

it("saves the renewed token when the runtime stops during the request for it", async () => {
  const { owner, readRow } = await connectClaude();
  const { logic, asked, renew, renewed } = startRuntimeWithClaude();

  const refreshed = runRefresh(logic, owner);
  await settle(asked);
  logic.shutdown();
  renew();
  await settle(refreshed);

  expect((await readRow()).token).toBe(renewed);
});

it("sends no refresh when the runtime stops before the request", async () => {
  const { owner, first, readRow, readClaim } = await connectClaude();
  const { logic, renew, requests } = startRuntimeWithClaude();
  renew();
  const claimed = Promise.withResolvers<void>();
  const answered = Promise.withResolvers<void>();
  onClaim = async (send) => {
    const answer = await send();
    claimed.resolve();
    await answered.promise;
    return answer;
  };

  const refreshed = runRefresh(logic, owner);
  await settle(claimed.promise);
  expect(await readClaim()).toBeDefined();
  logic.shutdown();
  answered.resolve();

  await expect(settle(refreshed)).rejects.toThrow(
    "Provider runtime is shutting down",
  );
  expect(requests).toEqual([]);
  expect(await readClaim()).toBeUndefined();
  expect((await readRow()).token).toBe(first.token);
});

it("lets one caller leave, and starts no other refresh at shutdown", async () => {
  const { owner, readRow } = await connectClaude();
  const { logic, asked, renew, renewed, requests } = startRuntimeWithClaude();
  const caller = new AbortController();
  const first = runRefresh(logic, { ...owner, signal: caller.signal });
  const second = runRefresh(logic, owner);
  await settle(asked);

  caller.abort(new Error("caller left"));
  await expect(first).rejects.toThrow("caller left");
  expect(logic.hasActiveRefreshes()).toBe(true);
  logic.shutdown();
  renew();
  expect((await settle(second)).refreshed).toBe(true);
  expect((await readRow()).token).toBe(renewed);

  const other = await connectClaude();
  await expect(settle(runRefresh(logic, other.owner))).rejects.toThrow(
    "Provider runtime is shutting down",
  );
  expect(requests).toHaveLength(1);
});

it("recovers the renewed token after the process stopped during the save", async () => {
  const { owner, readRow, endLease } = await connectClaude();
  const stopped = startRuntime();
  const saving = Promise.withResolvers<void>();
  onSave = () => {
    saving.resolve();
    return new Promise(() => undefined);
  };
  void runRefresh(stopped.logic, owner).catch(saving.reject);
  await settle(saving.promise);
  const [file] = await recoveryFiles();
  const content = await readFile(join(root, file), "utf8");
  for (const token of tokens) expect(content).not.toContain(token);

  onSave = (send) => send();
  await endLease();
  const next = startRuntime();
  const result = await settle(runRefresh(next.logic, owner));

  expect(result.credential.credential).toBe(stopped.renewed.bundle);
  expect(next.refresh).not.toHaveBeenCalled();
  expect(await readRow()).toEqual({
    status: "connected",
    version: 1,
    token: stopped.renewed.token,
  });
  expect(await recoveryFiles()).toEqual([]);
});

it("stops in the lease, reports the failure and recovers after the outage", async () => {
  const { owner, first, readRow } = await connectClaude();
  const { logic, refresh, renewed } = startRuntime();
  const startedAt = Date.now();
  onSave = () => new Promise(() => undefined);

  await expect(settle(runRefresh(logic, owner))).rejects.toThrow(
    "Timed out storing refreshed subscription credentials",
  );
  expect(saveTimes.length).toBeGreaterThan(1);
  expect(Math.max(...saveTimes) + 10_000 - startedAt).toBeLessThanOrEqual(
    60_000,
  );
  expect((await readRow()).token).toBe(first.token);

  onSave = (send) => send();
  await settle(runRefresh(logic, owner));

  expect((await readRow()).token).toBe(renewed.token);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("starts no save after the lease when the runtime wakes up late", async () => {
  const { owner } = await connectClaude();
  const { logic } = startRuntime();
  onSave = () => {
    // The computer slept: the clock moves on, but the pause has not ended.
    setImmediate(() => vi.setSystemTime(Date.now() + 55_000));
    return unreachable();
  };

  await expect(settle(runRefresh(logic, owner))).rejects.toThrow(
    "fetch failed",
  );

  expect(saveTimes).toHaveLength(1);
  expect(await recoveryFiles()).toHaveLength(1);
});

it("does not recover a token over a newer sign-in", async () => {
  const { owner, readRow } = await connectClaude();
  const failed = startRuntime();
  onSave = unreachable;
  await expect(settle(runRefresh(failed.logic, owner))).rejects.toThrow(
    "fetch failed",
  );
  const signIn = credential(Date.now() + 1_000);
  await runRuntimeEffect(
    storage.saveSubscriptionCredential({
      ...owner,
      leaseToken: randomUUID(),
      credential: signIn.bundle,
    }),
  );

  onSave = (send) => send();
  const next = startRuntime();
  await settle(runRefresh(next.logic, owner));

  expect(next.refresh.mock.calls[0][0].credential).toBe(signIn.bundle);
  expect((await readRow()).token).toBe(next.renewed.token);
});
