import type { Effect } from "effect";
import type { CheckoutInput, CheckoutOutput } from "../types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export function checkout(
  payload: CheckoutInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<CheckoutOutput, unknown> {
  const idempotencyKey =
    deps.request.headers.get("Idempotency-Key")?.trim() || undefined;
  return deps.checkoutWorkflow.checkout({
    userId: deps.userId,
    payload,
    idempotencyKey,
    // The wrappers set authClaims only for a verified session JWT, never
    // for an API key or for a nested call that MCP makes for its caller.
    isSignedInSession: deps.authClaims != null && !deps.isServiceRequest,
  });
}

export const checkoutOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  requireServerVerifiedAuth: true,
  allowApiKey: true,
};
