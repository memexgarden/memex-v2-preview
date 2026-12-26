import { Effect } from "effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { retryConnectionFailedAutoTagging } from "../utils/connection-retry";
import { requireUserId } from "../utils/backfill-helpers";
import { runHandlerEffect } from "../../core/handlers/handler-effect";

/** The provider runtime calls this when it marks a user's connection connected. */
export async function retryConnectionFailedAutoTaggingForUser(
  _input: Record<string, never>,
  deps: FunctionHandlerDeps,
): Promise<{ queuedCount: number }> {
  const userId = requireUserId(deps);
  const { logger, backendSentry } = deps.services;
  return runHandlerEffect(
    Effect.gen(function* () {
      // The retried pages need the model classes to choose their model.
      yield* deps.aiModelCatalogWorkflow.requestClassRefresh({ userId }).pipe(
        Effect.catchDefect((defect) => Effect.fail(defect)),
        Effect.catch((error) =>
          Effect.sync(() => {
            logger.error("Refreshing the model classes failed", { error });
            backendSentry.captureException(error, {
              context: "ai-model-catalog:classes",
            });
          }),
        ),
      );
      const result = yield* retryConnectionFailedAutoTagging({ userId }, deps);
      return { queuedCount: result.queuedCount + result.updatedCount };
    }),
  );
}

export const retryConnectionFailedAutoTaggingOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  oauthExposure: false,
  serviceAuth: {
    envVar: "PROVIDER_RUNTIME_INTERNAL_TOKEN",
    headerName: "x-provider-runtime-token",
    userIdHeader: "x-memex-user-id",
  },
};
