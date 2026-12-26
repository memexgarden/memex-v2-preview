import { Effect } from "effect";
import { BACKFILL_QUEUE_SOURCE } from "~/features/auto-tagging/utils/auto-tagging-storage-helpers";
import { ContentProcessingRecoveryLogic } from "~/features/content-processing/logic/content-processing-recovery-logic";
import type { ContentProcessingRequestRow } from "~/features/content-processing/storage/types";
import type { ContentProcessingStage } from "~/features/content-processing/types";
import { getContentProcessingPayloadIdentity } from "~/features/content-processing/utils/create-content-processing-request";
import {
  countStageAttempt,
  markContentProcessingStageFailed,
  markContentProcessingStageFailedAndContinue,
} from "~/features/content-processing/utils/processing-requests";
import { saveContentEntityWithProcessingRequest } from "~/features/page-interactions/logic/save-content-entity-logic";
import { isStoredContentEntityIndexingDone } from "~/features/page-interactions/utils/is-stored-content-entity-indexing-done";
import {
  recordSaveFailure,
  resumeSaveAutoTagging,
  resumeSaveEnrichment,
  resumeSaveFetch,
} from "~/features/page-interactions/utils/resume-save-stages";
import { MEDIA_TRANSCRIPTION_SOURCE } from "~/features/page-interactions/utils/media-transcription-processing-queue";
import {
  SAVE_CONTENT_BULK_IMPORT_ITEM_SOURCE,
  SAVE_CONTENT_BULK_IMPORT_SOURCE,
} from "~/features/page-interactions/utils/save-content-entity-shared";
import {
  areContentEmbeddingsDisabled,
  logContentEmbeddingsDisabledOnce,
} from "~/features/search/indexing/shared/embeddings";
import { getContentEmbeddingConcurrency } from "~/features/search/utils/content-embedding-concurrency";
import { syncAndEmbedContentEntityEffect } from "~/features/search/logic/content-entity-embedding-logic";
import { isObjectRecord } from "~/features/search/utils/finalize-content-indexing";
import { resumeContentIndexingEffect } from "~/features/search/utils/resume-content-indexing";
import type { FunctionHandlerDeps } from "../handlers/types";
import { attempt } from "../utils/attempt";

/**
 * Stages hand work to the background. The recovery of one request collects
 * that work, so the next stage and the next request start after it.
 */
function createTaskCollector(
  deps: FunctionHandlerDeps,
  processingRequestId: string,
) {
  const tasks = new Set<Promise<unknown>>();
  const tracker: NonNullable<FunctionHandlerDeps["backgroundTaskTracker"]> = {
    track: (entry) => {
      deps.backgroundTaskTracker?.track(entry);
      const { promise, functionName, contextLabel } = entry;
      const task = promise
        .catch((error: unknown) => {
          deps.services.backendSentry.captureException(error, {
            context: "content-processing-recovery:background-task",
            extras: { processingRequestId, functionName, contextLabel },
          });
        })
        .finally(() => tasks.delete(task));
      tasks.add(task);
    },
  };
  const finish = Effect.promise(async () => {
    while (tasks.size > 0) await Promise.all(tasks);
  });
  return { tracker, finish };
}

// The backfill and the media transcription have no save behind them, and a bulk
// import is only a parent. Their own runners recover them.
const excludedSources = [
  MEDIA_TRANSCRIPTION_SOURCE,
  BACKFILL_QUEUE_SOURCE,
  SAVE_CONTENT_BULK_IMPORT_SOURCE,
];

export function createContentProcessingRecoveryLogic(
  deps: FunctionHandlerDeps,
): ContentProcessingRecoveryLogic {
  const asOwner = (request: ContentProcessingRequestRow) => ({
    ...deps,
    userId: request.user_id,
    isServiceRequest: true,
  });
  const resumeStage = (
    request: ContentProcessingRequestRow,
    stage: ContentProcessingStage,
  ): Effect.Effect<void, unknown> => {
    const { tracker, finish } = createTaskCollector(deps, request.id);
    // Nested handlers create fresh dependencies. Keep their work in this stage
    // so recovery cannot start indexing while enrichment is already doing it.
    const invoke = deps.invokeRegisteredFunction;
    const stageDeps: FunctionHandlerDeps = {
      ...asOwner(request),
      backgroundTaskTracker: tracker,
      invokeRegisteredFunction: invoke
        ? (name, input, options) =>
            invoke(name, input, { ...options, backgroundTaskTracker: tracker })
        : undefined,
    };
    const params = { request, deps: stageDeps };
    const resume = () => {
      switch (stage) {
        case "fetch":
          return resumeSaveFetch({
            ...params,
            save: saveContentEntityWithProcessingRequest,
          });
        case "enrichment":
          return resumeSaveEnrichment(params);
        case "indexing":
          return resumeSaveIndexing(params);
        case "auto_tagging":
          return resumeSaveAutoTagging(params);
      }
    };
    return resume().pipe(Effect.ensuring(finish));
  };

  return new ContentProcessingRecoveryLogic({
    storage: {
      contentProcessing: deps.storage.contentProcessing,
      search: deps.storage.search,
    },
    services: {
      backendSentry: deps.services.backendSentry,
      logger: deps.services.logger,
      workOwnership: deps.services.workOwnership,
    },
    concurrency: getContentEmbeddingConcurrency(
      deps.services.contentEmbeddingConcurrency,
    ),
    sources: {
      excluded: excludedSources,
      bulkImportItem: SAVE_CONTENT_BULK_IMPORT_ITEM_SOURCE,
    },
    areEmbeddingsDisabled: () => {
      const disabled = areContentEmbeddingsDisabled();
      if (disabled) {
        logContentEmbeddingsDisabledOnce({
          context: "content-processing-recovery",
          logger: deps.services.logger,
        });
      }
      return disabled;
    },
    resumeStage,
    failStage: (request, stage, error) =>
      Effect.tryPromise({
        try: () => {
          // Failed tagging must not stop the indexing of the content.
          const markFailed =
            stage === "auto_tagging"
              ? markContentProcessingStageFailedAndContinue
              : markContentProcessingStageFailed;
          return markFailed({ deps, requestId: request.id, stage, error });
        },
        catch: (cause) => cause,
      }).pipe(
        Effect.andThen(
          recordSaveFailure({ deps: asOwner(request), request, error }),
        ),
      ),
    isWaitingForPdf: ({ content_entity_id: contentEntityId, content_type }) =>
      contentEntityId && content_type === "pdf"
        ? deps.storage.pageInteractions.hasUnfinishedPdfIngestionJob(
            contentEntityId,
          )
        : Effect.succeed(false),
    isSavedWithoutTags: (request) => {
      const isSaved = [
        request.fetch_status,
        request.enrichment_status,
        request.indexing_status,
      ].every((status) => ["completed", "skipped"].includes(status));
      const contentEntityId = request.content_entity_id;
      // The save of a PDF skips the stages that its own jobs do.
      return isSaved && contentEntityId && request.content_type === "pdf"
        ? attempt(() =>
            isStoredContentEntityIndexingDone({ deps, contentEntityId }),
          )
        : Effect.succeed(isSaved);
    },
    isReplaced: (request) => {
      const identity = getContentProcessingPayloadIdentity(
        request.original_payload,
      );
      return deps.storage.contentProcessing.hasNewerSave({
        request,
        // The URL of a highlight or a note is that of its page.
        identity: ["selector", "annotation"].includes(identity?.type ?? "")
          ? null
          : identity,
        excludedSources,
      });
    },
    recordFailure: (request, error) =>
      recordSaveFailure({ deps: asOwner(request), request, error }),
    embedPendingEntity: ({ entityId, userId }) =>
      syncAndEmbedContentEntityEffect({
        deps,
        entityId,
        billingUserId: userId,
        embedPendingChunks: true,
        errorLabel: "Recovery content embedding error:",
      }),
  });
}

function resumeSaveIndexing(params: {
  request: ContentProcessingRequestRow;
  deps: FunctionHandlerDeps;
}): Effect.Effect<void, unknown> {
  const { deps, request } = params;
  return Effect.gen(function* () {
    // Only a new indexing run counts itself. Finishing a stored one must count
    // too, or a crash there could repeat without end.
    if (
      isObjectRecord(request.result_payload) &&
      request.result_payload.indexingCheckpoint
    ) {
      yield* countStageAttempt({
        deps,
        requestId: request.id,
        stage: "indexing",
      });
    }
    const resumed = yield* resumeContentIndexingEffect({
      deps,
      processingRequestId: request.id,
    });
    if (!resumed) {
      const current = yield* attempt(() =>
        deps.storage.contentProcessing.loadRequest(request.id),
      );
      // The indexing ended by itself after the recovery read the request.
      if (
        current &&
        (current.overall_status !== "running" ||
          !["pending", "running"].includes(current.indexing_status))
      ) {
        return;
      }
      return yield* Effect.fail(
        new Error("The saved content no longer exists. Save the item again."),
      );
    }
  });
}
