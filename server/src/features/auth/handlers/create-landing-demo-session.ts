import { Effect } from "effect";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { resolveLandingDemoOwnerUserId } from "../utils/landing-demo";
import { signInToLandingDemo } from "../utils/user-sessions";
import { getMemexCorsAllowedOrigins } from "../../core/utils/web-app-origin";

export const createLandingDemoSessionOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  passThroughInvalidAuth: true,
  cors: {
    allowedOrigins: getMemexCorsAllowedOrigins(),
    allowCredentials: true,
  },
};

export function createLandingDemoSession(
  input: { slug?: string | null },
  deps: FunctionHandlerDeps,
): Effect.Effect<{ session: AuthSessionPayload }, unknown> {
  const userId = resolveLandingDemoOwnerUserId(input.slug, {
    apiUrl: deps.getApiUrl(),
  });
  if (!userId) {
    return Effect.fail(new Error("Unknown landing demo slug"));
  }

  return signInToLandingDemo(userId, deps).pipe(
    Effect.map((session) => ({ session })),
  );
}
