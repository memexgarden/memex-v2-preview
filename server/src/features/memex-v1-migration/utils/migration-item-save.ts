import { Effect } from "effect";
import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";
import { ContentProcessingPendingError } from "../../content-processing/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import { toCommonJson } from "../../core/utils/to-common-json";
import { getReturnedContentEntityId } from "../../core/utils/get-returned-content-entity-id";
import { SAVE_CONTENT_BULK_IMPORT_DEFAULT_CONCURRENCY } from "../../page-interactions/utils/types";
import type {
  SaveContentItemInput,
  SaveContentOutput,
  SaveContentUrlOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type { MigrationProcessingRequestProgress } from "../storage/memex-v1-migration-progress-storage";
import { withForcedRetryProcessing } from "../../core/utils/with-forced-retry-processing";
import { annotationTextBeforeRelationships } from "./annotation-images";
import type { MemexV1ProjectedAnnotation } from "./contracts";
import { MigrationStoppedError } from "./migration-run-state";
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

/** For an operation that reports the items whose processing goes on. */
export function ignorePendingContent() {
  return Effect.catch((error: unknown) =>
    isContentProcessingPending(error)
      ? Effect.succeed(undefined)
      : Effect.fail(error),
  );
}

/** Saves an annotation without its relationships, so that they can name it. */
export function saveAnnotationIdentity(
  annotation: MemexV1ProjectedAnnotation,
  deps: FunctionHandlerDeps,
): Effect.Effect<void, unknown> {
  return attemptWrite(() =>
    deps.pageInteractionsRuntimeWorkflow.saveContentEntity(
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
    ),
  ).pipe(Effect.asVoid);
}

type SaveMigrationItemParams = {
  run: MigrationRun;
  itemId: string;
  kind: "content" | "annotation" | "image";
  payload: SaveContentItemInput;
  deps: FunctionHandlerDeps;
  durable: boolean;
  reprocess?: boolean;
  resumeProcessing?: boolean;
};

/**
 * Saves one item. A stop waits for the save: a half-saved item would run a
 * second time from its beginning after the next start.
 */
export function saveMigrationItem(
  context: Pick<
    MigrationWorkerContext,
    "contentPipeline" | "progressStorage" | "progress" | "activity"
  >,
  params: SaveMigrationItemParams,
): Effect.Effect<string, unknown> {
  return Effect.gen(function* () {
    if (context.activity.stopped) {
      return yield* Effect.fail(context.activity.stopped);
    }
    if (!params.durable) {
      return yield* requireContentId(
        params.itemId,
        attempt(() =>
          params.deps.pageInteractionsRuntimeWorkflow.saveContentEntity(
            params.payload,
            params.deps,
            { source: "memex-v1-migration" },
          ),
        ),
      );
    }
    const request = context.progress.requests.get(params.itemId);
    if (!request) {
      return yield* Effect.fail(
        new Error(`Missing durable migration request for ${params.itemId}`),
      );
    }
    if (
      !params.reprocess &&
      request.overall_status === "completed" &&
      request.content_entity_id
    ) {
      return request.content_entity_id;
    }
    if (
      !params.reprocess &&
      params.resumeProcessing !== false &&
      request.overall_status === "running" &&
      request.fetch_status === "completed" &&
      request.indexing_status !== "failed"
    ) {
      // Only one process works on a run, so an unfinished item was interrupted.
      // One that stopped before indexing is saved again below.
      yield* attempt(() =>
        context.contentPipeline.resumeContentIndexing({
          deps: params.deps,
          processingRequestId: request.id,
          ignoreStaleness: true,
          rerunIncomplete: true,
        }),
      );
      const finished = yield* attempt(() =>
        params.deps.storage.contentProcessing.loadRequest(request.id),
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
      context.activity.runId &&
      !(yield* context.progressStorage.isRunActive(params.run.id))
    ) {
      context.activity.stopped = new MigrationStoppedError();
      return yield* Effect.fail(context.activity.stopped);
    }
    const { payload, processingRequestId } = yield* startProcessingRequest(
      context,
      params,
      request,
    );
    return yield* requireContentId(
      params.itemId,
      attempt(() =>
        context.contentPipeline.saveContentEntityWithProcessingRequest({
          payload,
          deps: params.deps,
          processingRequestId,
        }),
      ),
    );
  }).pipe(Effect.uninterruptible);
}

/** Marks the request of an item as running, or starts another one for it. */
function startProcessingRequest(
  context: Pick<MigrationWorkerContext, "progress">,
  { deps, itemId, kind, payload, run }: SaveMigrationItemParams,
  request: MigrationProcessingRequestProgress,
): Effect.Effect<
  { payload: SaveContentItemInput; processingRequestId: string },
  unknown
> {
  const { contentProcessing } = deps.pageInteractionsRuntimeWorkflow;
  return Effect.gen(function* () {
    if (request.overall_status !== "queued" || request.migration_error) {
      // Preserve each failed/interrupted attempt; the normal save flow owns replay.
      const replayPayload = withForcedRetryProcessing(payload);
      const replay = yield* attempt(() =>
        contentProcessing.createContentProcessingRequest({
          deps,
          payload: replayPayload,
          parentRequestId: request.id,
          source: "memex-v1-migration",
          migration: { runId: run.id, itemId, itemKind: kind },
        }),
      );
      context.progress.requests.set(itemId, {
        ...request,
        id: replay.id,
        parent_request_id: request.id,
        overall_status: "running",
        migration_completed_at: null,
        migration_error: null,
      });
      return { payload: replayPayload, processingRequestId: replay.id };
    }
    if (kind === "annotation") {
      yield* attempt(() =>
        deps.storage.contentProcessing.updateRequest(request.id, {
          original_payload: toCommonJson(payload),
        }),
      );
    }
    yield* attempt(() =>
      contentProcessing.markContentProcessingStageRunning({
        deps,
        requestId: request.id,
        stage: "fetch",
      }),
    );
    request.overall_status = "running";
    return { payload, processingRequestId: request.id };
  });
}

function requireContentId(
  itemId: string,
  save: Effect.Effect<SaveContentOutput | SaveContentUrlOutput, unknown>,
): Effect.Effect<string, unknown> {
  return save.pipe(
    Effect.flatMap((result) => {
      const id = getReturnedContentEntityId(result.entity);
      return id
        ? Effect.succeed(id)
        : Effect.fail(
            new Error(`Canonical save returned no content ID for ${itemId}`),
          );
    }),
  );
}
