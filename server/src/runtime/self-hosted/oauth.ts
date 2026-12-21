import {
    buildApiAuthContext,
    buildOAuthUnauthorizedResponse,
    deriveRequiredScopeFromMethod,
    resolveAuthenticatedRequestUser,
} from '~/features/mcp-server/oauth'

export const selfHostedOAuthRequestHandlers = {
    buildApiAuthContext,
    buildOAuthUnauthorizedResponse,
    deriveRequiredScopeFromMethod,
    resolveAuthenticatedRequestUser,
}
