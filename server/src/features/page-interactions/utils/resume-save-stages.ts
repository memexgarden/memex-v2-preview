import { Effect } from "effect";
import type { ContentProcessingRequestRow } from "../../content-processing/types";
import { getErrorMessage } from "../../core/utils/error-message";
import { withForcedRetryProcessing } from "../../core/utils/with-forced-retry-processing";
import type { SaveContentEntityWithProcessingRequestOperation } from "../logic/types";
import { assertSaveContentItemReplayPayload } from "./assert-save-content-item-replay-payload";
import {
  BACKGROUND_TRANSCRIPTION_WAIT,
  scheduleSavedContentEnrichment,
} from "./finalize-save-content-entity";
import { getFailureFallbackEntity } from "./get-failure-fallback-entity";
import { getFailureTrackingEntityId } from "./get-failure-tracking-entity-id";
import { isDrawingSelectorSave } from "./is-drawing-selector-save";
import { isStoredContentEntityIndexingDone } from "./is-stored-content-entity-indexing-done";
import { queueSaveContentMediaTranscription } from "./queue-save-content-media-transcription";
import type {
  FunctionHandlerDeps,
  SavedContentEntity,
  SaveContentInput,
  SaveContentItemInput,
} from "./save-content-entity-shared";
import { autoTagSavedContent } from "./start-save-content-auto-tagging";

type ResumeParams = {
  /** The dependencies of the user who saved the content. */
  deps: FunctionHandlerDeps;
  request: ContentProcessingRequestRow;
};

function attempt<T>(work: () => Promise<T>): Effect.Effect<T, unknown> {
  return Effect.tryPromise({ try: work, catch: (error) => error });
}

function readPayload(
  request: ContentProcessingRequestRow,
): Effect.Effect<SaveContentItemInput, Error> {
  return Effect.try({
    try: () => {
      const payload: unknown = request.original_payload;
      assertSaveContentItemReplayPayload(payload);
      return payload;
    },
    catch: (cause) =>
      new Error(
        "This save was interrupted and cannot continue by itself. Save the item again to retry.",
        { cause },
      ),
  });
}

function requireSavedContent(request: ContentProcessingRequestRow) {
  const { content_entity_id: contentEntityId, content_type: contentType } =
    request;
  return contentEntityId && contentType
    ? Effect.succeed({ contentEntityId, contentType })
    : Effect.fail(
        new Error(
          "This save was interrupted before its content was stored. Save the item again to retry.",
        ),
      );
}

/** Runs the whole save again. The row holds its input, but no fetched content. */
export function resumeSaveFetch({
  deps,
  request,
  save,
}: ResumeParams & {
  save: SaveContentEntityWithProcessingRequestOperation;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const payload = yield* readPayload(request);
    const claimed = yield* attempt(() =>
      deps.storage.contentProcessing.updateRequestIfUnchanged({
        requestId: request.id,
        updatedAt: request.updated_at,
        patch: {
          fetch_status: "running",
          fetch_attempts: request.fetch_attempts + 1,
          fetch_started_at: new Date().toISOString(),
        },
      }),
    );
    if (!claimed) return;
    yield* attempt(() =>
      save({
        payload: withForcedRetryProcessing(payload),
        deps,
        processingRequestId: request.id,
      }),
    ).pipe(
      Effect.tapError((error) => recordSaveFailure({ deps, request, error })),
    );
  });
}

export function resumeSaveEnrichment({
  deps,
  request,
}: ResumeParams): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const payload = yield* readPayload(request);
    const { contentEntityId, contentType } =
      yield* requireSavedContent(request);
    // The PDF ingestion reads and indexes the pages in its own jobs.
    if (contentType === "pdf") {
      yield* skipEnrichmentAndIndexing({ deps, request, contentEntityId });
      return;
    }
    // The content can be shared, so its row can belong to nobody.
    const row = yield* attempt(() =>
      deps.storage.autoTagging.getContentEntityRow(contentEntityId),
    );
    if (!row) {
      return yield* Effect.fail(
        new Error("The saved content no longer exists. Save the item again."),
      );
    }
    const entity = {
      ...row.metadata,
      id: contentEntityId,
      type: row.type,
      contentEntityId,
    } as SavedContentEntity;
    const mediaTranscription = yield* attempt(() =>
      queueSaveContentMediaTranscription({
        entity,
        contentType,
        contentEntityId,
        processingRequestId: request.id,
        reason: "update",
        skipBilling: payload.skipBilling,
        authUserId: deps.userId ?? "",
        deps,
      }),
    );
    if (
      !(payload as SaveContentInput).skipEnrichmentScheduling &&
      !isDrawingSelectorSave(entity)
    ) {
      scheduleSavedContentEnrichment({
        payload,
        contentType,
        contentEntityId,
        processingRequestId: request.id,
        enrichReason: "update",
        mediaTranscription,
        deps,
      });
      return;
    }
    if (mediaTranscription.requestIds.length > 0) {
      yield* attempt(() =>
        mediaTranscription.completeParentEnrichment(
          BACKGROUND_TRANSCRIPTION_WAIT,
        ),
      );
      return;
    }
    yield* skipEnrichmentAndIndexing({ deps, request, contentEntityId });
  });
}

function skipEnrichmentAndIndexing({
  deps,
  request,
  contentEntityId,
}: ResumeParams & { contentEntityId: string }): Effect.Effect<void, unknown> {
  const workflow = deps.pageInteractionsRuntimeWorkflow;
  const skip = (stage: "enrichment" | "indexing") =>
    attempt(() =>
      workflow.contentProcessing.markContentProcessingStageSkipped({
        deps,
        requestId: request.id,
        stage,
      }),
    );
  return Effect.gen(function* () {
    yield* skip("enrichment");
    yield* attempt(() =>
      workflow.syncSearchContentUserIds({ deps, contentId: contentEntityId }),
    );
    yield* skip("indexing");
  });
}

export function resumeSaveAutoTagging({
  deps,
  request,
}: ResumeParams): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const { contentEntityId, contentType } =
      yield* requireSavedContent(request);
    if (contentType === "pdf") {
      const isRead = yield* attempt(() =>
        isStoredContentEntityIndexingDone({ deps, contentEntityId }),
      );
      // The PDF ingestion tags the content after it read the pages.
      if (!isRead) return;
    }
    yield* attempt(() =>
      autoTagSavedContent({
        deps,
        contentEntityId,
        contentType,
        processingRequestId: request.id,
        authUserId: deps.userId ?? "",
      }),
    );
  });
}

/** Shows the failed save where the user finds failed links. */
export function recordSaveFailure({
  deps,
  request,
  error,
}: ResumeParams & { error: unknown }): Effect.Effect<void, unknown> {
  return attempt(async () => {
    const payload: unknown = request.original_payload;
    assertSaveContentItemReplayPayload(payload);
    const saved = payload as SaveContentInput;
    const entityId =
      request.content_entity_id ?? getFailureTrackingEntityId(saved);
    if (!entityId) return;
    await deps.pageInteractionsRuntimeWorkflow.failureInbox.recordAsyncIngestionFailure(
      {
        entityId,
        userId: deps.userId,
        fallbackEntity: getFailureFallbackEntity(saved),
        failureCode: "save-content-entity-interrupted",
        failureMessage: await getErrorMessage(error),
      },
    );
  });
}
