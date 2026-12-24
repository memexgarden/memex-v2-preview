import { Effect } from "effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import type { InitializeUserOutput, InitializeUserPayload } from "../types";
import { getMemexCorsAllowedOrigins } from "../../core/utils/web-app-origin";

export const initializeUserOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  requireServerVerifiedAuth: true,
  oauthExposure: false,
  cors: {
    allowedOrigins: getMemexCorsAllowedOrigins(),
    allowCredentials: true,
  },
};

export function initializeUser(
  payload: InitializeUserPayload | undefined,
  deps: FunctionHandlerDeps,
): Effect.Effect<InitializeUserOutput, unknown> {
  return Effect.gen(function* () {
    const auth = yield* Effect.tryPromise({
      try: () => deps.authWorkflow.createLogic(deps),
      catch: (error) => error,
    });
    return yield* auth.initializeUser(payload);
  });
}
