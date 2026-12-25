import { execFile } from "node:child_process";
import {
  access,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { readOperations } from "./diagnostics-runtime";

const selfHosting = fileURLToPath(
  new URL("../../../../../client/touchpoints/self-hosting", import.meta.url),
);
const runner = path.join(selfHosting, "ops/runner.mjs");
const execute = promisify(execFile);
const TEST_TIMEOUT_MS = 30_000;
const copyName = (backupId: string) => `${backupId}.tar.gz.enc`;
const oldBackupId = (day: number) => `2026-01-0${day}_00-00-00-000Z`;

/** An installation that saves its backups in a folder and keeps two of them. */
async function createInstallation() {
  const root = await mkdtemp(path.join(tmpdir(), "memex-backup-runner-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const state = path.join(root, "state");
  const backups = path.join(state, "backups");
  const operations = path.join(state, "operations");
  const copies = path.join(root, "copies");
  const programs = path.join(root, "programs");
  await Promise.all(
    [backups, operations, copies, programs].map((folder) =>
      mkdir(folder, { recursive: true }),
    ),
  );
  // The database program is outside this test. The first dump that finds the
  // file `hold` renames it, and waits until the test removes it.
  await writeFile(
    path.join(programs, "pg_dump"),
    `#!/bin/sh
while [ "$1" != "--file" ]; do shift; done
cd "$(dirname "$0")"
if mv hold holding 2>/dev/null; then
  while [ -e holding ]; do sleep 0.05; done
fi
echo dump > "$2"
`,
    { mode: 0o755 },
  );
  await writeFile(
    path.join(state, "backup-settings.json"),
    JSON.stringify({ mode: "folder", folder: copies }),
  );
  await writeFile(path.join(state, "backup-recovery-key"), "recovery\n");

  const list = async (folder: string) => (await readdir(folder)).toSorted();
  return {
    root,
    state,
    backups,
    operations,
    copies,
    list,
    addBackup: async (backupId: string) => {
      await writeFile(path.join(copies, copyName(backupId)), "archive");
      await mkdir(path.join(backups, backupId));
      await writeFile(
        path.join(backups, backupId, "metadata.json"),
        JSON.stringify({ backupId, location: `folder:${copies}` }),
      );
    },
    run: (command: string) =>
      execute(process.execPath, [runner, command], {
        env: {
          PATH: `${programs}:${process.env.PATH}`,
          MEMEX_MANAGED_DEPLOYMENT: "true",
          MEMEX_BACKUP_RETENTION_COUNT: "2",
          MEMEX_OPERATION_HISTORY_RETENTION_COUNT: "20",
          MEMEX_INSTALL_DIR: root,
          MEMEX_HOME: root,
          MEMEX_STATE_ROOT: state,
        },
        timeout: 15_000,
      }),
    /** Holds the next database dump. */
    holdDump: async () => {
      await writeFile(path.join(programs, "hold"), "");
      return {
        started: () =>
          vi.waitFor(() => access(path.join(programs, "holding")), 10_000),
        release: () => rm(path.join(programs, "holding")),
      };
    },
    readCleanupFailure: async () =>
      (await Effect.runPromise(readOperations(state))).backupCleanupFailure,
    readLastBackup: async (): Promise<{ backupId: string; reason: string }> =>
      JSON.parse(await readFile(path.join(state, "last-backup.json"), "utf8")),
  };
}

it(
  "keeps the newest backups of each kind",
  async () => {
    const app = await createInstallation();
    const request = (name: string, reason: string) =>
      writeFile(
        path.join(app.operations, `backup-request-${name}.json`),
        JSON.stringify({ reason }),
      );
    const made: { backupId: string; reason: string }[] = [];

    for (const [reason, command] of [
      ["cli", "backup"],
      ["scheduled", "process-backup-requests"],
      ["before-migration", "backup-before-migrate"],
      ["manual", "process-backup-requests"],
    ]) {
      if (command === "process-backup-requests") await request(reason, reason);
      await app.run(command);
      made.push(await app.readLastBackup());
      const kept = made.slice(-2).map(({ backupId }) => backupId);
      expect(await app.list(app.backups)).toEqual(kept);
      expect(await app.list(app.copies)).toEqual(kept.map(copyName));
    }

    expect(made.map(({ reason }) => reason)).toEqual([
      "cli",
      "scheduled",
      "before-migration",
      "manual",
    ]);
  },
  TEST_TIMEOUT_MS,
);

it(
  "keeps the backup that a running update can go back to",
  async () => {
    const app = await createInstallation();
    for (const day of [1, 2, 3]) await app.addBackup(oldBackupId(day));
    await writeFile(
      path.join(app.state, "last-update.json"),
      JSON.stringify({ state: "running", backupId: oldBackupId(1) }),
    );

    await app.run("backup");

    const { backupId } = await app.readLastBackup();
    expect(await app.list(app.backups)).toEqual([
      oldBackupId(1),
      oldBackupId(3),
      backupId,
    ]);
  },
  TEST_TIMEOUT_MS,
);

it(
  "keeps the new backup when the clock was ahead before",
  async () => {
    const app = await createInstallation();
    const ahead = ["2999-01-01_00-00-00-000Z", "2999-01-02_00-00-00-000Z"];
    for (const backupId of ahead) await app.addBackup(backupId);

    await app.run("backup");

    const { backupId } = await app.readLastBackup();
    expect(await app.list(app.copies)).toEqual(
      [backupId, ...ahead].map(copyName),
    );
  },
  TEST_TIMEOUT_MS,
);

it(
  "leaves files and folders that are not backups",
  async () => {
    const app = await createInstallation();
    for (const day of [1, 2]) await app.addBackup(oldBackupId(day));
    await writeFile(path.join(app.copies, "0-notes.txt"), "notes");
    await writeFile(path.join(app.copies, "0-notes.tar.gz.enc"), "archive");
    await mkdir(path.join(app.backups, "0-photos"));

    await app.run("backup");

    const { backupId } = await app.readLastBackup();
    expect(await app.list(app.copies)).toEqual([
      "0-notes.tar.gz.enc",
      "0-notes.txt",
      copyName(oldBackupId(2)),
      copyName(backupId),
    ]);
    expect(await app.list(app.backups)).toEqual([
      "0-photos",
      oldBackupId(2),
      backupId,
    ]);
  },
  TEST_TIMEOUT_MS,
);

it(
  "removes an unfinished backup and says why it failed",
  async () => {
    const app = await createInstallation();
    await rm(app.copies, { recursive: true });

    await expect(app.run("backup")).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringMatching(
        /^Error: This folder does not exist on the server\.$/m,
      ),
    });

    expect(await app.list(app.backups)).toEqual([]);
    expect(await app.list(app.state)).not.toContain("last-backup.json");
  },
  TEST_TIMEOUT_MS,
);

it(
  "completes a backup when an old backup cannot be removed, and reports it",
  async () => {
    const app = await createInstallation();
    for (const day of [1, 2, 3]) await app.addBackup(oldBackupId(day));
    // The runner can remove a file here, but not a folder.
    const blockedCopy = path.join(app.copies, copyName(oldBackupId(1)));
    await rm(blockedCopy);
    await mkdir(blockedCopy);

    const { stdout } = await app.run("backup-before-migrate");

    const first = await app.readLastBackup();
    expect(first.reason).toBe("before-migration");
    expect(stdout).toContain("Could not remove old backups");
    // The other old backup is removed, and the next cleanup finds this one again.
    expect(await app.list(app.backups)).toEqual([
      oldBackupId(1),
      oldBackupId(3),
      first.backupId,
    ]);
    expect(await app.readCleanupFailure()).toMatchObject({
      failedAt: expect.any(String),
      error: expect.stringContaining(oldBackupId(1)),
    });

    // Later failures fill the history, which drops its oldest entries.
    for (let number = 0; number < 25; number += 1) {
      await writeFile(
        path.join(app.operations, `backup-request-${number}.json`),
        "not a request",
      );
    }
    await app.run("process-backup-requests");
    expect((await app.list(app.operations)).length).toBe(20);
    expect(await app.readCleanupFailure()).not.toBeNull();

    await rm(blockedCopy, { recursive: true });
    await app.run("backup");

    const second = await app.readLastBackup();
    expect(await app.list(app.backups)).toEqual([
      first.backupId,
      second.backupId,
    ]);
    expect(await app.readCleanupFailure()).toBeNull();
  },
  TEST_TIMEOUT_MS,
);

it(
  "finishes a command line backup while the server wants to make one",
  async () => {
    const app = await createInstallation();
    const request = path.join(app.operations, "backup-request-1.json");
    await writeFile(request, JSON.stringify({ reason: "scheduled" }));
    const dump = await app.holdDump();
    const backup = app.run("backup");
    await dump.started();
    const [unfinished] = await app.list(app.backups);

    await app.run("process-backup-requests");
    const during = await app.list(app.backups);
    await dump.release();
    await backup;

    expect(during).toEqual([unfinished]);
    expect(await app.readLastBackup()).toMatchObject({
      backupId: unfinished,
      reason: "cli",
    });
    // The request stays, and the next run of the server makes its backup.
    await app.run("process-backup-requests");
    const last = await app.readLastBackup();
    expect(last.reason).toBe("scheduled");
    expect(await app.list(app.backups)).toEqual([unfinished, last.backupId]);
  },
  TEST_TIMEOUT_MS,
);

it(
  "lets a command line backup wait for a backup of the server",
  async () => {
    const app = await createInstallation();
    await writeFile(
      path.join(app.operations, "backup-request-1.json"),
      JSON.stringify({ reason: "scheduled" }),
    );
    const dump = await app.holdDump();
    const scheduled = app.run("process-backup-requests");
    await dump.started();
    const [unfinished] = await app.list(app.backups);

    const backup = app.run("backup");
    let output = "";
    backup.child.stdout?.on("data", (chunk) => (output += chunk));
    await vi.waitFor(() => expect(output).not.toBe(""), 10_000);
    const during = await app.list(app.backups);
    await dump.release();
    await Promise.all([scheduled, backup]);

    expect(output).toContain("Waiting for another operation to end");
    expect(during).toEqual([unfinished]);
    const last = await app.readLastBackup();
    expect(last.reason).toBe("cli");
    expect(await app.list(app.backups)).toEqual([unfinished, last.backupId]);
    expect(await app.list(app.state)).not.toContain("operations.lock");
  },
  TEST_TIMEOUT_MS,
);

it(
  "starts a waiting backup after the operation before it was killed",
  async () => {
    const app = await createInstallation();
    const lock = path.join(app.state, "operations.lock");
    await writeFile(lock, "{}");
    // A lock expires 30 seconds after its last update.
    const updatedAt = new Date(Date.now() - 27_000);
    await utimes(lock, updatedAt, updatedAt);

    const { stdout } = await app.run("backup");

    expect(stdout).toContain("Waiting for another operation to end");
    expect((await app.readLastBackup()).reason).toBe("cli");
  },
  TEST_TIMEOUT_MS,
);

it(
  "puts the last backup and the last update in the support bundle without the secrets of an address",
  async () => {
    const app = await createInstallation();
    await app.run("backup");
    await writeFile(
      path.join(app.state, "last-update.json"),
      JSON.stringify({
        state: "failed",
        error:
          "Failed to download https://releases.example/memex.tar.gz?X-Amz-Credential=person&X-Amz-Signature=signed: HTTP 403",
      }),
    );
    const bundle = path.join(app.root, "support.tar.gz");

    await execute(
      "sh",
      [path.join(selfHosting, "bin/memex"), "diagnostics", bundle],
      {
        env: {
          PATH: process.env.PATH,
          MEMEX_NODE_BIN: process.execPath,
          MEMEX_INSTALL_DIR: app.root,
          MEMEX_HOME: app.root,
          MEMEX_ENV_FILE: path.join(app.root, "memex.env"),
        },
      },
    );

    await execute("tar", ["-xzf", bundle, "-C", app.root]);
    const readRecord = async (name: string) =>
      JSON.parse(await readFile(path.join(app.root, name), "utf8"));
    expect(await readRecord("last-backup.json")).toEqual(
      await app.readLastBackup(),
    );
    expect(await readRecord("last-update.json")).toEqual({
      state: "failed",
      error:
        "Failed to download https://releases.example/memex.tar.gz?[REDACTED] HTTP 403",
    });
  },
  TEST_TIMEOUT_MS,
);
