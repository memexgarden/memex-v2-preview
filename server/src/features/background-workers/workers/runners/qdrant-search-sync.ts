import { Effect, Schedule } from "effect";
import { attempt } from "../../../core/utils/attempt";
import { runBoundaryEffect } from "../../../core/utils/boundary-effect";
import { backendLogger } from "../../../core/live/backend-logger";
import { getEnv } from "../../../core/utils/env";
import { BackendSentryService } from "../../../error-handling/services/backend-sentry-service";
import type { BackendSentryCaptureOptions } from "../../../error-handling/types";
import {
  QdrantNamedEntitiesSyncLogic,
  type DrainNamedEntityAliasesResult,
  type NamedEntityAliasesBackfillResult,
} from "../../../named-entities/logic/qdrant-named-entities-sync-logic";
import { QdrantNamedEntitiesSyncStorage } from "../../../named-entities/storage/qdrant-named-entities-sync-storage";
import { DEFAULT_QDRANT_NAMED_ENTITIES_COLLECTION } from "../../../named-entities/storage/qdrant-named-entities-storage";
import { createQdrantNamedEntitiesStorage } from "../../../core/live/backend-storage";
import { QdrantSearchSyncLogic } from "../../../search/logic/qdrant-search-sync-logic";
import { QdrantSearchSyncStorage } from "../../../search/storage/qdrant-search-sync-storage";
import { QdrantSearchStorage } from "../../../search/storage/qdrant-search-storage";
import {
  createWorkerDatabaseClient,
  getRequiredEnv as required,
} from "../dependencies";
import {
  getWorkerPayload,
  type BackgroundWorkerRunnerOptions,
} from "../../types";

function parseOptionalNumber(value: unknown): number | undefined {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim().length > 0) {
    return Number(value);
  }
  return undefined;
}

export function createQdrantSearchSyncRunner({
  activity,
  env = process.env,
  fetch: fetchQdrant,
}: BackgroundWorkerRunnerOptions & {
  /** The settings of the sync and its snapshots. */
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
} = {}) {
  const db = createWorkerDatabaseClient();
  const endpoint = required("QDRANT_URL");
  const apiKey = required("QDRANT_API_KEY");
  const backendSentry = new BackendSentryService({
    dsn: getEnv("SENTRY_DSN"),
    isEnabled: () =>
      Boolean(getEnv("SENTRY_DSN")) && process.env.NODE_ENV !== "test",
    getEnvironment: () => process.env.NODE_ENV || "production",
  });
  const captureBackendSentryException = (
    error: unknown,
    captureOptions: BackendSentryCaptureOptions,
  ) => {
    backendSentry.captureException(error, captureOptions);
  };
  const logic = new QdrantSearchSyncLogic({
    services: {},
    storage: {
      searchQdrantSync: new QdrantSearchSyncStorage({ db }),
      searchQdrant: new QdrantSearchStorage({
        endpoint,
        apiKey,
        collection: required("QDRANT_COLLECTION"),
        timeoutMs: 120_000,
        fetch: fetchQdrant,
      }),
    },
  });
  const namedEntitiesSync = new QdrantNamedEntitiesSyncLogic({
    storage: new QdrantNamedEntitiesSyncStorage({ db }),
    qdrant: createQdrantNamedEntitiesStorage({
      endpoint,
      apiKey,
      collection:
        env.QDRANT_NAMED_ENTITIES_COLLECTION?.trim() ||
        DEFAULT_QDRANT_NAMED_ENTITIES_COLLECTION,
      timeoutMs: 120_000,
      fetchImpl: fetchQdrant,
    }),
    captureBackendSentryException,
  });
  const batchSize = Number(env.QDRANT_SYNC_BATCH_SIZE ?? 10);
  const concurrency = Number(env.QDRANT_SYNC_CONCURRENCY ?? 10);
  if (
    !Number.isInteger(batchSize) ||
    batchSize < 1 ||
    batchSize > 100 ||
    !Number.isInteger(concurrency) ||
    concurrency < 1 ||
    concurrency > 100
  ) {
    throw new Error(
      "QDRANT_SYNC_BATCH_SIZE and QDRANT_SYNC_CONCURRENCY must be 1-100",
    );
  }
  const snapshotsEnabled = env.QDRANT_SNAPSHOTS_ENABLED === "true";
  const snapshotIntervalMs = Number(
    env.QDRANT_SNAPSHOT_INTERVAL_MS ?? 86_400_000,
  );
  const snapshotRetention = Number(env.QDRANT_SNAPSHOT_RETENTION ?? 7);
  if (
    !Number.isFinite(snapshotIntervalMs) ||
    snapshotIntervalMs < 60_000 ||
    !Number.isInteger(snapshotRetention) ||
    snapshotRetention < 1 ||
    snapshotRetention > 100
  ) {
    throw new Error("Invalid Qdrant snapshot schedule");
  }
  const lifetime = new AbortController();
  let snapshotSchedule: Promise<void> | null = null;
  let inFlight: ReturnType<QdrantSearchSyncLogic["drain"]> | null = null;
  let backfillInFlight: ReturnType<
    QdrantSearchSyncLogic["runBackfill"]
  > | null = null;
  let monitorInFlight: ReturnType<QdrantSearchSyncLogic["health"]> | null =
    null;
  let snapshotInFlight: ReturnType<
    QdrantSearchSyncLogic["maintainSnapshots"]
  > | null = null;
  let namedEntitiesDrainInFlight: Promise<DrainNamedEntityAliasesResult> | null =
    null;
  let namedEntitiesDrainRequested = false;
  let namedEntitiesBackfillInFlight: Promise<NamedEntityAliasesBackfillResult> | null =
    null;
  const isStopping = () => lifetime.signal.aborted;
  let lastProgressAt = 0;
  const drain = () => {
    if (inFlight) return inFlight;
    const finishCheck = activity?.beginWorkCheck("qdrant-search-sync");
    let didWork = false;
    inFlight = logic
      .drain({
        limit: batchSize,
        concurrency,
        refill: true,
        shouldStop: isStopping,
        onProgress: (progress) => {
          if (
            progress.active > 0 ||
            progress.claimed > 0 ||
            progress.completed > 0 ||
            progress.superseded > 0 ||
            progress.failed > 0
          ) {
            didWork = true;
            activity?.noteWorkActivity("qdrant-search-sync");
          }
          if (Date.now() - lastProgressAt < 5000) return;
          lastProgressAt = Date.now();
          backendLogger.info("[qdrant-search-sync-progress]", {
            ...progress,
            capacity: concurrency,
          });
        },
      })
      .then((result) => {
        if (result.claimed) {
          didWork = true;
          backendLogger.info("[qdrant-search-sync]", { ...result });
        }
        return result;
      })
      .finally(() => {
        inFlight = null;
        finishCheck?.({ didWork, hasPendingWork: false });
      });
    return inFlight;
  };
  const drainUntilSettled = async () => {
    if (inFlight) {
      await inFlight;
      if (isStopping()) {
        return {
          claimed: 0,
          completed: 0,
          superseded: 0,
          failed: 0,
          errors: [],
        };
      }
    }
    return drain();
  };
  const runBackfill = (payload: Record<string, unknown>) => {
    if (backfillInFlight) {
      return Promise.resolve({
        ok: true as const,
        skipped: true as const,
        reason: "already-running" as const,
      });
    }
    const limit = parseOptionalNumber(payload.limit);
    const input = {
      userId: typeof payload.userId === "string" ? payload.userId : undefined,
      fullCorpus:
        typeof payload.fullCorpus === "boolean"
          ? payload.fullCorpus
          : undefined,
      restart:
        typeof payload.restart === "boolean" ? payload.restart : undefined,
      limit,
    };
    const finishCheck = activity?.beginWorkCheck("qdrant-search-sync:backfill");
    let didWork = false;
    backfillInFlight = logic
      .runBackfill(input, {
        shouldStop: isStopping,
        drain: drainUntilSettled,
        onPage: (progress) => {
          didWork = true;
          activity?.noteWorkActivity("qdrant-search-sync");
          backendLogger.info("[qdrant-search-backfill]", {
            ...progress,
          });
        },
        onDrain: () => {
          didWork = true;
        },
      })
      .finally(() => {
        backfillInFlight = null;
        finishCheck?.({ didWork, hasPendingWork: false });
      });
    return backfillInFlight;
  };
  const drainNamedEntities = (reason: string) => {
    if (namedEntitiesDrainInFlight) {
      namedEntitiesDrainRequested = true;
      return namedEntitiesDrainInFlight;
    }
    const finishCheck = activity?.beginWorkCheck(
      "qdrant-search-sync:named-entities",
    );
    let didWork = false;
    namedEntitiesDrainInFlight = runBoundaryEffect(
      namedEntitiesSync.drainQueue({ shouldStop: isStopping }),
    )
      .then((result) => {
        if (result.processed > 0) {
          didWork = true;
          backendLogger.info("[qdrant-named-entities-sync]", {
            reason,
            ...result,
          });
        }
        return result;
      })
      .finally(() => {
        namedEntitiesDrainInFlight = null;
        const shouldReschedule = namedEntitiesDrainRequested && !isStopping();
        finishCheck?.({
          didWork,
          hasPendingWork: shouldReschedule,
        });
        if (shouldReschedule) {
          namedEntitiesDrainRequested = false;
          void drainNamedEntities("requested-while-running").catch((error) =>
            backendLogger.error("[qdrant-named-entities-sync]", { error }),
          );
        }
      });
    return namedEntitiesDrainInFlight;
  };
  const backfillNamedEntities = (payload: Record<string, unknown>) => {
    if (namedEntitiesBackfillInFlight) {
      return Promise.resolve({
        ok: true as const,
        skipped: true as const,
        reason: "already-running" as const,
      });
    }
    const finishCheck = activity?.beginWorkCheck(
      "qdrant-search-sync:named-entities-backfill",
    );
    namedEntitiesBackfillInFlight = runBoundaryEffect(
      namedEntitiesSync.backfill({
        pageSize: parseOptionalNumber(payload.pageSize),
        cursor:
          payload.cursor === null
            ? null
            : typeof payload.cursor === "string"
              ? payload.cursor
              : undefined,
        restart:
          typeof payload.restart === "boolean" ? payload.restart : undefined,
        maxPages: parseOptionalNumber(payload.maxPages),
        pruneStale:
          typeof payload.pruneStale === "boolean"
            ? payload.pruneStale
            : undefined,
        force: typeof payload.force === "boolean" ? payload.force : undefined,
        shouldStop: isStopping,
      }),
    )
      .then((result) => {
        backendLogger.info("[qdrant-named-entities-backfill]", {
          ...result,
        });
        return result;
      })
      .finally(() => {
        namedEntitiesBackfillInFlight = null;
        finishCheck?.({ didWork: true, hasPendingWork: false });
      });
    return namedEntitiesBackfillInFlight;
  };
  const monitor = () => {
    if (monitorInFlight) return monitorInFlight;
    monitorInFlight = logic
      .health()
      .then((health) => {
        if (health.ok) {
          backendLogger.info("[qdrant-search-health]", { ...health });
        } else {
          backendLogger.error("[qdrant-search-health]", { ...health });
        }
        return health;
      })
      .finally(() => {
        monitorInFlight = null;
      });
    return monitorInFlight;
  };
  const maintainSnapshots = Effect.suspend(() => {
    const finishCheck = activity?.beginWorkCheck(
      "qdrant-search-sync:snapshots",
    );
    let didWork = false;
    return attempt(() =>
      logic.maintainSnapshots({
        retention: snapshotRetention,
        intervalMs: snapshotIntervalMs,
      }),
    ).pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          didWork =
            Boolean(result.created) ||
            (Array.isArray(result.removed) && result.removed.length > 0);
          backendLogger.info("[qdrant-search-snapshots]", { ...result });
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => finishCheck?.({ didWork, hasPendingWork: false })),
      ),
    );
  });
  const snapshot = () => {
    snapshotInFlight ??= runBoundaryEffect(maintainSnapshots).finally(() => {
      snapshotInFlight = null;
    });
    return snapshotInFlight;
  };
  return {
    async start() {
      await logic.initializeTarget();
      await namedEntitiesSync.initialize();
      // The stop can come during the two calls above.
      if (!snapshotsEnabled || isStopping()) return;
      snapshotSchedule = runBoundaryEffect(
        attempt(snapshot).pipe(
          Effect.catch((error) =>
            Effect.sync(() =>
              backendLogger.error("[qdrant-search-snapshots]", { error }),
            ),
          ),
          Effect.repeat(
            Schedule.fixed(Math.min(snapshotIntervalMs, 3_600_000)),
          ),
          Effect.asVoid,
        ),
        { signal: lifetime.signal },
      ).catch(() => {});
    },
    async run(rawPayload: unknown = {}) {
      const payload = getWorkerPayload(rawPayload);
      if (payload.action === "status") return logic.status();
      if (payload.action === "health") return monitor();
      if (payload.action === "snapshot") {
        if (!snapshotsEnabled) {
          throw new Error("Qdrant snapshots are disabled");
        }
        return snapshot();
      }
      if (payload.action === "backfill") return runBackfill(payload);
      if (payload.action === "backfill-named-entities") {
        return backfillNamedEntities(payload);
      }
      if (payload.action === "sync-named-entities") {
        return drainNamedEntities("manual");
      }
      if (payload.action === "named-entities-status") {
        return runBoundaryEffect(namedEntitiesSync.status());
      }
      if (payload.action === "recover") {
        if (typeof payload.claimId !== "string")
          throw new Error("Qdrant recovery claimId is required");
        return logic.recover({
          claimId: payload.claimId,
          writersStopped: payload.writersStopped === true,
        });
      }
      if (payload.action && payload.action !== "drain") {
        throw new Error("Unknown Qdrant sync action");
      }
      return drain();
    },
    async stop() {
      lifetime.abort();
      await Promise.allSettled([
        snapshotSchedule,
        inFlight,
        backfillInFlight,
        monitorInFlight,
        snapshotInFlight,
        namedEntitiesDrainInFlight,
        namedEntitiesBackfillInFlight,
      ]);
    },
  };
}
