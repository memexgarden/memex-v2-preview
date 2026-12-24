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

export async function manageOpenRouterKey(
  input: OpenRouterKeyAction,
  deps: FunctionHandlerDeps,
): Promise<ManageOpenRouterKeyOutput | Response> {
  const userId = deps.userId;
  if (!userId) {
    throw new Error("Authentication is required");
  }

  if (input.action !== "save" && input.action !== "remove") {
    return new Response(
      JSON.stringify({
        error: "Unsupported OpenRouter key action",
        message: "Unsupported OpenRouter key action",
      }),
      {
        status: 400,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  const result = await deps.modelBillingWorkflow.manageOpenRouterKey({
    ...input,
    userId,
  });
  if ("error" in result) {
    return new Response(
      JSON.stringify({
        error: result.error.message,
        message: result.error.message,
        errorCode: result.error.errorCode,
      }),
      {
        status: result.error.status,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  if (input.action === "save") fillMissingModelCatalogs(deps, userId);

  return result;
}
