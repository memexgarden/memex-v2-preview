import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MUSE_AUTH_FILE } from "../../provider-execution/types";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import { SubscriptionCredentialFiles } from "../../provider-state/utils/subscription-credential-files";
import {
  connectionRow,
  createRecordedDatabase,
  testEncryption,
} from "../../provider-state/utils/test-recorded-database";
import { SubscriptionCredentialLogic } from "./subscription-credential-logic";

const USER_ID = randomUUID();
const CONNECTION_ID = randomUUID();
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
let root: string;

/** A lease on a stored credential, and the writes that reach the database. */
async function acquire(provider: string, credential: string) {
  const encrypted = testEncryption.encryptText(credential);
  const { db, requests, bodies } = createRecordedDatabase([
    {
      table: "ai_runtime_connections",
      data: connectionRow({
        id: CONNECTION_ID,
        user_id: USER_ID,
        provider,
        credential_ciphertext: encrypted.ciphertext,
        credential_iv: encrypted.iv,
        runtime_metadata: { credentialVersion: 3 },
      }),
    },
    { table: "rpc/update_ai_runtime_subscription_auth", data: 4 },
  ]);
  const lease = await new SubscriptionCredentialLogic({
    storage: new AiRuntimeStorage({ db, encryption: testEncryption }),
    files: new SubscriptionCredentialFiles(root, testEncryption),
    refresher: { refresh: vi.fn() },
  }).acquire({ userId: USER_ID, connectionId: CONNECTION_ID });
  return {
    lease,
    writes: () =>
      bodies.filter((_body, index) => requests[index].startsWith("POST rpc/")),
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
      const { lease, writes } = await acquire(
        provider,
        bundle(fileName, complete.replace("second", "first")),
      );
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
      expect(writes()).toEqual([]);

      await writeFile(path, complete);
      await vi.waitFor(() => expect(writes()).toHaveLength(1), {
        timeout: 3_000,
      });
      expect(writes()).toMatchObject([
        {
          p_action: "commit",
          p_expected_version: 3,
          p_ciphertext: `encrypted:${bundle(fileName, complete)}`,
        },
      ]);
      await lease.close();
    },
  );

  it("reports a file that stays incomplete", async () => {
    const { lease, writes } = await acquire(
      "claude",
      bundle(".credentials.json", claudeFile("first")),
    );
    const path = join(lease.path, ".credentials.json");
    const message = "Claude subscription credentials file is not complete JSON";
    await writeFile(path, claudeFile(""));
    await lease.flush();
    await writeFile(path, "access-secret");

    await expect(lease.flush()).rejects.toThrow(message);
    await expect(lease.confirmValidation()).rejects.toThrow(message);
    await expect(lease.requireReauthentication()).rejects.toThrow(message);
    await expect(lease.close()).rejects.toThrow(message);

    expect(lease.signal.aborted).toBe(false);
    expect(writes()).toEqual([]);
    expect(existsSync(lease.path)).toBe(false);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(
      "access-secret",
    );
  });
});
