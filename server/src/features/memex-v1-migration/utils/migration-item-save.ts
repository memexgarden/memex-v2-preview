import type { JSONContent } from "@app/common/types/tiptap-json-content";
import { ContentProcessingPendingError } from "../../content-processing/types";
import { markContentProcessingStageRunning } from "../../content-processing/utils/processing-requests";
import { waitForContentProcessingStage } from "../../content-processing/utils/wait-for-content-processing-stage";
import { createContentProcessingRequest } from "../../content-processing/utils/create-content-processing-request";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { toCommonJson } from "../../core/utils/to-common-json";
import {
  saveContentEntity,
  saveContentEntityWithProcessingRequest,
} from "../../page-interactions/handlers/save-content-entity";
import { getReturnedContentEntityId } from "../../page-interactions/utils/get-returned-content-entity-id";
import { SAVE_CONTENT_BULK_IMPORT_DEFAULT_CONCURRENCY } from "../../page-interactions/utils/save-content-entity-shared";
import type { SaveContentItemInput } from "@app/common/features/page-interactions/cloud-functions/types";
import { withForcedRetryProcessing } from "../../page-interactions/utils/with-forced-retry-processing";
import { resumeContentIndexing } from "../../search/handlers/index-content";
import { annotationTextBeforeRelationships } from "./annotation-images";
import type { MemexV1ProjectedAnnotation } from "./contracts";
import { MigrationLeaseLostError } from "./migration-lease";
import type {
  MigrationRun,
  MigrationWorkerContext,
} from "./migration-worker-context";

/** How many items one migration step saves at the same time. */
export const MIGRATION_SAVE_CONCURRENCY =
  SAVE_CONTENT_BULK_IMPORT_DEFAULT_CONCURRENCY;

export type MigrationItemPayload = SaveContentItemInput;

/** True when an item was saved, but its processing has not ended. */
export function isContentProcessingPending(
  error: unknown,
): error is ContentProcessingPendingError {
  return error instanceof ContentProcessingPendingError;
}

export function createItemsStillProcessingError(runId: string): Error {
  return new ContentProcessingPendingError(
    "Migration items are still processing",
    runId,
    "indexing",
    60_000,
  );
}

/** Saves an annotation without its relationships, so that they can name it. */
export async function saveAnnotationIdentity(
  annotation: MemexV1ProjectedAnnotation,
  deps: FunctionHandlerDeps,
): Promise<void> {
  await saveContentEntity(
    {
      data: {
        id: annotation.id,
        type: "annotation",
        private: true,
        content: annotationTextBeforeRelationships(
          annotation.content as JSONContent,
        ),
        text: annotation.text,
        created_at: Date.parse(annotation.createdAt),
      },
      skipBilling: true,
      skipEnrichmentScheduling: true,
    },
    deps,
    { source: "memex-v1-migration" },
  );
}

export async function saveMigrationItem(
  context: Pick<
    MigrationWorkerContext,
    "progressStorage" | "progress" | "lease"
  >,
  params: {
    run: MigrationRun;
    itemId: string;
    kind: "content" | "annotation" | "image";
    payload: SaveContentItemInput;
    deps: FunctionHandlerDeps;
    durable: boolean;
    reprocess?: boolean;
    waitForExistingProcessing?: boolean;
  },
): Promise<string> {
  if (context.lease.error) throw context.lease.error;
  if (!params.durable) {
    const result = await saveContentEntity(params.payload, params.deps, {
      source: "memex-v1-migration",
    });
    const id = getReturnedContentEntityId(result.entity);
    if (!id)
      throw new Error(
        `Canonical save returned no content ID for ${params.itemId}`,
      );
    return id;
  }
  let request = context.progress.requests.get(params.itemId);
  if (!request)
    throw new Error(`Missing durable migration request for ${params.itemId}`);
  if (
    !params.reprocess &&
    request.overall_status === "completed" &&
    request.content_entity_id
  ) {
    return request.content_entity_id;
  }
  if (
    !params.reprocess &&
    params.waitForExistingProcessing !== false &&
    request.overall_status === "running" &&
    request.fetch_status === "completed" &&
    request.indexing_status !== "failed"
  ) {
    await resumeContentIndexing({
      deps: params.deps,
      processingRequestId: request.id,
    });
    await waitForContentProcessingStage({
      deps: params.deps,
      requestId: request.id,
      stage: "indexing",
      // Already-dispatched work must not occupy an import slot while
      // waiting. The next durable pass observes its latest status.
      timeoutMs: 0,
    });
    const finished = await params.deps.storage.contentProcessing.loadRequest(
      request.id,
    );
    if (
      finished?.content_entity_id &&
      (finished.indexing_status === "completed" ||
        finished.indexing_status === "skipped")
    ) {
      return finished.content_entity_id;
    }
  }
  if (
    context.lease.active &&
    !(await context.progressStorage.hasActiveLease(
      params.run.id,
      context.lease.active.workerId,
    ))
  ) {
    context.lease.error = new MigrationLeaseLostError();
    throw context.lease.error;
  }
  let payload = params.payload;
  if (request.overall_status !== "queued" || Boolean(request.migration_error)) {
    // Preserve each failed/interrupted attempt; the normal save flow owns replay.
    payload = withForcedRetryProcessing(payload);
    const replay = await createContentProcessingRequest({
      deps: params.deps,
      payload,
      parentRequestId: request.id,
      source: "memex-v1-migration",
      migration: {
        runId: params.run.id,
        itemId: params.itemId,
        itemKind: params.kind,
      },
    });
    request = {
      ...request,
      id: replay.id,
      parent_request_id: request.id,
      overall_status: "running",
      migration_completed_at: null,
      migration_error: null,
    };
    context.progress.requests.set(params.itemId, request);
  } else {
    if (params.kind === "annotation") {
      await params.deps.storage.contentProcessing.updateRequest(request.id, {
        original_payload: toCommonJson(params.payload),
      });
    }
    await markContentProcessingStageRunning({
      deps: params.deps,
      requestId: request.id,
      stage: "fetch",
    });
    request.overall_status = "running";
  }
  const result = await saveContentEntityWithProcessingRequest({
    payload,
    deps: params.deps,
    processingRequestId: request.id,
  });
  const id = getReturnedContentEntityId(result.entity);
  if (!id)
    throw new Error(
      `Canonical save returned no content ID for ${params.itemId}`,
    );
  return id;
}
