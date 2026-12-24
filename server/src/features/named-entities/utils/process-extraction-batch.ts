import { Effect } from "effect";
import type { BackendServicesModules } from "../../core/types";
import { getErrorMessage } from "../../core/utils/error-message";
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
import { fromPromise } from "./from-promise";
import type {
  ExtractionBatchJobRow,
  NamedEntityIndexingJobRow,
} from "./named-entity-indexing-types";
import { buildStagedMentionRows } from "./staged-mentions";
import type { NamedEntityIndexingStorageInterface } from "../storage/types";

export function processExtractionBatch({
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
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const units = parseBatchUnits(batchJob.units);
    const startedAt = Date.now();
    const timing = { logger, logging: batchLogging, job, batchJob, units };
    logExtractionBatchTiming({ ...timing, status: "started" });
    yield* fromPromise(() =>
      storage.updateExtractionBatchJob(batchJob.id, {
        status: "running",
        started_at: new Date().toISOString(),
        finished_at: null,
      }),
    );
    yield* fromPromise(() => storage.clearStagedMentions(batchJob.id));

    const extraction = fromPromise((signal) =>
      extractNamedEntityBatch({
        openRouter,
        contentType,
        batch: units,
        signal,
      }),
    ).pipe(
      Effect.tapError((error) =>
        Effect.gen(function* () {
          const errorMessage = yield* fromPromise(() => getErrorMessage(error));
          logExtractionBatchTiming({
            ...timing,
            status: "failed",
            durationMs: Date.now() - startedAt,
            errorMessage,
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
        }),
      ),
    );

    // A stop gives up the request, but an answer costs credits: it is stored.
    const mentions = yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const extracted = yield* restore(extraction);
        const rows = buildStagedMentionRows({
          job,
          batchJob,
          units,
          mentions: extracted,
        });
        if (rows.length > 0) {
          yield* fromPromise(() => storage.insertStagedMentions(rows));
        }
        yield* fromPromise(() =>
          storage.updateExtractionBatchJob(batchJob.id, {
            status: "completed",
            finished_at: new Date().toISOString(),
            last_error: null,
            next_retry_at: null,
          }),
        );
        return extracted;
      }),
    );
    logExtractionBatchTiming({
      ...timing,
      status: "completed",
      durationMs: Date.now() - startedAt,
      mentionCount: mentions.length,
    });
  });
}
