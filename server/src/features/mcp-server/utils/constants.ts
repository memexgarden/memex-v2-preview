import {
  HOSTED_MEMEX_PUBLIC_ORIGIN,
  resolveMemexPublicEndpoints,
} from "@app/common/features/self-hosting/endpoints";
import { MEMEX_MCP_SERVER_INFO } from "@app/common/features/agent-actions/mcp-server-info";

export const MCP_SERVER_NAME = MEMEX_MCP_SERVER_INFO.name;
export const MCP_SERVER_VERSION = MEMEX_MCP_SERVER_INFO.version;

export const OAUTH_SCOPE_READ = "api:read";
export const OAUTH_SCOPE_WRITE = "api:write";
export const OAUTH_DEFAULT_SCOPES = [
  OAUTH_SCOPE_READ,
  OAUTH_SCOPE_WRITE,
] as const;

export const MCP_SCOPE_READ = OAUTH_SCOPE_READ;
export const MCP_SCOPE_WRITE = OAUTH_SCOPE_WRITE;
export const MCP_DEFAULT_SCOPES = OAUTH_DEFAULT_SCOPES;

export const MCP_ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;
export const MCP_REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const MCP_AUTHORIZATION_CODE_TTL_MS = 10 * 60 * 1000;

export const MCP_ALLOWED_REDIRECT_URIS = [
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
] as const;

export const MEMEX_AUTH_RELAY_BASE_URL = `${
  resolveMemexPublicEndpoints(HOSTED_MEMEX_PUBLIC_ORIGIN).authUrl
}?mode=auth`;
export const MEMEX_DOCUMENTATION_URL = "https://docs.memex.garden";
