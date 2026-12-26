import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { runHandlerEffect } from "../../core/handlers/handler-effect";

export const refreshOpenRouterModelsOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

/** Refreshes the shared OpenRouter model list for a signed-in user. */
export async function refreshOpenRouterModels(
  input: { onlyIfMissing?: boolean },
  deps: FunctionHandlerDeps,
): Promise<{ refreshed: boolean }> {
  if (!deps.userId) throw new Error("Authentication is required");
  return runHandlerEffect(
    deps.aiModelCatalogWorkflow.requestRefresh({
      userId: deps.userId,
      onlyIfMissing: input?.onlyIfMissing === true,
    }),
    deps.request,
  );
}
