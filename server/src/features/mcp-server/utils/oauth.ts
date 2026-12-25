import { Effect } from "effect";
import type { InstanceAuthError } from "../../auth/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { MCP_DEFAULT_SCOPES } from "./constants";
import { constantTimeEquals, sha256 } from "./oauth-crypto";
import {
  buildBaseAuthContext,
  type OAuthResourceContext,
} from "./oauth-endpoints";
import {
  getEffectiveRequestPath,
  PROTECTED_RESOURCE_METADATA_PREFIX,
  resolveDefaultResourceKind,
  resolveMcpResourcePath,
} from "./oauth-request-paths";
import {
  resourcesMatch,
  tokenResourceMatchesContext,
  trimTrailingSlash,
} from "./oauth-resource-matching";
import { jsonResponse } from "./oauth-responses";
import { hasRequiredScope, parseScopes } from "./oauth-scopes";
import type { McpServerStorageInterface } from "../storage/types";
import type { AuthResolution } from "../types";

type WrapperDeps = FunctionHandlerDeps;

type McpAuthContext = OAuthResourceContext;

// A Memex key is a UUID. A longer text can exceed the limit of the database URL.
const MAX_API_KEY_LENGTH = 1_024;
const USER_ID_PATTERN = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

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

/**
 * The credential could not be checked. This is not a refusal: a client that
 * reads it as one signs the user out during an outage.
 */
class AuthenticationUnavailableError extends Error {
  readonly httpStatus = 503;

  constructor(cause: unknown) {
    super("Authentication is temporarily unavailable", { cause });
    this.name = "AuthenticationUnavailableError";
  }
}

/** Only an answer of the auth service about the token itself refuses it. */
function isSessionRefusal(error: InstanceAuthError): boolean {
  const { status } = error;
  return (
    status !== undefined &&
    status >= 400 &&
    status < 500 &&
    status !== 408 &&
    status !== 429
  );
}

/** One read that decides access. Its failure is an outage, not an answer. */
function checkCredential<A>(params: {
  logFailure: (error: unknown) => void;
  read: Effect.Effect<A, unknown>;
}): Effect.Effect<A, AuthenticationUnavailableError> {
  return params.read.pipe(
    Effect.tapError((error) => Effect.sync(() => params.logFailure(error))),
    Effect.mapError((error) => new AuthenticationUnavailableError(error)),
  );
}

function resolveUserIdFromJwt(params: {
  accessToken: string;
  authAdmin: WrapperDeps["services"]["authAdmin"];
  logger: WrapperDeps["services"]["logger"];
  requireServerVerifiedAuth?: boolean;
}): Effect.Effect<
  { userId: string; claims: Record<string, unknown> | null } | null,
  AuthenticationUnavailableError
> {
  const { accessToken, authAdmin, logger } = params;
  const logFailure = (error: unknown) =>
    logger.error("Session verification failed", { error });
  if (
    params.requireServerVerifiedAuth ||
    typeof authAdmin.verifyAccessTokenClaims !== "function"
  ) {
    return checkCredential({
      logFailure,
      read: attempt(() => authAdmin.getUserForAccessToken(accessToken)).pipe(
        Effect.flatMap((result) =>
          result.error && !isSessionRefusal(result.error)
            ? Effect.fail(result.error)
            : Effect.succeed(result),
        ),
      ),
    }).pipe(
      Effect.map(({ user, error }) =>
        error || !user?.id
          ? null
          : {
              userId: user.id,
              claims: {
                sub: user.id,
                role: "authenticated",
                ...(user.email ? { email: user.email } : {}),
              },
            },
      ),
    );
  }

  return checkCredential({
    logFailure,
    read: attempt(async () => authAdmin.verifyAccessTokenClaims!(accessToken)),
  }).pipe(
    Effect.map(({ userId, claims, error }) =>
      error || !userId
        ? null
        : {
            userId,
            claims:
              claims && typeof claims === "object"
                ? { ...(claims as Record<string, unknown>) }
                : null,
          },
    ),
  );
}

const resolveApiKeyUserId = Effect.fnUntraced(function* (
  storage: WrapperDeps["storage"]["user"],
  apiKey: string,
  requestedUserId: string | null,
): Effect.fn.Return<string | null, unknown> {
  // The database fails on a text with a NUL character. No key can have one.
  if (apiKey.length > MAX_API_KEY_LENGTH || apiKey.includes("\0")) return null;
  if (!requestedUserId) {
    return yield* attempt(() => storage.findUserIdByApiKey(apiKey));
  }
  // The database fails on an ID that is not a UUID. No user can have it.
  if (!USER_ID_PATTERN.test(requestedUserId)) return null;

  const settings = yield* attempt((signal) =>
    storage.getUserSettingsForSettingsRoute(requestedUserId, { signal }),
  );
  const expectedApiKey = settings?.mcpServer?.config?.apiKey;
  return typeof expectedApiKey === "string" &&
    constantTimeEquals(expectedApiKey, apiKey)
    ? requestedUserId
    : null;
});

type AuthenticationParams = {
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
};

/**
 * Finds the user of a request. Rejects with a 503 error when a service or the
 * database could not check the credential.
 */
export function resolveAuthenticatedRequestUser(
  params: AuthenticationParams,
): Promise<AuthResolution> {
  return runBoundaryEffect(resolveRequestUser(params));
}

const resolveRequestUser = Effect.fnUntraced(function* (
  params: AuthenticationParams,
): Effect.fn.Return<AuthResolution, AuthenticationUnavailableError> {
  const storage = getStorage(params.deps);
  const { logger } = params.deps.services;
  const url = new URL(params.request.url);

  const authHeader =
    params.request.headers.get("authorization") ??
    params.request.headers.get("Authorization");
  const bearerToken = authHeader?.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : null;

  if (bearerToken && bearerToken.split(".").length === 3) {
    const jwtAuth = yield* resolveUserIdFromJwt({
      accessToken: bearerToken,
      authAdmin: params.deps.services.authAdmin,
      logger,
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
      const runtimeToken = yield* checkCredential({
        logFailure: (error) =>
          logger.error("Runtime MCP token lookup failed", { error }),
        read: attempt(() => sha256(bearerToken)).pipe(
          Effect.flatMap((hash) =>
            attempt(() => storage.getRuntimeMcpTokenByHash(hash)),
          ),
        ),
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
      const accessToken = yield* checkCredential({
        logFailure: (error) =>
          logger.error("OAuth token lookup failed", { error }),
        read: attempt(() => sha256(bearerToken)).pipe(
          Effect.flatMap((hash) =>
            attempt(() => storage.getAccessTokenByHash(hash)),
          ),
        ),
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

        const client = yield* checkCredential({
          logFailure: (error) =>
            logger.error("OAuth client lookup failed", { error }),
          read: attempt(() =>
            storage.getClientByClientId(accessToken.client_id),
          ),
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
    const userId = yield* checkCredential({
      logFailure: (error) =>
        logger.error("API key authentication failed", { error }),
      read: resolveApiKeyUserId(
        params.deps.storage.user,
        trimmedApiAuthKey,
        trimmedApiAuthUserId,
      ),
    });
    if (userId) {
      return {
        ok: true,
        userId,
        authType: "apiKey",
        grantedScopes: null,
      };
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
});

async function resolveMcpAuthenticatedUser(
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
