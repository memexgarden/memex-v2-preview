import { MCP_DEFAULT_SCOPES, MEMEX_DOCUMENTATION_URL } from "./constants";
import { buildApiAuthContext, buildMcpAuthContext } from "./oauth";
import type { OAuthResourceContext } from "./oauth-endpoints";
import {
  getEffectiveRequestPath,
  PROTECTED_RESOURCE_METADATA_PREFIX,
  stripKnownMcpPrefixes,
} from "./oauth-request-paths";
import { jsonResponse } from "./oauth-responses";

export function isProtectedResourceMetadataRequest(request: Request): boolean {
  return resolveProtectedResourceMetadataContext(request) != null;
}

export function resolveProtectedResourceMetadataContext(
  request: Request,
): OAuthResourceContext | null {
  const pathname = stripKnownMcpPrefixes(getEffectiveRequestPath(request));
  const normalized =
    pathname.length > 1 && pathname.endsWith("/")
      ? pathname.slice(0, -1)
      : pathname;

  if (normalized === PROTECTED_RESOURCE_METADATA_PREFIX) {
    return buildApiAuthContext(request);
  }

  if (
    normalized === `${PROTECTED_RESOURCE_METADATA_PREFIX}/mcp` ||
    normalized === `${PROTECTED_RESOURCE_METADATA_PREFIX}/api/mcp` ||
    normalized === `${PROTECTED_RESOURCE_METADATA_PREFIX}/mcp-server` ||
    normalized ===
      `${PROTECTED_RESOURCE_METADATA_PREFIX}/api/v1/functions/mcp-server`
  ) {
    return buildMcpAuthContext(request);
  }

  return null;
}

export function handleProtectedResourceMetadata(
  context: OAuthResourceContext,
): Response {
  return jsonResponse({
    resource: context.resourceUrl,
    authorization_servers: [context.authorizationServerUrl],
    scopes_supported: [...MCP_DEFAULT_SCOPES],
    bearer_methods_supported: ["header"],
    resource_documentation_uri: MEMEX_DOCUMENTATION_URL,
  });
}

export function handleAuthorizationServerMetadata(
  context: OAuthResourceContext,
): Response {
  return jsonResponse({
    issuer: context.authorizationServerUrl,
    authorization_endpoint: context.authorizationEndpoint,
    token_endpoint: context.tokenEndpoint,
    revocation_endpoint: context.revocationEndpoint,
    revocation_endpoint_auth_methods_supported: ["none"],
    registration_endpoint: context.registrationEndpoint,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [...MCP_DEFAULT_SCOPES],
    service_documentation: MEMEX_DOCUMENTATION_URL,
  });
}
