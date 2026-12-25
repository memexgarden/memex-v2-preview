import { resolveFunctionsEndpoint } from "@app/common/features/core/utils/instance/function-endpoint";
import { captureBackendSentryException } from "../../../core/errors/process-error-handler";
import { runBoundaryEffect } from "../../../core/utils/boundary-effect";
import {
  SaveContentBulkImportWorkerLogic,
  type SaveContentBulkImportCall,
  type SaveContentBulkImportResult,
} from "../../../save-content-bulk-import/logic/save-content-bulk-import-worker-logic";
import { SaveContentBulkImportWorkerService } from "../../../save-content-bulk-import/services/save-content-bulk-import-worker-service";
import { SaveContentBulkImportStorage } from "../../../save-content-bulk-import/storage/save-content-bulk-import-storage";
import {
  getWorkerPayload,
  parsePositiveInteger,
  type BackgroundWorkerActivityReporter,
} from "../../types";
import { createRunnerLogger } from "../../utils/runner-logger";
import {
  createWorkerDatabaseClient,
  createWorkerFunctionDeps,
  getRequiredEnv,
} from "../dependencies";
import { createDirectWork } from "../../../core/utils/direct-work";

const RUNNER_NAME = "save-content-bulk-import";
const DEFAULT_CONCURRENCY = 100;

function createWorkerLogic(
  concurrency: number,
): SaveContentBulkImportWorkerLogic {
  const db = createWorkerDatabaseClient();
  const apiUrl = getRequiredEnv("MEMEX_API_URL");
  return new SaveContentBulkImportWorkerLogic({
    storage: new SaveContentBulkImportStorage({ db }),
    service: new SaveContentBulkImportWorkerService({
      functionUrl:
        process.env.SAVE_CONTENT_ENTITY_FUNCTION_URL?.trim() ||
        `${resolveFunctionsEndpoint(apiUrl, process.env.MEMEX_FUNCTIONS_URL)}/save-content-entity`,
      serviceRoleKey: getRequiredEnv("MEMEX_SERVICE_ROLE_KEY"),
      workerServiceToken: getRequiredEnv("BACKGROUND_WORKER_SERVICE_TOKEN"),
      fetch: globalThis.fetch.bind(globalThis),
    }),
    functionDeps: createWorkerFunctionDeps({
      db,
      requestUrl: `${apiUrl.replace(/\/+$/g, "")}/background-workers/${RUNNER_NAME}`,
    }),
    concurrency,
  });
}

function parseParentRequestId(payload: unknown): string {
  const { parentRequestId } = getWorkerPayload(payload);
  if (typeof parentRequestId !== "string" || !parentRequestId.trim()) {
    throw new Error("Save content bulk import needs parentRequestId");
  }
  return parentRequestId.trim();
}

export function createSaveContentBulkImportRunner({
  activity,
  consoleLike,
  createLogic = createWorkerLogic,
}: {
  activity?: BackgroundWorkerActivityReporter;
  consoleLike?: Pick<Console, "log" | "warn" | "error">;
  createLogic?: (
    concurrency: number,
  ) => Pick<
    SaveContentBulkImportWorkerLogic,
    "endOldImports" | "listUnfinishedImports" | "processImport"
  >;
} = {}) {
  const logger = createRunnerLogger(consoleLike);
  const concurrency = parsePositiveInteger(
    process.env.SAVE_CONTENT_BULK_IMPORT_CONCURRENCY,
    DEFAULT_CONCURRENCY,
  );
  const logic = createLogic(concurrency);
  const stopping = new AbortController();

  const work = createDirectWork<
    SaveContentBulkImportCall,
    SaveContentBulkImportResult
  >({
    runnerName: RUNNER_NAME,
    // The logic limits the items of all imports together.
    concurrency: Number.MAX_SAFE_INTEGER,
    keyOf: ({ parentRequestId }) => parentRequestId,
    run: (call) => logic.processImport(call),
    activity,
  });

  async function runImport(call: SaveContentBulkImportCall) {
    const result = await work.submit(call);
    logger.info("[save-content-bulk-import-runner] import completed", {
      ...call,
      ...result,
    });
    return result;
  }

  async function reportRecoveryFailure(error: unknown): Promise<void> {
    if (stopping.signal.aborted) return;
    logger.error("[save-content-bulk-import-runner] recovery failed", {
      error,
    });
    await captureBackendSentryException(error, {
      context: "save-content-bulk-import:recovery",
    });
  }

  async function resumeUnfinishedImports(): Promise<void> {
    const parentRequestIds = await runBoundaryEffect(
      logic.listUnfinishedImports(),
    );
    for (const parentRequestId of parentRequestIds) {
      void runImport({ parentRequestId, recovery: true }).catch(
        reportRecoveryFailure,
      );
    }
  }

  return {
    async start() {
      await resumeUnfinishedImports().catch(reportRecoveryFailure);
      await runBoundaryEffect(logic.endOldImports(), {
        signal: stopping.signal,
      }).catch(reportRecoveryFailure);
    },
    async stop() {
      stopping.abort();
      await work.stop();
    },
    async run(payload: unknown = {}) {
      return runImport({
        parentRequestId: parseParentRequestId(payload),
        recovery: false,
      });
    },
  };
}
