import { Effect } from "effect";
import { NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID } from "@app/common/features/feature-flags/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { attempt } from "../../../core/utils/attempt";
import { runBoundaryEffect } from "../../../core/utils/boundary-effect";
import { getErrorMessage } from "../../../core/utils/error-message";
import type { IndexingContext } from "./types";

const MAX_ATTEMPTS = 3;

export type RecordedNamedEntityIndexing = {
  jobId: string;
  indexingGenerationId: string;
};

/**
 * Records the work as soon as the search chunks changed: this cancels work on
 * the old chunks, and a restart of the workers finds the row if this process
 * stops before it starts the work.
 */
export function recordNamedEntityIndexing(
  context: IndexingContext,
): Effect.Effect<RecordedNamedEntityIndexing | null, unknown> {
  const { deps, effectiveUserId } = context;
  return Effect.gen(function* () {
    if (!effectiveUserId) {
      return null;
    }

    const isEnabled = yield* attempt(() =>
      deps.searchRuntimeWorkflow.isFeatureEnabledForUser(
        { storage: { user: deps.storage.user } },
        effectiveUserId,
        NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID,
      ),
    );
    if (!isEnabled) {
      return null;
    }

    const indexingGenerationId = generateUUID();
    const jobId = yield* attempt(() =>
      deps.storage.search.enqueueNamedEntityIndexingJob({
        entityId: context.row.id,
        userId: effectiveUserId,
        indexingGenerationId,
        maxAttempts: MAX_ATTEMPTS,
      }),
    );
    return { jobId, indexingGenerationId };
  });
}

/** Starts the recorded work without a wait, so indexing completes first. */
export function startNamedEntityIndexing(
  context: IndexingContext,
  recorded: RecordedNamedEntityIndexing | null,
): void {
  if (!recorded) {
    return;
  }
  const { deps } = context;
  const promise = runBoundaryEffect(
    deps.services.namedEntityIndexingRunner
      .start({ jobId: recorded.jobId })
      .pipe(
        Effect.catch((error) =>
          recordStartFailure({ context, recorded, error }),
        ),
      ),
  ).catch((error) => {
    reportFailure({ context, recorded, error });
  });
  deps.backgroundTaskTracker?.track({
    functionName: "index-content",
    promise,
    contextLabel: "index-content:named-entity-indexing",
    payload: { contentEntityId: context.row.id, jobId: recorded.jobId },
  });
  deps.services.edgeRuntime.getWaitUntil()?.(promise);
}

function reportFailure(params: {
  context: IndexingContext;
  recorded: RecordedNamedEntityIndexing;
  error: unknown;
}): void {
  const { services } = params.context.deps;
  const extras = {
    contentEntityId: params.context.row.id,
    jobId: params.recorded.jobId,
  };
  services.logger.error("Named entity indexing did not start", {
    ...extras,
    error: params.error,
  });
  services.backendSentry.captureException(params.error, {
    context: "index-content:named-entity-indexing",
    extras,
  });
}

/**
 * Only the workers may write the job row, so the failure goes to the content
 * entity. The row stays unfinished, and the next start of the workers does it.
 */
function recordStartFailure(params: {
  context: IndexingContext;
  recorded: RecordedNamedEntityIndexing;
  error: unknown;
}): Effect.Effect<void, unknown> {
  return Effect.tryPromise({
    try: async () => {
      reportFailure(params);
      const { storage } = params.context.deps;
      const entityId = params.context.row.id;
      const entity =
        await storage.namedEntitiesIndexing.loadContentEntity(entityId);
      if (!entity) {
        return;
      }
      await storage.namedEntitiesIndexing.updateContentEntityMetadata({
        entityId,
        indexingGenerationId: params.recorded.indexingGenerationId,
        metadata: await storage.contentBodies.offloadMetadataBodies(entityId, {
          ...(entity.metadata as Record<string, unknown>),
          named_entity_status: "failed",
          named_entity_error: await getErrorMessage(params.error),
        }),
      });
    },
    catch: (error) => error,
  });
}
