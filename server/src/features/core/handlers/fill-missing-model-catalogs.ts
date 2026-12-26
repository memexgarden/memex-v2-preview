import type { FunctionHandlerDeps } from "./types";
import { runHandlerEffect } from "./handler-effect";

/**
 * A new installation gets its catalogs with the first OpenRouter key. The key
 * is saved whether or not this works, so a failure is only reported here. The
 * model picker tries again when it finds an empty list, and shows the error.
 */
export function fillMissingModelCatalogs(
  deps: Pick<
    FunctionHandlerDeps,
    "aiModelCatalogWorkflow" | "backgroundTaskTracker" | "services"
  >,
  userId: string,
): void {
  const promise = runHandlerEffect(
    deps.aiModelCatalogWorkflow.requestRefresh({ userId, onlyIfMissing: true }),
  ).catch((error: unknown) => {
    deps.services.logger.error("Filling the model catalogs failed", { error });
    deps.services.backendSentry.captureException(error, {
      context: "ai-model-catalog:fill",
    });
  });
  deps.backgroundTaskTracker?.track({
    functionName: "refresh-openrouter-models",
    contextLabel: "openrouter-key-saved",
    promise,
  });
}
