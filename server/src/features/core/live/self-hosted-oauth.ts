import {
  buildApiAuthContext,
  buildOAuthUnauthorizedResponse,
  deriveRequiredScopeFromMethod,
  resolveAuthenticatedRequestUser,
} from "~/features/mcp-server/utils/oauth";

export const selfHostedOAuthRequestHandlers = {
  buildApiAuthContext,
  buildOAuthUnauthorizedResponse,
  deriveRequiredScopeFromMethod,
  resolveAuthenticatedRequestUser,
};
