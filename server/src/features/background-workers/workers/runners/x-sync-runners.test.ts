import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, it, onTestFinished, vi } from "vitest";
import { createTestBackend } from "../../../core/tests/api";
import { PostgresWorkOwnershipService } from "../../../core/services/postgres-work-ownership-service";
import { RequestCancelledError } from "../../../core/utils/boundary-effect";
import {
  createXSyncWorld,
  post,
  postPage,
  query,
  seedConnection,
  setupXSyncTests,
} from "../../../x-sync/utils/test-x-sync-world";
import { BackgroundWorkerLockService } from "../../services/background-worker-lock-service";
import { createGate } from "../test-background-workers-runtime";
import { createXHistoryImportRunner } from "./x-history-import";
import { createXSyncSweepRunner } from "./x-sync-sweep";

setupXSyncTests(createTestBackend);

const QUARTER_HOUR = 15 * 60_000;
const consoleLike = { log: () => {}, error: () => {} };

function recordReports() {
  const reports: unknown[] = [];
  return {
    reports,
    sentry: {
      captureException: (error: unknown) => void reports.push(error),
    },
  };
}

/** The timers run in real time, and a test can move them on. */
function takeOverTimers() {
  vi.useFakeTimers({
    toFake: ["Date", "setTimeout", "clearTimeout"],
    now: Date.now(),
    shouldAdvanceTime: true,
  });
}

/** Gives work that a timer started the time to reach the database. */
const letWorkHappen = () => query("select pg_sleep(0.5)");

async function setUpSweep(answers: Record<string, unknown>) {
  const world = await createXSyncWorld({
    hasOwnKeys: true,
    enabled: ["bookmark"],
    connection: { auth_mode: "own_keys" },
    answers,
  });
  const { databaseUrl } = world;
  const connection = { url: databaseUrl };
  const lock = new BackgroundWorkerLockService({
    createClient: () => new Client({ connectionString: connection.url }),
  });
  const { reports, sentry } = recordReports();
  const createRunner = () => {
    const runner = createXSyncSweepRunner({
      consoleLike,
      createDependencies: () => ({
        sentry,
        // The setup of these tests holds the lock of the real sweep.
        lock: {
          runExclusive: (params) =>
            lock.runExclusive({
              ...params,
              lockName: `${params.lockName}:${world.userId}`,
            }),
        },
        sweep: () => world.syncLogic.sweep({ batchSize: 500 }, world.save),
      }),
    });
    onTestFinished(() => runner.stop());
    return runner;
  };
  takeOverTimers();
  return { world, createRunner, reports, connection, databaseUrl };
}

it("sweeps at the start and every 15 minutes, also after a failure", async () => {
  const { world, createRunner, reports, connection, databaseUrl } =
    await setUpSweep({
      "services.xSync.listBookmarks": postPage(post("First")),
    });
  const runner = createRunner();
  connection.url = "postgres://127.0.0.1:1/unavailable";
  await runner.start();
  await vi.waitFor(() => expect(reports).not.toHaveLength(0));
  expect(await world.library()).toEqual([]);

  connection.url = databaseUrl;
  await vi.advanceTimersByTimeAsync(QUARTER_HOUR);
  await vi.waitFor(
    async () => expect(await world.library()).toEqual(["First bookmark"]),
    { timeout: 10_000 },
  );

  await runner.stop();
  await seedConnection(world.userId, { auth_mode: "own_keys" });
  await vi.advanceTimersByTimeAsync(4 * QUARTER_HOUR);
  await letWorkHappen();
  expect((await world.connection())?.last_daily_check_on).toBeNull();
});

it("leaves a sweep that a stop cuts to the next start, and starts no other", async () => {
  const reading = createGate();
  let isAnswering = false;
  const { world, createRunner, reports } = await setUpSweep({
    "services.xSync.listBookmarks": () => {
      if (isAnswering) return postPage(post("First"));
      reading.open();
      return new Promise<never>(() => {});
    },
  });
  const runner = createRunner();
  await runner.start();
  await reading.opened;
  await runner.stop();
  expect(await world.connection()).toMatchObject({
    last_daily_check_on: null,
    lease_expires_at: null,
  });

  isAnswering = true;
  await vi.advanceTimersByTimeAsync(4 * QUARTER_HOUR);
  await letWorkHappen();
  expect(await world.library()).toEqual([]);

  await createRunner().start();
  await vi.waitFor(
    async () => expect(await world.library()).toEqual(["First bookmark"]),
    { timeout: 10_000 },
  );
  expect(reports).toEqual([]);
});

async function setUpImport() {
  const reading = createGate();
  let isAnswering = false;
  const world = await createXSyncWorld({
    hasOwnKeys: true,
    connection: {
      auth_mode: "own_keys",
      import_state: { bookmark: { status: "queued", processedCount: 0 } },
    },
    answers: {
      "services.xSync.listBookmarks": () => {
        if (isAnswering) return postPage(post("First"));
        reading.open();
        return new Promise<never>(() => {});
      },
    },
  });
  const { databaseUrl } = world;
  const { reports, sentry } = recordReports();
  /** Each runner has a database session of its own, as each process has. */
  const createRunner = () => {
    const runner = createXHistoryImportRunner({
      consoleLike,
      createDependencies: () => ({
        sentry,
        logic: {
          listUnfinishedImportUserIds: () =>
            world.syncLogic.listUnfinishedImportUserIds(),
          runImport: (input) => world.syncLogic.runImport(input, world.save),
        },
        workOwnership: new PostgresWorkOwnershipService({
          createClient: async () =>
            new Client({ connectionString: databaseUrl }),
          onError: (error) => void reports.push(error),
          idleCloseMs: 0,
        }),
      }),
    });
    onTestFinished(() => runner.stop());
    return runner;
  };
  return {
    world,
    reports,
    reading,
    createRunner,
    answerFromNowOn: () => {
      isAnswering = true;
    },
  };
}

it("leaves an import that a stop cuts to the next start", async () => {
  const { world, reports, reading, createRunner, answerFromNowOn } =
    await setUpImport();
  const runner = createRunner();
  const run = runner.run({ userId: world.userId });
  const outcome = expect(run).rejects.toBeInstanceOf(RequestCancelledError);
  await reading.opened;
  await runner.stop();
  await outcome;
  expect(reports).toEqual([]);
  expect(await world.logic.listUnfinishedImportUserIds()).toContain(
    world.userId,
  );

  answerFromNowOn();
  await createRunner().start();
  await vi.waitFor(
    async () => expect(await world.library()).toEqual(["First bookmark"]),
    { timeout: 10_000 },
  );
});

it("rejects and reports an import that cannot read its connection", async () => {
  const { reports, createRunner } = await setUpImport();
  await expect(
    createRunner().run({ userId: `no-user-${randomUUID()}` }),
  ).rejects.toMatchObject({
    message: expect.stringContaining("invalid input syntax for type uuid"),
  });
  expect(reports).toHaveLength(1);
});
