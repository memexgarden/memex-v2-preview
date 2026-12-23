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
import { holdContentProcessing } from "../../core/utils/content-processing-ownership";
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

async function waitForQuotedContentIndexing(params: {
  deps: FunctionHandlerDeps;
  quotedContentEntityId: string;
}): Promise<void> {
  const deadline = Date.now() + QUOTED_TWEET_INDEX_POLL_TIMEOUT_MS;

  while (true) {
    const quotedContentRow = await fetchIndexingRow(
      params.deps,
      params.quotedContentEntityId,
    );
    const quotedStatus = quotedContentRow?.lifecycle_status;

    if (quotedStatus === INDEXING_DONE_STATUS) {
      return;
    }

    if (Date.now() >= deadline) {
      throw new Error(
        `Timed out waiting for quoted content ${params.quotedContentEntityId} indexing completion`,
      );
    }

    await new Promise((resolve) =>
      setTimeout(resolve, QUOTED_TWEET_INDEX_POLL_INTERVAL_MS),
    );
  }
}

async function attachQuotedContentSelectorsToRoot(params: {
  deps: FunctionHandlerDeps;
  rootContentEntityId: string;
  quotedContentEntityId: string;
}): Promise<void> {
  await waitForQuotedContentIndexing({
    deps: params.deps,
    quotedContentEntityId: params.quotedContentEntityId,
  });

  await params.deps.storage.pageInteractions.upsertContentEntityRelationship({
    sourceContentId: params.rootContentEntityId,
    targetContentId: params.quotedContentEntityId,
    relationshipType: "reference",
  });
  await params.deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds({
    deps: params.deps,
    contentId: params.quotedContentEntityId,
  });

  const relatedSourceIds = [
    ...new Set(
      (
        await params.deps.storage.search.getRelationshipSources(
          params.quotedContentEntityId,
        )
      ).filter(
        (id): id is string => typeof id === "string" && id.trim().length > 0,
      ),
    ),
  ];
  if (relatedSourceIds.length === 0) {
    return;
  }

  const selectorRows = await fetchWithInFilter({
    ids: relatedSourceIds,
    fetchByIds: async (sourceIds) => {
      return (await params.deps.storage.search.getSelectorRows(sourceIds)).map(
        (row) => ({ id: row.id }),
      );
    },
  });

  const selectorIds = [
    ...new Set(
      (selectorRows ?? [])
        .map((row) => row.id)
        .filter(
          (id): id is string => typeof id === "string" && id.trim().length > 0,
        ),
    ),
  ];

  for (const selectorId of selectorIds) {
    await params.deps.storage.pageInteractions.upsertContentEntityRelationship({
      sourceContentId: selectorId,
      targetContentId: params.rootContentEntityId,
    });
  }
}

function scheduleQuotedContentSelectorsAttachment(params: {
  deps: FunctionHandlerDeps;
  rootContentEntityId: string;
  quotedContentEntityId: string;
  contentType: string;
  userId?: string | null;
}): void {
  const attachmentPromise = attachQuotedContentSelectorsToRoot(params).catch(
    async (error) => {
      reportAsyncEnrichmentIssue({
        backendSentry: params.deps.services.backendSentry,
        error,
        contentType: params.contentType,
        stage: "quoted-content-selector-attachment",
        entityId: params.rootContentEntityId,
        userId: params.userId,
        extras: {
          quotedContentEntityId: params.quotedContentEntityId,
        },
      });
      params.deps.services.logger.warn(
        "Quoted content selector attachment did not complete",
        {
          rootContentEntityId: params.rootContentEntityId,
          quotedContentEntityId: params.quotedContentEntityId,
          error: error instanceof Error ? error : await getErrorMessage(error),
        },
      );
    },
  );

  params.deps.backgroundTaskTracker?.track({
    functionName: "index-content",
    promise: attachmentPromise,
    contextLabel: "index-content:quoted-content-selector-attachment",
    payload: {
      rootContentEntityId: params.rootContentEntityId,
      quotedContentEntityId: params.quotedContentEntityId,
    },
  });

  const waitUntil = params.deps.services.edgeRuntime.getWaitUntil();
  if (waitUntil) {
    waitUntil(attachmentPromise);
    return;
  }

  void attachmentPromise;
}

let workerModulePromise: Promise<
  typeof import("../utils/index-content-worker.js")
> | null = null;

async function getWorkerModule() {
  if (!workerModulePromise) {
    workerModulePromise = import("../utils/index-content-worker.js");
  }

  return workerModulePromise;
}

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

export async function indexContent(
  requestPayload: IndexContentPayload,
  deps: FunctionHandlerDeps,
  options?: { signal?: AbortSignal },
): Promise<IndexContentResult> {
  const payload =
    deps.isServiceRequest === false
      ? await scopeIndexRequestToCaller(requestPayload, deps)
      : requestPayload;
  if (!payload) {
    return { success: true, message: "Content not found" };
  }

  return holdContentProcessing({
    deps,
    requestId: (payload as { processing_request_id?: string })
      .processing_request_id,
    work: () => indexAuthorizedContent(payload, deps, options),
  });
}

async function indexAuthorizedContent(
  payload: IndexContentPayload,
  deps: FunctionHandlerDeps,
  options?: { signal?: AbortSignal },
): Promise<IndexContentResult> {
  const worker = await getWorkerModule();
  const payloadWithCleanup = payload as IndexContentPayload & {
    cleanup_on_failure?: boolean;
    user_id?: string;
    entity_id?: string;
    content_entity_id?: string;
    processing_request_id?: string;
  };
  const entityId =
    payloadWithCleanup.entity_id ?? payloadWithCleanup.content_entity_id;
  const processingRequestId = payloadWithCleanup.processing_request_id;

  try {
    await deps.searchRuntimeWorkflow.markContentProcessingStageRunning({
      deps,
      requestId: processingRequestId,
      stage: "indexing",
    });
    const indexingWaitStatus = processingRequestId
      ? await deps.storage.contentProcessing.loadIndexingWaitStatus(
          processingRequestId,
        )
      : null;

    const result = await worker.indexContent(payload, deps, options);

    if (result.success && entityId && processingRequestId) {
      await deps.searchRuntimeWorkflow.patchContentProcessingResult({
        deps,
        requestId: processingRequestId,
        resultPatch: {
          indexingCheckpoint: {
            result,
            indexingStartedAt: indexingWaitStatus?.indexing_started_at,
          },
        },
      });
    }

    if (result.success && entityId) {
      const indexedRow = await fetchIndexingRow(deps, entityId);
      const quotedContentEntityId = indexedRow
        ? getQuotedContentEntityId(indexedRow)
        : null;
      if (indexedRow && quotedContentEntityId) {
        scheduleQuotedContentSelectorsAttachment({
          deps,
          rootContentEntityId: entityId,
          quotedContentEntityId,
          contentType: indexedRow.type,
          userId: payloadWithCleanup.user_id ?? deps.userId,
        });
      }
    }

    if (result.success && entityId) {
      await deps.pageInteractionsRuntimeWorkflow.failureInbox.clearAsyncIngestionFailure(
        {
          entityId,
        },
      );
    }

    return await finalizeContentIndexing({
      deps,
      entityId,
      processingRequestId,
      contentType: typeof payload.type === "string" ? payload.type : undefined,
      userId: payloadWithCleanup.user_id ?? deps.userId,
      result,
    });
  } catch (error) {
    if (error instanceof ContentProcessingPendingError) {
      throw error;
    }

    await deps.searchRuntimeWorkflow.markContentProcessingStageFailed({
      deps,
      requestId: processingRequestId,
      stage: "indexing",
      error,
    });

    if (entityId) {
      await deps.pageInteractionsRuntimeWorkflow.failureInbox.recordAsyncIngestionFailure(
        {
          entityId,
          failureCode: "index-content-failed",
          failureMessage: await getErrorMessage(error),
        },
      );

      reportAsyncEnrichmentIssue({
        backendSentry: deps.services.backendSentry,
        error,
        contentType:
          typeof payload.type === "string" ? payload.type : "unknown",
        stage: "index-content",
        entityId,
        userId: payloadWithCleanup.user_id ?? deps.userId,
      });
    }

    throw error;
  }
}
