import {
    isAllowedRedirectUri,
    redirectUriMatchesRegistered,
} from './oauth-redirects'
import { assertUserCanWrite } from '@app/common/features/demo-mode/read-only-error'
import { Buffer } from 'node:buffer'
import { z } from 'zod'
import type { FunctionHandlerDeps } from '../../functions/types'
import type { Json } from '@app/common/storage/database.types'
import { getEnv } from '~/utils/env'
import { getMemexWebAppOrigin } from '~/utils/web-app-origin'

import {
    MCP_ACCESS_TOKEN_TTL_MS,
    MCP_AUTHORIZATION_CODE_TTL_MS,
    MCP_DEFAULT_SCOPES,
    MCP_REFRESH_TOKEN_TTL_MS,
    MEMEX_DOCUMENTATION_URL,
} from './constants'
import type { McpServerStorageInterface } from './storage'

type WrapperDeps = FunctionHandlerDeps

const emptyStringToUndefined = (value: unknown): unknown =>
    typeof value === 'string' && value.trim().length === 0 ? undefined : value

const REDIRECT_URI_SCHEMA = z.string().url().refine(isAllowedRedirectUri, {
    message: 'Unsupported redirect URI',
})

const AUTHORIZE_QUERY_SCHEMA = z.object({
    client_id: z.string().min(1),
    redirect_uri: REDIRECT_URI_SCHEMA,
    response_type: z.literal('code'),
    state: z.string().optional(),
    scope: z.string().optional(),
    code_challenge: z.string().min(43).max(256),
    code_challenge_method: z.literal('S256'),
    resource: z.string().optional(),
})

const CLIENT_REGISTRATION_SCHEMA = z.object({
    client_name: z.preprocess(
        emptyStringToUndefined,
        z.string().trim().min(1).max(200).optional(),
    ),
    client_uri: z.preprocess(
        emptyStringToUndefined,
        z.string().url().optional(),
    ),
    logo_uri: z.preprocess(emptyStringToUndefined, z.string().url().optional()),
    software_id: z.preprocess(
        emptyStringToUndefined,
        z.string().trim().min(1).max(200).optional(),
    ),
    software_version: z.preprocess(
        emptyStringToUndefined,
        z.string().trim().min(1).max(100).optional(),
    ),
    memex_client_source: z
        .enum([
            'memex_codex_plugin',
            'memex_claude_plugin',
            'memex_grok_plugin',
        ])
        .optional(),
    redirect_uris: z.array(REDIRECT_URI_SCHEMA).min(1),
    grant_types: z
        .array(z.enum(['authorization_code', 'refresh_token']))
        .optional(),
    response_types: z.array(z.literal('code')).optional(),
    token_endpoint_auth_method: z.literal('none').optional(),
})

type AuthorizationRequest = z.infer<typeof AUTHORIZE_QUERY_SCHEMA>
type ClientRegistrationRequest = z.infer<typeof CLIENT_REGISTRATION_SCHEMA>

type TokenRequestPayload = {
    grantType: string | null
    code?: string | null
    redirectUri?: string | null
    codeVerifier?: string | null
    refreshToken?: string | null
    clientId?: string | null
    resource?: string | null
}

export type OAuthResourceContext = {
    origin: string
    authorizationServerUrl: string
    resourcePath: string
    resourceUrl: string
    protectedResourceMetadataUrl: string
    authorizationServerMetadataUrl: string
    authorizationEndpoint: string
    authorizationCompleteEndpoint: string
    tokenEndpoint: string
    revocationEndpoint: string
    registrationEndpoint: string
    memexAuthUrl: string
}

type McpAuthContext = OAuthResourceContext

export type AuthResolution =
    | {
          ok: true
          userId: string
          authType: 'session' | 'oauth' | 'apiKey' | 'runtime'
          grantedScopes: string[] | null
          authClaims?: Record<string, unknown> | null
          clientId?: string
          resource?: string
          clientName?: string
          runtimeExecutionId?: string
      }
    | {
          ok: false
          invalidToken: boolean
          insufficientScope: boolean
          requiredScope: string | null
      }

type OAuthClientMetadata = Json

const AUTHORIZATION_SERVER_METADATA_PATH =
    '/.well-known/oauth-authorization-server'
const PROTECTED_RESOURCE_METADATA_PREFIX =
    '/.well-known/oauth-protected-resource'
const OAUTH_AUTHORIZE_PATH = '/oauth/authorize'
const OAUTH_AUTHORIZE_COMPLETE_PATH = '/oauth/authorize/complete'
const OAUTH_AUTHORIZE_DENY_PATH = '/oauth/authorize/deny'
const OAUTH_AUTHORIZE_CLIENT_PATH = '/oauth/authorize/client'
const OAUTH_TOKEN_PATH = '/oauth/token'
const OAUTH_REVOKE_PATH = '/oauth/revoke'
const OAUTH_REGISTRATION_PATH = '/oauth/register'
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

function jsonResponse(
    body: unknown,
    status = 200,
    headers?: Record<string, string>,
): Response {
    return new Response(JSON.stringify(body, null, 2), {
        status,
        headers: {
            'Content-Type': 'application/json',
            ...headers,
        },
    })
}

function htmlResponse(html: string, status = 200): Response {
    return new Response(html, {
        status,
        headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
        },
    })
}

function redirectResponse(location: string, status = 302): Response {
    return new Response(null, {
        status,
        headers: {
            Location: location,
            'Cache-Control': 'no-store',
        },
    })
}

function trimTrailingSlash(value: string): string {
    return value.endsWith('/') ? value.slice(0, -1) : value
}

function isLocalHost(hostname: string): boolean {
    return (
        hostname === 'localhost' ||
        hostname === '127.0.0.1' ||
        hostname === '::1' ||
        hostname === '[::1]' ||
        hostname === '10.0.2.2' ||
        hostname === '0.0.0.0' ||
        hostname.endsWith('.localhost')
    )
}

function firstHeaderValue(value: string | null): string | null {
    if (!value) return null
    const first = value.split(',')[0]?.trim()
    return first && first.length > 0 ? first : null
}

function resolvePublicOrigin(request: Request): string {
    const configuredOrigin = getEnv('MEMEX_PUBLIC_ORIGIN').trim()
    if (configuredOrigin) return new URL(configuredOrigin).origin
    const url = new URL(request.url)
    let forwardedHost = firstHeaderValue(
        request.headers.get('x-memex-forwarded-host') ??
            request.headers.get('x-forwarded-host'),
    )
    const forwardedProto = firstHeaderValue(
        request.headers.get('x-memex-forwarded-proto') ??
            request.headers.get('x-forwarded-proto'),
    )

    if (
        forwardedHost &&
        isLocalHost(forwardedHost) &&
        isLocalHost(url.hostname) &&
        !forwardedHost.includes(':') &&
        url.port
    ) {
        forwardedHost = url.host
    }

    return forwardedHost
        ? `${forwardedProto || url.protocol.replace(':', '')}://${forwardedHost}`
        : `${url.protocol}//${url.host}`
}

function getEffectiveRequestPath(request: Request): string {
    return (
        request.headers.get('x-memex-forwarded-path') ??
        request.headers.get('x-forwarded-path') ??
        new URL(request.url).pathname
    )
}

function resolveMcpResourcePath(pathname: string): string {
    if (
        pathname === '/api/v1/functions/mcp-server' ||
        pathname.startsWith('/api/v1/functions/mcp-server/')
    ) {
        return '/api/v1/functions/mcp-server'
    }

    if (pathname === '/api' || pathname.startsWith('/api/')) {
        return '/api/mcp'
    }

    if (pathname === '/mcp-server' || pathname.startsWith('/mcp-server/')) {
        return '/mcp-server'
    }

    return '/mcp'
}

function isMcpRoutePath(pathname: string): boolean {
    return (
        pathname === '/api/mcp' ||
        pathname === '/api/mcp/' ||
        pathname.startsWith('/api/mcp/') ||
        pathname === '/mcp' ||
        pathname === '/mcp/' ||
        pathname.startsWith('/mcp/') ||
        pathname === '/mcp-server' ||
        pathname === '/mcp-server/' ||
        pathname.startsWith('/mcp-server/') ||
        pathname === '/api/v1/functions/mcp-server' ||
        pathname === '/api/v1/functions/mcp-server/' ||
        pathname.startsWith('/api/v1/functions/mcp-server/')
    )
}

function stripKnownMcpPrefixes(pathname: string): string {
    for (const prefix of [
        '/api/v1/functions/mcp-server',
        '/api/mcp',
        '/mcp-server',
        '/mcp',
        '/api',
    ]) {
        if (pathname === prefix || pathname === `${prefix}/`) {
            return '/'
        }
        if (pathname.startsWith(`${prefix}/`)) {
            return pathname.slice(prefix.length)
        }
    }

    return pathname
}

function buildBaseAuthContext(request: Request) {
    const url = new URL(request.url)
    const origin = resolvePublicOrigin(request)
    const originHostname = new URL(origin).hostname
    const effectiveRequestPath = getEffectiveRequestPath(request)
    const isDirectFunctionsPath =
        effectiveRequestPath === '/api/v1/functions/mcp-server' ||
        effectiveRequestPath.startsWith('/api/v1/functions/mcp-server/')
    const authorizationServerUrl =
        isLocalHost(url.hostname) && isDirectFunctionsPath
            ? `${origin}/api/v1/functions/mcp-server`
            : effectiveRequestPath === '/api' ||
                effectiveRequestPath.startsWith('/api/')
              ? `${origin}/api`
              : origin
    const configuredAuthUrl = getEnv('MEMEX_PUBLIC_ORIGIN').trim()
        ? `${origin}/auth`
        : getEnv('MEMEX_MCP_AUTH_URL').trim()
    const memexAuthUrl = configuredAuthUrl
        ? configuredAuthUrl.replace(/\/+$/, '')
        : isLocalHost(originHostname)
          ? `${getMemexWebAppOrigin()}/auth`
          : `${origin}/auth`

    return {
        origin,
        authorizationServerUrl,
        authorizationServerMetadataUrl: `${authorizationServerUrl}${AUTHORIZATION_SERVER_METADATA_PATH}`,
        authorizationEndpoint: `${authorizationServerUrl}${OAUTH_AUTHORIZE_PATH}`,
        authorizationCompleteEndpoint: `${authorizationServerUrl}${OAUTH_AUTHORIZE_COMPLETE_PATH}`,
        tokenEndpoint: `${authorizationServerUrl}${OAUTH_TOKEN_PATH}`,
        revocationEndpoint: `${authorizationServerUrl}${OAUTH_REVOKE_PATH}`,
        registrationEndpoint: `${authorizationServerUrl}${OAUTH_REGISTRATION_PATH}`,
        memexAuthUrl,
    }
}

export function buildApiAuthContext(request: Request): OAuthResourceContext {
    const baseContext = buildBaseAuthContext(request)

    return {
        ...baseContext,
        resourcePath: '',
        resourceUrl: baseContext.origin,
        protectedResourceMetadataUrl: `${baseContext.authorizationServerUrl}${PROTECTED_RESOURCE_METADATA_PREFIX}`,
    }
}

export function buildMcpAuthContext(request: Request): McpAuthContext {
    const baseContext = buildBaseAuthContext(request)
    const resourcePath = resolveMcpResourcePath(
        getEffectiveRequestPath(request),
    )
    const metadataResourcePath =
        resourcePath === '/api/mcp' ? '/mcp' : resourcePath

    return {
        ...baseContext,
        resourcePath,
        resourceUrl: `${baseContext.origin}${resourcePath}`,
        protectedResourceMetadataUrl: `${baseContext.authorizationServerUrl}${PROTECTED_RESOURCE_METADATA_PREFIX}${metadataResourcePath}`,
    }
}

function resolveDefaultResourceKind(request: Request): 'api' | 'mcp' {
    return isMcpRoutePath(getEffectiveRequestPath(request)) ? 'mcp' : 'api'
}

export function resolveOAuthResourceContext(
    request: Request,
    resource: string | null | undefined,
    fallbackKind = resolveDefaultResourceKind(request),
): OAuthResourceContext | null {
    const apiContext = buildApiAuthContext(request)
    const mcpContext = buildMcpAuthContext(request)

    if (!resource || resource.trim().length === 0) {
        return fallbackKind === 'mcp' ? mcpContext : apiContext
    }

    const trimmedResource = trimTrailingSlash(resource.trim())
    if (resourcesMatch(trimmedResource, apiContext.resourceUrl)) {
        return apiContext
    }
    if (resourcesMatch(trimmedResource, mcpContext.resourceUrl)) {
        return mcpContext
    }

    return null
}

function normalizeResource(
    resource: string | null | undefined,
    context: OAuthResourceContext,
): string | null {
    if (!resource || resource.trim().length === 0) {
        return context.resourceUrl
    }

    const trimmed = trimTrailingSlash(resource.trim())
    return resourcesMatch(trimmed, context.resourceUrl)
        ? context.resourceUrl
        : null
}

function resourcesMatch(left: string, right: string): boolean {
    const normalizedLeft = trimTrailingSlash(left)
    const normalizedRight = trimTrailingSlash(right)
    if (normalizedLeft === normalizedRight) {
        return true
    }

    try {
        const leftUrl = new URL(normalizedLeft)
        const rightUrl = new URL(normalizedRight)
        return (
            isLocalHost(leftUrl.hostname) &&
            isLocalHost(rightUrl.hostname) &&
            leftUrl.pathname.replace(/\/$/, '') ===
                rightUrl.pathname.replace(/\/$/, '')
        )
    } catch {
        return false
    }
}

function tokenResourceMatchesContext(
    tokenResource: string,
    context: OAuthResourceContext,
): boolean {
    if (resourcesMatch(tokenResource, context.resourceUrl)) {
        return true
    }

    // Earlier Codex OAuth clients did not send `resource` on the authorize
    // request, so we issued root API tokens. Those tokens have the same Memex
    // API scope model and should keep working for MCP calls.
    return (
        context.resourcePath.length > 0 &&
        resourcesMatch(tokenResource, context.origin)
    )
}

function requestedResourceMatchesGrant(
    requestedResource: string,
    grantResource: string,
    context: OAuthResourceContext,
): boolean {
    if (resourcesMatch(requestedResource, grantResource)) {
        return true
    }

    // A grant for the root origin also accepts a token request for this
    // instance's MCP resource.
    const grantIsRoot = resourcesMatch(grantResource, context.origin)
    const requestIsMcp =
        context.resourcePath.length > 0 &&
        resourcesMatch(requestedResource, context.resourceUrl)
    return grantIsRoot && requestIsMcp
}

function uniqueScopes(scopeValue?: string | null): string[] {
    const requestedScopes =
        scopeValue?.trim().length != null && scopeValue.trim().length > 0
            ? scopeValue
                  .trim()
                  .split(/\s+/)
                  .filter((scope) => scope.length > 0)
            : [...MCP_DEFAULT_SCOPES]

    const allowedScopes = new Set<string>(MCP_DEFAULT_SCOPES)
    const normalized = Array.from(new Set(requestedScopes))

    if (normalized.some((scope) => !allowedScopes.has(scope))) {
        throw new Error('Unsupported scope requested')
    }

    return normalized
}

function serializeScopes(scopes: string[]): string {
    return scopes.join(' ')
}

function parseScopes(scopeValue: string | null | undefined): string[] {
    if (!scopeValue || scopeValue.trim().length === 0) {
        return []
    }

    return Array.from(
        new Set(
            scopeValue
                .trim()
                .split(/\s+/)
                .filter((scope) => scope.length > 0),
        ),
    )
}

export function hasRequiredScope(
    scopeValue: string | null | undefined,
    requiredScope: string | null,
): boolean {
    if (!requiredScope) {
        return true
    }

    return parseScopes(scopeValue).includes(requiredScope)
}

export function deriveRequiredScopeFromMethod(method: string): string {
    switch (method.toUpperCase()) {
        case 'GET':
        case 'HEAD':
            return MCP_DEFAULT_SCOPES[0]
        case 'POST':
        case 'PUT':
        case 'PATCH':
        case 'DELETE':
        default:
            return MCP_DEFAULT_SCOPES[1]
    }
}

function constantTimeEquals(a: string, b: string): boolean {
    const left = Buffer.from(a)
    const right = Buffer.from(b)
    const maxLength = Math.max(left.length, right.length)

    let diff = left.length ^ right.length
    for (let index = 0; index < maxLength; index++) {
        diff |= (left[index] ?? 0) ^ (right[index] ?? 0)
    }

    return diff === 0
}

function generateOpaqueToken(byteLength = 32): string {
    return Buffer.from(
        crypto.getRandomValues(new Uint8Array(byteLength)),
    ).toString('base64url')
}

async function sha256(value: string): Promise<string> {
    const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(value),
    )
    return Buffer.from(digest).toString('base64url')
}

async function verifyPkceCodeVerifier(params: {
    codeVerifier: string
    expectedCodeChallenge: string
    method: string
}): Promise<boolean> {
    if (params.method !== 'S256') {
        return false
    }

    const actualChallenge = await sha256(params.codeVerifier)
    return constantTimeEquals(actualChallenge, params.expectedCodeChallenge)
}

function inferAuthorizationRequestFallbackKind(
    request: Request,
): 'api' | 'mcp' {
    const redirectUri = new URL(request.url).searchParams.get('redirect_uri')
    if (!redirectUri) {
        return resolveDefaultResourceKind(request)
    }

    try {
        const redirectUrl = new URL(redirectUri)
        if (
            isLocalHost(redirectUrl.hostname) ||
            redirectUrl.pathname.includes('/mcp/')
        ) {
            return 'mcp'
        }
    } catch {
        return resolveDefaultResourceKind(request)
    }

    return resolveDefaultResourceKind(request)
}

async function parseJsonBody<T>(request: Request): Promise<T> {
    const payload = await request.json().catch(() => {
        throw new Error('Expected a valid JSON request body')
    })

    return payload as T
}

function normalizeAuthorizationRequestForRedirect(
    authorizationRequest: AuthorizationRequest,
    context: OAuthResourceContext,
): AuthorizationRequest {
    return {
        ...authorizationRequest,
        scope: serializeScopes(uniqueScopes(authorizationRequest.scope)),
        resource:
            normalizeResource(authorizationRequest.resource, context) ??
            undefined,
    }
}

function extractBasicAuthClientId(request: Request): string | null {
    const authHeader =
        request.headers.get('authorization') ??
        request.headers.get('Authorization')
    if (!authHeader || !/^Basic\s+/i.test(authHeader)) {
        return null
    }
    const encoded = authHeader.replace(/^Basic\s+/i, '').trim()
    if (!encoded) {
        return null
    }
    try {
        const decoded = Buffer.from(encoded, 'base64').toString('utf8')
        const separatorIndex = decoded.indexOf(':')
        const rawClientId =
            separatorIndex >= 0 ? decoded.slice(0, separatorIndex) : decoded
        const decodedClientId = decodeURIComponent(rawClientId).trim()
        return decodedClientId.length > 0 ? decodedClientId : null
    } catch {
        return null
    }
}

async function parseTokenRequest(
    request: Request,
): Promise<TokenRequestPayload> {
    const contentType = request.headers.get('content-type') ?? ''
    const basicClientId = extractBasicAuthClientId(request)

    if (contentType.includes('application/json')) {
        const body = await parseJsonBody<Record<string, unknown>>(request)
        return {
            grantType:
                typeof body.grant_type === 'string' ? body.grant_type : null,
            code: typeof body.code === 'string' ? body.code : null,
            redirectUri:
                typeof body.redirect_uri === 'string'
                    ? body.redirect_uri
                    : null,
            codeVerifier:
                typeof body.code_verifier === 'string'
                    ? body.code_verifier
                    : null,
            refreshToken:
                typeof body.refresh_token === 'string'
                    ? body.refresh_token
                    : null,
            clientId:
                typeof body.client_id === 'string'
                    ? body.client_id
                    : basicClientId,
            resource: typeof body.resource === 'string' ? body.resource : null,
        }
    }

    const formData = new URLSearchParams(await request.text())
    return {
        grantType: formData.get('grant_type'),
        code: formData.get('code'),
        redirectUri: formData.get('redirect_uri'),
        codeVerifier: formData.get('code_verifier'),
        refreshToken: formData.get('refresh_token'),
        clientId: formData.get('client_id') ?? basicClientId,
        resource: formData.get('resource'),
    }
}

type RevokeRequestPayload = {
    token: string | null
    tokenTypeHint: string | null
    clientId: string | null
}

async function parseRevokeRequest(
    request: Request,
): Promise<RevokeRequestPayload> {
    const contentType = request.headers.get('content-type') ?? ''
    const basicClientId = extractBasicAuthClientId(request)

    if (contentType.includes('application/json')) {
        const body = await parseJsonBody<Record<string, unknown>>(request)
        return {
            token: typeof body.token === 'string' ? body.token : null,
            tokenTypeHint:
                typeof body.token_type_hint === 'string'
                    ? body.token_type_hint
                    : null,
            clientId:
                typeof body.client_id === 'string'
                    ? body.client_id
                    : basicClientId,
        }
    }

    const formData = new URLSearchParams(await request.text())
    return {
        token: formData.get('token'),
        tokenTypeHint: formData.get('token_type_hint'),
        clientId: formData.get('client_id') ?? basicClientId,
    }
}

function createOAuthErrorResponse(
    error: string,
    description: string,
    status = 400,
): Response {
    return jsonResponse(
        {
            error,
            error_description: description,
        },
        status,
        {
            'Cache-Control': 'no-store',
            Pragma: 'no-cache',
        },
    )
}

function buildMemexAuthorizeRedirectUrl(params: {
    context: OAuthResourceContext
    clientName: string
    authorizationRequest: AuthorizationRequest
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
    })

    if (params.authorizationRequest.state) {
        query.set(
            OAUTH_AUTHORIZE_QUERY_PARAMS.state,
            params.authorizationRequest.state,
        )
    }

    if (params.authorizationRequest.resource) {
        query.set(
            OAUTH_AUTHORIZE_QUERY_PARAMS.resource,
            params.authorizationRequest.resource,
        )
    }

    return `${params.context.memexAuthUrl}?${query.toString()}`
}

function getStorage(deps: WrapperDeps): McpServerStorageInterface {
    return deps.storage.mcpServer
}

export function isProtectedResourceMetadataRequest(request: Request): boolean {
    return resolveProtectedResourceMetadataContext(request) != null
}

export function resolveProtectedResourceMetadataContext(
    request: Request,
): OAuthResourceContext | null {
    const pathname = stripKnownMcpPrefixes(getEffectiveRequestPath(request))
    const normalized =
        pathname.length > 1 && pathname.endsWith('/')
            ? pathname.slice(0, -1)
            : pathname

    if (normalized === PROTECTED_RESOURCE_METADATA_PREFIX) {
        return buildApiAuthContext(request)
    }

    if (
        normalized === `${PROTECTED_RESOURCE_METADATA_PREFIX}/mcp` ||
        normalized === `${PROTECTED_RESOURCE_METADATA_PREFIX}/api/mcp` ||
        normalized === `${PROTECTED_RESOURCE_METADATA_PREFIX}/mcp-server` ||
        normalized ===
            `${PROTECTED_RESOURCE_METADATA_PREFIX}/api/v1/functions/mcp-server`
    ) {
        return buildMcpAuthContext(request)
    }

    return null
}

export function isAuthorizationServerMetadataRequest(
    request: Request,
): boolean {
    const pathname = stripKnownMcpPrefixes(getEffectiveRequestPath(request))
    return pathname === AUTHORIZATION_SERVER_METADATA_PATH
}

export function isAuthorizeRequest(request: Request): boolean {
    const pathname = stripKnownMcpPrefixes(getEffectiveRequestPath(request))
    return pathname === OAUTH_AUTHORIZE_PATH
}

export function isAuthorizeCompleteRequest(request: Request): boolean {
    const pathname = stripKnownMcpPrefixes(getEffectiveRequestPath(request))
    return pathname === OAUTH_AUTHORIZE_COMPLETE_PATH
}

export function isAuthorizeDenyRequest(request: Request): boolean {
    const pathname = stripKnownMcpPrefixes(getEffectiveRequestPath(request))
    return pathname === OAUTH_AUTHORIZE_DENY_PATH
}

export function isAuthorizeClientRequest(request: Request): boolean {
    const pathname = stripKnownMcpPrefixes(getEffectiveRequestPath(request))
    return pathname === OAUTH_AUTHORIZE_CLIENT_PATH
}

export function isTokenRequest(request: Request): boolean {
    const pathname = stripKnownMcpPrefixes(getEffectiveRequestPath(request))
    return pathname === OAUTH_TOKEN_PATH
}

export function isRevokeRequest(request: Request): boolean {
    const pathname = stripKnownMcpPrefixes(getEffectiveRequestPath(request))
    return pathname === OAUTH_REVOKE_PATH
}

export function isRegistrationRequest(request: Request): boolean {
    const pathname = stripKnownMcpPrefixes(getEffectiveRequestPath(request))
    return pathname === OAUTH_REGISTRATION_PATH
}

export function isMcpResourceRequest(request: Request): boolean {
    const pathname = stripKnownMcpPrefixes(getEffectiveRequestPath(request))
    return pathname === '/'
}

export function handleProtectedResourceMetadata(
    context: McpAuthContext,
): Response {
    return jsonResponse({
        resource: context.resourceUrl,
        authorization_servers: [context.authorizationServerUrl],
        scopes_supported: [...MCP_DEFAULT_SCOPES],
        bearer_methods_supported: ['header'],
        resource_documentation_uri: MEMEX_DOCUMENTATION_URL,
    })
}

export function handleAuthorizationServerMetadata(
    context: McpAuthContext,
): Response {
    return jsonResponse({
        issuer: context.authorizationServerUrl,
        authorization_endpoint: context.authorizationEndpoint,
        token_endpoint: context.tokenEndpoint,
        revocation_endpoint: context.revocationEndpoint,
        revocation_endpoint_auth_methods_supported: ['none'],
        registration_endpoint: context.registrationEndpoint,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
        scopes_supported: [...MCP_DEFAULT_SCOPES],
        service_documentation: MEMEX_DOCUMENTATION_URL,
    })
}

export async function handleDynamicClientRegistration(
    request: Request,
    deps: WrapperDeps,
): Promise<Response> {
    const storage = getStorage(deps)
    let rawBody: ClientRegistrationRequest
    try {
        rawBody = await parseJsonBody<ClientRegistrationRequest>(request)
    } catch (error) {
        return createOAuthErrorResponse(
            'invalid_client_metadata',
            error instanceof Error
                ? error.message
                : 'Expected a valid JSON request body.',
        )
    }

    const parsedResult = CLIENT_REGISTRATION_SCHEMA.safeParse(rawBody)
    if (!parsedResult.success) {
        const firstIssue = parsedResult.error.issues[0]
        const errorCode =
            firstIssue?.path[0] === 'redirect_uris'
                ? 'invalid_redirect_uri'
                : 'invalid_client_metadata'
        return createOAuthErrorResponse(
            errorCode,
            firstIssue?.message ?? 'Invalid client registration metadata.',
        )
    }
    const payload = parsedResult.data

    const clientId = `memex_${generateOpaqueToken(18)}`
    const clientName = payload.client_name?.trim() || 'Memex API client'
    const grantTypes =
        payload.grant_types && payload.grant_types.length > 0
            ? payload.grant_types
            : ['authorization_code', 'refresh_token']
    const responseTypes =
        payload.response_types && payload.response_types.length > 0
            ? payload.response_types
            : ['code']

    await storage.createClient({
        client_id: clientId,
        client_name: clientName,
        redirect_uris: payload.redirect_uris,
        grant_types: grantTypes,
        response_types: responseTypes,
        token_endpoint_auth_method:
            payload.token_endpoint_auth_method ?? 'none',
        scope: serializeScopes([...MCP_DEFAULT_SCOPES]),
        metadata: payload as unknown as OAuthClientMetadata,
    })

    return jsonResponse(
        {
            client_id: clientId,
            client_id_issued_at: Math.floor(Date.now() / 1000),
            client_name: clientName,
            redirect_uris: payload.redirect_uris,
            grant_types: grantTypes,
            response_types: responseTypes,
            token_endpoint_auth_method:
                payload.token_endpoint_auth_method ?? 'none',
            scope: serializeScopes([...MCP_DEFAULT_SCOPES]),
        },
        201,
    )
}

function redirectAuthorizationError(params: {
    redirectUri: string
    error: string
    errorDescription: string
    state?: string | null
}): Response {
    const redirectUrl = new URL(params.redirectUri)
    redirectUrl.searchParams.set('error', params.error)
    redirectUrl.searchParams.set('error_description', params.errorDescription)
    if (params.state) {
        redirectUrl.searchParams.set('state', params.state)
    }
    return redirectResponse(redirectUrl.toString())
}

export async function handleAuthorizationRequest(
    request: Request,
    deps: WrapperDeps,
    outcome: 'consent' | 'denied' = 'consent',
): Promise<Response> {
    const url = new URL(request.url)
    const clientId = url.searchParams.get('client_id')?.trim()
    const redirectUri = url.searchParams.get('redirect_uri')?.trim()
    const state = url.searchParams.get('state')

    if (!clientId) {
        return htmlResponse('<h1>Unknown connector client</h1>', 400)
    }

    const storage = getStorage(deps)
    const client = await storage.getClientByClientId(clientId)

    if (!client || client.disabled_at != null) {
        return htmlResponse('<h1>Unknown connector client</h1>', 400)
    }

    if (
        !redirectUri ||
        !isAllowedRedirectUri(redirectUri) ||
        !redirectUriMatchesRegistered(client.redirect_uris, redirectUri)
    ) {
        return htmlResponse('<h1>Invalid redirect URI</h1>', 400)
    }

    if (outcome === 'denied') {
        return redirectAuthorizationError({
            redirectUri,
            error: 'access_denied',
            errorDescription:
                'The Memex account owner denied this connector request.',
            state,
        })
    }

    const requestedResource = url.searchParams.get('resource')
    const requestedContext = resolveOAuthResourceContext(
        request,
        requestedResource,
        requestedResource
            ? resolveDefaultResourceKind(request)
            : inferAuthorizationRequestFallbackKind(request),
    )
    if (!requestedContext) {
        return redirectAuthorizationError({
            redirectUri,
            error: 'invalid_target',
            errorDescription: 'Unsupported resource requested.',
            state,
        })
    }

    const responseType = url.searchParams.get('response_type')
    if (responseType && responseType !== 'code') {
        return redirectAuthorizationError({
            redirectUri,
            error: 'unsupported_response_type',
            errorDescription: 'Only response_type=code is supported.',
            state,
        })
    }

    const parsedResult = AUTHORIZE_QUERY_SCHEMA.safeParse({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: responseType,
        state: state ?? undefined,
        scope: url.searchParams.get('scope') ?? undefined,
        code_challenge: url.searchParams.get('code_challenge'),
        code_challenge_method: url.searchParams.get('code_challenge_method'),
        resource: requestedResource ?? undefined,
    })

    if (!parsedResult.success) {
        return redirectAuthorizationError({
            redirectUri,
            error: 'invalid_request',
            errorDescription:
                parsedResult.error.issues[0]?.message ??
                'Invalid authorization request.',
            state,
        })
    }

    const authorizationRequest = parsedResult.data
    if (
        normalizeResource(authorizationRequest.resource, requestedContext) ==
        null
    ) {
        return redirectAuthorizationError({
            redirectUri,
            error: 'invalid_target',
            errorDescription: 'Unsupported resource requested.',
            state,
        })
    }

    try {
        uniqueScopes(authorizationRequest.scope)
    } catch {
        return redirectAuthorizationError({
            redirectUri,
            error: 'invalid_scope',
            errorDescription: 'Unsupported scope requested.',
            state,
        })
    }

    const normalizedAuthorizationRequest =
        normalizeAuthorizationRequestForRedirect(
            authorizationRequest,
            requestedContext,
        )

    return redirectResponse(
        buildMemexAuthorizeRedirectUrl({
            clientName: client.client_name,
            authorizationRequest: normalizedAuthorizationRequest,
            context: requestedContext,
        }),
    )
}

/**
 * Read-only lookup behind the consent page: the stored name of a client that
 * can complete this exact request, and nothing for one that can't.
 */
export async function handleAuthorizationClientLookup(
    request: Request,
    deps: WrapperDeps,
): Promise<Response> {
    const { searchParams } = new URL(request.url)
    const clientId = searchParams.get('client_id')
    const redirectUri = searchParams.get('redirect_uri')
    const client = clientId
        ? await getStorage(deps).getClientByClientId(clientId)
        : null

    if (
        !client ||
        client.disabled_at != null ||
        !redirectUri ||
        !isAllowedRedirectUri(redirectUri) ||
        !redirectUriMatchesRegistered(client.redirect_uris, redirectUri)
    ) {
        return jsonResponse({ error: 'invalid_client' }, 404)
    }

    return jsonResponse({ client_name: client.client_name })
}

async function getUserIdFromBearerToken(
    request: Request,
    deps: WrapperDeps,
): Promise<string | null> {
    const authHeader =
        request.headers.get('authorization') ??
        request.headers.get('Authorization')
    const token = authHeader?.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : null

    if (!token) {
        return null
    }

    const { user, error } =
        await deps.services.authAdmin.getUserForAccessToken(token)

    if (error || !user) {
        return null
    }

    return user.id
}

export async function handleAuthorizationComplete(
    request: Request,
    deps: WrapperDeps,
): Promise<Response> {
    const userId = await getUserIdFromBearerToken(request, deps)
    if (!userId) {
        return createOAuthErrorResponse(
            'access_denied',
            'A valid Memex session is required to approve this connector.',
            401,
        )
    }

    assertUserCanWrite(userId)
    let body: { authorizationRequest?: unknown } | null
    try {
        body = await parseJsonBody<{
            authorizationRequest?: unknown
        } | null>(request)
    } catch (error) {
        return createOAuthErrorResponse(
            'invalid_request',
            error instanceof Error
                ? error.message
                : 'Expected a valid JSON request body.',
        )
    }

    const parsedResult = AUTHORIZE_QUERY_SCHEMA.safeParse(
        body?.authorizationRequest,
    )
    if (!parsedResult.success) {
        return createOAuthErrorResponse(
            'invalid_request',
            parsedResult.error.issues[0]?.message ??
                'Invalid authorization request.',
        )
    }
    const parsed = parsedResult.data

    const context = resolveOAuthResourceContext(request, parsed.resource)
    if (!context) {
        return createOAuthErrorResponse(
            'invalid_target',
            'Unsupported resource requested.',
        )
    }
    const storage = getStorage(deps)
    const client = await storage.getClientByClientId(parsed.client_id)

    if (!client || client.disabled_at != null) {
        return createOAuthErrorResponse(
            'invalid_client',
            'Unknown connector client.',
        )
    }

    if (
        !redirectUriMatchesRegistered(client.redirect_uris, parsed.redirect_uri)
    ) {
        return createOAuthErrorResponse(
            'invalid_request',
            'Redirect URI does not match the registered client.',
        )
    }

    const resource = normalizeResource(parsed.resource, context)
    if (!resource) {
        return createOAuthErrorResponse(
            'invalid_target',
            'Unsupported resource requested.',
        )
    }

    let scopes: string[]
    try {
        scopes = uniqueScopes(parsed.scope)
    } catch {
        return createOAuthErrorResponse(
            'invalid_scope',
            'Unsupported scope requested.',
        )
    }
    const now = Date.now()
    const code = generateOpaqueToken(32)
    const codeHash = await sha256(code)

    await storage.upsertConsent({
        client_id: parsed.client_id,
        user_id: userId,
        resource,
        scope: serializeScopes(scopes),
    })

    await storage.createAuthorizationCode({
        code_hash: codeHash,
        client_id: parsed.client_id,
        user_id: userId,
        redirect_uri: parsed.redirect_uri,
        resource,
        scope: serializeScopes(scopes),
        code_challenge: parsed.code_challenge,
        code_challenge_method: parsed.code_challenge_method,
        expires_at: new Date(now + MCP_AUTHORIZATION_CODE_TTL_MS).toISOString(),
    })

    const redirectUrl = new URL(parsed.redirect_uri)
    redirectUrl.searchParams.set('code', code)
    if (parsed.state) {
        redirectUrl.searchParams.set('state', parsed.state)
    }

    return jsonResponse({
        redirectTo: redirectUrl.toString(),
    })
}

async function generateTokenPair() {
    const accessToken = generateOpaqueToken(32)
    const refreshToken = generateOpaqueToken(32)
    const accessTokenHash = await sha256(accessToken)
    const refreshTokenHash = await sha256(refreshToken)

    const accessTokenExpiresAt = new Date(
        Date.now() + MCP_ACCESS_TOKEN_TTL_MS,
    ).toISOString()
    const refreshTokenExpiresAt = new Date(
        Date.now() + MCP_REFRESH_TOKEN_TTL_MS,
    ).toISOString()

    return {
        accessToken,
        accessTokenHash,
        accessTokenExpiresAt,
        refreshToken,
        refreshTokenHash,
        refreshTokenExpiresAt,
        expiresIn: Math.floor(MCP_ACCESS_TOKEN_TTL_MS / 1000),
    }
}

async function issueTokenPair(params: {
    storage: McpServerStorageInterface
    clientId: string
    userId: string
    resource: string
    scope: string
}) {
    const tokenPair = await generateTokenPair()
    const familyId = crypto.randomUUID()

    await params.storage.createAccessToken({
        token_hash: tokenPair.accessTokenHash,
        family_id: familyId,
        client_id: params.clientId,
        user_id: params.userId,
        resource: params.resource,
        scope: params.scope,
        expires_at: tokenPair.accessTokenExpiresAt,
    })

    await params.storage.createRefreshToken({
        token_hash: tokenPair.refreshTokenHash,
        family_id: familyId,
        client_id: params.clientId,
        user_id: params.userId,
        resource: params.resource,
        scope: params.scope,
        expires_at: tokenPair.refreshTokenExpiresAt,
    })

    return tokenPair
}

export async function handleTokenExchange(
    request: Request,
    deps: WrapperDeps,
): Promise<Response> {
    const storage = getStorage(deps)
    let payload: TokenRequestPayload
    try {
        payload = await parseTokenRequest(request)
    } catch (error) {
        return createOAuthErrorResponse(
            'invalid_request',
            error instanceof Error
                ? error.message
                : 'Expected a valid token request body.',
        )
    }
    const context = resolveOAuthResourceContext(request, payload.resource)
    if (!context) {
        return createOAuthErrorResponse(
            'invalid_target',
            'Unsupported resource requested.',
        )
    }
    const clientId = payload.clientId?.trim()

    if (!clientId) {
        return createOAuthErrorResponse(
            'invalid_client',
            'Missing client_id.',
            401,
        )
    }

    const client = await storage.getClientByClientId(clientId)
    if (!client || client.disabled_at != null) {
        return createOAuthErrorResponse(
            'invalid_client',
            'Unknown connector client.',
            401,
        )
    }

    if (payload.grantType === 'authorization_code') {
        if (!payload.code || !payload.redirectUri || !payload.codeVerifier) {
            return createOAuthErrorResponse(
                'invalid_request',
                'Missing code, redirect_uri, or code_verifier.',
            )
        }

        const codeHash = await sha256(payload.code)
        const authorizationCode =
            await storage.getUnusedAuthorizationCode(codeHash)
        if (!authorizationCode) {
            return createOAuthErrorResponse(
                'invalid_grant',
                'The authorization code is invalid or has already been used.',
            )
        }

        if (new Date(authorizationCode.expires_at).getTime() < Date.now()) {
            return createOAuthErrorResponse(
                'invalid_grant',
                'The authorization code has expired.',
            )
        }

        if (authorizationCode.client_id !== clientId) {
            return createOAuthErrorResponse(
                'invalid_grant',
                'Authorization code was issued to a different client.',
            )
        }

        if (
            !constantTimeEquals(
                authorizationCode.redirect_uri,
                payload.redirectUri,
            )
        ) {
            return createOAuthErrorResponse(
                'invalid_grant',
                'Redirect URI mismatch.',
            )
        }

        const pkceValid = await verifyPkceCodeVerifier({
            codeVerifier: payload.codeVerifier,
            expectedCodeChallenge: authorizationCode.code_challenge,
            method: authorizationCode.code_challenge_method,
        })

        if (!pkceValid) {
            return createOAuthErrorResponse(
                'invalid_grant',
                'PKCE verification failed.',
            )
        }

        const requestedResource = payload.resource
            ? normalizeResource(payload.resource, context)
            : authorizationCode.resource
        if (
            !requestedResource ||
            !requestedResourceMatchesGrant(
                requestedResource,
                authorizationCode.resource,
                context,
            )
        ) {
            return createOAuthErrorResponse(
                'invalid_target',
                'Resource parameter mismatch.',
            )
        }

        assertUserCanWrite(authorizationCode.user_id)
        if (!(await storage.consumeAuthorizationCode(codeHash))) {
            return createOAuthErrorResponse(
                'invalid_grant',
                'The authorization code has expired or has already been used.',
            )
        }

        const tokenPair = await issueTokenPair({
            storage,
            clientId,
            userId: authorizationCode.user_id,
            resource: requestedResource,
            scope: authorizationCode.scope,
        })
        return jsonResponse(
            {
                access_token: tokenPair.accessToken,
                token_type: 'Bearer',
                expires_in: tokenPair.expiresIn,
                refresh_token: tokenPair.refreshToken,
                scope: authorizationCode.scope,
                resource: requestedResource,
            },
            200,
            {
                'Cache-Control': 'no-store',
                Pragma: 'no-cache',
            },
        )
    }

    if (payload.grantType === 'refresh_token') {
        if (!payload.refreshToken) {
            return createOAuthErrorResponse(
                'invalid_request',
                'Missing refresh_token.',
            )
        }

        const refreshTokenHash = await sha256(payload.refreshToken)
        const refreshToken =
            await storage.getRefreshTokenByHash(refreshTokenHash)
        if (!refreshToken) {
            return createOAuthErrorResponse(
                'invalid_grant',
                'Unknown refresh token.',
            )
        }

        if (refreshToken.client_id !== clientId) {
            return createOAuthErrorResponse(
                'invalid_grant',
                'Refresh token was issued to a different client.',
            )
        }

        const requestedResource = payload.resource
            ? normalizeResource(payload.resource, context)
            : refreshToken.resource
        if (
            !requestedResource ||
            !requestedResourceMatchesGrant(
                requestedResource,
                refreshToken.resource,
                context,
            )
        ) {
            return createOAuthErrorResponse(
                'invalid_target',
                'Resource parameter mismatch.',
            )
        }

        assertUserCanWrite(refreshToken.user_id)
        // Rotation must see previously used tokens to revoke their family,
        // including when two refresh requests race.
        const tokenPair = await generateTokenPair()
        const scope = await storage.rotateRefreshToken({
            currentTokenHash: refreshTokenHash,
            clientId,
            resource: requestedResource,
            accessTokenHash: tokenPair.accessTokenHash,
            accessTokenExpiresAt: tokenPair.accessTokenExpiresAt,
            replacementTokenHash: tokenPair.refreshTokenHash,
            replacementTokenExpiresAt: tokenPair.refreshTokenExpiresAt,
        })
        if (scope == null) {
            return createOAuthErrorResponse(
                'invalid_grant',
                'Refresh token is no longer valid.',
            )
        }

        return jsonResponse(
            {
                access_token: tokenPair.accessToken,
                token_type: 'Bearer',
                expires_in: tokenPair.expiresIn,
                refresh_token: tokenPair.refreshToken,
                scope,
                resource: requestedResource,
            },
            200,
            {
                'Cache-Control': 'no-store',
                Pragma: 'no-cache',
            },
        )
    }

    return createOAuthErrorResponse(
        'unsupported_grant_type',
        'Supported grant types are authorization_code and refresh_token.',
    )
}

export async function handleTokenRevocation(
    request: Request,
    deps: WrapperDeps,
): Promise<Response> {
    const storage = getStorage(deps)
    let payload: RevokeRequestPayload
    try {
        payload = await parseRevokeRequest(request)
    } catch (error) {
        return createOAuthErrorResponse(
            'invalid_request',
            error instanceof Error
                ? error.message
                : 'Expected a valid revocation request body.',
        )
    }

    const token = payload.token?.trim()
    if (!token) {
        return createOAuthErrorResponse(
            'invalid_request',
            'Missing token parameter.',
        )
    }

    const clientId = payload.clientId?.trim() || null
    if (clientId) {
        const client = await storage.getClientByClientId(clientId)
        if (!client || client.disabled_at != null) {
            return createOAuthErrorResponse(
                'invalid_client',
                'Unknown connector client.',
                401,
            )
        }
    }

    const tokenHash = await sha256(token)
    const tryRevokeAccessToken = async (): Promise<boolean> => {
        const accessToken = await storage.getAccessTokenByHash(tokenHash)
        if (!accessToken) {
            return false
        }
        if (clientId && accessToken.client_id !== clientId) {
            return false
        }
        await storage.revokeAccessToken(tokenHash)
        return true
    }

    const tryRevokeRefreshToken = async (): Promise<boolean> => {
        const refreshToken = await storage.getRefreshTokenByHash(tokenHash)
        if (!refreshToken) {
            return false
        }
        if (clientId && refreshToken.client_id !== clientId) {
            return false
        }
        await storage.revokeRefreshToken(tokenHash)
        return true
    }

    if (payload.tokenTypeHint === 'refresh_token') {
        const revoked = await tryRevokeRefreshToken()
        if (!revoked) {
            await tryRevokeAccessToken()
        }
    } else {
        const revoked = await tryRevokeAccessToken()
        if (!revoked) {
            await tryRevokeRefreshToken()
        }
    }

    return new Response(null, {
        status: 200,
        headers: {
            'Cache-Control': 'no-store',
            Pragma: 'no-cache',
        },
    })
}

export function buildOAuthUnauthorizedResponse(
    context: OAuthResourceContext,
    resolution: Extract<AuthResolution, { ok: false }>,
): Response {
    const authenticateError = resolution.insufficientScope
        ? 'insufficient_scope'
        : resolution.invalidToken
          ? 'invalid_token'
          : null
    const authenticateHeader = [
        'Bearer realm="memex"',
        `resource_metadata="${context.protectedResourceMetadataUrl}"`,
        authenticateError ? `error="${authenticateError}"` : null,
        resolution.insufficientScope && resolution.requiredScope
            ? `scope="${resolution.requiredScope}"`
            : null,
    ]
        .filter(Boolean)
        .join(', ')

    return jsonResponse(
        {
            error: resolution.insufficientScope
                ? 'Insufficient scope'
                : resolution.invalidToken
                  ? 'Unauthorized'
                  : 'Authentication required',
        },
        resolution.insufficientScope ? 403 : 401,
        {
            'WWW-Authenticate': authenticateHeader,
            'Cache-Control': 'no-store',
        },
    )
}

async function resolveUserIdFromJwt(params: {
    accessToken: string
    authAdmin: WrapperDeps['services']['authAdmin']
    requireServerVerifiedAuth?: boolean
}): Promise<{ userId: string; claims: Record<string, unknown> | null } | null> {
    if (
        params.requireServerVerifiedAuth ||
        typeof params.authAdmin.verifyAccessTokenClaims !== 'function'
    ) {
        const { user, error } = await params.authAdmin
            .getUserForAccessToken(params.accessToken)
            .catch(() => ({ user: null, error: null }))
        if (error || !user?.id) return null
        return {
            userId: user.id,
            claims: {
                sub: user.id,
                role: 'authenticated',
                ...(user.email ? { email: user.email } : {}),
            },
        }
    }

    const { userId, claims, error } = await params.authAdmin
        .verifyAccessTokenClaims(params.accessToken)
        .catch(() => ({ userId: null, claims: null, error: null }))
    if (error || !userId) return null
    return {
        userId,
        claims:
            claims && typeof claims === 'object'
                ? { ...(claims as Record<string, unknown>) }
                : null,
    }
}

async function resolveApiKeyUserId(
    storage: WrapperDeps['storage']['user'],
    apiKey: string,
    requestedUserId: string | null,
): Promise<string | null> {
    if (!requestedUserId) {
        return storage.findUserIdByApiKey(apiKey)
    }

    const settings =
        await storage.getUserSettingsForSettingsRoute(requestedUserId)
    const expectedApiKey = settings?.mcpServer?.config?.apiKey
    return typeof expectedApiKey === 'string' &&
        constantTimeEquals(expectedApiKey, apiKey)
        ? requestedUserId
        : null
}

export async function resolveAuthenticatedRequestUser(params: {
    request: Request
    deps: WrapperDeps
    allowApiKey?: boolean
    requireServerVerifiedAuth?: boolean
    oauth?:
        | {
              exposure: 'auto' | false
              context: OAuthResourceContext
              requiredScope: string | null
          }
        | undefined
}): Promise<AuthResolution> {
    const storage = getStorage(params.deps)
    const url = new URL(params.request.url)

    const authHeader =
        params.request.headers.get('authorization') ??
        params.request.headers.get('Authorization')
    const bearerToken = authHeader?.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : null

    if (bearerToken && bearerToken.split('.').length === 3) {
        const jwtAuth = await resolveUserIdFromJwt({
            accessToken: bearerToken,
            authAdmin: params.deps.services.authAdmin,
            requireServerVerifiedAuth: params.requireServerVerifiedAuth,
        })

        if (jwtAuth) {
            return {
                ok: true,
                userId: jwtAuth.userId,
                authType: 'session',
                grantedScopes: null,
                authClaims: jwtAuth.claims,
            }
        }
    }

    // Account operations require a live Memex session. An explicit personal
    // key opt-in applies only when the caller supplied no bearer credential.
    if (
        params.requireServerVerifiedAuth &&
        (authHeader != null || params.allowApiKey !== true)
    ) {
        return {
            ok: false,
            invalidToken:
                authHeader != null ||
                params.request.headers.has('x-api-key') ||
                url.searchParams.has('apiKey'),
            insufficientScope: false,
            requiredScope: null,
        }
    }

    if (bearerToken) {
        if (
            params.oauth?.exposure === 'auto' &&
            bearerToken.startsWith('memex_run_')
        ) {
            const runtimeToken = await storage
                .getRuntimeMcpTokenByHash(await sha256(bearerToken))
                .catch((error) => {
                    params.deps.services.logger.error(
                        'Runtime MCP token lookup failed',
                        { error },
                    )
                    return null
                })
            if (
                runtimeToken &&
                runtimeToken.revoked_at == null &&
                new Date(runtimeToken.expires_at).getTime() >= Date.now()
            ) {
                const scopes = Array.isArray(runtimeToken.scopes)
                    ? runtimeToken.scopes.filter(
                          (scope): scope is string => typeof scope === 'string',
                      )
                    : []
                if (
                    params.oauth.requiredScope &&
                    !scopes.includes(params.oauth.requiredScope)
                ) {
                    return {
                        ok: false,
                        invalidToken: false,
                        insufficientScope: true,
                        requiredScope: params.oauth.requiredScope,
                    }
                }
                return {
                    ok: true,
                    userId: runtimeToken.user_id,
                    authType: 'runtime',
                    grantedScopes: scopes,
                    clientName: 'Memex provider runtime',
                    runtimeExecutionId: runtimeToken.execution_id,
                }
            }
        }

        if (params.oauth?.exposure === 'auto') {
            const accessToken = await storage
                .getAccessTokenByHash(await sha256(bearerToken))
                .catch((error) => {
                    params.deps.services.logger.error(
                        'OAuth token lookup failed',
                        { error },
                    )
                    return null
                })
            if (
                accessToken &&
                accessToken.revoked_at == null &&
                new Date(accessToken.expires_at).getTime() >= Date.now() &&
                tokenResourceMatchesContext(
                    accessToken.resource,
                    params.oauth.context,
                )
            ) {
                if (
                    !hasRequiredScope(
                        accessToken.scope,
                        params.oauth.requiredScope,
                    )
                ) {
                    return {
                        ok: false,
                        invalidToken: false,
                        insufficientScope: true,
                        requiredScope: params.oauth.requiredScope,
                    }
                }

                const client = await storage
                    .getClientByClientId(accessToken.client_id)
                    .catch((error) => {
                        params.deps.services.logger.error(
                            'OAuth client lookup failed',
                            { error },
                        )
                        return null
                    })
                if (!client || client.disabled_at != null) {
                    return {
                        ok: false,
                        invalidToken: true,
                        insufficientScope: false,
                        requiredScope: params.oauth.requiredScope,
                    }
                }

                return {
                    ok: true,
                    userId: accessToken.user_id,
                    authType: 'oauth',
                    grantedScopes: parseScopes(accessToken.scope),
                    clientId: accessToken.client_id,
                    resource: accessToken.resource,
                    clientName: client.client_name,
                }
            }
        }

        return {
            ok: false,
            invalidToken: true,
            insufficientScope: false,
            requiredScope: params.oauth?.requiredScope ?? null,
        }
    }

    const apiAuthUserId =
        params.request.headers.get('x-user-id') ||
        params.request.headers.get('X-User-Id') ||
        url.searchParams.get('userId')
    const apiAuthKey =
        params.request.headers.get('x-api-key') ||
        params.request.headers.get('X-Api-Key') ||
        url.searchParams.get('apiKey')

    const trimmedApiAuthUserId = apiAuthUserId?.trim() || null
    const trimmedApiAuthKey = apiAuthKey?.trim() ?? null

    if (params.allowApiKey !== false && trimmedApiAuthKey) {
        try {
            const userId = await resolveApiKeyUserId(
                params.deps.storage.user,
                trimmedApiAuthKey,
                trimmedApiAuthUserId,
            )
            if (userId) {
                return {
                    ok: true,
                    userId,
                    authType: 'apiKey',
                    grantedScopes: null,
                }
            }
        } catch (error) {
            params.deps.services.logger.error('API key authentication failed', {
                error,
            })
        }

        return {
            ok: false,
            invalidToken: true,
            insufficientScope: false,
            requiredScope: params.oauth?.requiredScope ?? null,
        }
    }

    return {
        ok: false,
        invalidToken: false,
        insufficientScope: false,
        requiredScope: params.oauth?.requiredScope ?? null,
    }
}

export async function resolveMcpAuthenticatedUser(
    request: Request,
    deps: WrapperDeps,
    context: McpAuthContext,
): Promise<AuthResolution> {
    return resolveAuthenticatedRequestUser({
        request,
        deps,
        allowApiKey: true,
        oauth: {
            exposure: 'auto',
            context,
            requiredScope: null,
        },
    })
}

export async function ensureAuthenticatedMcpUser(
    request: Request,
    deps: WrapperDeps,
    context: McpAuthContext,
): Promise<
    | {
          userId: string
          authType: 'session' | 'oauth' | 'apiKey' | 'runtime'
          grantedScopes: string[] | null
          clientId?: string
          resource?: string
          clientName?: string
          runtimeExecutionId?: string
      }
    | Response
> {
    const result = await resolveMcpAuthenticatedUser(request, deps, context)
    if (result.ok) {
        return {
            userId: result.userId,
            authType: result.authType,
            grantedScopes: result.grantedScopes,
            clientId: result.clientId,
            resource: result.resource,
            clientName: result.clientName,
            runtimeExecutionId: result.runtimeExecutionId,
        }
    }

    return buildOAuthUnauthorizedResponse(context, result)
}
