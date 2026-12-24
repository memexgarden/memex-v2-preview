import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt } from "../../core/utils/attempt";
import { MCP_DEFAULT_SCOPES } from "./constants";
import { resolveOAuthResourceContext } from "./oauth";
import type { OAuthResourceContext } from "./oauth-endpoints";
import { isLocalHost } from "./oauth-helpers";
import {
  isAllowedRedirectUri,
  redirectUriMatchesRegistered,
} from "./oauth-redirects";
import {
  type AuthorizationRequest,
  AUTHORIZE_QUERY_SCHEMA,
} from "./oauth-request-parsing";
import { resolveDefaultResourceKind } from "./oauth-request-paths";
import { normalizeResource } from "./oauth-resource-matching";
import {
  htmlResponse,
  jsonResponse,
  redirectResponse,
} from "./oauth-responses";
import { serializeScopes, uniqueScopes } from "./oauth-scopes";

const OAUTH_AUTHORIZE_MODE = "oauth-authorize";
const OAUTH_AUTHORIZE_QUERY_PARAMS = {
  clientName: "oauthClientName",
  clientId: "oauthClientId",
  redirectUri: "oauthRedirectUri",
  responseType: "oauthResponseType",
  state: "oauthState",
  scope: "oauthScope",
  codeChallenge: "oauthCodeChallenge",
  codeChallengeMethod: "oauthCodeChallengeMethod",
  resource: "oauthResource",
} as const;

function inferAuthorizationRequestFallbackKind(
  request: Request,
): "api" | "mcp" {
  const redirectUri = new URL(request.url).searchParams.get("redirect_uri");
  if (!redirectUri) {
    return resolveDefaultResourceKind(request);
  }

  try {
    const redirectUrl = new URL(redirectUri);
    if (
      isLocalHost(redirectUrl.hostname) ||
      redirectUrl.pathname.includes("/mcp/")
    ) {
      return "mcp";
    }
  } catch {
    return resolveDefaultResourceKind(request);
  }

  return resolveDefaultResourceKind(request);
}

function normalizeAuthorizationRequestForRedirect(
  authorizationRequest: AuthorizationRequest,
  context: OAuthResourceContext,
): AuthorizationRequest {
  return {
    ...authorizationRequest,
    scope: serializeScopes(uniqueScopes(authorizationRequest.scope)),
    resource:
      normalizeResource(authorizationRequest.resource, context) ?? undefined,
  };
}

function buildMemexAuthorizeRedirectUrl(params: {
  context: OAuthResourceContext;
  clientName: string;
  authorizationRequest: AuthorizationRequest;
}): string {
  const query = new URLSearchParams({
    mode: OAUTH_AUTHORIZE_MODE,
    [OAUTH_AUTHORIZE_QUERY_PARAMS.clientName]: params.clientName,
    [OAUTH_AUTHORIZE_QUERY_PARAMS.clientId]:
      params.authorizationRequest.client_id,
    [OAUTH_AUTHORIZE_QUERY_PARAMS.redirectUri]:
      params.authorizationRequest.redirect_uri,
    [OAUTH_AUTHORIZE_QUERY_PARAMS.responseType]:
      params.authorizationRequest.response_type,
    [OAUTH_AUTHORIZE_QUERY_PARAMS.scope]:
      params.authorizationRequest.scope ??
      serializeScopes([...MCP_DEFAULT_SCOPES]),
    [OAUTH_AUTHORIZE_QUERY_PARAMS.codeChallenge]:
      params.authorizationRequest.code_challenge,
    [OAUTH_AUTHORIZE_QUERY_PARAMS.codeChallengeMethod]:
      params.authorizationRequest.code_challenge_method,
  });

  if (params.authorizationRequest.state) {
    query.set(
      OAUTH_AUTHORIZE_QUERY_PARAMS.state,
      params.authorizationRequest.state,
    );
  }

  if (params.authorizationRequest.resource) {
    query.set(
      OAUTH_AUTHORIZE_QUERY_PARAMS.resource,
      params.authorizationRequest.resource,
    );
  }

  return `${params.context.memexAuthUrl}?${query.toString()}`;
}

function redirectAuthorizationError(params: {
  redirectUri: string;
  error: string;
  errorDescription: string;
  state?: string | null;
}): Response {
  const redirectUrl = new URL(params.redirectUri);
  redirectUrl.searchParams.set("error", params.error);
  redirectUrl.searchParams.set("error_description", params.errorDescription);
  if (params.state) {
    redirectUrl.searchParams.set("state", params.state);
  }
  return redirectResponse(redirectUrl.toString());
}

export function handleAuthorizationRequest(
  request: Request,
  deps: FunctionHandlerDeps,
  outcome: "consent" | "denied" = "consent",
): Effect.Effect<Response, unknown> {
  return Effect.gen(function* () {
    const url = new URL(request.url);
    const clientId = url.searchParams.get("client_id")?.trim();
    const redirectUri = url.searchParams.get("redirect_uri")?.trim();
    const state = url.searchParams.get("state");

    if (!clientId) {
      return htmlResponse("<h1>Unknown connector client</h1>", 400);
    }

    const storage = deps.storage.mcpServer;
    const client = yield* attempt(() => storage.getClientByClientId(clientId));

    if (!client || client.disabled_at != null) {
      return htmlResponse("<h1>Unknown connector client</h1>", 400);
    }

    if (
      !redirectUri ||
      !isAllowedRedirectUri(redirectUri) ||
      !redirectUriMatchesRegistered(client.redirect_uris, redirectUri)
    ) {
      return htmlResponse("<h1>Invalid redirect URI</h1>", 400);
    }

    if (outcome === "denied") {
      return redirectAuthorizationError({
        redirectUri,
        error: "access_denied",
        errorDescription:
          "The Memex account owner denied this connector request.",
        state,
      });
    }

    const requestedResource = url.searchParams.get("resource");
    const requestedContext = resolveOAuthResourceContext(
      request,
      requestedResource,
      requestedResource
        ? resolveDefaultResourceKind(request)
        : inferAuthorizationRequestFallbackKind(request),
    );
    if (!requestedContext) {
      return redirectAuthorizationError({
        redirectUri,
        error: "invalid_target",
        errorDescription: "Unsupported resource requested.",
        state,
      });
    }

    const responseType = url.searchParams.get("response_type");
    if (responseType && responseType !== "code") {
      return redirectAuthorizationError({
        redirectUri,
        error: "unsupported_response_type",
        errorDescription: "Only response_type=code is supported.",
        state,
      });
    }

    const parsedResult = AUTHORIZE_QUERY_SCHEMA.safeParse({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: responseType,
      state: state ?? undefined,
      scope: url.searchParams.get("scope") ?? undefined,
      code_challenge: url.searchParams.get("code_challenge"),
      code_challenge_method: url.searchParams.get("code_challenge_method"),
      resource: requestedResource ?? undefined,
    });

    if (!parsedResult.success) {
      return redirectAuthorizationError({
        redirectUri,
        error: "invalid_request",
        errorDescription:
          parsedResult.error.issues[0]?.message ??
          "Invalid authorization request.",
        state,
      });
    }

    const authorizationRequest = parsedResult.data;
    if (
      normalizeResource(authorizationRequest.resource, requestedContext) == null
    ) {
      return redirectAuthorizationError({
        redirectUri,
        error: "invalid_target",
        errorDescription: "Unsupported resource requested.",
        state,
      });
    }

    try {
      uniqueScopes(authorizationRequest.scope);
    } catch {
      return redirectAuthorizationError({
        redirectUri,
        error: "invalid_scope",
        errorDescription: "Unsupported scope requested.",
        state,
      });
    }

    const normalizedAuthorizationRequest =
      normalizeAuthorizationRequestForRedirect(
        authorizationRequest,
        requestedContext,
      );

    return redirectResponse(
      buildMemexAuthorizeRedirectUrl({
        clientName: client.client_name,
        authorizationRequest: normalizedAuthorizationRequest,
        context: requestedContext,
      }),
    );
  });
}

/**
 * Read-only lookup behind the consent page: the stored name of a client that
 * can complete this exact request, and nothing for one that can't.
 */
export function handleAuthorizationClientLookup(
  request: Request,
  deps: FunctionHandlerDeps,
): Effect.Effect<Response, unknown> {
  return Effect.gen(function* () {
    const { searchParams } = new URL(request.url);
    const clientId = searchParams.get("client_id");
    const redirectUri = searchParams.get("redirect_uri");
    const client = clientId
      ? yield* attempt(() =>
          deps.storage.mcpServer.getClientByClientId(clientId),
        )
      : null;

    if (
      !client ||
      client.disabled_at != null ||
      !redirectUri ||
      !isAllowedRedirectUri(redirectUri) ||
      !redirectUriMatchesRegistered(client.redirect_uris, redirectUri)
    ) {
      return jsonResponse({ error: "invalid_client" }, 404);
    }

    return jsonResponse({ client_name: client.client_name });
  });
}
