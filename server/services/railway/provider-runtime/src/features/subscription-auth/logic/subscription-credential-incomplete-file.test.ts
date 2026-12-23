import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RuntimeEncryption } from "../../core/utils/encryption";
import { MUSE_AUTH_FILE } from "../../provider-execution/types";
import type { AiRuntimeStorageInterface } from "../../provider-state/types";
import { SubscriptionCredentialFiles } from "../../provider-state/utils/subscription-credential-files";
import {
  claudeCredential,
  claudeFile,
  ConnectionRow,
  HOUR,
  OWNER,
} from "../utils/test-connection-row";
import { SubscriptionCredentialLogic } from "./subscription-credential-logic";

const expiresAt = Date.now() + 10 * HOUR;
let root: string;

const acquire = (row: ConnectionRow) =>
  new SubscriptionCredentialLogic({
    storage: row as unknown as AiRuntimeStorageInterface,
    files: new SubscriptionCredentialFiles(root, new RuntimeEncryption("test")),
    refresher: { refresh: vi.fn() },
  }).acquire(OWNER);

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
    ["claude", ".credentials.json", claudeFile("second", expiresAt), 0],
    ["claude", ".credentials.json", claudeFile("second", expiresAt), 40],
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
      const bundle = (content: string) =>
        JSON.stringify({
          version: 1,
          files: [
            {
              path: fileName,
              content: Buffer.from(content).toString("base64"),
            },
          ],
        });
      const row = new ConnectionRow({
        credential: bundle(complete.replace("second", "first")),
        connection: { provider },
      });
      const lease = await acquire(row);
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
      expect(row.writes).toEqual([]);

      await writeFile(path, complete);
      await vi.waitFor(() => expect(row.writes).toHaveLength(1), {
        timeout: 3_000,
      });
      expect(row.stored.credential).toBe(bundle(complete));
      await lease.close();
    },
  );

  it("reports a file that stays incomplete", async () => {
    const row = new ConnectionRow({
      credential: claudeCredential("first", expiresAt),
    });
    const lease = await acquire(row);
    const path = join(lease.path, ".credentials.json");
    const message = "Claude subscription credentials file is not complete JSON";
    await writeFile(path, claudeFile("", expiresAt));
    await lease.flush();
    await writeFile(path, "access-secret");

    await expect(lease.flush()).rejects.toThrow(message);
    await expect(lease.confirmValidation()).rejects.toThrow(message);
    await expect(lease.requireReauthentication()).rejects.toThrow(message);
    await expect(lease.close()).rejects.toThrow(message);

    expect(lease.signal.aborted).toBe(false);
    expect(row.attempts).toBe(0);
    expect(existsSync(lease.path)).toBe(false);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(
      "access-secret",
    );
  });
});
