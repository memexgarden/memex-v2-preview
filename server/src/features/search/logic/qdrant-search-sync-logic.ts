import { Effect, Fiber, Result } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendLogicProps } from "../../core/logic/types";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { QdrantSyncClaim, QdrantBackfillProgress } from "../storage/types";

type SyncStorageDeps = BackendLogicProps<"searchQdrant" | "searchQdrantSync">;

type QdrantSearchSyncDeps = SyncStorageDeps & {
  storage: Required<SyncStorageDeps["storage"]>;
};

type DrainInput = {
  limit?: number;
  concurrency?: number;
  shouldStop?: () => boolean;
  onProgress?: (progress: {
    active: number;
    claimed: number;
    completed: number;
    superseded: number;
    failed: number;
  }) => void;
};

type DrainResult = {
  claimed: number;
  completed: number;
  superseded: number;
  failed: number;
  errors: Array<{ contentId: string; claimId: string; message: string }>;
};

type BackfillInput = {
  userId?: string;
  fullCorpus?: boolean;
  restart?: boolean;
  limit?: number;
};

type BackfillResult = QdrantBackfillProgress & {
  pages: number;
  claimed: number;
  completed: number;
  superseded: number;
  failed: number;
};

type BackfillEvents = {
  shouldStop?: () => boolean;
  onPage: (progress: QdrantBackfillProgress) => void;
  onDrain: () => void;
};

type SnapshotInput = { retention?: number; intervalMs?: number };

function getMessage(error: unknown): string {
  return error && typeof error === "object" && "message" in error
    ? String(error.message)
    : String(error);
}

/**
 * Copies changed content from the database to the search index. An
 * interruption takes no new work and waits for the items that already run.
 */
export class QdrantSearchSyncLogic extends Logic<QdrantSearchSyncDeps, object> {
  constructor(deps: QdrantSearchSyncDeps) {
    super({ deps, initialState: {} });
  }

  // The runner still uses Promises. Remove these five methods with its change.
  initializeTarget(): Promise<void> {
    return runBoundaryEffect(this.initializeTargetEffect());
  }

  health(): Promise<Record<string, unknown>> {
    return runBoundaryEffect(this.healthEffect());
  }

  maintainSnapshots(input?: SnapshotInput): Promise<Record<string, unknown>> {
    return runBoundaryEffect(this.maintainSnapshotsEffect(input));
  }

  /** Every run refills its free places. */
  drain(input?: DrainInput & { refill?: true }): Promise<DrainResult> {
    return runBoundaryEffect(this.drainEffect(input));
  }

  runBackfill(
    input: BackfillInput,
    {
      drain,
      ...events
    }: BackfillEvents & { drain: () => Promise<DrainResult> },
  ): Promise<BackfillResult> {
    return runBoundaryEffect(
      this.runBackfillEffect(input, { ...events, drain: attempt(drain) }),
    );
  }

  initializeTargetEffect(): Effect.Effect<void, unknown> {
    const { searchQdrant, searchQdrantSync } = this.deps.storage;
    return attemptWrite(() =>
      searchQdrantSync.bindTarget(searchQdrant.getSyncTarget()),
    ).pipe(Effect.andThen(attemptWrite(() => searchQdrant.ensureCollection())));
  }

  healthEffect(): Effect.Effect<Record<string, unknown>> {
    const { searchQdrant, searchQdrantSync } = this.deps.storage;
    const check = (read: () => Promise<unknown>) =>
      Effect.result(attempt(read));
    return Effect.gen(function* () {
      const checks = yield* Effect.all(
        [
          check(() => searchQdrantSync.status()),
          check(() => searchQdrant.getCollectionInfo()),
          check(() => searchQdrant.countPoints()),
          check(() => searchQdrant.getMemoryMetrics()),
        ],
        { concurrency: "unbounded" },
      );
      const names = ["queue", "collection", "points", "metrics"];
      const output: Record<string, unknown> = {
        checkedAt: new Date().toISOString(),
        ok: true,
      };
      const errors: string[] = [];
      for (const [index, checked] of checks.entries()) {
        if (Result.isFailure(checked)) {
          errors.push(`${names[index]}: ${String(checked.failure)}`);
          continue;
        }
        output[names[index] === "metrics" ? "memory" : names[index]] =
          checked.success;
      }
      const queue = Result.isSuccess(checks[0]) ? checks[0].success : null;
      if (queue && typeof queue === "object" && "oldest_pending_at" in queue) {
        const oldest =
          queue.oldest_pending_at == null
            ? NaN
            : Date.parse(String(queue.oldest_pending_at));
        output.queueLagSeconds = Number.isFinite(oldest)
          ? Math.max(0, (Date.now() - oldest) / 1000)
          : 0;
        if ("blocked" in queue && Number(queue.blocked) > 0)
          errors.push("Synchronization has blocked claims requiring recovery");
        if ("stalled_claims" in queue && Number(queue.stalled_claims) > 0)
          errors.push("Synchronization has claims older than 15 minutes");
      }
      const collection = Result.isSuccess(checks[1]) ? checks[1].success : null;
      if (
        collection &&
        typeof collection === "object" &&
        "status" in collection &&
        collection.status === "red"
      ) {
        errors.push("Qdrant collection status is red");
      }
      output.errors = errors;
      output.ok = errors.length === 0;
      return output;
    });
  }

  maintainSnapshotsEffect(
    input: SnapshotInput = {},
  ): Effect.Effect<Record<string, unknown>, unknown> {
    const retention = input.retention ?? 7;
    const intervalMs = input.intervalMs ?? 86_400_000;
    const { searchQdrant } = this.deps.storage;
    const listNewestFirst = attempt(async () => {
      const dated = (await searchQdrant.listSnapshots()).map((snapshot) => {
        const createdAt = Date.parse(snapshot.creationTime ?? "");
        if (!Number.isFinite(createdAt)) {
          throw new Error(
            "Qdrant snapshot has no valid creation time; refusing unsafe retention cleanup",
          );
        }
        return { ...snapshot, createdAt };
      });
      return dated.sort((a, b) => b.createdAt - a.createdAt);
    });
    return Effect.gen(function* () {
      if (
        !Number.isInteger(retention) ||
        retention < 1 ||
        retention > 100 ||
        !Number.isFinite(intervalMs) ||
        intervalMs < 60_000
      ) {
        return yield* Effect.fail(
          new Error("Invalid Qdrant snapshot retention or interval"),
        );
      }
      let snapshots = yield* listNewestFirst;
      let created: string | null = null;
      if (
        !snapshots.length ||
        Date.now() - snapshots[0].createdAt >= intervalMs
      ) {
        created = (yield* attemptWrite(() => searchQdrant.createSnapshot()))
          .name;
        snapshots = yield* listNewestFirst;
      }
      const removed: string[] = [];
      for (const { name } of snapshots.slice(retention, retention + 8)) {
        yield* attemptWrite(() => searchQdrant.deleteSnapshot(name));
        removed.push(name);
      }
      return {
        created,
        removed,
        retained: snapshots.length - removed.length,
        snapshotBytes: snapshots
          .filter((snapshot) => !removed.includes(snapshot.name))
          .reduce((sum, snapshot) => sum + snapshot.size, 0),
      };
    });
  }

  drainEffect(input: DrainInput = {}): Effect.Effect<DrainResult, unknown> {
    const { searchQdrantSync } = this.deps.storage;
    return Effect.gen({ self: this }, function* () {
      if (
        !Number.isInteger(input.limit ?? 50) ||
        (input.limit ?? 50) < 1 ||
        !Number.isInteger(input.concurrency ?? 8) ||
        (input.concurrency ?? 8) < 1
      ) {
        return yield* Effect.fail(
          new Error(
            "Qdrant drain limit and concurrency must be positive integers",
          ),
        );
      }
      const limit = Math.min(100, input.limit ?? 50);
      const concurrency = Math.min(100, input.concurrency ?? 8);
      const result: DrainResult = {
        claimed: 0,
        completed: 0,
        superseded: 0,
        failed: 0,
        errors: [],
      };
      const active = new Set<Fiber.Fiber<void>>();
      // A claim without a run would block its content, so a stop cannot come
      // between them. Only free places are claimed: a slow item holds no other.
      const claimAndStart = (slots: number) =>
        Effect.gen({ self: this }, function* () {
          const claims = yield* attempt(() => searchQdrantSync.claim(slots));
          result.claimed += claims.length;
          for (const claim of claims) {
            const fiber = yield* Effect.forkDetach(
              this.processClaim(claim, result),
            );
            active.add(fiber);
            fiber.addObserver(() => active.delete(fiber));
          }
          return claims.length;
        }).pipe(Effect.uninterruptible);

      yield* Effect.gen(function* () {
        while (!input.shouldStop?.()) {
          const slots = Math.min(limit, concurrency - active.size);
          const isEmpty = slots > 0 && (yield* claimAndStart(slots)) === 0;
          input.onProgress?.({
            active: active.size,
            claimed: result.claimed,
            completed: result.completed,
            superseded: result.superseded,
            failed: result.failed,
          });
          if (isEmpty && active.size === 0) return;
          if (active.size > 0 && (active.size >= concurrency || isEmpty)) {
            yield* Effect.raceAll([...active].map(Fiber.await));
          }
        }
      }).pipe(Effect.ensuring(Effect.suspend(() => Fiber.awaitAll(active))));
      return result;
    });
  }

  /** Storage keeps a claim whose write has an unknown result for a recovery. */
  private processClaim(
    claim: QdrantSyncClaim,
    result: DrainResult,
  ): Effect.Effect<void> {
    const { searchQdrantSync } = this.deps.storage;
    return this.replaceContent(claim).pipe(
      Effect.map((outcome) => {
        result[outcome] += 1;
      }),
      Effect.catch((error) =>
        attempt(() =>
          searchQdrantSync.finish(claim.claim_id, false, getMessage(error)),
        ).pipe(
          Effect.as(getMessage(error)),
          Effect.catch((finishError) =>
            Effect.succeed(
              `${getMessage(error)}; unable to record claim outcome: ${String(finishError)}`,
            ),
          ),
          Effect.map((message) => {
            result.failed += 1;
            result.errors.push({
              contentId: claim.content_id,
              claimId: claim.claim_id,
              message,
            });
          }),
        ),
      ),
      Effect.uninterruptible,
    );
  }

  private replaceContent(
    claim: QdrantSyncClaim,
  ): Effect.Effect<"completed" | "superseded", unknown> {
    const { searchQdrant, searchQdrantSync } = this.deps.storage;
    const claimId = claim.claim_id;
    return Effect.gen(function* () {
      let source = yield* attempt(() => searchQdrantSync.getSource(claimId));
      if (
        !source ||
        !(yield* attempt(() => searchQdrantSync.beginWrite(claimId)))
      ) {
        yield* attempt(() =>
          searchQdrantSync.finish(
            claimId,
            false,
            "Source changed before indexing",
          ),
        );
        return "superseded";
      }
      // Once beginWrite succeeds, claims never expire. Each content's
      // replacement and cleanup finish before its next revision runs.
      const { contentId, syncMode, userIds } = source;
      if (syncMode === "payload_only") {
        yield* attempt(() =>
          searchQdrant.setPayloadByContentId(
            contentId,
            { user_ids: userIds, revision: claim.revision },
            { maxRevision: claim.revision },
          ),
        );
        yield* attempt(() => searchQdrantSync.finish(claimId, true));
        return "completed";
      }
      const keepPointIds: string[] = [];
      while (source) {
        const { chunks, hasMore } = source;
        yield* attempt(() => searchQdrant.syncPoints(chunks));
        keepPointIds.push(...chunks.map((chunk) => chunk.id));
        if (!hasMore) break;
        source = yield* attempt(() =>
          searchQdrantSync.getSource(claimId, keepPointIds.at(-1)),
        );
      }
      if (source) {
        yield* attempt(() =>
          searchQdrant.deleteContentPoints(
            contentId,
            keepPointIds,
            claim.revision,
          ),
        );
      }
      // A source change between pages leaves a newer revision pending.
      // Skip deletion from the incomplete snapshot and let that revision
      // replace it; no other writer can run until this claim is released.
      yield* attempt(() => searchQdrantSync.finish(claimId, true));
      return source ? "completed" : "superseded";
    });
  }

  runBackfillEffect(
    input: BackfillInput,
    options: BackfillEvents & { drain: Effect.Effect<DrainResult, unknown> },
  ): Effect.Effect<BackfillResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      const total = {
        pages: 0,
        enqueued: 0,
        claimed: 0,
        completed: 0,
        superseded: 0,
        failed: 0,
      };
      let progress = yield* this.backfill(input);
      while (true) {
        total.pages += 1;
        total.enqueued += progress.enqueued;
        if (progress.enqueued > 0) options.onPage(progress);
        const drained = yield* options.drain;
        total.claimed += drained.claimed;
        total.completed += drained.completed;
        total.superseded += drained.superseded;
        total.failed += drained.failed;
        if (drained.claimed > 0) options.onDrain();
        if (options.shouldStop?.() || progress.done) {
          return { ...progress, ...total };
        }
        progress = yield* this.advanceBackfill(input.limit);
      }
    });
  }

  private backfill(
    input: BackfillInput,
  ): Effect.Effect<QdrantBackfillProgress, unknown> {
    const { searchQdrantSync } = this.deps.storage;
    return Effect.gen({ self: this }, function* () {
      if (!input.userId && !input.fullCorpus) {
        return yield* Effect.fail(
          new Error(
            "Backfill requires an account or explicit fullCorpus scope",
          ),
        );
      }
      yield* attemptWrite(() => searchQdrantSync.configureScope(input));
      if (input.restart) {
        yield* attemptWrite(() => searchQdrantSync.requestBackfill());
      }
      return yield* this.advanceBackfill(input.limit);
    });
  }

  private advanceBackfill(
    limit = 500,
  ): Effect.Effect<QdrantBackfillProgress, unknown> {
    return attemptWrite(() =>
      this.deps.storage.searchQdrantSync.advanceBackfill(
        Math.max(1, Math.min(limit, 2000)),
      ),
    );
  }

  async status(): Promise<Record<string, unknown>> {
    return this.deps.storage.searchQdrantSync.status();
  }

  async coverage(): Promise<Record<string, unknown>> {
    return this.deps.storage.searchQdrantSync.coverage();
  }

  async recover(input: {
    claimId: string;
    writersStopped: boolean;
  }): Promise<boolean> {
    if (!input.writersStopped) {
      throw new Error(
        "Stop the old worker and quiesce Qdrant writes before recovering a claim",
      );
    }
    return this.deps.storage.searchQdrantSync.recover(input.claimId, true);
  }

  async rebindTarget(input: {
    expectedTarget: string;
    newTarget: string;
    writersStopped: boolean;
  }): Promise<void> {
    if (!input.writersStopped) {
      throw new Error(
        "Stop every worker that writes to the old Qdrant target before rebinding",
      );
    }
    await this.deps.storage.searchQdrantSync.rebindTarget({
      ...input,
      writersStopped: true,
    });
  }

  async requeueSince(since: string): Promise<number> {
    const time = Date.parse(since);
    if (
      !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(since) ||
      !Number.isFinite(time)
    ) {
      throw new Error(
        "The cutoff time must be an ISO 8601 timestamp with a time zone",
      );
    }
    return this.deps.storage.searchQdrantSync.requeueSince(
      new Date(time).toISOString(),
    );
  }
}
