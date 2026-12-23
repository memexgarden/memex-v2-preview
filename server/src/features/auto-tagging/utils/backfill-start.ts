import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { getErrorMessage } from "../../core/utils/error-message";

/**
 * Hands the backfill to the workers and returns whether they took it. When
 * they stay unreachable, its items end as failed, because nothing else starts
 * them.
 */
export function startAutoTaggingBackfill(params: {
  deps: Pick<FunctionHandlerDeps, "storage" | "services">;
  batchId: string;
}): Effect.Effect<boolean, unknown> {
  const { batchId } = params;
  const { services, storage } = params.deps;
  return Effect.tryPromise({
    try: () => services.autoTaggingBackfillRunner.trigger({ batchId }),
    catch: (error) => error,
  }).pipe(
    Effect.as(true),
    Effect.catch((error) =>
      Effect.tryPromise({
        try: async () => {
          services.backendSentry.captureException(error, {
            context: "auto-tagging-backfill:trigger",
            extras: { batchId },
          });
          await storage.autoTagging.failQueuedBackfillRows({
            batchId,
            message: await getErrorMessage(error),
          });
          return false;
        },
        catch: (failure) => failure,
      }),
    ),
  );
}
