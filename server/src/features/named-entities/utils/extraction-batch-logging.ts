import type { BackendServicesModules } from "../../core/services/types";
import type { ExtractionUnit } from "../types";
import type {
  ExtractionBatchJobRow,
  NamedEntityIndexingJobRow,
} from "./named-entity-indexing-types";

export type ExtractionBatchLogging = { isVitest: boolean; verbose: boolean };

function summarizeExtractionUnitForTimeoutLog(
  unit: ExtractionUnit,
): Record<string, unknown> {
  return {
    unitId: unit.unitId,
    searchChunkId: unit.searchChunkId,
    selectorContentEntityId: unit.selectorContentEntityId,
    chars: unit.text.length,
  };
}

export function logExtractionBatchTimeout(params: {
  logger: BackendServicesModules["logger"];
  job: NamedEntityIndexingJobRow;
  contentType: string;
  batchJob: ExtractionBatchJobRow;
  units: ExtractionUnit[];
}): void {
  params.logger.warn("Named entity extraction batch timed out", {
    contentEntityId: params.job.entity_id,
    parentJobId: params.job.id,
    indexingGenerationId: params.job.indexing_generation_id,
    batchJobId: params.batchJob.id,
    batchIndex: params.batchJob.batch_index,
    contentType: params.contentType,
    attempt: params.batchJob.attempts + 1,
    maxAttempts: params.batchJob.max_attempts,
    unitCount: params.units.length,
    charCount: params.units.reduce(
      (total, unit) => total + unit.text.length,
      0,
    ),
    units: params.units.map(summarizeExtractionUnitForTimeoutLog),
  });
}

function getExtractionBatchCharCount(units: ExtractionUnit[]): number {
  return units.reduce((total, unit) => total + unit.text.length, 0);
}

export function logExtractionBatchTiming(params: {
  logging: ExtractionBatchLogging;
  logger: BackendServicesModules["logger"];
  job: NamedEntityIndexingJobRow;
  batchJob: ExtractionBatchJobRow;
  units: ExtractionUnit[];
  status: "started" | "completed" | "failed";
  durationMs?: number;
  mentionCount?: number;
  errorMessage?: string;
}): void {
  if (
    params.logging.isVitest ||
    (params.status !== "failed" && !params.logging.verbose)
  ) {
    return;
  }
  params.logger.warn("Named entity extraction batch timing", {
    status: params.status,
    contentEntityId: params.job.entity_id,
    parentJobId: params.job.id,
    indexingGenerationId: params.job.indexing_generation_id,
    batchJobId: params.batchJob.id,
    batchIndex: params.batchJob.batch_index,
    attempt: params.batchJob.attempts + 1,
    maxAttempts: params.batchJob.max_attempts,
    unitCount: params.units.length,
    charCount: getExtractionBatchCharCount(params.units),
    durationMs: params.durationMs,
    mentionCount: params.mentionCount,
    errorMessage: params.errorMessage,
  });
}
