const OAUTH_SCOPE_READ = "api:read";
const OAUTH_SCOPE_WRITE = "api:write";
const OAUTH_DEFAULT_SCOPES = [OAUTH_SCOPE_READ, OAUTH_SCOPE_WRITE] as const;

export const MCP_DEFAULT_SCOPES = OAUTH_DEFAULT_SCOPES;

export const MCP_ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;
export const MCP_REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const MCP_AUTHORIZATION_CODE_TTL_MS = 10 * 60 * 1000;

export const MEMEX_DOCUMENTATION_URL = "https://docs.memex.garden";
