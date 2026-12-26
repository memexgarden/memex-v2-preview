import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { getErrorMessage } from "../../core/utils/error-message";

/**
 * Hands the backfill to the workers and returns whether they took it. When
 * they stay unreachable, its items end as failed, because nothing else starts
 * them. A caller that leaves does not stop this.
 */
export function startAutoTaggingBackfill(params: {
  deps: Pick<FunctionHandlerDeps, "storage" | "services">;
  batchId: string;
}): Effect.Effect<boolean, unknown> {
  const { batchId } = params;
  const { services, storage } = params.deps;
  return services.autoTaggingBackfillRunner.trigger({ batchId }).pipe(
    Effect.as(true),
    Effect.catch((error) =>
      Effect.gen(function* () {
        services.backendSentry.captureException(error, {
          context: "auto-tagging-backfill:trigger",
          extras: { batchId },
        });
        const message = yield* Effect.promise(() => getErrorMessage(error));
        yield* storage.autoTagging.failQueuedBackfillRows({ batchId, message });
        return false;
      }),
    ),
    Effect.uninterruptible,
  );
}
