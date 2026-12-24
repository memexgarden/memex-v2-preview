import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt } from "../../core/utils/attempt";
import { sha256 } from "./oauth-crypto";
import { parseRevokeRequest } from "./oauth-request-parsing";
import { createOAuthErrorResponse } from "./oauth-responses";

export function handleTokenRevocation(
  request: Request,
  deps: FunctionHandlerDeps,
): Effect.Effect<Response, unknown> {
  return Effect.gen(function* () {
    const storage = deps.storage.mcpServer;
    const payload = yield* attempt(() => parseRevokeRequest(request)).pipe(
      Effect.catch((error) =>
        Effect.succeed(
          createOAuthErrorResponse(
            "invalid_request",
            error instanceof Error
              ? error.message
              : "Expected a valid revocation request body.",
          ),
        ),
      ),
    );
    if (payload instanceof Response) return payload;

    const token = payload.token?.trim();
    if (!token) {
      return createOAuthErrorResponse(
        "invalid_request",
        "Missing token parameter.",
      );
    }

    const clientId = payload.clientId?.trim() || null;
    if (clientId) {
      const client = yield* attempt(() =>
        storage.getClientByClientId(clientId),
      );
      if (!client || client.disabled_at != null) {
        return createOAuthErrorResponse(
          "invalid_client",
          "Unknown connector client.",
          401,
        );
      }
    }

    const tokenHash = yield* attempt(() => sha256(token));
    const tryRevokeAccessToken = Effect.gen(function* () {
      const accessToken = yield* attempt(() =>
        storage.getAccessTokenByHash(tokenHash),
      );
      if (!accessToken) {
        return false;
      }
      if (clientId && accessToken.client_id !== clientId) {
        return false;
      }
      yield* attempt(() => storage.revokeAccessToken(tokenHash));
      return true;
    });

    const tryRevokeRefreshToken = Effect.gen(function* () {
      const refreshToken = yield* attempt(() =>
        storage.getRefreshTokenByHash(tokenHash),
      );
      if (!refreshToken) {
        return false;
      }
      if (clientId && refreshToken.client_id !== clientId) {
        return false;
      }
      yield* attempt(() => storage.revokeRefreshToken(tokenHash));
      return true;
    });

    if (payload.tokenTypeHint === "refresh_token") {
      const revoked = yield* tryRevokeRefreshToken;
      if (!revoked) {
        yield* tryRevokeAccessToken;
      }
    } else {
      const revoked = yield* tryRevokeAccessToken;
      if (!revoked) {
        yield* tryRevokeRefreshToken;
      }
    }

    return new Response(null, {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        Pragma: "no-cache",
      },
    });
  });
}
