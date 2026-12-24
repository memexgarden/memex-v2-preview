import { Effect } from "effect";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { RequestCancelledError } from "../../../core/utils/boundary-effect";
import { createGate } from "../test-background-workers-runtime";
import { createQdrantSearchSyncRunner } from "./qdrant-search-sync";
import { createXHistoryImportRunner } from "./x-history-import";
import { createXSyncSweepRunner } from "./x-sync-sweep";

const NOTHING_SWEPT = {
  processedUserCount: 0,
  failedUserCount: 0,
  pausedUserCount: 0,
  savedItemCount: 0,
};
const consoleLike = { log: vi.fn(), error: vi.fn() };
const sentry = { captureException: vi.fn() };

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("the X sync sweep", () => {
  function setUp(sweep: () => Promise<typeof NOTHING_SWEPT>) {
    return createXSyncSweepRunner({
      consoleLike,
      createDependencies: () => ({
        sentry,
        sweep,
        lock: {
          runExclusive: ({ job }) =>
            Effect.map(job, (result) => ({ acquired: true, result })),
        },
      }),
    });
  }

  it("sweeps at the start and every 15 minutes, also after a failure", async () => {
    const sweep = vi
      .fn(async () => NOTHING_SWEPT)
      .mockRejectedValueOnce(new Error("no database"));
    const runner = setUp(sweep);
    await runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(sweep).toHaveBeenCalledTimes(2);

    await runner.stop();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(sweep).toHaveBeenCalledTimes(2);
  });

  it("finishes the sweep that runs, and starts no other, when it stops", async () => {
    const finish = createGate();
    const sweep = vi.fn(async () => {
      await finish.opened;
      return NOTHING_SWEPT;
    });
    const runner = setUp(sweep);
    await runner.start();
    await vi.advanceTimersByTimeAsync(0);
    const stopped = vi.fn();
    const stop = runner.stop().then(stopped);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(stopped).not.toHaveBeenCalled();

    finish.open();
    await stop;
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(sweep).toHaveBeenCalledTimes(1);
    expect(sentry.captureException).not.toHaveBeenCalled();
  });
});

describe("the Qdrant snapshots", () => {
  function setUp(initializeTarget: () => Promise<void>) {
    vi.stubEnv("QDRANT_SNAPSHOTS_ENABLED", "true");
    vi.stubEnv("QDRANT_SNAPSHOT_INTERVAL_MS", "60000");
    // The result of a run that only removes an old snapshot.
    const maintainSnapshots = vi.fn(async () => ({
      created: null,
      removed: ["old"],
    }));
    const finishCheck = vi.fn();
    const unused = async () => {
      throw new Error("not part of this test");
    };
    const runner = createQdrantSearchSyncRunner({
      activity: {
        beginWorkCheck: () => finishCheck,
        noteWorkActivity: () => {},
        setPendingWork: () => {},
      },
      createDependencies: () => ({
        logic: {
          initializeTarget,
          maintainSnapshots,
          drain: unused,
          health: unused,
          recover: unused,
          runBackfill: unused,
          status: unused,
        },
        namedEntitiesSync: {
          initialize: async () => {},
          backfill: unused,
          drainQueue: unused,
          status: unused,
        },
      }),
    });
    return { runner, maintainSnapshots, finishCheck };
  }

  it("count as work and repeat until the stop", async () => {
    const { runner, maintainSnapshots, finishCheck } = setUp(async () => {});
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    onTestFinished(() => log.mockRestore());
    await runner.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(maintainSnapshots).toHaveBeenCalledTimes(2);
    expect(finishCheck).toHaveBeenLastCalledWith({
      didWork: true,
      hasPendingWork: false,
    });
    await runner.stop();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(maintainSnapshots).toHaveBeenCalledTimes(2);
  });

  it("do not start when the stop comes during the start", async () => {
    const connected = createGate();
    const { runner, maintainSnapshots } = setUp(() => connected.opened);
    const start = runner.start();
    await runner.stop();
    connected.open();
    await start;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(maintainSnapshots).not.toHaveBeenCalled();
  });
});

describe("the X history import", () => {
  function setUp(importAll: Effect.Effect<number, unknown>) {
    return createXHistoryImportRunner({
      consoleLike,
      createDependencies: () => ({
        sentry,
        logic: {
          listUnfinishedImportUserIds: () => Effect.succeed([]),
          runImport: () => importAll,
        },
        workOwnership: {
          hold: (_key, work) => work,
          runIfFree: (_key, work) =>
            Effect.map(work, (result) => ({ acquired: true, result })),
          waitUntilFree: () => Effect.void,
        },
      }),
    });
  }

  it("rejects and reports an import that fails", async () => {
    const error = new Error("X refused the call");
    const runner = setUp(Effect.fail(error));
    await expect(runner.run({ userId: "user-1" })).rejects.toBe(error);
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it("rejects without a report when a stop cuts the import", async () => {
    const running = createGate();
    const runner = setUp(
      Effect.sync(running.open).pipe(Effect.andThen(Effect.never)),
    );
    const run = runner.run({ userId: "user-1" });
    const outcome = expect(run).rejects.toBeInstanceOf(RequestCancelledError);
    await running.opened;
    await runner.stop();
    await outcome;
    expect(sentry.captureException).not.toHaveBeenCalled();
  });
});
