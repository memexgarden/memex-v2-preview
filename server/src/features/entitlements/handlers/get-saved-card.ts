import type { Effect } from "effect";
import type { GetSavedCardOutput } from "../types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export function getSavedCard(
  _payload: Record<string, never>,
  deps: FunctionHandlerDeps,
): Effect.Effect<GetSavedCardOutput, unknown> {
  return deps.checkoutWorkflow.getSavedCard(deps.userId);
}

export const getSavedCardOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  requireServerVerifiedAuth: true,
  cancelOnDisconnect: true,
};
