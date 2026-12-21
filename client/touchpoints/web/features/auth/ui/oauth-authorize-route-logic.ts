import { getFunctionsUrl } from '@/setup/database-client'
import type { OAuthAuthorizationRequest } from '../services/oauth-relay-service'

const OAUTH_AUTHORIZE_MODE = 'oauth-authorize'

const OAUTH_AUTHORIZE_QUERY_PARAMS = {
    clientName: 'oauthClientName',
    clientId: 'oauthClientId',
    redirectUri: 'oauthRedirectUri',
    responseType: 'oauthResponseType',
    state: 'oauthState',
    scope: 'oauthScope',
    codeChallenge: 'oauthCodeChallenge',
    codeChallengeMethod: 'oauthCodeChallengeMethod',
    resource: 'oauthResource',
} as const

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]'])
const BROWSER_ONLY_REDIRECT_PROTOCOLS = new Set([
    'about:',
    'blob:',
    'data:',
    'file:',
    'filesystem:',
    'ftp:',
    'javascript:',
    'vbscript:',
    'view-source:',
    'ws:',
    'wss:',
])

export type OAuthAuthorizeConfig = {
    clientName: string
    authorizationRequest: OAuthAuthorizationRequest
}

export type OAuthAuthorizeRouteState =
    | { type: 'inactive' }
    | { type: 'invalid'; error: string }
    | { type: 'active'; config: OAuthAuthorizeConfig }

export function parseUrl(value: string): URL | null {
    try {
        return new URL(value)
    } catch {
        return null
    }
}

export function isAllowedConnectorRedirect(value: string): boolean {
    const url = parseUrl(value)
    if (!url) {
        return false
    }
    if (url.protocol === 'https:') {
        return true
    }
    if (url.protocol === 'http:') {
        return LOOPBACK_HOSTNAMES.has(url.hostname)
    }
    return !BROWSER_ONLY_REDIRECT_PROTOCOLS.has(url.protocol)
}

function isDeploymentAuthorizationServer(resourceUrl: URL): boolean {
    const deploymentUrl = new URL(getFunctionsUrl())
    if (resourceUrl.origin === deploymentUrl.origin) {
        return true
    }
    return (
        LOOPBACK_HOSTNAMES.has(deploymentUrl.hostname) &&
        LOOPBACK_HOSTNAMES.has(resourceUrl.hostname)
    )
}

function getRequiredQueryParam(
    params: URLSearchParams,
    key: string,
    label: string,
): string {
    const value = params.get(key)?.trim()
    if (!value) {
        throw new Error(`Missing ${label}.`)
    }
    return value
}

export function getOAuthAuthorizeRouteState(
    search: string,
): OAuthAuthorizeRouteState {
    const params = new URLSearchParams(search)
    if (params.get('mode') !== OAUTH_AUTHORIZE_MODE) {
        return { type: 'inactive' }
    }

    try {
        const responseType = getRequiredQueryParam(
            params,
            OAUTH_AUTHORIZE_QUERY_PARAMS.responseType,
            'connector response type',
        )
        const codeChallengeMethod = getRequiredQueryParam(
            params,
            OAUTH_AUTHORIZE_QUERY_PARAMS.codeChallengeMethod,
            'connector code challenge method',
        )

        if (responseType !== 'code') {
            throw new Error('Unsupported connector response type.')
        }

        if (codeChallengeMethod !== 'S256') {
            throw new Error('Unsupported connector PKCE method.')
        }

        const redirectUri = getRequiredQueryParam(
            params,
            OAUTH_AUTHORIZE_QUERY_PARAMS.redirectUri,
            'connector redirect URI',
        )
        if (!isAllowedConnectorRedirect(redirectUri)) {
            throw new Error('Unsupported connector redirect URI.')
        }

        const resource =
            params.get(OAUTH_AUTHORIZE_QUERY_PARAMS.resource) ?? undefined
        resolveOAuthAuthorizationCompleteUrl(resource)

        return {
            type: 'active',
            config: {
                clientName: getRequiredQueryParam(
                    params,
                    OAUTH_AUTHORIZE_QUERY_PARAMS.clientName,
                    'connector client name',
                ),
                authorizationRequest: {
                    client_id: getRequiredQueryParam(
                        params,
                        OAUTH_AUTHORIZE_QUERY_PARAMS.clientId,
                        'connector client ID',
                    ),
                    redirect_uri: redirectUri,
                    response_type: 'code',
                    state:
                        params.get(OAUTH_AUTHORIZE_QUERY_PARAMS.state) ??
                        undefined,
                    scope:
                        params.get(OAUTH_AUTHORIZE_QUERY_PARAMS.scope) ??
                        undefined,
                    code_challenge: getRequiredQueryParam(
                        params,
                        OAUTH_AUTHORIZE_QUERY_PARAMS.codeChallenge,
                        'connector code challenge',
                    ),
                    code_challenge_method: 'S256',
                    resource,
                },
            },
        }
    } catch (error) {
        return {
            type: 'invalid',
            error:
                error instanceof Error
                    ? error.message
                    : 'Invalid connector authorization request.',
        }
    }
}

function resolveOAuthAuthorizationServerBaseUrl(
    resource: string | undefined,
): string {
    const normalizedResource = resource?.trim()
    const resourceUrl = normalizedResource ? parseUrl(normalizedResource) : null
    if (resourceUrl) {
        if (!isDeploymentAuthorizationServer(resourceUrl)) {
            throw new Error(
                'This approval link points to a server outside this Memex instance.',
            )
        }

        const normalizedPath = resourceUrl.pathname.replace(/\/+$/, '') || '/'

        if (
            resourceUrl.hostname === 'localhost' &&
            resourceUrl.port === '54321' &&
            (normalizedPath === '/mcp' ||
                normalizedPath === '/api/v1/functions/mcp-server')
        ) {
            return 'http://localhost:8787'
        }

        if (normalizedPath === '/api/v1/functions/mcp-server') {
            return `${resourceUrl.origin}/api/v1/functions/mcp-server`
        }

        if (
            normalizedPath === '/' ||
            normalizedPath === '/api' ||
            normalizedPath === '/api/mcp'
        ) {
            return `${resourceUrl.origin}/api`
        }

        return resourceUrl.origin
    }

    return `${getFunctionsUrl().replace(/\/$/, '')}/mcp-server`
}

export function resolveOAuthAuthorizationCompleteUrl(
    resource: string | undefined,
): string {
    return `${resolveOAuthAuthorizationServerBaseUrl(resource)}/oauth/authorize/complete`
}

export function resolveOAuthAuthorizationClientUrl(
    resource: string | undefined,
): string {
    return `${resolveOAuthAuthorizationServerBaseUrl(resource)}/oauth/authorize/client`
}

export function resolveOAuthAuthorizationDenyUrl(
    authorizationRequest: OAuthAuthorizationRequest,
): string {
    const denyUrl = new URL(
        `${resolveOAuthAuthorizationServerBaseUrl(authorizationRequest.resource)}/oauth/authorize/deny`,
    )
    denyUrl.searchParams.set('client_id', authorizationRequest.client_id)
    denyUrl.searchParams.set('redirect_uri', authorizationRequest.redirect_uri)
    if (authorizationRequest.state) {
        denyUrl.searchParams.set('state', authorizationRequest.state)
    }
    return denyUrl.toString()
}
