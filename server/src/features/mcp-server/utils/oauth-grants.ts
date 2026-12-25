import { Effect } from "effect";
import { assertUserCanWrite } from "@app/common/features/core/utils/read-only-demo-error";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptSync } from "../../core/utils/attempt";
import {
  MCP_ACCESS_TOKEN_TTL_MS,
  MCP_AUTHORIZATION_CODE_TTL_MS,
  MCP_REFRESH_TOKEN_TTL_MS,
} from "./constants";
import { resolveOAuthResourceContext, resolveUserIdFromJwt } from "./oauth";
import {
  constantTimeEquals,
  generateOpaqueToken,
  sha256,
  verifyPkceCodeVerifier,
} from "./oauth-crypto";
import { redirectUriMatchesRegistered } from "./oauth-redirects";
import {
  AUTHORIZE_QUERY_SCHEMA,
  parseJsonBody,
  parseTokenRequest,
} from "./oauth-request-parsing";
import {
  normalizeResource,
  requestedResourceMatchesGrant,
} from "./oauth-resource-matching";
import { createOAuthErrorResponse, jsonResponse } from "./oauth-responses";
import { serializeScopes, uniqueScopes } from "./oauth-scopes";
import type { McpServerStorageInterface } from "../storage/types";

function getUserIdFromBearerToken(
  request: Request,
  deps: FunctionHandlerDeps,
): Effect.Effect<string | null, unknown> {
  return Effect.gen(function* () {
    const authHeader =
      request.headers.get("authorization") ??
      request.headers.get("Authorization");
    const token = authHeader?.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : null;

    if (!token) {
      return null;
    }

    const session = yield* resolveUserIdFromJwt({
      accessToken: token,
      authAdmin: deps.services.authAdmin,
      logger: deps.services.logger,
      requireServerVerifiedAuth: true,
    });
    return session?.userId ?? null;
  });
}

export function handleAuthorizationComplete(
  request: Request,
  deps: FunctionHandlerDeps,
): Effect.Effect<Response, unknown> {
  return Effect.gen(function* () {
    const userId = yield* getUserIdFromBearerToken(request, deps).pipe(
      Effect.catch(() =>
        Effect.succeed(
          createOAuthErrorResponse(
            "temporarily_unavailable",
            "Memex could not check your session. Try again in a moment.",
            503,
          ),
        ),
      ),
    );
    if (userId instanceof Response) return userId;
    if (!userId) {
      return createOAuthErrorResponse(
        "access_denied",
        "A valid Memex session is required to approve this connector.",
        401,
      );
    }

    yield* attemptSync(() => assertUserCanWrite(userId));
    const body = yield* attempt(() =>
      parseJsonBody<{
        authorizationRequest?: unknown;
      } | null>(request),
    ).pipe(
      Effect.catch((error) =>
        Effect.succeed(
          createOAuthErrorResponse(
            "invalid_request",
            error instanceof Error
              ? error.message
              : "Expected a valid JSON request body.",
          ),
        ),
      ),
    );
    if (body instanceof Response) return body;

    const parsedResult = AUTHORIZE_QUERY_SCHEMA.safeParse(
      body?.authorizationRequest,
    );
    if (!parsedResult.success) {
      return createOAuthErrorResponse(
        "invalid_request",
        parsedResult.error.issues[0]?.message ??
          "Invalid authorization request.",
      );
    }
    const parsed = parsedResult.data;

    const context = resolveOAuthResourceContext(request, parsed.resource);
    if (!context) {
      return createOAuthErrorResponse(
        "invalid_target",
        "Unsupported resource requested.",
      );
    }
    const storage = deps.storage.mcpServer;
    const client = yield* attempt(() =>
      storage.getClientByClientId(parsed.client_id),
    );

    if (!client || client.disabled_at != null) {
      return createOAuthErrorResponse(
        "invalid_client",
        "Unknown connector client.",
      );
    }

    if (
      !redirectUriMatchesRegistered(client.redirect_uris, parsed.redirect_uri)
    ) {
      return createOAuthErrorResponse(
        "invalid_request",
        "Redirect URI does not match the registered client.",
      );
    }

    const resource = normalizeResource(parsed.resource, context);
    if (!resource) {
      return createOAuthErrorResponse(
        "invalid_target",
        "Unsupported resource requested.",
      );
    }

    let scopes: string[];
    try {
      scopes = uniqueScopes(parsed.scope);
    } catch {
      return createOAuthErrorResponse(
        "invalid_scope",
        "Unsupported scope requested.",
      );
    }
    const now = Date.now();
    const code = generateOpaqueToken(32);
    const codeHash = yield* attempt(() => sha256(code));

    yield* attempt(() =>
      storage.upsertConsent({
        client_id: parsed.client_id,
        user_id: userId,
        resource,
        scope: serializeScopes(scopes),
      }),
    );

    yield* attempt(() =>
      storage.createAuthorizationCode({
        code_hash: codeHash,
        client_id: parsed.client_id,
        user_id: userId,
        redirect_uri: parsed.redirect_uri,
        resource,
        scope: serializeScopes(scopes),
        code_challenge: parsed.code_challenge,
        code_challenge_method: parsed.code_challenge_method,
        expires_at: new Date(now + MCP_AUTHORIZATION_CODE_TTL_MS).toISOString(),
      }),
    );

    const redirectUrl = new URL(parsed.redirect_uri);
    redirectUrl.searchParams.set("code", code);
    if (parsed.state) {
      redirectUrl.searchParams.set("state", parsed.state);
    }

    return jsonResponse({
      redirectTo: redirectUrl.toString(),
    });
  });
}

type TokenPair = {
  accessToken: string;
  accessTokenHash: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenHash: string;
  refreshTokenExpiresAt: string;
  expiresIn: number;
};

function generateTokenPair(): Effect.Effect<TokenPair, unknown> {
  return Effect.gen(function* () {
    const accessToken = generateOpaqueToken(32);
    const refreshToken = generateOpaqueToken(32);
    const accessTokenHash = yield* attempt(() => sha256(accessToken));
    const refreshTokenHash = yield* attempt(() => sha256(refreshToken));

    const accessTokenExpiresAt = new Date(
      Date.now() + MCP_ACCESS_TOKEN_TTL_MS,
    ).toISOString();
    const refreshTokenExpiresAt = new Date(
      Date.now() + MCP_REFRESH_TOKEN_TTL_MS,
    ).toISOString();

    return {
      accessToken,
      accessTokenHash,
      accessTokenExpiresAt,
      refreshToken,
      refreshTokenHash,
      refreshTokenExpiresAt,
      expiresIn: Math.floor(MCP_ACCESS_TOKEN_TTL_MS / 1000),
    };
  });
}

function issueTokenPair(params: {
  storage: McpServerStorageInterface;
  clientId: string;
  userId: string;
  resource: string;
  scope: string;
}): Effect.Effect<TokenPair, unknown> {
  return Effect.gen(function* () {
    const tokenPair = yield* generateTokenPair();
    const familyId = crypto.randomUUID();

    yield* attempt(() =>
      params.storage.createAccessToken({
        token_hash: tokenPair.accessTokenHash,
        family_id: familyId,
        client_id: params.clientId,
        user_id: params.userId,
        resource: params.resource,
        scope: params.scope,
        expires_at: tokenPair.accessTokenExpiresAt,
      }),
    );

    yield* attempt(() =>
      params.storage.createRefreshToken({
        token_hash: tokenPair.refreshTokenHash,
        family_id: familyId,
        client_id: params.clientId,
        user_id: params.userId,
        resource: params.resource,
        scope: params.scope,
        expires_at: tokenPair.refreshTokenExpiresAt,
      }),
    );

    return tokenPair;
  });
}

export function handleTokenExchange(
  request: Request,
  deps: FunctionHandlerDeps,
): Effect.Effect<Response, unknown> {
  return Effect.gen(function* () {
    const storage = deps.storage.mcpServer;
    const payload = yield* attempt(() => parseTokenRequest(request)).pipe(
      Effect.catch((error) =>
        Effect.succeed(
          createOAuthErrorResponse(
            "invalid_request",
            error instanceof Error
              ? error.message
              : "Expected a valid token request body.",
          ),
        ),
      ),
    );
    if (payload instanceof Response) return payload;
    const context = resolveOAuthResourceContext(request, payload.resource);
    if (!context) {
      return createOAuthErrorResponse(
        "invalid_target",
        "Unsupported resource requested.",
      );
    }
    const clientId = payload.clientId?.trim();

    if (!clientId) {
      return createOAuthErrorResponse(
        "invalid_client",
        "Missing client_id.",
        401,
      );
    }

    const client = yield* attempt(() => storage.getClientByClientId(clientId));
    if (!client || client.disabled_at != null) {
      return createOAuthErrorResponse(
        "invalid_client",
        "Unknown connector client.",
        401,
      );
    }

    if (payload.grantType === "authorization_code") {
      const { code, redirectUri, codeVerifier } = payload;
      if (!code || !redirectUri || !codeVerifier) {
        return createOAuthErrorResponse(
          "invalid_request",
          "Missing code, redirect_uri, or code_verifier.",
        );
      }

      const codeHash = yield* attempt(() => sha256(code));
      const authorizationCode = yield* attempt(() =>
        storage.getUnusedAuthorizationCode(codeHash),
      );
      if (!authorizationCode) {
        return createOAuthErrorResponse(
          "invalid_grant",
          "The authorization code is invalid or has already been used.",
        );
      }

      if (new Date(authorizationCode.expires_at).getTime() < Date.now()) {
        return createOAuthErrorResponse(
          "invalid_grant",
          "The authorization code has expired.",
        );
      }

      if (authorizationCode.client_id !== clientId) {
        return createOAuthErrorResponse(
          "invalid_grant",
          "Authorization code was issued to a different client.",
        );
      }

      if (!constantTimeEquals(authorizationCode.redirect_uri, redirectUri)) {
        return createOAuthErrorResponse(
          "invalid_grant",
          "Redirect URI mismatch.",
        );
      }

      const pkceValid = yield* attempt(() =>
        verifyPkceCodeVerifier({
          codeVerifier,
          expectedCodeChallenge: authorizationCode.code_challenge,
          method: authorizationCode.code_challenge_method,
        }),
      );

      if (!pkceValid) {
        return createOAuthErrorResponse(
          "invalid_grant",
          "PKCE verification failed.",
        );
      }

      const requestedResource = payload.resource
        ? normalizeResource(payload.resource, context)
        : authorizationCode.resource;
      if (
        !requestedResource ||
        !requestedResourceMatchesGrant(
          requestedResource,
          authorizationCode.resource,
          context,
        )
      ) {
        return createOAuthErrorResponse(
          "invalid_target",
          "Resource parameter mismatch.",
        );
      }

      yield* attemptSync(() => assertUserCanWrite(authorizationCode.user_id));
      if (!(yield* attempt(() => storage.consumeAuthorizationCode(codeHash)))) {
        return createOAuthErrorResponse(
          "invalid_grant",
          "The authorization code has expired or has already been used.",
        );
      }

      const tokenPair = yield* issueTokenPair({
        storage,
        clientId,
        userId: authorizationCode.user_id,
        resource: requestedResource,
        scope: authorizationCode.scope,
      });
      return jsonResponse(
        {
          access_token: tokenPair.accessToken,
          token_type: "Bearer",
          expires_in: tokenPair.expiresIn,
          refresh_token: tokenPair.refreshToken,
          scope: authorizationCode.scope,
          resource: requestedResource,
        },
        200,
        {
          "Cache-Control": "no-store",
          Pragma: "no-cache",
        },
      );
    }

    if (payload.grantType === "refresh_token") {
      const presentedToken = payload.refreshToken;
      if (!presentedToken) {
        return createOAuthErrorResponse(
          "invalid_request",
          "Missing refresh_token.",
        );
      }

      const refreshTokenHash = yield* attempt(() => sha256(presentedToken));
      const refreshToken = yield* attempt(() =>
        storage.getRefreshTokenByHash(refreshTokenHash),
      );
      if (!refreshToken) {
        return createOAuthErrorResponse(
          "invalid_grant",
          "Unknown refresh token.",
        );
      }

      if (refreshToken.client_id !== clientId) {
        return createOAuthErrorResponse(
          "invalid_grant",
          "Refresh token was issued to a different client.",
        );
      }

      const requestedResource = payload.resource
        ? normalizeResource(payload.resource, context)
        : refreshToken.resource;
      if (
        !requestedResource ||
        !requestedResourceMatchesGrant(
          requestedResource,
          refreshToken.resource,
          context,
        )
      ) {
        return createOAuthErrorResponse(
          "invalid_target",
          "Resource parameter mismatch.",
        );
      }

      yield* attemptSync(() => assertUserCanWrite(refreshToken.user_id));
      // Rotation must see previously used tokens to revoke their family,
      // including when two refresh requests race.
      const tokenPair = yield* generateTokenPair();
      const scope = yield* attempt(() =>
        storage.rotateRefreshToken({
          currentTokenHash: refreshTokenHash,
          clientId,
          resource: requestedResource,
          accessTokenHash: tokenPair.accessTokenHash,
          accessTokenExpiresAt: tokenPair.accessTokenExpiresAt,
          replacementTokenHash: tokenPair.refreshTokenHash,
          replacementTokenExpiresAt: tokenPair.refreshTokenExpiresAt,
        }),
      );
      if (scope == null) {
        return createOAuthErrorResponse(
          "invalid_grant",
          "Refresh token is no longer valid.",
        );
      }

      return jsonResponse(
        {
          access_token: tokenPair.accessToken,
          token_type: "Bearer",
          expires_in: tokenPair.expiresIn,
          refresh_token: tokenPair.refreshToken,
          scope,
          resource: requestedResource,
        },
        200,
        {
          "Cache-Control": "no-store",
          Pragma: "no-cache",
        },
      );
    }

    return createOAuthErrorResponse(
      "unsupported_grant_type",
      "Supported grant types are authorization_code and refresh_token.",
    );
  });
}
