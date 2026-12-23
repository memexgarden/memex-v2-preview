export const AUTHORIZATION_SERVER_METADATA_PATH =
  "/.well-known/oauth-authorization-server";
export const PROTECTED_RESOURCE_METADATA_PREFIX =
  "/.well-known/oauth-protected-resource";
export const OAUTH_AUTHORIZE_PATH = "/oauth/authorize";
export const OAUTH_AUTHORIZE_COMPLETE_PATH = "/oauth/authorize/complete";
const OAUTH_AUTHORIZE_DENY_PATH = "/oauth/authorize/deny";
const OAUTH_AUTHORIZE_CLIENT_PATH = "/oauth/authorize/client";
export const OAUTH_TOKEN_PATH = "/oauth/token";
export const OAUTH_REVOKE_PATH = "/oauth/revoke";
export const OAUTH_REGISTRATION_PATH = "/oauth/register";

export function getEffectiveRequestPath(request: Request): string {
  return (
    request.headers.get("x-memex-forwarded-path") ??
    request.headers.get("x-forwarded-path") ??
    new URL(request.url).pathname
  );
}

export function resolveMcpResourcePath(pathname: string): string {
  if (
    pathname === "/api/v1/functions/mcp-server" ||
    pathname.startsWith("/api/v1/functions/mcp-server/")
  ) {
    return "/api/v1/functions/mcp-server";
  }

  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return "/api/mcp";
  }

  if (pathname === "/mcp-server" || pathname.startsWith("/mcp-server/")) {
    return "/mcp-server";
  }

  return "/mcp";
}

function isMcpRoutePath(pathname: string): boolean {
  return (
    pathname === "/api/mcp" ||
    pathname === "/api/mcp/" ||
    pathname.startsWith("/api/mcp/") ||
    pathname === "/mcp" ||
    pathname === "/mcp/" ||
    pathname.startsWith("/mcp/") ||
    pathname === "/mcp-server" ||
    pathname === "/mcp-server/" ||
    pathname.startsWith("/mcp-server/") ||
    pathname === "/api/v1/functions/mcp-server" ||
    pathname === "/api/v1/functions/mcp-server/" ||
    pathname.startsWith("/api/v1/functions/mcp-server/")
  );
}

export function stripKnownMcpPrefixes(pathname: string): string {
  for (const prefix of [
    "/api/v1/functions/mcp-server",
    "/api/mcp",
    "/mcp-server",
    "/mcp",
    "/api",
  ]) {
    if (pathname === prefix || pathname === `${prefix}/`) {
      return "/";
    }
    if (pathname.startsWith(`${prefix}/`)) {
      return pathname.slice(prefix.length);
    }
  }

  return pathname;
}

export function resolveDefaultResourceKind(request: Request): "api" | "mcp" {
  return isMcpRoutePath(getEffectiveRequestPath(request)) ? "mcp" : "api";
}

export function isAuthorizationServerMetadataRequest(
  request: Request,
): boolean {
  const pathname = stripKnownMcpPrefixes(getEffectiveRequestPath(request));
  return pathname === AUTHORIZATION_SERVER_METADATA_PATH;
}

export function isAuthorizeRequest(request: Request): boolean {
  const pathname = stripKnownMcpPrefixes(getEffectiveRequestPath(request));
  return pathname === OAUTH_AUTHORIZE_PATH;
}

export function isAuthorizeCompleteRequest(request: Request): boolean {
  const pathname = stripKnownMcpPrefixes(getEffectiveRequestPath(request));
  return pathname === OAUTH_AUTHORIZE_COMPLETE_PATH;
}

export function isAuthorizeDenyRequest(request: Request): boolean {
  const pathname = stripKnownMcpPrefixes(getEffectiveRequestPath(request));
  return pathname === OAUTH_AUTHORIZE_DENY_PATH;
}

export function isAuthorizeClientRequest(request: Request): boolean {
  const pathname = stripKnownMcpPrefixes(getEffectiveRequestPath(request));
  return pathname === OAUTH_AUTHORIZE_CLIENT_PATH;
}

export function isTokenRequest(request: Request): boolean {
  const pathname = stripKnownMcpPrefixes(getEffectiveRequestPath(request));
  return pathname === OAUTH_TOKEN_PATH;
}

export function isRevokeRequest(request: Request): boolean {
  const pathname = stripKnownMcpPrefixes(getEffectiveRequestPath(request));
  return pathname === OAUTH_REVOKE_PATH;
}

export function isRegistrationRequest(request: Request): boolean {
  const pathname = stripKnownMcpPrefixes(getEffectiveRequestPath(request));
  return pathname === OAUTH_REGISTRATION_PATH;
}

export function isMcpResourceRequest(request: Request): boolean {
  const pathname = stripKnownMcpPrefixes(getEffectiveRequestPath(request));
  return pathname === "/";
}
