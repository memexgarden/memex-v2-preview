import { Effect } from "effect";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import {
  isDemoUserId,
  isLocalLandingDemoApiUrl,
  LANDING_DEMO_ACCOUNT_EMAIL,
  LOCAL_LANDING_DEMO_OWNER_USER_ID,
} from "@app/common/features/demo-mode/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { getEnv } from "../../core/utils/env";
import { z } from "zod";
import { createInstanceAuthRequest, instanceAuthUser } from "./instance-auth";

const sessionResponse = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_at: z.number().optional(),
  token_type: z.string(),
  user: instanceAuthUser,
});

function publicAuth(deps: FunctionHandlerDeps) {
  const key = deps.getPublishableKey?.();
  if (!key) throw new Error("Memex public authentication is unavailable");
  const request = createInstanceAuthRequest({ key });
  return async (grantType: "refresh_token" | "password", body: object) =>
    sessionResponse.parse(
      await request(`token?grant_type=${grantType}`, {
        method: "POST",
        body,
      }),
    );
}

function transferableSession(
  session: z.infer<typeof sessionResponse>,
): AuthSessionPayload {
  return {
    accessToken: session.access_token,
    refreshToken: session.refresh_token,
    expiresAt: session.expires_at ?? null,
    tokenType: session.token_type,
    providerToken: null,
    providerRefreshToken: null,
  };
}

export function signInToLandingDemo(
  userId: string,
  deps: FunctionHandlerDeps,
): Effect.Effect<AuthSessionPayload, unknown> {
  return Effect.gen(function* () {
    if (!isDemoUserId(userId)) {
      return yield* Effect.fail(new Error("Unknown landing demo account"));
    }
    const { user, error: lookupError } = yield* Effect.tryPromise({
      try: () => deps.services.authAdmin.getUserById(userId),
      catch: (error) => error,
    });
    if (
      lookupError ||
      user?.email !== LANDING_DEMO_ACCOUNT_EMAIL ||
      user.app_metadata.account_type !== "demo_readonly"
    ) {
      return yield* Effect.fail(
        new Error("The read-only landing demo account is unavailable"),
      );
    }
    const localFixture =
      getEnv("MEMEX_LANDING_DEMO") !== "true" &&
      userId === LOCAL_LANDING_DEMO_OWNER_USER_ID &&
      isLocalLandingDemoApiUrl(deps.getApiUrl());
    const password =
      getEnv("LANDING_DEMO_PASSWORD") ||
      (localFixture ? "memex-local-demo-password" : "");
    if (!password) {
      return yield* Effect.fail(
        new Error("The landing demo password is not configured"),
      );
    }

    const session = yield* Effect.tryPromise({
      try: async () =>
        publicAuth(deps)("password", {
          email: LANDING_DEMO_ACCOUNT_EMAIL,
          password,
        }),
      catch: (error) => error,
    });
    if (
      session.user.id !== userId ||
      session.user.email !== LANDING_DEMO_ACCOUNT_EMAIL ||
      session.user.app_metadata.account_type !== "demo_readonly"
    ) {
      return yield* Effect.fail(
        new Error("The read-only landing demo account could not sign in"),
      );
    }
    return transferableSession(session);
  });
}
