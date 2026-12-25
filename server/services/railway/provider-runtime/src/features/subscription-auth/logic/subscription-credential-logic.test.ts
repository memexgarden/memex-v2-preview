import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiRuntimeConnection } from "../../core/types";
import { attempt } from "../../core/utils/attempt";
import { RuntimeEncryption } from "../../core/utils/encryption";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import type {
  AiRuntimeStorageInterface,
  AiRuntimeConnectionCredential,
  UpdateSubscriptionAuthWorkParams,
} from "../../provider-state/types";
import { SubscriptionCredentialFiles } from "../../provider-state/utils/subscription-credential-files";
import { SubscriptionCredentialLogic } from "./subscription-credential-logic";

const USER_ID = randomUUID();
const CONNECTION_ID = randomUUID();
const OWNER = { userId: USER_ID, connectionId: CONNECTION_ID };
const HOUR = 60 * 60_000;

function runRefresh(
  logic: SubscriptionCredentialLogic,
  params: Parameters<SubscriptionCredentialLogic["refreshIfNeeded"]>[0],
) {
  return runRuntimeEffect(logic.refreshIfNeeded(params));
}

function claudeCredential(refreshToken: string, expiresAt: number): string {
  return JSON.stringify({
    version: 1,
    files: [
      {
        path: ".credentials.json",
        content: Buffer.from(claudeFile(refreshToken, expiresAt)).toString(
          "base64",
        ),
      },
    ],
  });
}

function claudeFile(refreshToken: string, expiresAt: number): string {
  return JSON.stringify({
    claudeAiOauth: { accessToken: "access", refreshToken, expiresAt },
  });
}

/** One connection row with the version check of the database function. */
class ConnectionRow {
  stored: AiRuntimeConnectionCredential;
  readonly writes: UpdateSubscriptionAuthWorkParams[] = [];
  /** All write calls, also those that the version check refused. */
  attempts = 0;
  /** Another runtime holds the claim for this many claim attempts. */
  heldClaims = 0;
  released: string[] = [];
  claimTokens: string[] = [];
  /** Runs before a write, as a concurrent change of the same row. */
  beforeWrite?: () => void;

  constructor(params: {
    credential: string;
    connection?: Partial<AiRuntimeConnection>;
    credentialPersistedAt?: string;
    credentialWorkId?: string;
  }) {
    this.stored = {
      connection: {
        id: CONNECTION_ID,
        userId: USER_ID,
        provider: "claude",
        authMode: "subscription",
        status: "connected",
        ...params.connection,
      } as AiRuntimeConnection,
      credential: params.credential,
      credentialIv: "iv",
      credentialVersion: 1,
      credentialPersistedAt: params.credentialPersistedAt,
      credentialWorkId: params.credentialWorkId,
    };
  }

  replace(credential: string): void {
    this.stored = {
      ...this.stored,
      credential,
      credentialVersion: this.stored.credentialVersion + 1,
    };
  }

  getConnectionCredential = () => Effect.sync(() => this.stored);

  claimSubscriptionRefresh = (params: { claimToken: string }) =>
    Effect.sync(() => {
      this.claimTokens.push(params.claimToken);
      const claimed = this.heldClaims === 0;
      if (!claimed) this.heldClaims -= 1;
      return {
        claimed,
        credentialVersion: this.stored.credentialVersion,
        claimExpiresAt: "",
      };
    });

  releaseSubscriptionRefresh = (params: { claimToken: string }) =>
    Effect.sync(() => {
      this.released.push(params.claimToken);
    });

  updateSubscriptionAuthWork = (params: UpdateSubscriptionAuthWorkParams) =>
    attempt(() => {
      this.attempts += 1;
      this.beforeWrite?.();
      this.beforeWrite = undefined;
      if (params.expectedVersion !== this.stored.credentialVersion) return -1;
      this.writes.push(params);
      if (params.action === "commit") {
        this.replace(params.credential!);
        this.stored = { ...this.stored, credentialWorkId: undefined };
      }
      return this.stored.credentialVersion;
    });
}

let root: string;
let files: SubscriptionCredentialFiles;

function createLogic(
  row: ConnectionRow,
  refresh: (params: { credential: string }) => Promise<string> = async () =>
    claudeCredential("rotated", Date.now() + 10 * HOUR),
) {
  const refresher = {
    refresh: vi.fn((params: Parameters<typeof refresh>[0]) =>
      Effect.tryPromise({
        try: () => refresh(params),
        catch: (error) => error,
      }),
    ),
  };
  const logic = new SubscriptionCredentialLogic({
    storage: row as unknown as AiRuntimeStorageInterface,
    files,
    refresher,
  });
  return { logic, refresher };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "memex-credential-test-"));
  files = new SubscriptionCredentialFiles(root, new RuntimeEncryption("test"));
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

describe("refreshIfNeeded", () => {
  it("keeps a credential that expires later than the lead time", async () => {
    const row = new ConnectionRow({
      credential: claudeCredential("first", Date.now() + HOUR),
    });
    const { logic, refresher } = createLogic(row);

    const result = await runRefresh(logic, OWNER);

    expect(result).toEqual({ credential: row.stored, refreshed: false });
    expect(refresher.refresh).not.toHaveBeenCalled();
    expect(row.claimTokens).toEqual([]);
  });

  it("refreshes an expiring credential once for concurrent callers", async () => {
    const row = new ConnectionRow({
      credential: claudeCredential("first", Date.now() + 1_000),
    });
    let finish!: (credential: string) => void;
    const { logic, refresher } = createLogic(
      row,
      () => new Promise((resolve) => (finish = resolve)),
    );

    const first = runRefresh(logic, OWNER);
    const second = runRefresh(logic, OWNER);
    await vi.waitFor(() => expect(refresher.refresh).toHaveBeenCalled());
    expect(logic.hasActiveRefreshes()).toBe(true);
    const rotated = claudeCredential("rotated", Date.now() + 10 * HOUR);
    finish(rotated);

    const results = await Promise.all([first, second]);
    expect(results.map((result) => result.refreshed)).toEqual([true, true]);
    expect(results[0].credential).toMatchObject({
      credential: rotated,
      credentialVersion: 2,
    });
    expect(refresher.refresh).toHaveBeenCalledTimes(1);
    expect(row.writes).toEqual([
      expect.objectContaining({
        action: "commit",
        expectedVersion: 1,
        credential: rotated,
        leaseToken: row.claimTokens[0],
      }),
    ]);
    expect(row.released).toEqual(row.claimTokens);
    expect(logic.hasActiveRefreshes()).toBe(false);
  });

  it.each([
    ["codex", false],
    ["claude", true],
  ] as const)(
    "treats a %s credential without an expiry by its provider",
    async (provider, refreshes) => {
      const row = new ConnectionRow({
        credential: JSON.stringify({ version: 1, files: [] }),
        connection: { provider },
      });
      const { logic, refresher } = createLogic(row);

      await runRefresh(logic, OWNER);

      expect(refresher.refresh).toHaveBeenCalledTimes(refreshes ? 1 : 0);
    },
  );

  it("refreshes for keep-alive when the last commit is too old", async () => {
    const credential = claudeCredential("first", Date.now() + 5 * HOUR);
    const refreshed = async (credentialPersistedAt: string | undefined) => {
      const row = new ConnectionRow({ credential, credentialPersistedAt });
      const { logic } = createLogic(row);
      return (
        await runRefresh(logic, {
          ...OWNER,
          keepAliveAfterMs: HOUR,
        })
      ).refreshed;
    };

    expect(await refreshed(undefined)).toBe(true);
    expect(await refreshed(new Date(Date.now() - 2 * HOUR).toISOString())).toBe(
      true,
    );
    expect(await refreshed(new Date().toISOString())).toBe(false);
  });

  it("adopts the refresh of another runtime that held the claim", async () => {
    const row = new ConnectionRow({
      credential: claudeCredential("first", Date.now() + 1_000),
    });
    row.heldClaims = 1;
    const { logic, refresher } = createLogic(row);

    const pending = runRefresh(logic, OWNER);
    await vi.waitFor(() => expect(row.claimTokens).toHaveLength(1));
    row.replace(claudeCredential("other", Date.now() + 10 * HOUR));

    expect(await pending).toEqual({
      credential: row.stored,
      refreshed: false,
    });
    expect(refresher.refresh).not.toHaveBeenCalled();
    expect(row.released).toEqual([]);
  });

  it("marks the connection for a new sign-in when the provider rejects it", async () => {
    const row = new ConnectionRow({
      credential: claudeCredential("first", Date.now() + 1_000),
    });
    const { logic } = createLogic(row, async () => {
      throw new Error("invalid_grant");
    });

    await expect(runRefresh(logic, OWNER)).rejects.toThrow(
      "The provider connection requires authentication: invalid_grant.",
    );

    expect(row.writes).toEqual([
      expect.objectContaining({ action: "invalidate", expectedVersion: 1 }),
    ]);
    expect(row.released).toEqual(row.claimTokens);
  });

  it("does not mark the connection for a transport failure", async () => {
    const row = new ConnectionRow({
      credential: claudeCredential("first", Date.now() + 1_000),
    });
    const { logic } = createLogic(row, async () => {
      throw new Error("socket closed");
    });

    await expect(runRefresh(logic, OWNER)).rejects.toThrow("socket closed");
    expect(row.writes).toEqual([]);
    expect(row.released).toEqual(row.claimTokens);
  });

  it("commits again when a change kept the refresh token that it used", async () => {
    const row = new ConnectionRow({
      credential: claudeCredential("first", Date.now() + 1_000),
    });
    const { logic } = createLogic(row);
    row.beforeWrite = () => row.replace(claudeCredential("first", 5));

    const result = await runRefresh(logic, OWNER);

    expect(result.credential.credentialVersion).toBe(3);
    expect(row.writes).toHaveLength(1);
    expect(row.writes[0].expectedVersion).toBe(2);
  });

  it("uses the stored credential when a change replaced the refresh token", async () => {
    const row = new ConnectionRow({
      credential: claudeCredential("first", Date.now() + 1_000),
    });
    const { logic } = createLogic(row);
    row.beforeWrite = () => row.replace(claudeCredential("newer", 5));

    const result = await runRefresh(logic, OWNER);

    expect(result.credential).toBe(row.stored);
    expect(row.writes).toEqual([]);
  });

  it("rejects the credential of another account", async () => {
    const row = new ConnectionRow({
      credential: claudeCredential("first", 5),
      connection: { userId: "someone-else" },
    });

    await expect(runRefresh(createLogic(row).logic, OWNER)).rejects.toThrow(
      "Subscription credential account mismatch",
    );
  });

  it("sends no refresh when the runtime stops before the request", async () => {
    const row = new ConnectionRow({
      credential: claudeCredential("first", Date.now() + 1_000),
    });
    const { logic, refresher } = createLogic(row);
    const { claimSubscriptionRefresh } = row;
    row.claimSubscriptionRefresh = (params) =>
      claimSubscriptionRefresh(params).pipe(
        Effect.tap(() => Effect.sync(() => logic.shutdown())),
      );

    await expect(runRefresh(logic, OWNER)).rejects.toThrow(
      "Provider runtime is shutting down",
    );

    expect(refresher.refresh).not.toHaveBeenCalled();
    expect(row.released).toEqual(row.claimTokens);
  });

  it("lets one caller leave, and starts no other refresh at shutdown", async () => {
    const row = new ConnectionRow({
      credential: claudeCredential("first", Date.now() + 1_000),
    });
    const renewed = Promise.withResolvers<string>();
    const { logic, refresher } = createLogic(row, () => renewed.promise);
    const caller = new AbortController();
    const first = runRefresh(logic, {
      ...OWNER,
      signal: caller.signal,
    });
    const second = runRefresh(logic, OWNER);
    await vi.waitFor(() => expect(refresher.refresh).toHaveBeenCalled());

    caller.abort(new Error("caller left"));
    await expect(first).rejects.toThrow("caller left");
    expect(logic.hasActiveRefreshes()).toBe(true);
    logic.shutdown();
    renewed.resolve(claudeCredential("rotated", Date.now() + 10 * HOUR));
    expect((await second).refreshed).toBe(true);
    await expect(runRefresh(logic, OWNER)).rejects.toThrow(
      "Provider runtime is shutting down",
    );
  });
});

describe("acquire", () => {
  const expiresAt = Date.now() + 10 * HOUR;
  const freshRow = (
    overrides: Partial<ConstructorParameters<typeof ConnectionRow>[0]> = {},
  ) =>
    new ConnectionRow({
      credential: claudeCredential("first", expiresAt),
      ...overrides,
    });

  it("prepares a native home and removes it when the lease closes", async () => {
    const row = freshRow();
    const prepare = vi.fn(async (path: string) => {
      expect(existsSync(join(path, ".credentials.json"))).toBe(false);
    });

    const lease = await createLogic(row).logic.acquire({ ...OWNER, prepare });

    expect(prepare).toHaveBeenCalledWith(lease.path);
    expect(await readFile(join(lease.path, ".credentials.json"), "utf8")).toBe(
      claudeFile("first", expiresAt),
    );
    expect(await files.read(lease.path)).toBe(row.stored.credential);
    expect(lease.credential).toBe(row.stored.credential);

    await lease.close();
    await lease.close();
    expect(existsSync(lease.path)).toBe(false);
    expect(row.writes).toEqual([]);
  });

  it("refreshes an expiring credential before it prepares the home", async () => {
    const row = freshRow({
      credential: claudeCredential("first", Date.now() + 1_000),
    });
    const { logic } = createLogic(row);

    const lease = await logic.acquire(OWNER);
    expect(lease.credential).toBe(row.stored.credential);
    expect(row.stored.credentialVersion).toBe(2);
    await lease.close();

    const validating = createLogic(
      freshRow({ credential: claudeCredential("first", 5) }),
    );
    await (
      await validating.logic.acquire({ ...OWNER, forValidation: true })
    ).close();
    expect(validating.refresher.refresh).not.toHaveBeenCalled();
  });

  it("commits a rotation that the provider command wrote", async () => {
    const row = freshRow();
    const lease = await createLogic(row).logic.acquire(OWNER);

    await writeFile(
      join(lease.path, ".credentials.json"),
      claudeFile("second", expiresAt),
    );
    await lease.flush();

    expect(row.writes).toEqual([
      expect.objectContaining({
        action: "commit",
        expectedVersion: 1,
        credential: claudeCredential("second", expiresAt),
      }),
    ]);
    expect(await files.read(lease.path)).toBe(
      claudeCredential("second", expiresAt),
    );
    await lease.close();
  });

  it("stores a rotation without a flush", async () => {
    const row = freshRow();
    const lease = await createLogic(row).logic.acquire(OWNER);

    await writeFile(
      join(lease.path, ".credentials.json"),
      claudeFile("second", expiresAt),
    );

    await vi.waitFor(() => expect(row.writes).toHaveLength(1), {
      timeout: 3_000,
    });
    await lease.close();
  });

  it("does not write after another run replaced the credential", async () => {
    const row = freshRow();
    const lease = await createLogic(row).logic.acquire(OWNER);
    row.replace(claudeCredential("other-run", expiresAt));
    await writeFile(
      join(lease.path, ".credentials.json"),
      claudeFile("second", expiresAt),
    );

    await lease.flush();
    await lease.confirmValidation();
    await lease.requireReauthentication();
    await lease.close();

    expect(row.writes).toEqual([]);
    expect(row.attempts).toBe(1);
    expect(lease.signal.aborted).toBe(false);
  });

  it("fails the validation, but not the lease, for an invalid file", async () => {
    const row = freshRow();
    const lease = await createLogic(row).logic.acquire({
      ...OWNER,
      forValidation: true,
    });
    const path = join(lease.path, ".credentials.json");
    await writeFile(path, claudeFile("", expiresAt));

    await expect(lease.confirmValidation()).rejects.toThrow(
      "Claude subscription credentials are invalid",
    );
    expect(lease.signal.aborted).toBe(false);

    await writeFile(path, claudeFile("first", expiresAt));
    await lease.confirmValidation();
    expect(row.writes).toEqual([
      expect.objectContaining({ action: "validate", expectedVersion: 1 }),
    ]);
    await lease.close();
  });

  it("marks the connection for a new sign-in on request", async () => {
    const row = freshRow();
    const lease = await createLogic(row).logic.acquire(OWNER);

    await lease.requireReauthentication();

    expect(row.writes).toEqual([
      expect.objectContaining({ action: "invalidate", expectedVersion: 1 }),
    ]);
    await lease.close();
  });

  it("aborts the lease when a write fails", async () => {
    const row = freshRow();
    const lease = await createLogic(row).logic.acquire(OWNER);
    row.beforeWrite = () => {
      throw new Error("database offline");
    };
    await writeFile(
      join(lease.path, ".credentials.json"),
      claudeFile("second", expiresAt),
    );

    await expect(lease.flush()).rejects.toThrow("database offline");
    expect(lease.signal.aborted).toBe(true);
    await expect(lease.close()).rejects.toThrow("database offline");
    expect(existsSync(lease.path)).toBe(false);
  });

  it("aborts each open lease at shutdown", async () => {
    const { logic } = createLogic(freshRow());
    const open = await logic.acquire(OWNER);
    const closed = await logic.acquire(OWNER);
    await closed.close();

    logic.shutdown();

    expect(open.signal.aborted).toBe(true);
    expect(closed.signal.aborted).toBe(false);
    await expect(logic.acquire(OWNER)).rejects.toThrow(
      "Provider runtime is shutting down",
    );
    await open.close();
  });

  it("recovers the rotation that an older runtime left", async () => {
    const workId = randomUUID();
    const previous = files.directory(USER_ID, CONNECTION_ID, workId);
    const left = claudeCredential("left-behind", expiresAt);
    await files.prepare(previous);
    await files.persist(previous, left);
    await writeFile(
      join(previous, ".credentials.json"),
      claudeFile("left-behind", expiresAt),
    );
    const row = freshRow({ credentialWorkId: workId });

    const lease = await createLogic(row).logic.acquire(OWNER);

    expect(lease.credential).toBe(left);
    expect(row.writes[0]).toMatchObject({
      action: "commit",
      expectedVersion: 1,
      credential: left,
    });
    await lease.close();
  });

  it.each([
    [{ provider: "grok" }, "does not support managed subscription credentials"],
    [
      { status: "reauthentication_required" },
      "claude connection requires authentication",
    ],
    [{ id: "other" }, "Subscription credential account mismatch"],
  ] as [Partial<AiRuntimeConnection>, string][])(
    "rejects the connection %o",
    async (connection, message) => {
      await expect(
        createLogic(freshRow({ connection })).logic.acquire(OWNER),
      ).rejects.toThrow(message);
    },
  );
});
