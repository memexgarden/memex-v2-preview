import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { MemexV1MigrationRecoveryLogic } from "../../../memex-v1-migration/logic/memex-v1-migration-recovery-logic";
import { MemexV1MigrationProgressStorage } from "../../../memex-v1-migration/storage/memex-v1-migration-progress-storage";
import {
  createTestMigration,
  stopTestMigrationWorker,
  TEST_RUN_ID,
} from "../../../memex-v1-migration/utils/test-migration-worker";
import { createAdminDatabaseClient } from "../../../core/live/admin-database-client";
import type {
  OwnedWorkResult,
  WorkOwnershipServiceInterface,
} from "../../../core/services/types";
import { createUserDataMigrationRunner } from "./user-data-migration";

afterEach(stopTestMigrationWorker);

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) =>
  new Date(Date.now() - days * DAY_MS).toISOString();

/** Ownership inside one process, as the advisory locks give it. */
class InMemoryWorkOwnershipService implements WorkOwnershipServiceInterface {
  readonly held = new Set<string>();

  waitUntilFree() {
    return Effect.void;
  }

  hold<A, E, R>(key: string, work: Effect.Effect<A, E, R>) {
    return Effect.suspend(() => {
      this.held.add(key);
      return work;
    }).pipe(Effect.ensuring(Effect.sync(() => this.held.delete(key))));
  }

  runIfFree<A, E, R>(
    key: string,
    work: Effect.Effect<A, E, R>,
  ): Effect.Effect<OwnedWorkResult<A>, unknown, R> {
    return Effect.suspend((): Effect.Effect<OwnedWorkResult<A>, E, R> =>
      this.held.has(key)
        ? Effect.succeed({ acquired: false as const })
        : Effect.map(this.hold(key, work), (result) => ({
            acquired: true as const,
            result,
          })),
    );
  }
}

function setUp() {
  const migration = createTestMigration({
    stage: "v1_tags",
    updated_at: daysAgo(1),
  });
  const logger = { debug() {}, info() {}, warn() {}, error() {} };
  const imported: Array<{ runId: string; recovering: boolean }> = [];
  const releases: Array<() => void> = [];
  const errors: unknown[] = [];
  const ownership = new InMemoryWorkOwnershipService();
  const repaired: string[] = [];
  const unused = () => Effect.fail(new Error("Unexpected operation"));
  const runner = createUserDataMigrationRunner({
    consoleLike: { log() {}, error() {} },
    recovery: new MemexV1MigrationRecoveryLogic({
      runs: new MemexV1MigrationProgressStorage({
        db: createAdminDatabaseClient({ logger }),
      }),
      storage: {},
      services: { logger },
    }),
    reportError: (error) => errors.push(error),
    workOwnership: ownership,
    createMigrationLogic: () =>
      Effect.succeed({
        importRun: (runId, { recovering }) =>
          Effect.promise(async () => {
            imported.push({ runId, recovering });
            await new Promise<void>((resolve) => releases.push(resolve));
            return "completed" as const;
          }),
        repairImportedAnnotations: (runId) =>
          Effect.sync(() => {
            repaired.push(runId);
            return {
              projected: 0,
              repaired: 0,
              deletedEmpty: 0,
              notYetImported: 0,
              retries: 0,
              dryRun: false,
              images: 0,
              screenshotSelectors: 0,
              missingParents: 0,
            };
          }),
        retryFailedContentItems: unused,
        repairMissingAnnotationParents: unused,
        runFocusedPendingContentItems: unused,
        migrateStoredPdfContent: unused,
      }),
  });
  return { ...migration, runner, imported, releases, errors, repaired };
}

it("resumes recent runs at start, ends old ones and leaves paused ones", async () => {
  const { backend, runner, imported, releases, errors } = setUp();
  const rows = backend.rows("user_data_migration_runs");
  const old = { ...rows[0], id: "old", updated_at: daysAgo(80) };
  const paused = { ...old, id: "paused", stage: "paused" };
  rows.push(old, paused);

  await Effect.runPromise(runner.start());
  await vi.waitFor(() => expect(releases).toHaveLength(1));

  expect(imported).toEqual([{ runId: TEST_RUN_ID, recovering: true }]);
  expect(old).toMatchObject({
    status: "failed",
    stage: "failed",
    failure_code: "V1_MIGRATION_INTERRUPTED",
    failure_metadata: {
      support_message: expect.stringContaining("Start it again"),
    },
  });
  expect(paused).toMatchObject({ status: "running", stage: "paused" });
  expect(errors).toEqual([]);
  releases[0]();
  await runner.stop();
});

it("starts requested runs next to each other and keeps repairs away from them", async () => {
  const { runner, imported, releases, repaired } = setUp();
  runner.startRun("first");
  runner.startRun("second");
  await vi.waitFor(() => expect(releases).toHaveLength(2));
  expect(imported).toEqual([
    { runId: "first", recovering: false },
    { runId: "second", recovering: false },
  ]);

  await expect(
    Effect.runPromise(runner.repairAnnotationImages({ runId: "first" })),
  ).rejects.toThrow("still being processed");
  expect(repaired).toEqual([]);

  for (const release of releases) release();
  await vi.waitFor(() =>
    Effect.runPromise(runner.repairAnnotationImages({ runId: "first" })).then(
      () => undefined,
    ),
  );
  expect(repaired).toEqual(["first"]);
});

it("does not report a stop as a failure", async () => {
  const { runner, releases, errors } = setUp();
  runner.startRun("first");
  await vi.waitFor(() => expect(releases).toHaveLength(1));
  await runner.stop();
  runner.startRun("second");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(releases).toHaveLength(1);
  expect(errors).toEqual([]);
});
