import { Effect } from "effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { reportAsyncEnrichmentIssue } from "../../core/utils/async-enrichment-error-reporting";
import { getErrorMessage } from "../../core/utils/error-message";
import { fetchWithInFilter } from "../indexing/shared/in-filter";
import type {
  IndexContentPayload,
  IndexContentResult,
} from "../utils/index-content-worker";
import {
  fetchIndexingRow,
  normalizeIndexContentPayload,
} from "../indexing/shared/target";
import type { ContentEntityRow } from "../../core/utils/content-entity";
import { ContentProcessingPendingError } from "../../content-processing/types";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { holdContentProcessingEffect } from "../../core/utils/content-processing-ownership";
import {
  finalizeContentIndexing,
  INDEXING_DONE_STATUS,
  isObjectRecord,
} from "../utils/finalize-content-indexing";
import { backgroundWorkerServiceAuth } from "../../core/utils/background-worker-service-auth";

export type {
  IndexContentPayload,
  IndexContentResult,
} from "../utils/index-content-worker";

export const indexContentOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  oauthExposure: false,
  serviceAuth: backgroundWorkerServiceAuth,
};

const QUOTED_TWEET_INDEX_POLL_INTERVAL_MS = 5_000;
const QUOTED_TWEET_INDEX_POLL_TIMEOUT_MS = 5 * 60 * 1_000;

function getQuotedContentEntityId(row: ContentEntityRow): string | null {
  if (!isObjectRecord(row.metadata)) {
    return null;
  }

  if (
    row.type === "twitter" &&
    typeof row.metadata.quote_tweet === "string" &&
    row.metadata.quote_tweet.trim().length > 0
  ) {
    return row.metadata.quote_tweet;
  }

  if (
    row.type === "linkedin" &&
    typeof row.metadata.quote_post === "string" &&
    row.metadata.quote_post.trim().length > 0
  ) {
    return row.metadata.quote_post;
  }

  return null;
}

function waitForQuotedContentIndexing(params: {
  deps: FunctionHandlerDeps;
  quotedContentEntityId: string;
}): Effect.Effect<void, unknown> {
  const { deps, quotedContentEntityId } = params;
  return Effect.gen(function* () {
    const deadline = Date.now() + QUOTED_TWEET_INDEX_POLL_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const row = yield* attempt(() =>
        fetchIndexingRow(deps, quotedContentEntityId),
      );
      if (row?.lifecycle_status === INDEXING_DONE_STATUS) return;
      yield* Effect.sleep(QUOTED_TWEET_INDEX_POLL_INTERVAL_MS);
    }
    yield* Effect.fail(
      new Error(
        `Timed out waiting for quoted content ${quotedContentEntityId} indexing completion`,
      ),
    );
  });
}

function attachQuotedContentSelectorsToRoot(params: {
  deps: FunctionHandlerDeps;
  rootContentEntityId: string;
  quotedContentEntityId: string;
}): Effect.Effect<void, unknown> {
  const { deps, rootContentEntityId, quotedContentEntityId } = params;
  const { pageInteractions, search } = deps.storage;
  const isId = (id: unknown): id is string =>
    typeof id === "string" && id.trim().length > 0;
  return Effect.gen(function* () {
    yield* waitForQuotedContentIndexing(params);
    yield* attempt(() =>
      pageInteractions.upsertContentEntityRelationship({
        sourceContentId: rootContentEntityId,
        targetContentId: quotedContentEntityId,
        relationshipType: "reference",
      }),
    );
    yield* attempt(() =>
      deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds({
        deps,
        contentId: quotedContentEntityId,
      }),
    );

    const sourceIds = new Set(
      (yield* attempt(() =>
        search.getRelationshipSources(quotedContentEntityId),
      )).filter(isId),
    );
    if (sourceIds.size === 0) return;
    const selectorRows = yield* attempt(() =>
      fetchWithInFilter({
        ids: [...sourceIds],
        fetchByIds: async (ids) =>
          (await search.getSelectorRows(ids)).map(({ id }) => ({ id })),
      }),
    );
    const selectorIds = new Set(selectorRows.map(({ id }) => id).filter(isId));
    yield* Effect.forEach(
      selectorIds,
      (selectorId) =>
        attempt(() =>
          pageInteractions.upsertContentEntityRelationship({
            sourceContentId: selectorId,
            targetContentId: rootContentEntityId,
          }),
        ),
      { discard: true },
    );
  });
}

function scheduleQuotedContentSelectorsAttachment(params: {
  deps: FunctionHandlerDeps;
  rootContentEntityId: string;
  quotedContentEntityId: string;
  contentType: string;
  userId?: string | null;
}): void {
  const { deps, rootContentEntityId, quotedContentEntityId } = params;
  const promise = runBoundaryEffect(
    attachQuotedContentSelectorsToRoot(params).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          reportAsyncEnrichmentIssue({
            backendSentry: deps.services.backendSentry,
            error,
            contentType: params.contentType,
            stage: "quoted-content-selector-attachment",
            entityId: rootContentEntityId,
            userId: params.userId,
            extras: { quotedContentEntityId },
          });
          deps.services.logger.warn(
            "Quoted content selector attachment did not complete",
            { rootContentEntityId, quotedContentEntityId, error },
          );
        }),
      ),
    ),
  );

  deps.backgroundTaskTracker?.track({
    functionName: "index-content",
    promise,
    contextLabel: "index-content:quoted-content-selector-attachment",
    payload: { rootContentEntityId, quotedContentEntityId },
  });
  deps.services.edgeRuntime.getWaitUntil()?.(promise);
}

const loadWorker = attempt(() => import("../utils/index-content-worker.js"));

/**
 * Both runtimes set `isServiceRequest: false` for a request that authenticated
 * as a user. Such a caller may reindex an entity they own, and every other
 * payload field is reserved for internal callers.
 */
async function scopeIndexRequestToCaller(
  payload: IndexContentPayload,
  deps: FunctionHandlerDeps,
): Promise<IndexContentPayload | null> {
  const { entityId, force } = normalizeIndexContentPayload(payload);
  const row = entityId ? await fetchIndexingRow(deps, entityId) : null;
  if (!deps.userId || row?.user_id !== deps.userId) {
    return null;
  }

  return { content_entity_id: entityId, force };
}

export function indexContent(
  requestPayload: IndexContentPayload,
  deps: FunctionHandlerDeps,
  options?: { signal?: AbortSignal },
): Promise<IndexContentResult> {
  // The signal does not interrupt the Effect. It only stops later steps, so
  // that the request always gets a final state.
  return runBoundaryEffect(indexContentEffect(requestPayload, deps, options));
}

export function indexContentEffect(
  requestPayload: IndexContentPayload,
  deps: FunctionHandlerDeps,
  options?: { signal?: AbortSignal },
): Effect.Effect<IndexContentResult, unknown> {
  return Effect.gen(function* () {
    const payload =
      deps.isServiceRequest === false
        ? yield* attempt(() => scopeIndexRequestToCaller(requestPayload, deps))
        : requestPayload;
    if (!payload) {
      return { success: true, message: "Content not found" };
    }

    return yield* holdContentProcessingEffect({
      deps,
      requestId: (payload as { processing_request_id?: string })
        .processing_request_id,
      work: indexAuthorizedContent(payload, deps, options),
    });
  });
}

type IndexContentTarget = {
  payload: IndexContentPayload;
  deps: FunctionHandlerDeps;
  entityId?: string;
  processingRequestId?: string;
  userId?: string | null;
};

function indexAuthorizedContent(
  payload: IndexContentPayload,
  deps: FunctionHandlerDeps,
  options?: { signal?: AbortSignal },
): Effect.Effect<IndexContentResult, unknown> {
  const fields = payload as IndexContentPayload & {
    user_id?: string;
    entity_id?: string;
    content_entity_id?: string;
    processing_request_id?: string;
  };
  const target: IndexContentTarget = {
    payload,
    deps,
    entityId: fields.entity_id ?? fields.content_entity_id,
    processingRequestId: fields.processing_request_id,
    userId: fields.user_id ?? deps.userId,
  };

  return indexAndRecordResult(target, options).pipe(
    // An unexpected exception must also end the request as failed.
    Effect.catchDefect((defect) => Effect.fail<unknown>(defect)),
    Effect.tapError((error) =>
      error instanceof ContentProcessingPendingError
        ? Effect.void
        : recordIndexingFailure(target, error),
    ),
  );
}

function indexAndRecordResult(
  target: IndexContentTarget,
  options?: { signal?: AbortSignal },
): Effect.Effect<IndexContentResult, unknown> {
  const { payload, deps, processingRequestId } = target;
  return Effect.gen(function* () {
    const worker = yield* loadWorker;
    yield* attempt(() =>
      deps.searchRuntimeWorkflow.markContentProcessingStageRunning({
        deps,
        requestId: processingRequestId,
        stage: "indexing",
      }),
    );
    const indexingWaitStatus = processingRequestId
      ? yield* attempt(() =>
          deps.storage.contentProcessing.loadIndexingWaitStatus(
            processingRequestId,
          ),
        )
      : null;

    const result = yield* worker.indexContentEffect(payload, deps, options);
    return yield* recordResult(target, {
      result,
      indexingStartedAt: indexingWaitStatus?.indexing_started_at,
    });
  });
}

/** A stop waits for the records of a finished run. */
function recordResult(
  target: IndexContentTarget,
  run: { result: IndexContentResult; indexingStartedAt?: string | null },
): Effect.Effect<IndexContentResult, unknown> {
  const { payload, deps, entityId, processingRequestId, userId } = target;
  const { result, indexingStartedAt } = run;
  return Effect.gen(function* () {
    if (result.success && entityId && processingRequestId) {
      yield* attempt(() =>
        deps.searchRuntimeWorkflow.patchContentProcessingResult({
          deps,
          requestId: processingRequestId,
          resultPatch: {
            indexingCheckpoint: { result, indexingStartedAt },
          },
        }),
      );
    }

    if (result.success && entityId) {
      const indexedRow = yield* attempt(() => fetchIndexingRow(deps, entityId));
      const quotedContentEntityId = indexedRow
        ? getQuotedContentEntityId(indexedRow)
        : null;
      if (indexedRow && quotedContentEntityId) {
        scheduleQuotedContentSelectorsAttachment({
          deps,
          rootContentEntityId: entityId,
          quotedContentEntityId,
          contentType: indexedRow.type,
          userId,
        });
      }
      yield* attempt(() =>
        deps.pageInteractionsRuntimeWorkflow.failureInbox.clearAsyncIngestionFailure(
          { entityId },
        ),
      );
    }

    return yield* finalizeContentIndexing({
      deps,
      entityId,
      processingRequestId,
      contentType: typeof payload.type === "string" ? payload.type : undefined,
      userId,
      result,
    });
  }).pipe(Effect.uninterruptible);
}

function recordIndexingFailure(
  target: IndexContentTarget,
  error: unknown,
): Effect.Effect<void, unknown> {
  const { payload, deps, entityId, processingRequestId, userId } = target;
  return Effect.gen(function* () {
    yield* attemptWrite(() =>
      deps.searchRuntimeWorkflow.markContentProcessingStageFailed({
        deps,
        requestId: processingRequestId,
        stage: "indexing",
        error,
      }),
    );
    if (!entityId) {
      return;
    }
    yield* attempt(async () =>
      deps.pageInteractionsRuntimeWorkflow.failureInbox.recordAsyncIngestionFailure(
        {
          entityId,
          failureCode: "index-content-failed",
          failureMessage: await getErrorMessage(error),
        },
      ),
    );
    reportAsyncEnrichmentIssue({
      backendSentry: deps.services.backendSentry,
      error,
      contentType: typeof payload.type === "string" ? payload.type : "unknown",
      stage: "index-content",
      entityId,
      userId,
    });
  });
}
