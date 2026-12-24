import { Effect } from "effect";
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

export function manageOpenRouterKey(
  input: OpenRouterKeyAction,
  deps: FunctionHandlerDeps,
): Effect.Effect<ManageOpenRouterKeyOutput | Response, unknown> {
  return Effect.gen(function* () {
    const userId = deps.userId;
    if (!userId) {
      return yield* Effect.fail(new Error("Authentication is required"));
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

    const result = yield* deps.modelBillingWorkflow.manageOpenRouterKey({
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

    return result;
  });
}
