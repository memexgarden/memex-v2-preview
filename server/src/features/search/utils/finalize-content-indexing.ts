import { ContentProcessingPendingError } from "../../content-processing/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { toCommonJson } from "../../core/utils/to-common-json";
import type { IndexContentResult } from "./index-content-worker";

export const INDEXING_DONE_STATUS = "indexing-done";
export const INDEXING_FINALIZATION_LEASE_MS = 10 * 60_000;

export function isObjectRecord(
  value: unknown,
): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export async function finalizeContentIndexing(params: {
  deps: FunctionHandlerDeps;
  entityId?: string;
  processingRequestId?: string;
  contentType?: string;
  userId?: string | null;
  result: IndexContentResult;
  forceFinalization?: boolean;
  resumeContinuation?: () => Promise<void>;
}): Promise<IndexContentResult> {
  const {
    deps,
    entityId,
    processingRequestId,
    contentType,
    result,
    forceFinalization,
  } = params;
  if (result.success && processingRequestId) {
    let claimed = false;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const request =
        await deps.storage.contentProcessing.loadRequest(processingRequestId);
      if (!request)
        throw new Error("Indexing processing request no longer exists");
      if (
        request.indexing_status === "completed" ||
        request.indexing_status === "skipped"
      )
        return result;
      if (request.indexing_status === "failed")
        throw new Error(
          request.last_error_message ?? "Indexing processing request failed",
        );
      const payload = isObjectRecord(request.result_payload)
        ? request.result_payload
        : {};
      const finalization = isObjectRecord(payload.indexingFinalization)
        ? payload.indexingFinalization
        : {};
      const startedAt =
        typeof finalization.startedAt === "string"
          ? Date.parse(finalization.startedAt)
          : 0;
      if (
        !forceFinalization &&
        finalization.indexingStartedAt === request.indexing_started_at &&
        Date.now() - startedAt < INDEXING_FINALIZATION_LEASE_MS
      )
        break;
      claimed = await deps.storage.contentProcessing.updateRequestIfUnchanged({
        requestId: processingRequestId,
        updatedAt: request.updated_at,
        patch: {
          result_payload: toCommonJson({
            ...payload,
            indexingFinalization: {
              startedAt: new Date().toISOString(),
              indexingStartedAt: request.indexing_started_at,
            },
          }),
        },
      });
      if (claimed) break;
    }
    if (!claimed)
      throw new ContentProcessingPendingError(
        "Indexing finalization is already being coordinated",
        processingRequestId,
        "indexing",
        INDEXING_FINALIZATION_LEASE_MS,
      );
  }
  await params.resumeContinuation?.();
  const embeddingIssue = result.embeddingIssue;
  const handlerRan =
    result.ftsUpdated !== undefined || result.embeddingUpdated !== undefined;

  const hasEmbeddingFailure =
    embeddingIssue?.status === "failed" || embeddingIssue?.status === "partial";

  if (result.success && entityId && handlerRan && !hasEmbeddingFailure) {
    await deps.storage.pageInteractions.setContentEntityMetadataStatus({
      contentEntityId: entityId,
      status: INDEXING_DONE_STATUS,
    });
  }

  if (result.success && entityId && processingRequestId) {
    await deps.searchRuntimeWorkflow.markContentProcessingStageCompleted({
      deps,
      requestId: processingRequestId,
      stage: "indexing",
      contentEntityId: entityId,
      contentType: contentType ?? null,
      completeOverall: false,
      resultPatch: {
        indexing: {
          success: result.success,
          message: result.message,
          ftsUpdated: result.ftsUpdated,
          embeddingUpdated: result.embeddingUpdated,
          embeddingIssue,
        },
      },
    });
  }

  return embeddingIssue ? { ...result, embeddingIssue } : result;
}
