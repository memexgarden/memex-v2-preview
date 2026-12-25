import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { RuntimeEncryption } from "../../core/utils/encryption";
import { MUSE_AUTH_FILE } from "../../provider-execution/types";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import type { CreateConnectionParams } from "../../provider-state/types";
import { SubscriptionCredentialFiles } from "../../provider-state/utils/subscription-credential-files";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import { SubscriptionCredentialLogic } from "./subscription-credential-logic";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";

const encryption = new RuntimeEncryption("incomplete-file-test");
const expiresAt = Date.now() + 10 * 60 * 60_000;
const claudeFile = (refreshToken: string) =>
  JSON.stringify({
    claudeAiOauth: { accessToken: "access", refreshToken, expiresAt },
  });
const bundle = (path: string, content: string) =>
  JSON.stringify({
    version: 1,
    files: [{ path, content: Buffer.from(content).toString("base64") }],
  });
let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;
let root: string;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());

/** A lease on a stored credential, and the credential that the database has. */
async function acquire(
  provider: CreateConnectionParams["provider"],
  credential: string,
) {
  const storage = new AiRuntimeStorage({ db: database.db, encryption });
  const userId = await database.createUser();
  const { id: connectionId } = await runRuntimeEffect(
    storage.createConnection({
      userId,
      provider,
      authMode: "subscription",
      displayName: provider,
      credential,
      capabilities: {} as CreateConnectionParams["capabilities"],
    }),
  );
  const lease = await runRuntimeEffect(
    new SubscriptionCredentialLogic({
      storage,
      files: new SubscriptionCredentialFiles(root, encryption),
      refresher: { refresh: vi.fn() },
    }).acquire({ userId, connectionId }),
  );
  return {
    lease,
    stored: async () => {
      const [row] = await database.query<{ ciphertext: string; iv: string }>(
        "select credential_ciphertext as ciphertext, credential_iv as iv from public.ai_runtime_connections where id = $1 and user_id = $2",
        [connectionId, userId],
      );
      return encryption.decryptText(row);
    },
  };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "memex-credential-test-"));
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

describe("a credential file that is not complete", () => {
  it.each([
    ["claude", ".credentials.json", claudeFile("second"), 0],
    ["claude", ".credentials.json", claudeFile("second"), 40],
    [
      "codex",
      "auth.json",
      JSON.stringify({
        tokens: { access_token: "access", refresh_token: "second" },
      }),
      40,
    ],
    ["muse", MUSE_AUTH_FILE, JSON.stringify({ token: "second" }), 10],
  ] as const)(
    "keeps the lease while a tool writes the %s file (case %#)",
    async (provider, fileName, complete, writtenLength) => {
      const first = bundle(fileName, complete.replace("second", "first"));
      const { lease, stored } = await acquire(provider, first);
      const path = join(lease.path, fileName);

      await writeFile(path, complete.slice(0, writtenLength));
      // The watcher or the poll has read the part of the file.
      await vi.waitFor(
        () =>
          expect(
            lease.signal.aborted ||
              vi
                .mocked(console.warn)
                .mock.calls.some(([event]) =>
                  String(event).includes("credential_capture_rejected"),
                ),
          ).toBe(true),
        { timeout: 3_000 },
      );
      expect(lease.signal.aborted).toBe(false);
      expect(await stored()).toBe(first);

      await writeFile(path, complete);
      await vi.waitFor(
        async () => expect(await stored()).toBe(bundle(fileName, complete)),
        { timeout: 3_000 },
      );
      await runRuntimeEffect(lease.close);
    },
  );

  it("reports a file that stays incomplete", async () => {
    const first = bundle(".credentials.json", claudeFile("first"));
    const { lease, stored } = await acquire("claude", first);
    const path = join(lease.path, ".credentials.json");
    const message = "Claude subscription credentials file is not complete JSON";
    await writeFile(path, claudeFile(""));
    await runRuntimeEffect(lease.flush);
    await writeFile(path, "access-secret");

    await expect(runRuntimeEffect(lease.flush)).rejects.toThrow(message);
    await expect(runRuntimeEffect(lease.confirmValidation)).rejects.toThrow(
      message,
    );
    await expect(
      runRuntimeEffect(lease.requireReauthentication),
    ).rejects.toThrow(message);
    await expect(runRuntimeEffect(lease.close)).rejects.toThrow(message);

    expect(lease.signal.aborted).toBe(false);
    expect(await stored()).toBe(first);
    expect(existsSync(lease.path)).toBe(false);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(
      "access-secret",
    );
  });
});
