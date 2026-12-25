import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  access,
  cp,
  mkdir,
  readFile,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it, onTestFinished, vi } from "vitest";
import {
  createInstallation as createEmptyInstallation,
  RUNNER_TEST_TIMEOUT_MS as TEST_TIMEOUT_MS,
  selfHosting,
  WAITING,
  waitsForTurn,
} from "./test-backup-installation";

/** Stops the process after it saw the lock for the first time. */
const PAUSE_BEFORE_TAKEOVER = `
import { existsSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { setTimeout as wait } from "node:timers/promises";
const { PAUSED_FILE } = process.env;
let isFirst = true;
for (const name of ["stat", "lstat"]) {
  const read = fs[name];
  fs[name] = async (file, ...rest) => {
    const seen = await read(file, ...rest);
    if (isFirst && String(file).endsWith("operations.lock")) {
      isFirst = false;
      writeFileSync(PAUSED_FILE, "");
      while (existsSync(PAUSED_FILE)) await wait(20);
    }
    return seen;
  };
}
syncBuiltinESMExports();
`;

/** Thirty seconds pass in one and a half. */
const FAST_CLOCK = `
const now = performance.now.bind(performance);
performance.now = () => now() * 20;
`;

async function leaveFile(file: string, ageMs: number) {
  await writeFile(file, "{}");
  const updatedAt = new Date(Date.now() - ageMs);
  await utimes(file, updatedAt, updatedAt);
}

async function createInstallation() {
  const app = await createEmptyInstallation();
  const lock = path.join(app.state, "operations.lock");
  const release = path.join(app.root, "release.json");
  await writeFile(release, JSON.stringify({ version: "9.9.9" }));
  const preload = async (name: string, script: string) => {
    const file = path.join(app.root, `${name}.mjs`);
    await writeFile(file, script);
    return { NODE_OPTIONS: `--import ${pathToFileURL(file).href}` };
  };
  return {
    ...app,
    lock,
    release,
    /** A lock whose owner was killed `ageMs` ago. */
    leaveLock: (ageMs: number) => leaveFile(lock, ageMs),
    /** A process that was killed `ageMs` ago while it took over the lock. */
    async leaveClaim(ageMs: number) {
      const { dev, ino, mtimeNs } = await stat(lock, { bigint: true });
      await leaveFile(`${lock}.${dev}-${ino}-${mtimeNs}`, ageMs);
    },
    askForBackup: () =>
      writeFile(
        path.join(app.operations, "backup-request-1.json"),
        JSON.stringify({ reason: "scheduled" }),
      ),
    async startPausedBackup(name: string) {
      const paused = path.join(app.root, `${name}-paused`);
      const backup = app.run("backup", {
        env: {
          ...(await preload("pause", PAUSE_BEFORE_TAKEOVER)),
          PAUSED_FILE: paused,
        },
      });
      return {
        backup,
        reached: () => vi.waitFor(() => access(paused), 10_000),
        goOn: () => rm(paused),
      };
    },
    fastClock: () => preload("clock", FAST_CLOCK),
  };
}

/** Starts an update that has its turn and waits for the Railway API. */
async function startUpdate(
  app: Awaited<ReturnType<typeof createInstallation>>,
) {
  const asked = Promise.withResolvers<() => void>();
  const api = createServer((_request, response) =>
    asked.resolve(() => response.writeHead(503).end()),
  );
  onTestFinished(() => {
    api.close();
    api.closeAllConnections();
  });
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  const { port } = api.address() as AddressInfo;
  const update = app.run("update", {
    args: [app.release],
    env: {
      MEMEX_RAILWAY_API_URL: `http://127.0.0.1:${port}`,
      MEMEX_RAILWAY_PROJECT_TOKEN: randomUUID(),
    },
  });
  const outcome = expect(update).rejects.toMatchObject({
    stderr: expect.stringContaining("Railway API returned 503"),
  });
  const refuse = await asked.promise;
  return {
    end: async () => {
      refuse();
      await outcome;
    },
  };
}

it(
  "gives an expired lock to one of two processes that both saw it",
  async () => {
    const app = await createInstallation();
    await app.leaveLock(60_000);
    const dump = await app.hold("pg_dump");
    const first = await app.startPausedBackup("first");
    const second = await app.startPausedBackup("second");
    await Promise.all([first.reached(), second.reached()]);

    await first.goOn();
    await dump.started();
    const taken = await readFile(app.lock, "utf8");
    const { ino } = await stat(app.lock);
    await second.goOn();
    await waitsForTurn(second.backup);

    expect(JSON.parse(await readFile(app.lock, "utf8")).owner).toBe(
      JSON.parse(taken).owner,
    );
    expect((await stat(app.lock)).ino).toBe(ino);
    expect(await app.list(app.backups)).toHaveLength(1);
    await dump.release();
    await Promise.all([first.backup, second.backup]);
    expect(await app.readOverlaps()).toEqual([]);
    expect(await app.list(app.backups)).toHaveLength(2);
    expect((await app.list(app.state)).join()).not.toContain("operations.lock");
  },
  TEST_TIMEOUT_MS,
);

it(
  "lets processes that start on one expired lock work one after the other",
  async () => {
    const app = await createInstallation();
    await app.leaveLock(60_000);

    await Promise.all(Array.from({ length: 5 }, () => app.run("backup")));

    expect(await app.readDatabaseCalls()).toHaveLength(5);
    expect(await app.readOverlaps()).toEqual([]);
    expect(await app.list(app.backups)).toHaveLength(2);
  },
  TEST_TIMEOUT_MS,
);

it(
  "takes an expired lock after the process that wanted it was killed",
  async () => {
    const app = await createInstallation();
    await app.leaveLock(60_000);
    await app.leaveClaim(60_000);

    await app.run("backup");

    expect((await app.readLastBackup()).reason).toBe("cli");
    expect((await app.list(app.state)).join()).not.toContain("operations.lock");
  },
  TEST_TIMEOUT_MS,
);

it(
  "keeps the backup of an update when the server wants to make one",
  async () => {
    const app = await createInstallation();
    await app.askForBackup();
    const dump = await app.hold("pg_dump");
    const updating = startUpdate(app);
    await dump.started();
    const unfinished = await app.list(app.backups);

    await app.run("process-backup-requests");
    expect(await app.list(app.backups)).toEqual(unfinished);
    await dump.release();
    await (await updating).end();

    expect(await app.readLastBackup()).toMatchObject({
      backupId: unfinished[0],
      reason: "before-update-9.9.9",
    });
    // The request stays, and the next run of the server makes its backup.
    await app.run("process-backup-requests");
    expect((await app.readLastBackup()).reason).toBe("scheduled");
  },
  TEST_TIMEOUT_MS,
);

it(
  "does not wait for the update that waits for the migration",
  async () => {
    const app = await createInstallation();
    const update = await startUpdate(app);

    const { stdout } = await app.run("backup-before-migrate");
    expect(stdout).toContain("Reusing pre-update backup");
    await update.end();

    await writeFile(
      app.release,
      JSON.stringify({ version: "9.9.9", requiresBackup: false }),
    );
    const updateWithoutBackup = await startUpdate(app);
    const migration = await app.run("backup-before-migrate");
    expect(migration.stdout).not.toContain(WAITING);
    expect((await app.readLastBackup()).reason).toBe("before-migration");
    // The update still has its turn.
    await access(app.lock);
    await updateWithoutBackup.end();
  },
  TEST_TIMEOUT_MS,
);

it(
  "lets a backup before a migration wait for another operation",
  async () => {
    const app = await createInstallation();
    const dump = await app.hold("pg_dump");
    const backup = app.run("backup");
    await dump.started();

    const migration = app.run("backup-before-migrate");
    await waitsForTurn(migration);
    await dump.release();
    await Promise.all([backup, migration]);

    expect(await app.readOverlaps()).toEqual([]);
  },
  TEST_TIMEOUT_MS,
);

it(
  "takes over a lock from a time when the clock was ahead",
  async () => {
    const app = await createInstallation();
    await app.leaveLock(-24 * 3_600_000);

    const { stdout } = await app.run("backup", { env: await app.fastClock() });

    expect(stdout).toContain(WAITING);
    expect((await app.readLastBackup()).reason).toBe("cli");
  },
  TEST_TIMEOUT_MS,
);

it(
  "takes an expired lock when the clock was ahead for the process that wanted it",
  async () => {
    const app = await createInstallation();
    await app.leaveLock(60_000);
    await app.leaveClaim(-24 * 3_600_000);

    const { stdout } = await app.run("backup", { env: await app.fastClock() });

    expect(stdout).toContain(WAITING);
    expect((await app.readLastBackup()).reason).toBe("cli");
    expect((await app.list(app.state)).join()).not.toContain("operations.lock");
  },
  TEST_TIMEOUT_MS,
);
