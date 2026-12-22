import type { BackendServicesModules } from "../../core/services/types";
import { getErrorMessage } from "../../core/utils/error-message";
import type { NamedEntityIndexingStorageInterface } from "../storage/named-entity-indexing-storage";
import type { ExtractedMention } from "../types";
import {
  extractNamedEntityBatch,
  isNamedEntityExtractionTimeoutError,
} from "./extract-named-entity-batch";
import {
  logExtractionBatchTimeout,
  logExtractionBatchTiming,
  type ExtractionBatchLogging,
} from "./extraction-batch-logging";
import { parseBatchUnits } from "./extraction-batch-units";
import type {
  ExtractionBatchJobRow,
  NamedEntityIndexingJobRow,
} from "./named-entity-indexing-types";
import { buildStagedMentionRows } from "./staged-mentions";

export async function processExtractionBatch({
  storage,
  openRouter,
  logger,
  batchLogging,
  job,
  contentType,
  batchJob,
}: {
  storage: Pick<
    NamedEntityIndexingStorageInterface,
    "updateExtractionBatchJob" | "clearStagedMentions" | "insertStagedMentions"
  >;
  openRouter: Pick<BackendServicesModules["openRouter"], "chat">;
  logger: BackendServicesModules["logger"];
  batchLogging: ExtractionBatchLogging;
  job: NamedEntityIndexingJobRow;
  contentType: string;
  batchJob: ExtractionBatchJobRow;
}): Promise<void> {
  const units = parseBatchUnits(batchJob.units);
  const startedAt = Date.now();
  logExtractionBatchTiming({
    logger,
    logging: batchLogging,
    job,
    batchJob,
    units,
    status: "started",
  });
  await storage.updateExtractionBatchJob(batchJob.id, {
    status: "running",
    started_at: new Date().toISOString(),
    finished_at: null,
    last_error: null,
    next_retry_at: null,
  });

  await storage.clearStagedMentions(batchJob.id);

  let mentions: ExtractedMention[];
  try {
    mentions = await extractNamedEntityBatch({
      openRouter,
      contentType,
      batch: units,
    });
  } catch (error) {
    logExtractionBatchTiming({
      logger,
      logging: batchLogging,
      job,
      batchJob,
      units,
      status: "failed",
      durationMs: Date.now() - startedAt,
      errorMessage: await getErrorMessage(error),
    });
    if (isNamedEntityExtractionTimeoutError(error)) {
      logExtractionBatchTimeout({
        logger,
        job,
        contentType,
        batchJob,
        units,
      });
    }
    throw error;
  }
  const rows = buildStagedMentionRows({ job, batchJob, units, mentions });

  if (rows.length > 0) {
    await storage.insertStagedMentions(rows);
  }

  await storage.updateExtractionBatchJob(batchJob.id, {
    status: "completed",
    finished_at: new Date().toISOString(),
    last_error: null,
    next_retry_at: null,
  });
  logExtractionBatchTiming({
    logger,
    logging: batchLogging,
    job,
    batchJob,
    units,
    status: "completed",
    durationMs: Date.now() - startedAt,
    mentionCount: mentions.length,
  });
}
