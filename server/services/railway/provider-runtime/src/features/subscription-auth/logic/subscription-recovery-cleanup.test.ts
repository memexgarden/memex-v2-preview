import { createClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import { chmod, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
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
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import type { CreateConnectionParams } from "../../provider-state/types";
import { SubscriptionCredentialFiles } from "../../provider-state/utils/subscription-credential-files";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import { SubscriptionCredentialLogic } from "./subscription-credential-logic";
import { SubscriptionKeepAliveLogic } from "./subscription-keep-alive-logic";

const HOUR = 60 * 60_000;
const encryption = new RuntimeEncryption("recovery-cleanup-test");

type Account = Awaited<ReturnType<typeof connectClaude>>;

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;
let storage: AiRuntimeStorage;
let root: string;
let files: SubscriptionCredentialFiles;
let tokens: string[];
let output: ReturnType<typeof vi.spyOn>;
let stopRuntime: (() => void) | undefined;

beforeAll(async () => {
  database = await openIsolatedDatabase();
  storage = new AiRuntimeStorage({ db: database.db, encryption });
  // The first inserts of a new database can take seconds on a busy computer.
  await connectClaude();
}, 60_000);
afterAll(() => database?.close());

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "memex-recovery-cleanup-test-"));
  files = new SubscriptionCredentialFiles(root, encryption);
  tokens = [];
  // A sweep reads all accounts, also those of the test before.
  await database.query("delete from public.ai_runtime_connections", []);
  output = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(async () => {
  stopRuntime?.();
  stopRuntime = undefined;
  const written = JSON.stringify(output.mock.calls);
  for (const token of tokens) expect(written).not.toContain(token);
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

function credential(expiresAt: number): { token: string; bundle: string } {
  const token = `token-${randomUUID()}`;
  const content = Buffer.from(
    JSON.stringify({
      claudeAiOauth: { accessToken: "access", refreshToken: token, expiresAt },
    }),
  ).toString("base64");
  tokens?.push(token, content);
  return {
    token,
    bundle: JSON.stringify({
      version: 1,
      files: [{ path: ".credentials.json", content }],
    }),
  };
}

async function connectClaude() {
  const userId = await database.createUser();
  const { id } = await runRuntimeEffect(
    storage.createConnection({
      userId,
      provider: "claude",
      authMode: "subscription",
      displayName: "Claude",
      credential: credential(Date.now() + 1_000).bundle,
      capabilities: {} as CreateConnectionParams["capabilities"],
    }),
  );
  return { userId, connectionId: id };
}

/** The place of the credential that replaces version 0. */
const recoveryPath = (owner: Account) =>
  files.directory(
    owner.userId,
    owner.connectionId,
    "00000000-0000-0000-0000-000000000000",
  );

/** Leaves the file of a renewed credential that the database did not store. */
async function loseSave(owner: Account) {
  const renewed = credential(Date.now() + 10 * HOUR);
  const path = recoveryPath(owner);
  await files.prepare(path);
  await files.persist(path, renewed.bundle);
  return renewed;
}

function createRuntime(connections = storage) {
  const refresh = vi.fn((_params: { credential: string }) =>
    Effect.succeed(credential(Date.now() + 10 * HOUR).bundle),
  );
  const credentials = new SubscriptionCredentialLogic({
    storage: connections,
    files,
    refresher: { refresh },
  });
  return { credentials, refresh, connections };
}

/** The first sweep of a runtime process, up to its end. */
async function runFirstSweep(runtime = createRuntime()) {
  const keepAlive = new SubscriptionKeepAliveLogic({
    storage: runtime.connections,
    credentials: runtime.credentials,
  });
  stopRuntime = () => keepAlive.stop();
  keepAlive.start();
  await vi.waitFor(() => expect(keepAlive.hasActiveWork()).toBe(false), 10_000);
  return runtime;
}

/** The part of a sweep that comes before the refreshes. */
const cleanUp = () =>
  runRuntimeEffect(
    createRuntime().credentials.removeObsoleteRecoveryFiles(
      new AbortController().signal,
    ),
  );

/** The recovery files and session homes of the account. */
async function remaining(owner: Account): Promise<string[]> {
  const entries = await readdir(root, { recursive: true });
  return entries.filter(
    (entry) =>
      entry.includes(owner.connectionId) &&
      entry.endsWith("credential-recovery.json"),
  );
}

async function storedToken(owner: Account) {
  const [row] = await database.query<{
    credential_ciphertext: string;
    credential_iv: string;
  }>(
    "select credential_ciphertext, credential_iv from public.ai_runtime_connections where id = $1",
    [owner.connectionId],
  );
  return readSubscriptionRefreshToken(
    "claude",
    encryption.decryptText({
      ciphertext: row.credential_ciphertext,
      iv: row.credential_iv,
    }),
  );
}

it("deletes the file of an account that the user disconnected", async () => {
  const owner = await connectClaude();
  const renewed = await loseSave(owner);
  const claimToken = randomUUID();
  await runRuntimeEffect(
    storage.claimSubscriptionRefresh({
      ...owner,
      claimToken,
      leaseSeconds: 60,
    }),
  );
  await runRuntimeEffect(
    storage.revokeConnection(owner.userId, owner.connectionId),
  );

  await runFirstSweep();

  expect(await remaining(owner)).toEqual([]);
  // The other process that holds the claim could not have stored the file.
  await expect(
    runRuntimeEffect(
      storage.updateSubscriptionAuthWork({
        ...owner,
        leaseToken: claimToken,
        action: "commit",
        expectedVersion: 0,
        credential: renewed.bundle,
      }),
    ),
  ).resolves.toBe(-1);
});

it("deletes the file of an account that needs a new sign-in", async () => {
  const owner = await connectClaude();
  await loseSave(owner);
  await database.query(
    "update public.ai_runtime_connections set status = 'reauthentication_required' where id = $1",
    [owner.connectionId],
  );

  await runFirstSweep();

  expect(await remaining(owner)).toEqual([]);
});

it("deletes the file of a deleted account at the start", async () => {
  const owner = await connectClaude();
  await loseSave(owner);
  await database.query('delete from memex_auth."user" where id = $1', [
    owner.userId,
  ]);
  await database.query("delete from public.user_profiles where id = $1", [
    owner.userId,
  ]);
  const rows = await database.query(
    "select id from public.ai_runtime_connections where id = $1",
    [owner.connectionId],
  );
  expect(rows).toEqual([]);

  await runFirstSweep();

  expect(await remaining(owner)).toEqual([]);
});

it("deletes the file of a version that a newer sign-in replaced", async () => {
  const owner = await connectClaude();
  await loseSave(owner);
  const signIn = credential(Date.now() + 10 * HOUR);
  await runRuntimeEffect(
    storage.saveSubscriptionCredential({
      ...owner,
      leaseToken: randomUUID(),
      credential: signIn.bundle,
    }),
  );

  const { refresh } = await runFirstSweep();

  expect(await remaining(owner)).toEqual([]);
  expect(refresh.mock.calls[0][0].credential).toBe(signIn.bundle);
});

it("keeps an unsaved token of a connected account and recovers it", async () => {
  const owner = await connectClaude();
  const renewed = await loseSave(owner);

  await cleanUp();
  expect(await remaining(owner)).toHaveLength(1);

  const { refresh } = await runFirstSweep();
  // The daily refresh renews the recovered token, not the one it replaced.
  expect(refresh.mock.calls[0][0].credential).toBe(renewed.bundle);
  expect(await remaining(owner)).toEqual([]);
});

it("deletes nothing when the database cannot be read", async () => {
  const owner = await connectClaude();
  await loseSave(owner);
  await runRuntimeEffect(
    storage.revokeConnection(owner.userId, owner.connectionId),
  );
  const scanFailed = vi.spyOn(console, "error").mockReturnValue(undefined);
  const request = vi.fn(async () => {
    throw new TypeError("fetch failed");
  });
  const unreachable = new AiRuntimeStorage({
    db: createClient("http://127.0.0.1:54321", "service-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: request },
    }),
    encryption,
  });

  await runFirstSweep(createRuntime(unreachable));

  expect(request).toHaveBeenCalled();
  expect(scanFailed).toHaveBeenCalled();
  expect(await remaining(owner)).toHaveLength(1);

  await runFirstSweep();
  expect(await remaining(owner)).toEqual([]);
});

it("keeps the file while a refresh of another process runs", async () => {
  const owner = await connectClaude();
  await loseSave(owner);
  await runRuntimeEffect(
    storage.saveSubscriptionCredential({
      ...owner,
      leaseToken: randomUUID(),
      credential: credential(Date.now() + 10 * HOUR).bundle,
    }),
  );
  const claim = { ...owner, claimToken: randomUUID() };
  await runRuntimeEffect(
    storage.claimSubscriptionRefresh({ ...claim, leaseSeconds: 60 }),
  );

  await cleanUp();
  expect(await remaining(owner)).toHaveLength(1);

  await runRuntimeEffect(storage.releaseSubscriptionRefresh(claim));
  await cleanUp();
  expect(await remaining(owner)).toEqual([]);
});

it("keeps the file of a refresh that runs while the user disconnects", async () => {
  const owner = await connectClaude();
  let stopRefresh = () => {};
  const runtime = createRuntime();
  runtime.refresh.mockImplementation(() =>
    Effect.callback((resume) => {
      stopRefresh = () => resume(Effect.die(new Error("Refresh stopped")));
    }),
  );
  const refreshing = runRuntimeEffect(
    runtime.credentials.refreshIfNeeded(owner),
  ).catch(() => undefined);
  await vi.waitFor(() => expect(runtime.refresh).toHaveBeenCalled());
  await loseSave(owner);
  await runRuntimeEffect(
    storage.revokeConnection(owner.userId, owner.connectionId),
  );

  await runFirstSweep(runtime);
  expect(await remaining(owner)).toHaveLength(1);

  stopRuntime?.();
  stopRefresh();
  await refreshing;
  await runFirstSweep();
  expect(await remaining(owner)).toEqual([]);
});

it("does not touch the home of a running session", async () => {
  const owner = await connectClaude();
  const home = files.directory(owner.userId, owner.connectionId, randomUUID());
  await files.prepare(home);
  await files.persist(home, credential(Date.now()).bundle);
  await runRuntimeEffect(
    storage.revokeConnection(owner.userId, owner.connectionId),
  );

  await runFirstSweep();

  expect(await remaining(owner)).toHaveLength(1);
});

it("reports a failed delete, still refreshes and deletes at the next sweep", async () => {
  const owner = await connectClaude();
  await loseSave(owner);
  await runRuntimeEffect(
    storage.revokeConnection(owner.userId, owner.connectionId),
  );
  const other = await connectClaude();
  const before = await storedToken(other);
  const directory = dirname(recoveryPath(owner));
  await chmod(directory, 0o500);

  await runFirstSweep();

  expect(output).toHaveBeenCalledWith(
    "[provider-runtime] subscription_credential_recovery_cleanup_failed",
    { connectionId: owner.connectionId, reason: "file_error" },
  );
  expect(await remaining(owner)).toHaveLength(1);
  expect(await storedToken(other)).not.toBe(before);

  await chmod(directory, 0o700);
  await runFirstSweep();
  expect(await remaining(owner)).toEqual([]);
});

it("refreshes the other accounts when one refresh fails unexpectedly", async () => {
  const accounts = [await connectClaude(), await connectClaude()];
  const before = await Promise.all(accounts.map(storedToken));
  const runtime = createRuntime();
  runtime.refresh.mockImplementationOnce(() =>
    Effect.die(new Error("Unexpected answer")),
  );

  await runFirstSweep(runtime);

  const after = await Promise.all(accounts.map(storedToken));
  expect(after.filter((token) => !before.includes(token))).toHaveLength(1);
  expect(output).toHaveBeenCalledWith(
    "[provider-runtime] subscription_keep_alive_failed",
    expect.objectContaining({ reason: "Unexpected answer" }),
  );
});

it.each<[string, (runtime: ReturnType<typeof createRuntime>) => void]>([
  [
    "its preparation fails",
    () => {
      throw new Error("Preparation failed");
    },
  ],
  ["the runtime stops", ({ credentials }) => credentials.shutdown()],
])("leaves no session home when %s", async (_reason, interrupt) => {
  const owner = await connectClaude();
  const runtime = createRuntime();

  await expect(
    runRuntimeEffect(
      runtime.credentials.acquire({
        ...owner,
        prepare: () => attempt(() => interrupt(runtime)),
      }),
    ),
  ).rejects.toThrow();

  const entries = await readdir(root, { recursive: true });
  expect(entries.filter((entry) => basename(entry) === "home")).toEqual([]);
  expect(await remaining(owner)).toEqual([]);
});

it("reports a session home that it cannot delete", async () => {
  const owner = await connectClaude();
  const directory = dirname(dirname(recoveryPath(owner)));

  await expect(
    runRuntimeEffect(
      createRuntime().credentials.acquire({
        ...owner,
        prepare: () =>
          attempt(async () => {
            await chmod(directory, 0o500);
            throw new Error("Preparation failed");
          }),
      }),
    ),
  ).rejects.toThrow("Preparation failed");
  await chmod(directory, 0o700);

  expect(output).toHaveBeenCalledWith(
    "[provider-runtime] subscription_credential_home_remove_failed",
    { connectionId: owner.connectionId, reason: "file_error" },
  );
});
