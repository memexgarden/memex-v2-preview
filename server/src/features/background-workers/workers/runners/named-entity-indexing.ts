import { Effect } from "effect";
import { backendLogger } from "../../../core/live/backend-logger";
import { createNamedEntityIndexingWorkflow } from "../../../core/live/workflows";
import type { WorkOwnershipServiceInterface } from "../../../core/services/types";
import { runBoundaryEffect } from "../../../core/utils/boundary-effect";
import {
  createWorkerDatabaseClient,
  createWorkerFunctionDeps,
} from "../dependencies";
import {
  createDirectWork,
  WorkerStoppingError,
} from "../../../core/utils/direct-work";
import {
  getWorkerPayload,
  parsePositiveInteger,
  type BackgroundWorkerActivityReporter,
} from "../../types";

const RUNNER_NAME = "named-entity-indexing";
const DEFAULT_JOB_LIMIT = 10;
const DEFAULT_BATCH_CONCURRENCY = 20;

type NamedEntityIndexing = Pick<
  ReturnType<typeof createNamedEntityIndexingWorkflow>,
  "indexJob" | "listUnfinishedJobIds"
>;

type RunnerWork = {
  indexing: NamedEntityIndexing;
  workOwnership: WorkOwnershipServiceInterface;
};

function createLiveWork(jobLimit: number): RunnerWork {
  const deps = createWorkerFunctionDeps({
    db: createWorkerDatabaseClient(),
    requestUrl: `http://localhost/background-workers/${RUNNER_NAME}`,
  });
  const batchConcurrency = parsePositiveInteger(
    process.env.NAMED_ENTITY_EXTRACTION_BATCH_CONCURRENCY,
    DEFAULT_BATCH_CONCURRENCY,
  );
  return {
    indexing: createNamedEntityIndexingWorkflow(deps, {
      extractionRequestConcurrency: jobLimit * batchConcurrency,
    }),
    workOwnership: deps.services.workOwnership,
  };
}

export function createNamedEntityIndexingRunner({
  activity,
  createWork = createLiveWork,
}: {
  activity?: BackgroundWorkerActivityReporter;
  createWork?: (jobLimit: number) => RunnerWork;
} = {}) {
  const jobLimit = parsePositiveInteger(
    process.env.NAMED_ENTITY_EXTRACTION_JOB_LIMIT,
    DEFAULT_JOB_LIMIT,
  );
  const { indexing, workOwnership } = createWork(jobLimit);
  const stopping = new AbortController();
  let recovery: Promise<void> | null = null;

  const work = createDirectWork({
    runnerName: RUNNER_NAME,
    concurrency: jobLimit,
    activity,
    keyOf: (input: { jobId: string; isRecovery: boolean }) => input.jobId,
    run: ({ jobId, isRecovery }) => {
      const key = `${RUNNER_NAME}:${jobId}`;
      const job = indexing.indexJob(jobId);
      return isRecovery
        ? Effect.map(workOwnership.runIfFree(key, job), (owned) =>
            owned.acquired ? owned.result : "owned_elsewhere",
          )
        : workOwnership.hold(key, job);
    },
  });

  async function recover(): Promise<void> {
    const finishCheck = activity?.beginWorkCheck(RUNNER_NAME);
    try {
      const jobIds = await runBoundaryEffect(indexing.listUnfinishedJobIds(), {
        signal: stopping.signal,
      });
      backendLogger.info("[named-entity-indexing-runner] recovery started", {
        jobCount: jobIds.length,
      });
      for (const jobId of jobIds) {
        work.submit({ jobId, isRecovery: true }).catch((error: unknown) => {
          reportRecoveryError(error, jobId);
        });
      }
    } catch (error) {
      reportRecoveryError(error);
    } finally {
      finishCheck?.();
    }
  }

  function reportRecoveryError(error: unknown, jobId?: string): void {
    if (stopping.signal.aborted || error instanceof WorkerStoppingError) return;
    backendLogger.error("[named-entity-indexing-runner] recovery failed", {
      jobId,
      error,
    });
  }

  return {
    async start() {
      recovery = recover();
    },
    async run(payload: unknown) {
      const { jobId } = getWorkerPayload(payload);
      if (typeof jobId !== "string" || !jobId) {
        throw new Error("Named entity indexing needs a jobId");
      }
      return { outcome: await work.submit({ jobId, isRecovery: false }) };
    },
    async stop() {
      stopping.abort();
      await Promise.all([recovery, work.stop()]);
    },
  };
}
