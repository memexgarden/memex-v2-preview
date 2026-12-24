import type { Effect } from "effect";
import type { OpenCheckoutLinkInput, OpenCheckoutLinkOutput } from "../types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export function openCheckoutLink(
  payload: OpenCheckoutLinkInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<OpenCheckoutLinkOutput, unknown> {
  return deps.checkoutWorkflow.openCheckoutLink(payload?.token);
}

// The signed token is the authorization: the person who follows the link may
// not be signed in, and the link only lets them pay for the account it names.
export const openCheckoutLinkOptions: FunctionHandlerOptions = {
  requiresAuth: false,
};
