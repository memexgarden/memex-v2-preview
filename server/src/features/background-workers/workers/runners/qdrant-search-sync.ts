import { backendLogger } from "../../../core/live/backend-logger";
import { getEnv } from "../../../core/utils/env";
import { BackendSentryService } from "../../../error-handling/services/backend-sentry-service";
import type { BackendSentryCaptureOptions } from "../../../error-handling/types";
import { QdrantNamedEntitiesSyncLogic } from "../../../named-entities/logic/qdrant-named-entities-sync-logic";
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
import {
  createClaimedJobTracker,
  createWorkerScope,
  type WorkerScope,
} from "../worker-scopes";

function parseOptionalNumber(value: unknown): number | undefined {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim().length > 0) {
    return Number(value);
  }
  return undefined;
}

export function createQdrantSearchSyncRunner(
  options: BackgroundWorkerRunnerOptions = {},
) {
  const { activity } = options;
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
      }),
    },
  });
  const namedEntitiesSync = new QdrantNamedEntitiesSyncLogic({
    storage: new QdrantNamedEntitiesSyncStorage({ db }),
    qdrant: createQdrantNamedEntitiesStorage({
      endpoint,
      apiKey,
      collection:
        process.env.QDRANT_NAMED_ENTITIES_COLLECTION?.trim() ||
        DEFAULT_QDRANT_NAMED_ENTITIES_COLLECTION,
      timeoutMs: 120_000,
    }),
    captureBackendSentryException,
  });
  const batchSize = Number(process.env.QDRANT_SYNC_BATCH_SIZE ?? 10);
  const concurrency = Number(process.env.QDRANT_SYNC_CONCURRENCY ?? 10);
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
  const snapshotsEnabled = process.env.QDRANT_SNAPSHOTS_ENABLED === "true";
  const snapshotIntervalMs = Number(
    process.env.QDRANT_SNAPSHOT_INTERVAL_MS ?? 86_400_000,
  );
  const snapshotRetention = Number(process.env.QDRANT_SNAPSHOT_RETENTION ?? 7);
  if (
    !Number.isFinite(snapshotIntervalMs) ||
    snapshotIntervalMs < 60_000 ||
    !Number.isInteger(snapshotRetention) ||
    snapshotRetention < 1 ||
    snapshotRetention > 100
  ) {
    throw new Error("Invalid Qdrant snapshot schedule");
  }
  const activeJobs = createClaimedJobTracker();
  let runnerScope: WorkerScope | null = null;
  let inFlight: ReturnType<QdrantSearchSyncLogic["drain"]> | null = null;
  let backfillInFlight: ReturnType<
    QdrantSearchSyncLogic["runBackfill"]
  > | null = null;
  let monitorInFlight: ReturnType<QdrantSearchSyncLogic["health"]> | null =
    null;
  let snapshotInFlight: ReturnType<
    QdrantSearchSyncLogic["maintainSnapshots"]
  > | null = null;
  let namedEntitiesDrainInFlight: ReturnType<
    QdrantNamedEntitiesSyncLogic["drainQueue"]
  > | null = null;
  let namedEntitiesDrainRequested = false;
  let namedEntitiesBackfillInFlight: ReturnType<
    QdrantNamedEntitiesSyncLogic["backfill"]
  > | null = null;
  let stopping = false;
  let lastProgressAt = 0;
  const drain = () => {
    if (inFlight) return inFlight;
    const finishCheck = activity?.beginWorkCheck("qdrant-search-sync");
    let didWork = false;
    inFlight = activeJobs.runPromise(async (job) => {
      job.addFinalizer(() => {
        inFlight = null;
        finishCheck?.({ didWork, hasPendingWork: false });
      });
      const result = await logic.drain({
        limit: batchSize,
        concurrency,
        refill: true,
        shouldStop: () => stopping,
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
      });
      if (result.claimed) {
        didWork = true;
        backendLogger.info("[qdrant-search-sync]", { ...result });
      }
      return result;
    });
    return inFlight;
  };
  const drainUntilSettled = async () => {
    if (inFlight) {
      await inFlight;
      if (stopping) {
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
    backfillInFlight = activeJobs.runPromise((job) => {
      job.addFinalizer(() => {
        backfillInFlight = null;
        finishCheck?.({ didWork, hasPendingWork: false });
      });
      return logic.runBackfill(input, {
        shouldStop: () => stopping,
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
      });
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
    namedEntitiesDrainInFlight = activeJobs.runPromise(async (job) => {
      job.addFinalizer(() => {
        namedEntitiesDrainInFlight = null;
        const shouldReschedule = namedEntitiesDrainRequested && !stopping;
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
      const result = await namedEntitiesSync.drainQueue({
        shouldStop: () => stopping,
      });
      if (result.processed > 0) {
        didWork = true;
        backendLogger.info("[qdrant-named-entities-sync]", {
          reason,
          ...result,
        });
      }
      return result;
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
    namedEntitiesBackfillInFlight = activeJobs.runPromise(async (job) => {
      job.addFinalizer(() => {
        namedEntitiesBackfillInFlight = null;
        finishCheck?.({ didWork: true, hasPendingWork: false });
      });
      const result = await namedEntitiesSync.backfill({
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
        shouldStop: () => stopping,
      });
      backendLogger.info("[qdrant-named-entities-backfill]", {
        ...result,
      });
      return result;
    });
    return namedEntitiesBackfillInFlight;
  };
  const monitor = () => {
    if (monitorInFlight) return monitorInFlight;
    monitorInFlight = activeJobs.runPromise(async (job) => {
      job.addFinalizer(() => {
        monitorInFlight = null;
      });
      const health = await logic.health();
      if (health.ok) {
        backendLogger.info("[qdrant-search-health]", { ...health });
      } else {
        backendLogger.error("[qdrant-search-health]", { ...health });
      }
      return health;
    });
    return monitorInFlight;
  };
  const snapshot = () => {
    if (snapshotInFlight) return snapshotInFlight;
    const finishCheck = activity?.beginWorkCheck(
      "qdrant-search-sync:snapshots",
    );
    let didWork = false;
    snapshotInFlight = activeJobs.runPromise(async (job) => {
      job.addFinalizer(() => {
        snapshotInFlight = null;
        finishCheck?.({ didWork, hasPendingWork: false });
      });
      const result = await logic.maintainSnapshots({
        retention: snapshotRetention,
        intervalMs: snapshotIntervalMs,
      });
      if (
        Boolean(result.created) ||
        (Array.isArray(result.deleted) && result.deleted.length > 0)
      ) {
        didWork = true;
      }
      backendLogger.info("[qdrant-search-snapshots]", { ...result });
      return result;
    });
    return snapshotInFlight;
  };
  return {
    async start() {
      if (runnerScope && !runnerScope.isStopping) return;
      stopping = false;
      const scope = createWorkerScope();
      runnerScope = scope;
      await scope.registerFinalizer(() => activeJobs.drain());
      await logic.initializeTarget();
      if (scope.isStopping) return;
      await namedEntitiesSync.initialize();
      if (scope.isStopping) return;
      if (snapshotsEnabled) {
        void snapshot().catch((error) =>
          backendLogger.error("[qdrant-search-snapshots]", { error }),
        );
        scope.registerInterval({
          delayMs: Math.min(snapshotIntervalMs, 3_600_000),
          callback: () => {
            void snapshot().catch((error) =>
              backendLogger.error("[qdrant-search-snapshots]", {
                error,
              }),
            );
          },
        });
      }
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
        return namedEntitiesSync.status();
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
      stopping = true;
      namedEntitiesDrainRequested = false;
      const scope = runnerScope;
      runnerScope = null;
      if (scope) {
        await scope.close();
      } else {
        await activeJobs.drain();
      }
    },
  };
}
