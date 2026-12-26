import {
  AutoTaggingBackfillLogic,
  type AutoTaggingBackfillCall,
  type AutoTaggingBackfillResult,
} from "../../../auto-tagging/logic/auto-tagging-backfill-logic";
import { captureBackendSentryException } from "../../../core/errors/process-error-handler";
import { runBoundaryEffect } from "../../../core/utils/boundary-effect";
import {
  getWorkerPayload,
  parsePositiveInteger,
  type BackgroundWorkerActivityReporter,
} from "../../types";
import { createRunnerLogger } from "../../utils/runner-logger";
import {
  createWorkerDatabaseClient,
  createWorkerFunctionDeps,
} from "../dependencies";
import { createDirectWork } from "../../../core/utils/direct-work";

const RUNNER_NAME = "auto-tagging-backfill";
const DEFAULT_CONCURRENCY = 100;

function createWorkerLogic(concurrency: number): AutoTaggingBackfillLogic {
  return new AutoTaggingBackfillLogic({
    functionDeps: createWorkerFunctionDeps({
      db: createWorkerDatabaseClient(),
      requestUrl: `http://localhost/background-workers/${RUNNER_NAME}`,
    }),
    concurrency,
  });
}

function parseBatchId(payload: unknown): string {
  const { batchId } = getWorkerPayload(payload);
  if (typeof batchId !== "string" || !batchId.trim()) {
    throw new Error("Auto-tagging backfill needs batchId");
  }
  return batchId.trim();
}

export function createAutoTaggingBackfillRunner({
  activity,
  consoleLike,
  createLogic = createWorkerLogic,
}: {
  activity?: BackgroundWorkerActivityReporter;
  consoleLike?: Pick<Console, "log" | "warn" | "error">;
  createLogic?: (
    concurrency: number,
  ) => Pick<
    AutoTaggingBackfillLogic,
    "listUnfinishedBackfills" | "processBackfill"
  >;
} = {}) {
  const logger = createRunnerLogger(consoleLike);
  const logic = createLogic(
    parsePositiveInteger(
      process.env.AUTO_TAGGING_BACKFILL_CONCURRENCY,
      DEFAULT_CONCURRENCY,
    ),
  );
  let stopped = false;

  const work = createDirectWork<
    AutoTaggingBackfillCall,
    AutoTaggingBackfillResult
  >({
    runnerName: RUNNER_NAME,
    // The logic limits the items of all backfills together.
    concurrency: Number.MAX_SAFE_INTEGER,
    keyOf: ({ batchId }) => batchId,
    run: (call) => logic.processBackfill(call),
    activity,
  });

  async function runBackfill(call: AutoTaggingBackfillCall) {
    const result = await work.submit(call);
    logger.info("[auto-tagging-backfill-runner] backfill completed", {
      ...call,
      ...result,
    });
    return result;
  }

  async function reportRecoveryFailure(error: unknown): Promise<void> {
    if (stopped) return;
    logger.error("[auto-tagging-backfill-runner] recovery failed", { error });
    await captureBackendSentryException(error, {
      context: "auto-tagging-backfill:recovery",
    });
  }

  async function resumeUnfinishedBackfills(): Promise<void> {
    const batchIds = await runBoundaryEffect(logic.listUnfinishedBackfills());
    for (const batchId of batchIds) {
      void runBackfill({ batchId, recovery: true }).catch(
        reportRecoveryFailure,
      );
    }
  }

  return {
    async start() {
      await resumeUnfinishedBackfills().catch(reportRecoveryFailure);
    },
    async stop() {
      stopped = true;
      await work.stop();
    },
    async run(payload: unknown = {}) {
      return runBackfill({ batchId: parseBatchId(payload), recovery: false });
    },
  };
}
