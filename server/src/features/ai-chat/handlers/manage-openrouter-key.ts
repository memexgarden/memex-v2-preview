import { Effect } from "effect";
import { fillMissingModelCatalogs } from "../../core/handlers/fill-missing-model-catalogs";
import type { UserSettings } from "@app/common/features/users/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
  OpenRouterKeyAction,
} from "../../core/handlers/types";

export interface ManageOpenRouterKeyOutput {
  settings: UserSettings;
}

export const manageOpenRouterKeyOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  requireServerVerifiedAuth: true,
};

const errorResponse = (
  status: number,
  body: { error: string; message: string; errorCode?: string },
) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

export function manageOpenRouterKey(
  input: OpenRouterKeyAction,
  deps: FunctionHandlerDeps,
): Effect.Effect<ManageOpenRouterKeyOutput | Response, unknown> {
  const userId = deps.userId;
  if (!userId) {
    return Effect.fail(new Error("Authentication is required"));
  }

  if (input.action !== "save" && input.action !== "remove") {
    const message = "Unsupported OpenRouter key action";
    return Effect.succeed(errorResponse(400, { error: message, message }));
  }

  return deps.modelBillingWorkflow
    .manageOpenRouterKey({ ...input, userId })
    .pipe(
      Effect.map((result) => {
        if ("error" in result) {
          const { message, errorCode, status } = result.error;
          return errorResponse(status, { error: message, message, errorCode });
        }
        if (input.action === "save") fillMissingModelCatalogs(deps, userId);
        return result;
      }),
    );
}
