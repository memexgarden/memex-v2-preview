import { MCP_DEFAULT_SCOPES } from "./constants";

export function uniqueScopes(scopeValue?: string | null): string[] {
  const requestedScopes =
    scopeValue?.trim().length != null && scopeValue.trim().length > 0
      ? scopeValue
          .trim()
          .split(/\s+/)
          .filter((scope) => scope.length > 0)
      : [...MCP_DEFAULT_SCOPES];

  const allowedScopes = new Set<string>(MCP_DEFAULT_SCOPES);
  const normalized = Array.from(new Set(requestedScopes));

  if (normalized.some((scope) => !allowedScopes.has(scope))) {
    throw new Error("Unsupported scope requested");
  }

  return normalized;
}

export function serializeScopes(scopes: string[]): string {
  return scopes.join(" ");
}

export function parseScopes(scopeValue: string | null | undefined): string[] {
  if (!scopeValue || scopeValue.trim().length === 0) {
    return [];
  }

  return Array.from(
    new Set(
      scopeValue
        .trim()
        .split(/\s+/)
        .filter((scope) => scope.length > 0),
    ),
  );
}

export function hasRequiredScope(
  scopeValue: string | null | undefined,
  requiredScope: string | null,
): boolean {
  if (!requiredScope) {
    return true;
  }

  return parseScopes(scopeValue).includes(requiredScope);
}
