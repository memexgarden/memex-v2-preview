import { assertUserCanWrite } from "@app/common/features/demo-mode/read-only-error";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { McpServerStorageInterface } from "../storage/mcp-server-storage";
import {
  MCP_ACCESS_TOKEN_TTL_MS,
  MCP_AUTHORIZATION_CODE_TTL_MS,
  MCP_DEFAULT_SCOPES,
  MCP_REFRESH_TOKEN_TTL_MS,
} from "./constants";
import {
  constantTimeEquals,
  generateOpaqueToken,
  sha256,
  verifyPkceCodeVerifier,
} from "./oauth-crypto";
import {
  buildBaseAuthContext,
  type OAuthResourceContext,
} from "./oauth-endpoints";
import { redirectUriMatchesRegistered } from "./oauth-redirects";
import {
  AUTHORIZE_QUERY_SCHEMA,
  parseJsonBody,
  parseRevokeRequest,
  parseTokenRequest,
  type RevokeRequestPayload,
  type TokenRequestPayload,
} from "./oauth-request-parsing";
import {
  getEffectiveRequestPath,
  PROTECTED_RESOURCE_METADATA_PREFIX,
  resolveDefaultResourceKind,
  resolveMcpResourcePath,
} from "./oauth-request-paths";
import {
  normalizeResource,
  requestedResourceMatchesGrant,
  resourcesMatch,
  tokenResourceMatchesContext,
  trimTrailingSlash,
} from "./oauth-resource-matching";
import { createOAuthErrorResponse, jsonResponse } from "./oauth-responses";
import {
  hasRequiredScope,
  parseScopes,
  serializeScopes,
  uniqueScopes,
} from "./oauth-scopes";

type WrapperDeps = FunctionHandlerDeps;

type McpAuthContext = OAuthResourceContext;

export type AuthResolution =
  | {
      ok: true;
      userId: string;
      authType: "session" | "oauth" | "apiKey" | "runtime";
      grantedScopes: string[] | null;
      authClaims?: Record<string, unknown> | null;
      clientId?: string;
      resource?: string;
      clientName?: string;
      runtimeExecutionId?: string;
    }
  | {
      ok: false;
      invalidToken: boolean;
      insufficientScope: boolean;
      requiredScope: string | null;
    };

export function buildApiAuthContext(request: Request): OAuthResourceContext {
  const baseContext = buildBaseAuthContext(request);

  return {
    ...baseContext,
    resourcePath: "",
    resourceUrl: baseContext.origin,
    protectedResourceMetadataUrl: `${baseContext.authorizationServerUrl}${PROTECTED_RESOURCE_METADATA_PREFIX}`,
  };
}

export function buildMcpAuthContext(request: Request): McpAuthContext {
  const baseContext = buildBaseAuthContext(request);
  const resourcePath = resolveMcpResourcePath(getEffectiveRequestPath(request));
  const metadataResourcePath =
    resourcePath === "/api/mcp" ? "/mcp" : resourcePath;

  return {
    ...baseContext,
    resourcePath,
    resourceUrl: `${baseContext.origin}${resourcePath}`,
    protectedResourceMetadataUrl: `${baseContext.authorizationServerUrl}${PROTECTED_RESOURCE_METADATA_PREFIX}${metadataResourcePath}`,
  };
}

export function resolveOAuthResourceContext(
  request: Request,
  resource: string | null | undefined,
  fallbackKind = resolveDefaultResourceKind(request),
): OAuthResourceContext | null {
  const apiContext = buildApiAuthContext(request);
  const mcpContext = buildMcpAuthContext(request);

  if (!resource || resource.trim().length === 0) {
    return fallbackKind === "mcp" ? mcpContext : apiContext;
  }

  const trimmedResource = trimTrailingSlash(resource.trim());
  if (resourcesMatch(trimmedResource, apiContext.resourceUrl)) {
    return apiContext;
  }
  if (resourcesMatch(trimmedResource, mcpContext.resourceUrl)) {
    return mcpContext;
  }

  return null;
}

export function deriveRequiredScopeFromMethod(method: string): string {
  switch (method.toUpperCase()) {
    case "GET":
    case "HEAD":
      return MCP_DEFAULT_SCOPES[0];
    case "POST":
    case "PUT":
    case "PATCH":
    case "DELETE":
    default:
      return MCP_DEFAULT_SCOPES[1];
  }
}

function getStorage(deps: WrapperDeps): McpServerStorageInterface {
  return deps.storage.mcpServer;
}

async function getUserIdFromBearerToken(
  request: Request,
  deps: WrapperDeps,
): Promise<string | null> {
  const authHeader =
    request.headers.get("authorization") ??
    request.headers.get("Authorization");
  const token = authHeader?.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : null;

  if (!token) {
    return null;
  }

  const { user, error } =
    await deps.services.authAdmin.getUserForAccessToken(token);

  if (error || !user) {
    return null;
  }

  return user.id;
}

export async function handleAuthorizationComplete(
  request: Request,
  deps: WrapperDeps,
): Promise<Response> {
  const userId = await getUserIdFromBearerToken(request, deps);
  if (!userId) {
    return createOAuthErrorResponse(
      "access_denied",
      "A valid Memex session is required to approve this connector.",
      401,
    );
  }

  assertUserCanWrite(userId);
  let body: { authorizationRequest?: unknown } | null;
  try {
    body = await parseJsonBody<{
      authorizationRequest?: unknown;
    } | null>(request);
  } catch (error) {
    return createOAuthErrorResponse(
      "invalid_request",
      error instanceof Error
        ? error.message
        : "Expected a valid JSON request body.",
    );
  }

  const parsedResult = AUTHORIZE_QUERY_SCHEMA.safeParse(
    body?.authorizationRequest,
  );
  if (!parsedResult.success) {
    return createOAuthErrorResponse(
      "invalid_request",
      parsedResult.error.issues[0]?.message ?? "Invalid authorization request.",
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
  const storage = getStorage(deps);
  const client = await storage.getClientByClientId(parsed.client_id);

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
  const codeHash = await sha256(code);

  await storage.upsertConsent({
    client_id: parsed.client_id,
    user_id: userId,
    resource,
    scope: serializeScopes(scopes),
  });

  await storage.createAuthorizationCode({
    code_hash: codeHash,
    client_id: parsed.client_id,
    user_id: userId,
    redirect_uri: parsed.redirect_uri,
    resource,
    scope: serializeScopes(scopes),
    code_challenge: parsed.code_challenge,
    code_challenge_method: parsed.code_challenge_method,
    expires_at: new Date(now + MCP_AUTHORIZATION_CODE_TTL_MS).toISOString(),
  });

  const redirectUrl = new URL(parsed.redirect_uri);
  redirectUrl.searchParams.set("code", code);
  if (parsed.state) {
    redirectUrl.searchParams.set("state", parsed.state);
  }

  return jsonResponse({
    redirectTo: redirectUrl.toString(),
  });
}

async function generateTokenPair() {
  const accessToken = generateOpaqueToken(32);
  const refreshToken = generateOpaqueToken(32);
  const accessTokenHash = await sha256(accessToken);
  const refreshTokenHash = await sha256(refreshToken);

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
}

async function issueTokenPair(params: {
  storage: McpServerStorageInterface;
  clientId: string;
  userId: string;
  resource: string;
  scope: string;
}) {
  const tokenPair = await generateTokenPair();
  const familyId = crypto.randomUUID();

  await params.storage.createAccessToken({
    token_hash: tokenPair.accessTokenHash,
    family_id: familyId,
    client_id: params.clientId,
    user_id: params.userId,
    resource: params.resource,
    scope: params.scope,
    expires_at: tokenPair.accessTokenExpiresAt,
  });

  await params.storage.createRefreshToken({
    token_hash: tokenPair.refreshTokenHash,
    family_id: familyId,
    client_id: params.clientId,
    user_id: params.userId,
    resource: params.resource,
    scope: params.scope,
    expires_at: tokenPair.refreshTokenExpiresAt,
  });

  return tokenPair;
}

export async function handleTokenExchange(
  request: Request,
  deps: WrapperDeps,
): Promise<Response> {
  const storage = getStorage(deps);
  let payload: TokenRequestPayload;
  try {
    payload = await parseTokenRequest(request);
  } catch (error) {
    return createOAuthErrorResponse(
      "invalid_request",
      error instanceof Error
        ? error.message
        : "Expected a valid token request body.",
    );
  }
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

  const client = await storage.getClientByClientId(clientId);
  if (!client || client.disabled_at != null) {
    return createOAuthErrorResponse(
      "invalid_client",
      "Unknown connector client.",
      401,
    );
  }

  if (payload.grantType === "authorization_code") {
    if (!payload.code || !payload.redirectUri || !payload.codeVerifier) {
      return createOAuthErrorResponse(
        "invalid_request",
        "Missing code, redirect_uri, or code_verifier.",
      );
    }

    const codeHash = await sha256(payload.code);
    const authorizationCode =
      await storage.getUnusedAuthorizationCode(codeHash);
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

    if (
      !constantTimeEquals(authorizationCode.redirect_uri, payload.redirectUri)
    ) {
      return createOAuthErrorResponse(
        "invalid_grant",
        "Redirect URI mismatch.",
      );
    }

    const pkceValid = await verifyPkceCodeVerifier({
      codeVerifier: payload.codeVerifier,
      expectedCodeChallenge: authorizationCode.code_challenge,
      method: authorizationCode.code_challenge_method,
    });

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

    assertUserCanWrite(authorizationCode.user_id);
    if (!(await storage.consumeAuthorizationCode(codeHash))) {
      return createOAuthErrorResponse(
        "invalid_grant",
        "The authorization code has expired or has already been used.",
      );
    }

    const tokenPair = await issueTokenPair({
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
    if (!payload.refreshToken) {
      return createOAuthErrorResponse(
        "invalid_request",
        "Missing refresh_token.",
      );
    }

    const refreshTokenHash = await sha256(payload.refreshToken);
    const refreshToken = await storage.getRefreshTokenByHash(refreshTokenHash);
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

    assertUserCanWrite(refreshToken.user_id);
    // Rotation must see previously used tokens to revoke their family,
    // including when two refresh requests race.
    const tokenPair = await generateTokenPair();
    const scope = await storage.rotateRefreshToken({
      currentTokenHash: refreshTokenHash,
      clientId,
      resource: requestedResource,
      accessTokenHash: tokenPair.accessTokenHash,
      accessTokenExpiresAt: tokenPair.accessTokenExpiresAt,
      replacementTokenHash: tokenPair.refreshTokenHash,
      replacementTokenExpiresAt: tokenPair.refreshTokenExpiresAt,
    });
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
}

export async function handleTokenRevocation(
  request: Request,
  deps: WrapperDeps,
): Promise<Response> {
  const storage = getStorage(deps);
  let payload: RevokeRequestPayload;
  try {
    payload = await parseRevokeRequest(request);
  } catch (error) {
    return createOAuthErrorResponse(
      "invalid_request",
      error instanceof Error
        ? error.message
        : "Expected a valid revocation request body.",
    );
  }

  const token = payload.token?.trim();
  if (!token) {
    return createOAuthErrorResponse(
      "invalid_request",
      "Missing token parameter.",
    );
  }

  const clientId = payload.clientId?.trim() || null;
  if (clientId) {
    const client = await storage.getClientByClientId(clientId);
    if (!client || client.disabled_at != null) {
      return createOAuthErrorResponse(
        "invalid_client",
        "Unknown connector client.",
        401,
      );
    }
  }

  const tokenHash = await sha256(token);
  const tryRevokeAccessToken = async (): Promise<boolean> => {
    const accessToken = await storage.getAccessTokenByHash(tokenHash);
    if (!accessToken) {
      return false;
    }
    if (clientId && accessToken.client_id !== clientId) {
      return false;
    }
    await storage.revokeAccessToken(tokenHash);
    return true;
  };

  const tryRevokeRefreshToken = async (): Promise<boolean> => {
    const refreshToken = await storage.getRefreshTokenByHash(tokenHash);
    if (!refreshToken) {
      return false;
    }
    if (clientId && refreshToken.client_id !== clientId) {
      return false;
    }
    await storage.revokeRefreshToken(tokenHash);
    return true;
  };

  if (payload.tokenTypeHint === "refresh_token") {
    const revoked = await tryRevokeRefreshToken();
    if (!revoked) {
      await tryRevokeAccessToken();
    }
  } else {
    const revoked = await tryRevokeAccessToken();
    if (!revoked) {
      await tryRevokeRefreshToken();
    }
  }

  return new Response(null, {
    status: 200,
    headers: {
      "Cache-Control": "no-store",
      Pragma: "no-cache",
    },
  });
}

export function buildOAuthUnauthorizedResponse(
  context: OAuthResourceContext,
  resolution: Extract<AuthResolution, { ok: false }>,
): Response {
  const authenticateError = resolution.insufficientScope
    ? "insufficient_scope"
    : resolution.invalidToken
      ? "invalid_token"
      : null;
  const authenticateHeader = [
    'Bearer realm="memex"',
    `resource_metadata="${context.protectedResourceMetadataUrl}"`,
    authenticateError ? `error="${authenticateError}"` : null,
    resolution.insufficientScope && resolution.requiredScope
      ? `scope="${resolution.requiredScope}"`
      : null,
  ]
    .filter(Boolean)
    .join(", ");

  return jsonResponse(
    {
      error: resolution.insufficientScope
        ? "Insufficient scope"
        : resolution.invalidToken
          ? "Unauthorized"
          : "Authentication required",
    },
    resolution.insufficientScope ? 403 : 401,
    {
      "WWW-Authenticate": authenticateHeader,
      "Cache-Control": "no-store",
    },
  );
}

async function resolveUserIdFromJwt(params: {
  accessToken: string;
  authAdmin: WrapperDeps["services"]["authAdmin"];
  requireServerVerifiedAuth?: boolean;
}): Promise<{ userId: string; claims: Record<string, unknown> | null } | null> {
  if (
    params.requireServerVerifiedAuth ||
    typeof params.authAdmin.verifyAccessTokenClaims !== "function"
  ) {
    const { user, error } = await params.authAdmin
      .getUserForAccessToken(params.accessToken)
      .catch(() => ({ user: null, error: null }));
    if (error || !user?.id) return null;
    return {
      userId: user.id,
      claims: {
        sub: user.id,
        role: "authenticated",
        ...(user.email ? { email: user.email } : {}),
      },
    };
  }

  const { userId, claims, error } = await params.authAdmin
    .verifyAccessTokenClaims(params.accessToken)
    .catch(() => ({ userId: null, claims: null, error: null }));
  if (error || !userId) return null;
  return {
    userId,
    claims:
      claims && typeof claims === "object"
        ? { ...(claims as Record<string, unknown>) }
        : null,
  };
}

async function resolveApiKeyUserId(
  storage: WrapperDeps["storage"]["user"],
  apiKey: string,
  requestedUserId: string | null,
): Promise<string | null> {
  if (!requestedUserId) {
    return storage.findUserIdByApiKey(apiKey);
  }

  const settings =
    await storage.getUserSettingsForSettingsRoute(requestedUserId);
  const expectedApiKey = settings?.mcpServer?.config?.apiKey;
  return typeof expectedApiKey === "string" &&
    constantTimeEquals(expectedApiKey, apiKey)
    ? requestedUserId
    : null;
}

export async function resolveAuthenticatedRequestUser(params: {
  request: Request;
  deps: WrapperDeps;
  allowApiKey?: boolean;
  requireServerVerifiedAuth?: boolean;
  oauth?:
    | {
        exposure: "auto" | false;
        context: OAuthResourceContext;
        requiredScope: string | null;
      }
    | undefined;
}): Promise<AuthResolution> {
  const storage = getStorage(params.deps);
  const url = new URL(params.request.url);

  const authHeader =
    params.request.headers.get("authorization") ??
    params.request.headers.get("Authorization");
  const bearerToken = authHeader?.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : null;

  if (bearerToken && bearerToken.split(".").length === 3) {
    const jwtAuth = await resolveUserIdFromJwt({
      accessToken: bearerToken,
      authAdmin: params.deps.services.authAdmin,
      requireServerVerifiedAuth: params.requireServerVerifiedAuth,
    });

    if (jwtAuth) {
      return {
        ok: true,
        userId: jwtAuth.userId,
        authType: "session",
        grantedScopes: null,
        authClaims: jwtAuth.claims,
      };
    }
  }

  // Account operations require a live Memex session. An explicit personal
  // key opt-in applies only when the caller supplied no bearer credential.
  if (
    params.requireServerVerifiedAuth &&
    (authHeader != null || params.allowApiKey !== true)
  ) {
    return {
      ok: false,
      invalidToken:
        authHeader != null ||
        params.request.headers.has("x-api-key") ||
        url.searchParams.has("apiKey"),
      insufficientScope: false,
      requiredScope: null,
    };
  }

  if (bearerToken) {
    if (
      params.oauth?.exposure === "auto" &&
      bearerToken.startsWith("memex_run_")
    ) {
      const runtimeToken = await storage
        .getRuntimeMcpTokenByHash(await sha256(bearerToken))
        .catch((error) => {
          params.deps.services.logger.error("Runtime MCP token lookup failed", {
            error,
          });
          return null;
        });
      if (
        runtimeToken &&
        runtimeToken.revoked_at == null &&
        new Date(runtimeToken.expires_at).getTime() >= Date.now()
      ) {
        const scopes = Array.isArray(runtimeToken.scopes)
          ? runtimeToken.scopes.filter(
              (scope): scope is string => typeof scope === "string",
            )
          : [];
        if (
          params.oauth.requiredScope &&
          !scopes.includes(params.oauth.requiredScope)
        ) {
          return {
            ok: false,
            invalidToken: false,
            insufficientScope: true,
            requiredScope: params.oauth.requiredScope,
          };
        }
        return {
          ok: true,
          userId: runtimeToken.user_id,
          authType: "runtime",
          grantedScopes: scopes,
          clientName: "Memex provider runtime",
          runtimeExecutionId: runtimeToken.execution_id,
        };
      }
    }

    if (params.oauth?.exposure === "auto") {
      const accessToken = await storage
        .getAccessTokenByHash(await sha256(bearerToken))
        .catch((error) => {
          params.deps.services.logger.error("OAuth token lookup failed", {
            error,
          });
          return null;
        });
      if (
        accessToken &&
        accessToken.revoked_at == null &&
        new Date(accessToken.expires_at).getTime() >= Date.now() &&
        tokenResourceMatchesContext(accessToken.resource, params.oauth.context)
      ) {
        if (!hasRequiredScope(accessToken.scope, params.oauth.requiredScope)) {
          return {
            ok: false,
            invalidToken: false,
            insufficientScope: true,
            requiredScope: params.oauth.requiredScope,
          };
        }

        const client = await storage
          .getClientByClientId(accessToken.client_id)
          .catch((error) => {
            params.deps.services.logger.error("OAuth client lookup failed", {
              error,
            });
            return null;
          });
        if (!client || client.disabled_at != null) {
          return {
            ok: false,
            invalidToken: true,
            insufficientScope: false,
            requiredScope: params.oauth.requiredScope,
          };
        }

        return {
          ok: true,
          userId: accessToken.user_id,
          authType: "oauth",
          grantedScopes: parseScopes(accessToken.scope),
          clientId: accessToken.client_id,
          resource: accessToken.resource,
          clientName: client.client_name,
        };
      }
    }

    return {
      ok: false,
      invalidToken: true,
      insufficientScope: false,
      requiredScope: params.oauth?.requiredScope ?? null,
    };
  }

  const apiAuthUserId =
    params.request.headers.get("x-user-id") ||
    params.request.headers.get("X-User-Id") ||
    url.searchParams.get("userId");
  const apiAuthKey =
    params.request.headers.get("x-api-key") ||
    params.request.headers.get("X-Api-Key") ||
    url.searchParams.get("apiKey");

  const trimmedApiAuthUserId = apiAuthUserId?.trim() || null;
  const trimmedApiAuthKey = apiAuthKey?.trim() ?? null;

  if (params.allowApiKey !== false && trimmedApiAuthKey) {
    try {
      const userId = await resolveApiKeyUserId(
        params.deps.storage.user,
        trimmedApiAuthKey,
        trimmedApiAuthUserId,
      );
      if (userId) {
        return {
          ok: true,
          userId,
          authType: "apiKey",
          grantedScopes: null,
        };
      }
    } catch (error) {
      params.deps.services.logger.error("API key authentication failed", {
        error,
      });
    }

    return {
      ok: false,
      invalidToken: true,
      insufficientScope: false,
      requiredScope: params.oauth?.requiredScope ?? null,
    };
  }

  return {
    ok: false,
    invalidToken: false,
    insufficientScope: false,
    requiredScope: params.oauth?.requiredScope ?? null,
  };
}

export async function resolveMcpAuthenticatedUser(
  request: Request,
  deps: WrapperDeps,
  context: McpAuthContext,
): Promise<AuthResolution> {
  return resolveAuthenticatedRequestUser({
    request,
    deps,
    allowApiKey: true,
    oauth: {
      exposure: "auto",
      context,
      requiredScope: null,
    },
  });
}

export async function ensureAuthenticatedMcpUser(
  request: Request,
  deps: WrapperDeps,
  context: McpAuthContext,
): Promise<
  | {
      userId: string;
      authType: "session" | "oauth" | "apiKey" | "runtime";
      grantedScopes: string[] | null;
      clientId?: string;
      resource?: string;
      clientName?: string;
      runtimeExecutionId?: string;
    }
  | Response
> {
  const result = await resolveMcpAuthenticatedUser(request, deps, context);
  if (result.ok) {
    return {
      userId: result.userId,
      authType: result.authType,
      grantedScopes: result.grantedScopes,
      clientId: result.clientId,
      resource: result.resource,
      clientName: result.clientName,
      runtimeExecutionId: result.runtimeExecutionId,
    };
  }

  return buildOAuthUnauthorizedResponse(context, result);
}
