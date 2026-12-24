import type { Effect } from "effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export function createBillingPortal(
  _payload: Record<string, never>,
  deps: FunctionHandlerDeps,
): Effect.Effect<{ portalUrl: string }, unknown> {
  return deps.billingPortalWorkflow.createBillingPortalSession(deps.userId);
}

export const createBillingPortalOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  requireServerVerifiedAuth: true,
};
