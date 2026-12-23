import { Effect } from "effect";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import { SIGN_IN_LINK_TOKEN_PATH } from "@app/common/features/auth/utils/sign-in-link";
import { createInstanceAuthRequest } from "@/features/auth/utils/instance-api";
import { parseSessionTokens } from "@/features/auth/utils/instance-response-parser";
import { getApiUrl, getPublishableKey } from "@/features/core/utils/api-url";

export interface SignInLinkServiceInterface {
  /** Consumes a one-time sign-in link token and returns the new session it grants. */
  exchange(token: string): Effect.Effect<AuthSessionPayload, unknown>;
}

export class SignInLinkService implements SignInLinkServiceInterface {
  exchange(token: string): Effect.Effect<AuthSessionPayload, unknown> {
    return Effect.gen(function* () {
      const request = createInstanceAuthRequest({
        getApiUrl,
        getPublishableKey,
      });
      const response = yield* Effect.tryPromise({
        try: () => request(SIGN_IN_LINK_TOKEN_PATH, { body: { token } }),
        catch: (error) => error,
      });
      const tokens = yield* Effect.tryPromise({
        try: () => parseSessionTokens(response),
        catch: (error) => error,
      });
      return {
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        expiresAt: null,
        tokenType: "bearer",
        providerToken: null,
        providerRefreshToken: null,
      };
    });
  }
}
