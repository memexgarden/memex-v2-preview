import { cp, mkdir, rm, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
// The saved answer of Open Library to a search for "Anna Karenina".
import openLibrary from "../../books/services/testing/fixtures/openlibrary-query-anna-karenina.json" with { type: "json" };
import {
  createInstallation as createEmptyInstallation,
  prints,
  RUNNER_TEST_TIMEOUT_MS as TEST_TIMEOUT_MS,
  selfHosting,
  WAITING,
  waitsForTurn,
} from "./test-backup-installation";
import { startPostgres } from "./test-postgres";

let postgres: Awaited<ReturnType<typeof startPostgres>>;
beforeAll(async () => {
  postgres = await startPostgres();
}, 60_000);
afterAll(() => postgres?.stop());

/** An installation with a real database, a backup, and a change after it. */
async function createInstallation() {
  const database = await postgres.createDatabase();
  const app = await createEmptyInstallation({
    programs: postgres.programs,
    env: database.env,
  });
  const addBooks = (first: number, end: number) => {
    const books = JSON.stringify(openLibrary.docs.slice(first, end));
    return database.query(
      `INSERT INTO books SELECT * FROM json_populate_recordset(NULL::books, $json$${books}$json$)`,
    );
  };
  const readBooks = async (): Promise<unknown[]> =>
    JSON.parse(
      await database.query("SELECT json_agg(books ORDER BY key) FROM books"),
    );
  await database.query(
    "CREATE TABLE books (key text PRIMARY KEY, title text, author_name text[])",
  );
  await addBooks(0, 2);
  const atBackup = await readBooks();
  await app.run("backup");
  const { backupId } = await app.readLastBackup();
  await addBooks(2, 4);
  const afterBackup = await readBooks();
  expect([atBackup.length, afterBackup.length]).toEqual([2, 4]);
  return {
    ...app,
    backupId,
    atBackup,
    afterBackup,
    readBooks,
    addLaterBook: () => addBooks(4, 5),
    lock: path.join(app.state, "operations.lock"),
    /** A database that has not started yet refuses connections too. */
    allowConnections: (isAllowed: boolean) =>
      postgres.query(
        `ALTER DATABASE ${database.env.POSTGRES_DB} ALLOW_CONNECTIONS ${isAllowed}`,
      ),
    askForBackup: () =>
      writeFile(
        path.join(app.operations, "backup-request-1.json"),
        JSON.stringify({ reason: "scheduled" }),
      ),
  };
}

it(
  "makes no backup of a half restored database",
  async () => {
    const app = await createInstallation();
    await app.askForBackup();
    const restoring = await app.hold("pg_restore");
    const restore = app.run("restore", { args: [app.backupId] });
    await restoring.started();

    await app.run("process-backup-requests");
    expect(await app.readLastBackup()).toMatchObject({
      backupId: app.backupId,
    });
    await restoring.release();
    await restore;
    expect(await app.readBooks()).toEqual(app.atBackup);

    // The server makes its backup later, and that one has all the data.
    await app.run("process-backup-requests");
    expect((await app.readLastBackup()).reason).toBe("scheduled");
    await app.addLaterBook();
    await app.run("restore-latest");
    expect(await app.readBooks()).toEqual(app.atBackup);
  },
  TEST_TIMEOUT_MS,
);

it.each(["restore", "restore-latest"])(
  "%s waits for the backup that is running",
  async (command) => {
    const app = await createInstallation();
    await app.askForBackup();
    const dump = await app.hold("pg_dump");
    const scheduled = app.run("process-backup-requests");
    await dump.started();

    const restore = app.run(command, {
      args: command === "restore" ? [app.backupId] : [],
    });
    await waitsForTurn(restore);
    expect(await app.readBooks()).toEqual(app.afterBackup);
    await dump.release();
    await Promise.all([scheduled, restore]);

    // The latest backup is the one that was running.
    expect(await app.readBooks()).toEqual(
      command === "restore" ? app.atBackup : app.afterBackup,
    );
    expect(await app.readOverlaps()).toEqual([]);
  },
  TEST_TIMEOUT_MS,
);

it(
  "stops a restore before any change when the lock cannot be used",
  async () => {
    const app = await createInstallation();
    const state = await app.list(app.state);
    await mkdir(app.lock);

    await expect(
      app.run("restore", { args: [app.backupId] }),
    ).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining(
        `Error: Nothing was changed, because the lock file ${app.lock} cannot be used`,
      ),
    });

    expect(await app.readBooks()).toEqual(app.afterBackup);
    expect(await app.list(app.state)).toEqual(
      [...state, "operations.lock"].toSorted(),
    );
    await rm(app.lock, { recursive: true });
    await app.run("restore", { args: [app.backupId] });
    expect(await app.readBooks()).toEqual(app.atBackup);
  },
  TEST_TIMEOUT_MS,
);

it(
  "restores in its turn while the packages are missing",
  async () => {
    const app = await createInstallation();
    const repository = path.resolve(selfHosting, "../../..");
    const release = path.join(app.root, "release");
    for (const folder of [
      "client/touchpoints/self-hosting/ops",
      "server/launcher",
    ]) {
      await cp(path.join(repository, folder), path.join(release, folder), {
        recursive: true,
        filter: (file) => path.basename(file) !== "node_modules",
      });
    }
    const runner = path.join(
      release,
      "client/touchpoints/self-hosting/ops/runner.mjs",
    );
    await expect(app.run("backup", { runner })).rejects.toMatchObject({
      stderr: expect.stringContaining("Cannot find package 'effect'"),
    });
    await writeFile(app.lock, "{}");
    const updatedAt = new Date(Date.now() - 27_000);
    await utimes(app.lock, updatedAt, updatedAt);

    const { stdout } = await app.run("restore", {
      runner,
      args: [app.backupId],
    });

    expect(stdout).toContain(WAITING);
    expect(await app.readBooks()).toEqual(app.atBackup);
  },
  TEST_TIMEOUT_MS,
);

it(
  "makes the backup before a migration when the database starts later",
  async () => {
    const app = await createInstallation();
    await app.allowConnections(false);
    const migration = app.run("backup-before-migrate");
    await prints(migration, "waiting for the database (attempt 1/60)");

    await app.allowConnections(true);
    await migration;

    expect((await app.readLastBackup()).reason).toBe("before-migration");
    await app.addLaterBook();
    await app.run("restore-latest");
    expect(await app.readBooks()).toEqual(app.afterBackup);
  },
  TEST_TIMEOUT_MS,
);
