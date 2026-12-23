import type { OAuthResourceContext } from "./oauth-endpoints";
import { isLocalHost } from "./oauth-helpers";

export function trimTrailingSlash(value: string): string {
  return value.endsWith("/") ? value.slice(0, -1) : value;
}

export function normalizeResource(
  resource: string | null | undefined,
  context: OAuthResourceContext,
): string | null {
  if (!resource || resource.trim().length === 0) {
    return context.resourceUrl;
  }

  const trimmed = trimTrailingSlash(resource.trim());
  return resourcesMatch(trimmed, context.resourceUrl)
    ? context.resourceUrl
    : null;
}

export function resourcesMatch(left: string, right: string): boolean {
  const normalizedLeft = trimTrailingSlash(left);
  const normalizedRight = trimTrailingSlash(right);
  if (normalizedLeft === normalizedRight) {
    return true;
  }

  try {
    const leftUrl = new URL(normalizedLeft);
    const rightUrl = new URL(normalizedRight);
    return (
      isLocalHost(leftUrl.hostname) &&
      isLocalHost(rightUrl.hostname) &&
      leftUrl.pathname.replace(/\/$/, "") ===
        rightUrl.pathname.replace(/\/$/, "")
    );
  } catch {
    return false;
  }
}

export function tokenResourceMatchesContext(
  tokenResource: string,
  context: OAuthResourceContext,
): boolean {
  if (resourcesMatch(tokenResource, context.resourceUrl)) {
    return true;
  }

  // Earlier Codex OAuth clients did not send `resource` on the authorize
  // request, so we issued root API tokens. Those tokens have the same Memex
  // API scope model and should keep working for MCP calls.
  return (
    context.resourcePath.length > 0 &&
    resourcesMatch(tokenResource, context.origin)
  );
}

export function requestedResourceMatchesGrant(
  requestedResource: string,
  grantResource: string,
  context: OAuthResourceContext,
): boolean {
  if (resourcesMatch(requestedResource, grantResource)) {
    return true;
  }

  // A grant for the root origin also accepts a token request for this
  // instance's MCP resource.
  const grantIsRoot = resourcesMatch(grantResource, context.origin);
  const requestIsMcp =
    context.resourcePath.length > 0 &&
    resourcesMatch(requestedResource, context.resourceUrl);
  return grantIsRoot && requestIsMcp;
}
