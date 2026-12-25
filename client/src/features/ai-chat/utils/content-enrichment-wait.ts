import { Effect, Queue } from "effect";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import { isRealtimeEnabled } from "@/features/core/utils/api-url";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";

type EnrichmentWaitDeps = Pick<BackgroundModuleDeps, "services" | "storage">;

/** Ends when the enrichment of the job ends. Fails when the enrichment fails. */
export function waitForContentEnrichment(
  deps: EnrichmentWaitDeps,
  jobId: string,
): Effect.Effect<void, unknown> {
  const { contentProcessingRealtime, logger } = deps.services;
  return Effect.gen(function* () {
    const subscriptionId = generateUUID();
    // Updates that arrive during a status read cause one more read.
    const updates = yield* Queue.sliding<void>(1);
    const onUpdate = () => void Queue.offerUnsafe(updates, undefined);

    yield* Effect.acquireUseRelease(
      Effect.sync(() =>
        contentProcessingRealtime.subscribe({
          subscriptionId,
          jobId,
          onReady: onUpdate,
          onChange: onUpdate,
          // The service subscribes again after an error and then calls onReady.
          onError: ({ error }) => {
            logger.warn("[AskAI] content_processing_realtime_error", {
              jobId,
              error,
            });
          },
        }),
      ),
      () => readUntilEnriched(deps, jobId, Queue.take(updates)),
      () =>
        Effect.sync(() =>
          contentProcessingRealtime.unsubscribe(subscriptionId),
        ),
    );
  });
}

function readUntilEnriched(
  deps: EnrichmentWaitDeps,
  jobId: string,
  update: Effect.Effect<void>,
): Effect.Effect<void, unknown> {
  // An instance without Realtime sends no updates.
  const nextRead = isRealtimeEnabled() ? update : Effect.sleep("2 seconds");
  return Effect.gen(function* () {
    while (!(yield* readIsEnriched(deps, jobId))) {
      yield* nextRead;
    }
  });
}

function readIsEnriched(
  { storage }: EnrichmentWaitDeps,
  jobId: string,
): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    const status = yield* Effect.tryPromise({
      try: () =>
        storage.pageInteractions.getContentProcessingWaitStatus({
          requestId: jobId,
        }),
      catch: (error) => error,
    });
    if (!status) {
      return yield* Effect.fail(
        new Error(`Content processing request ${jobId} was not found`),
      );
    }
    if (
      status.enrichment_status === "completed" ||
      status.enrichment_status === "skipped"
    ) {
      return true;
    }
    if (
      status.enrichment_status === "failed" ||
      status.overall_status === "failed"
    ) {
      return yield* Effect.fail(
        new Error(
          status.last_error_message ||
            "Content processing enrichment stage failed",
        ),
      );
    }
    return false;
  });
}
