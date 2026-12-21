import { createHash } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database, Json } from '@app/common/storage/database.types'
import { buildMemexInstanceDiscovery } from '@app/common/features/self-hosting/discovery'
import type { FunctionHandlerDeps } from '~/functions/types'
import type { SelfHostedServerConfig } from '~/features/self-hosting/config'
import { createPublicGatewayRuntime } from '~/features/self-hosting/public-gateway-runtime'
import { McpServerLogic } from './logic/mcp-server'
import type { McpOAuthClientSource, McpServerStorageInterface } from './storage'
import { fetchPublicGatewayRequest } from '../../../services/cloudflare/edge-router/src/index'
// @ts-expect-error Cloudflare worker entrypoint is plain ESM JS without declaration files.
import webStaticAssetsWorker from '../../../services/cloudflare/web-static-assets/src/index.js'

type OAuthClientRow = Database['public']['Tables']['mcp_oauth_clients']['Row']
type OAuthAuthorizationCodeRow =
    Database['public']['Tables']['mcp_oauth_authorization_codes']['Row']
type OAuthAccessTokenRow =
    Database['public']['Tables']['mcp_oauth_access_tokens']['Row']
type OAuthRefreshTokenRow =
    Database['public']['Tables']['mcp_oauth_refresh_tokens']['Row']
type OAuthConsentRow = Database['public']['Tables']['mcp_oauth_consents']['Row']

const HOSTED_ORIGIN = 'https://memex.garden'
const SELF_HOSTED_ORIGIN = 'https://memex.example.com'
const FUNCTIONS_INTERNAL_ORIGIN = 'http://always-on-functions.internal'
const TEST_USER_ID = 'user-11111111-1111-4111-8111-111111111111'
const VALID_SESSION_TOKEN = 'valid-memex-session-jwt'

function sha256Base64Url(value: string): string {
    return createHash('sha256').update(value).digest('base64url')
}

function createPkcePair(
    verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
) {
    const challenge = createHash('sha256')
        .update(verifier)
        .digest('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '')
    return { verifier, challenge }
}

/**
 * Stateful in-memory implementation of McpServerStorageInterface matching the
 * Postgres constraints and atomic consumption semantics used in production.
 */
class InMemoryMcpOAuthStorage implements McpServerStorageInterface {
    readonly clients = new Map<string, OAuthClientRow>()
    readonly consents = new Map<string, OAuthConsentRow>()
    readonly codes = new Map<string, OAuthAuthorizationCodeRow>()
    readonly accessTokens = new Map<string, OAuthAccessTokenRow>()
    readonly refreshTokens = new Map<string, OAuthRefreshTokenRow>()

    async createClient(
        client: Pick<
            OAuthClientRow,
            | 'client_id'
            | 'client_name'
            | 'redirect_uris'
            | 'grant_types'
            | 'response_types'
            | 'token_endpoint_auth_method'
            | 'scope'
            | 'metadata'
        >,
    ): Promise<OAuthClientRow> {
        const now = new Date().toISOString()
        const row: OAuthClientRow = {
            ...client,
            created_at: now,
            updated_at: now,
            disabled_at: null,
        }
        this.clients.set(row.client_id, row)
        return row
    }

    async getClientByClientId(
        clientId: string,
    ): Promise<OAuthClientRow | null> {
        return this.clients.get(clientId) ?? null
    }

    disableClient(clientId: string): void {
        const client = this.clients.get(clientId)
        if (!client) {
            throw new Error(`Client not found: ${clientId}`)
        }
        client.disabled_at = new Date().toISOString()
    }

    async upsertConsent(
        consent: Pick<
            OAuthConsentRow,
            'client_id' | 'user_id' | 'resource' | 'scope'
        >,
    ): Promise<void> {
        const now = new Date().toISOString()
        const key = `${consent.client_id}::${consent.user_id}::${consent.resource}`
        this.consents.set(key, { ...consent, granted_at: now })
    }

    async getConsent(
        params: Pick<OAuthConsentRow, 'client_id' | 'user_id' | 'resource'>,
    ): Promise<OAuthConsentRow | null> {
        const key = `${params.client_id}::${params.user_id}::${params.resource}`
        return this.consents.get(key) ?? null
    }

    async createAuthorizationCode(
        code: Pick<
            OAuthAuthorizationCodeRow,
            | 'code_hash'
            | 'client_id'
            | 'user_id'
            | 'redirect_uri'
            | 'resource'
            | 'scope'
            | 'code_challenge'
            | 'code_challenge_method'
            | 'expires_at'
        >,
    ): Promise<void> {
        this.codes.set(code.code_hash, {
            ...code,
            created_at: new Date().toISOString(),
            consumed_at: null,
        })
    }

    async getUnusedAuthorizationCode(
        codeHash: string,
    ): Promise<OAuthAuthorizationCodeRow | null> {
        const row = this.codes.get(codeHash)
        return row && row.consumed_at == null ? { ...row } : null
    }

    async consumeAuthorizationCode(
        codeHash: string,
    ): Promise<OAuthAuthorizationCodeRow | null> {
        const row = this.codes.get(codeHash)
        if (!row || row.consumed_at != null) {
            return null
        }
        if (Date.parse(row.expires_at) <= Date.now()) {
            return null
        }
        row.consumed_at = new Date().toISOString()
        return { ...row }
    }

    expireAuthorizationCode(code: string): void {
        const row = this.codes.get(sha256Base64Url(code))
        if (!row) {
            throw new Error('Authorization code not found')
        }
        row.expires_at = new Date(Date.now() - 60_000).toISOString()
    }

    async createAccessToken(
        token: Pick<
            OAuthAccessTokenRow,
            | 'token_hash'
            | 'family_id'
            | 'client_id'
            | 'user_id'
            | 'resource'
            | 'scope'
            | 'expires_at'
        >,
    ): Promise<void> {
        this.accessTokens.set(token.token_hash, {
            ...token,
            created_at: new Date().toISOString(),
            revoked_at: null,
        })
    }

    async getAccessTokenByHash(
        tokenHash: string,
    ): Promise<OAuthAccessTokenRow | null> {
        const row = this.accessTokens.get(tokenHash)
        return row ? { ...row } : null
    }

    expireAccessToken(token: string): void {
        const row = this.accessTokens.get(sha256Base64Url(token))
        if (!row) {
            throw new Error('Access token not found')
        }
        row.expires_at = new Date(Date.now() - 60_000).toISOString()
    }

    async createRefreshToken(
        token: Pick<
            OAuthRefreshTokenRow,
            | 'token_hash'
            | 'family_id'
            | 'client_id'
            | 'user_id'
            | 'resource'
            | 'scope'
            | 'expires_at'
        >,
    ): Promise<void> {
        this.refreshTokens.set(token.token_hash, {
            ...token,
            created_at: new Date().toISOString(),
            revoked_at: null,
            rotated_at: null,
            replacement_token_hash: null,
        })
    }

    async getRefreshTokenByHash(
        tokenHash: string,
    ): Promise<OAuthRefreshTokenRow | null> {
        const row = this.refreshTokens.get(tokenHash)
        return row ? { ...row } : null
    }

    async consumeRefreshToken(params: {
        tokenHash: string
        clientId: string
    }): Promise<OAuthRefreshTokenRow | null> {
        const row = this.refreshTokens.get(params.tokenHash)
        if (
            !row ||
            row.client_id !== params.clientId ||
            row.revoked_at != null ||
            row.rotated_at != null
        ) {
            return null
        }
        if (Date.parse(row.expires_at) <= Date.now()) {
            return null
        }
        row.rotated_at = new Date().toISOString()
        return { ...row }
    }

    async linkRefreshTokenReplacement(params: {
        currentTokenHash: string
        replacementTokenHash: string
    }): Promise<void> {
        const row = this.refreshTokens.get(params.currentTokenHash)
        if (row) {
            row.replacement_token_hash = params.replacementTokenHash
        }
    }

    async rotateRefreshToken(
        params: Parameters<McpServerStorageInterface['rotateRefreshToken']>[0],
    ): Promise<string | null> {
        const row = this.refreshTokens.get(params.currentTokenHash)
        if (!row || row.client_id !== params.clientId) return null
        if (row.rotated_at != null) {
            const revokedAt = new Date().toISOString()
            for (const tokens of [this.accessTokens, this.refreshTokens]) {
                for (const token of tokens.values()) {
                    if (token.family_id === row.family_id)
                        token.revoked_at ??= revokedAt
                }
            }
            return null
        }
        if (
            row.revoked_at != null ||
            Date.parse(row.expires_at) <= Date.now()
        ) {
            return null
        }

        const grant = {
            family_id: row.family_id,
            client_id: row.client_id,
            user_id: row.user_id,
            resource: params.resource,
            scope: row.scope,
        }
        row.rotated_at = new Date().toISOString()
        row.revoked_at = row.rotated_at
        row.replacement_token_hash = params.replacementTokenHash
        await Promise.all([
            this.createAccessToken({
                ...grant,
                token_hash: params.accessTokenHash,
                expires_at: params.accessTokenExpiresAt,
            }),
            this.createRefreshToken({
                ...grant,
                token_hash: params.replacementTokenHash,
                expires_at: params.replacementTokenExpiresAt,
            }),
        ])
        return row.scope
    }

    async revokeAccessToken(tokenHash: string): Promise<void> {
        const row = this.accessTokens.get(tokenHash)
        if (row) {
            row.revoked_at = new Date().toISOString()
        }
    }

    async revokeRefreshToken(tokenHash: string): Promise<void> {
        const row = this.refreshTokens.get(tokenHash)
        if (row) {
            row.revoked_at = new Date().toISOString()
        }
    }

    async updateClientMetadata(
        clientId: string,
        metadata: Json,
    ): Promise<void> {
        const client = this.clients.get(clientId)
        if (client) {
            client.metadata = metadata
            client.updated_at = new Date().toISOString()
        }
    }

    async listActiveClientSourcesForUser(): Promise<McpOAuthClientSource[]> {
        return []
    }

    async getRuntimeMcpTokenByHash() {
        return null
    }
}

function createMcpDeps(params: {
    request: Request
    storage: InMemoryMcpOAuthStorage
    validSessionTokens?: Map<string, string>
}): FunctionHandlerDeps {
    const validSessionTokens =
        params.validSessionTokens ??
        new Map<string, string>([[VALID_SESSION_TOKEN, TEST_USER_ID]])

    return {
        request: params.request,
        storage: {
            mcpServer: params.storage,
            user: {
                getUserSettings: async () => null,
                findUserIdByApiKey: async () => null,
            },
        },
        services: {
            authAdmin: {
                getUserForAccessToken: async (token: string) => {
                    const userId = validSessionTokens.get(token)
                    return userId
                        ? { user: { id: userId }, error: null }
                        : { user: null, error: new Error('Invalid session') }
                },
                verifyAccessTokenClaims: async (token: string) => {
                    const userId = validSessionTokens.get(token)
                    return userId
                        ? { userId, claims: { sub: userId }, error: null }
                        : {
                              userId: null,
                              claims: null,
                              error: new Error('Invalid token'),
                          }
                },
            },
        },
        mcpRuntimeWorkflow: {
            chargeUsageBalance: async () => undefined,
        },
    } as unknown as FunctionHandlerDeps
}

function createHostedEdgeEnv() {
    return {
        STORAGE_ORIGIN: 'http://storage.internal',
        REST_ORIGIN: 'http://rest.internal',
        REALTIME_ORIGIN: 'http://realtime.internal',
        PROVIDER_RUNTIME_ORIGIN: 'http://provider.internal',
        TRANSCRIPTION_ORIGIN: 'http://transcription.internal',
        HUGGING_FACE_ORIGIN: 'https://huggingface.co',
        PUBLIC_HOST: 'memex.garden',
        MEMEX_PUBLIC_ORIGIN: HOSTED_ORIGIN,
        MEMEX_PUBLISHABLE_KEY: 'test-publishable-key',
        MEMEX_EXTENSION_IDS: 'jafcdndekgfbdajgmkiogbjackacckdp',
        IMAGE_BUCKET: 'images',
        ALWAYS_ON_FUNCTIONS_ORIGIN: FUNCTIONS_INTERNAL_ORIGIN,
        SERVERLESS_FUNCTIONS_ORIGIN: 'http://serverless-functions.internal',
        AUTH_ORIGIN: 'http://auth.internal',
    }
}

function createSelfHostedGatewayConfig(
    publicOrigin = SELF_HOSTED_ORIGIN,
): SelfHostedServerConfig {
    return {
        host: '127.0.0.1',
        port: 3210,
        discovery: buildMemexInstanceDiscovery({
            instanceId: '00000000-0000-4000-8000-000000000002',
            displayName: 'Self-Hosted Test Memex',
            serverVersion: '1.0.0',
            protocolVersion: 1,
            minExtensionVersion: '0.0.0',
            maxExtensionVersion: null,
            recommendedExtensionVersion: '1.0.0',
            publicOrigin,
            publishableKey: 'test-publishable-key',
            adminPath: 'settings',
            serverUpdatePath: 'settings',
            extensionIds: ['jafcdndekgfbdajgmkiogbjackacckdp'],
            capabilities: {
                emailAuth: true,
                crossInstanceCollaboration: false,
            },
        }),
        compatibilityRecordId: 'compat-test',
        allowedCorsOrigins: [publicOrigin],
        allowedExtensionOrigins: [],
        allowedExtensionIds: ['jafcdndekgfbdajgmkiogbjackacckdp'],
        adminEmails: [],
        pairingTtlMs: 300_000,
        maxRequestBodyBytes: 25 * 1024 * 1024,
        viewerProxyClearSiteData: false,
        stateRoot: '/tmp/memex-test-state',
        releaseChannel: 'stable',
        schemaVersion: 1,
        databaseUrl: 'http://127.0.0.1:54321',
        serviceRoleKey: 'test-service-role-key',
        imageBucket: 'images',
        storageWritesPaused: false,
        useDedicatedStorageGateway: false,
        upstreams: {
            gateway: 'http://127.0.0.1:54321',
            auth: 'http://127.0.0.1:54321',
            rest: 'http://127.0.0.1:54321',
            storage: 'http://127.0.0.1:54321',
            realtime: 'http://127.0.0.1:54321',
            functions: 'http://127.0.0.1:54321',
            providerRuntime: 'http://127.0.0.1:54322',
            transcriptionRuntime: 'http://127.0.0.1:54323',
            modelOrigin: 'https://huggingface.co',
        },
        socialContent: {
            mode: 'disabled',
            twitter: { enabled: false },
            youtube: { enabled: false },
            reddit: { enabled: false },
        },
    } as unknown as SelfHostedServerConfig
}

function createTestHarness(storage = new InMemoryMcpOAuthStorage()) {
    const dispatchMcpServer = async (request: Request): Promise<Response> => {
        const logic = new McpServerLogic(createMcpDeps({ request, storage }))
        return logic.execute(undefined)
    }

    const dispatchHostedGateway = async (
        request: Request,
    ): Promise<{
        response: Response
        hitStaticAssets: boolean
        hitEdgeRouter: boolean
    }> => {
        const edgeEnv = createHostedEdgeEnv()
        let hitStaticAssets = false
        let hitEdgeRouter = false

        const fetchSpy = vi
            .spyOn(globalThis, 'fetch')
            .mockImplementation(async (input, init) => {
                const upstreamUrl =
                    input instanceof Request
                        ? input.url
                        : input instanceof URL
                          ? input.toString()
                          : String(input)
                if (!upstreamUrl.startsWith(FUNCTIONS_INTERNAL_ORIGIN)) {
                    throw new Error(
                        `Unexpected upstream fetch in test: ${upstreamUrl}`,
                    )
                }
                const upstreamRequest =
                    input instanceof Request
                        ? input
                        : new Request(
                              upstreamUrl,
                              init?.body
                                  ? ({
                                        ...init,
                                        duplex: 'half',
                                    } as RequestInit)
                                  : init,
                          )
                return dispatchMcpServer(upstreamRequest)
            })

        try {
            const url = new URL(request.url)
            if (url.pathname.startsWith('/api/')) {
                hitEdgeRouter = true
                const response = await fetchPublicGatewayRequest(
                    request,
                    edgeEnv,
                )
                return { response, hitStaticAssets, hitEdgeRouter }
            }

            const response = await webStaticAssetsWorker.fetch(request, {
                EDGE_ROUTER: {
                    fetch: async (forwarded: Request) => {
                        hitEdgeRouter = true
                        return fetchPublicGatewayRequest(forwarded, edgeEnv)
                    },
                },
                ASSETS: {
                    fetch: async () => {
                        hitStaticAssets = true
                        return new Response('<html>static marketing</html>', {
                            status: 200,
                            headers: { 'content-type': 'text/html' },
                        })
                    },
                },
            })
            return { response, hitStaticAssets, hitEdgeRouter }
        } finally {
            fetchSpy.mockRestore()
        }
    }

    const dispatchSelfHostedGateway = async (
        request: Request,
        publicOrigin = SELF_HOSTED_ORIGIN,
    ): Promise<Response> => {
        const runtime = createPublicGatewayRuntime(
            createSelfHostedGatewayConfig(publicOrigin),
        )
        const incomingUrl = new URL(request.url)
        const headersObj: Record<string, string> = {}
        request.headers.forEach((value, key) => {
            headersObj[key.toLowerCase()] = value
        })
        if (!headersObj.host) {
            headersObj.host = incomingUrl.host
        }
        const fakeIncomingMessage = {
            method: request.method,
            url: `${incomingUrl.pathname}${incomingUrl.search}`,
            headers: headersObj,
        } as unknown as IncomingMessage

        const normalizedUrl = runtime.normalizeLocalRequest(
            fakeIncomingMessage,
            incomingUrl,
        )
        if (!normalizedUrl) {
            return new Response('Not routed to local function', { status: 404 })
        }

        const forwardedHeaders = new Headers()
        for (const [key, value] of Object.entries(
            fakeIncomingMessage.headers,
        )) {
            if (typeof value === 'string') {
                forwardedHeaders.set(key, value)
            } else if (Array.isArray(value)) {
                forwardedHeaders.set(key, value.join(', '))
            }
        }

        const body =
            request.method === 'GET' ||
            request.method === 'HEAD' ||
            request.method === 'OPTIONS'
                ? undefined
                : await request.arrayBuffer()

        const routedRequest = new Request(normalizedUrl.toString(), {
            method: request.method,
            headers: forwardedHeaders,
            body,
        })
        return dispatchMcpServer(routedRequest)
    }

    return {
        storage,
        dispatchMcpServer,
        dispatchHostedGateway,
        dispatchSelfHostedGateway,
    }
}

async function registerClient(
    dispatch: (request: Request) => Promise<Response>,
    origin: string,
    body: Record<string, unknown>,
) {
    const response = await dispatch(
        new Request(`${origin}/api/oauth/register`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
        }),
    )
    const payload = (await response.json()) as Record<string, unknown>
    return { response, payload }
}

async function callMcpInitialize(
    dispatch: (request: Request) => Promise<Response>,
    origin: string,
    accessToken?: string,
) {
    const headers: Record<string, string> = {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
    }
    if (accessToken) {
        headers.authorization = `Bearer ${accessToken}`
    }
    return dispatch(
        new Request(`${origin}/api/mcp`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                method: 'initialize',
                params: {
                    protocolVersion: '2025-03-26',
                    capabilities: {},
                    clientInfo: {
                        name: 'blackbox-test-client',
                        version: '1.0.0',
                    },
                },
            }),
        }),
    )
}

function extractResourceMetadataUrl(wwwAuthenticate: string | null): string {
    const match = wwwAuthenticate?.match(/resource_metadata="([^"]+)"/)
    if (!match?.[1]) {
        throw new Error(
            `Missing resource_metadata in WWW-Authenticate: ${String(wwwAuthenticate)}`,
        )
    }
    return match[1]
}

describe('MCP OAuth 2.1 linking flows (black-box)', () => {
    const originalPublicOrigin = process.env.MEMEX_PUBLIC_ORIGIN
    const originalMcpAuthUrl = process.env.MEMEX_MCP_AUTH_URL

    beforeEach(() => {
        delete process.env.MEMEX_PUBLIC_ORIGIN
        delete process.env.MEMEX_MCP_AUTH_URL
    })

    afterEach(() => {
        if (originalPublicOrigin === undefined) {
            delete process.env.MEMEX_PUBLIC_ORIGIN
        } else {
            process.env.MEMEX_PUBLIC_ORIGIN = originalPublicOrigin
        }
        if (originalMcpAuthUrl === undefined) {
            delete process.env.MEMEX_MCP_AUTH_URL
        } else {
            process.env.MEMEX_MCP_AUTH_URL = originalMcpAuthUrl
        }
        vi.restoreAllMocks()
    })

    describe('Workflow 1: Discovery & Gateway Routing (Hosted & Self-Hosted)', () => {
        const wellKnownPaths = [
            '/.well-known/oauth-authorization-server',
            '/.well-known/oauth-authorization-server/',
            '/.well-known/oauth-authorization-server/api',
            '/.well-known/oauth-authorization-server/api/',
            '/.well-known/oauth-protected-resource',
            '/.well-known/oauth-protected-resource/',
            '/.well-known/oauth-protected-resource/api/mcp',
            '/.well-known/oauth-protected-resource/api/mcp/',
        ]

        it('routes all RFC 8414 & RFC 9728 well-known paths across hosted web-static-assets and edge-router for GET, HEAD, and OPTIONS', async () => {
            const { dispatchHostedGateway } = createTestHarness()

            for (const pathname of wellKnownPaths) {
                for (const method of ['GET', 'HEAD', 'OPTIONS'] as const) {
                    const { response, hitStaticAssets, hitEdgeRouter } =
                        await dispatchHostedGateway(
                            new Request(`${HOSTED_ORIGIN}${pathname}`, {
                                method,
                            }),
                        )

                    expect(hitStaticAssets).toBe(false)
                    expect(hitEdgeRouter).toBe(true)

                    if (method === 'OPTIONS') {
                        expect(response.status).toBe(204)
                    } else {
                        expect(response.status).toBe(200)
                    }

                    if (method === 'GET') {
                        const body = (await response.json()) as Record<
                            string,
                            unknown
                        >
                        if (pathname.includes('oauth-authorization-server')) {
                            expect(body.issuer).toBe(`${HOSTED_ORIGIN}/api`)
                            expect(body.authorization_endpoint).toBe(
                                `${HOSTED_ORIGIN}/api/oauth/authorize`,
                            )
                            expect(body.token_endpoint).toBe(
                                `${HOSTED_ORIGIN}/api/oauth/token`,
                            )
                            expect(body.revocation_endpoint).toBe(
                                `${HOSTED_ORIGIN}/api/oauth/revoke`,
                            )
                            expect(body.registration_endpoint).toBe(
                                `${HOSTED_ORIGIN}/api/oauth/register`,
                            )
                        } else if (pathname.includes('/api/mcp')) {
                            expect(body.resource).toBe(
                                `${HOSTED_ORIGIN}/api/mcp`,
                            )
                            expect(body.authorization_servers).toEqual([
                                `${HOSTED_ORIGIN}/api`,
                            ])
                        } else {
                            expect(body.resource).toBe(HOSTED_ORIGIN)
                            expect(body.authorization_servers).toEqual([
                                `${HOSTED_ORIGIN}/api`,
                            ])
                        }
                    }
                }
            }

            // POST to well-known on edge-router is not matched (404)
            const postEdgeResponse = await fetchPublicGatewayRequest(
                new Request(
                    `${HOSTED_ORIGIN}/.well-known/oauth-authorization-server`,
                    { method: 'POST' },
                ),
                createHostedEdgeEnv(),
            )
            expect(postEdgeResponse.status).toBe(404)
        })

        it('advertises a fetchable resource_metadata URL in 401 WWW-Authenticate on unauthenticated /api/mcp for hosted and self-hosted', async () => {
            const { dispatchHostedGateway, dispatchSelfHostedGateway } =
                createTestHarness()

            // Hosted
            const hostedChallenge = await dispatchHostedGateway(
                new Request(`${HOSTED_ORIGIN}/api/mcp`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({
                        jsonrpc: '2.0',
                        id: 1,
                        method: 'ping',
                    }),
                }),
            )
            expect(hostedChallenge.response.status).toBe(401)
            const hostedMetadataUrl = extractResourceMetadataUrl(
                hostedChallenge.response.headers.get('www-authenticate'),
            )
            expect(hostedMetadataUrl).toBe(
                `${HOSTED_ORIGIN}/api/.well-known/oauth-protected-resource/mcp`,
            )

            const hostedMetadata = await dispatchHostedGateway(
                new Request(hostedMetadataUrl, { method: 'GET' }),
            )
            expect(hostedMetadata.response.status).toBe(200)
            expect(await hostedMetadata.response.json()).toMatchObject({
                resource: `${HOSTED_ORIGIN}/api/mcp`,
                authorization_servers: [`${HOSTED_ORIGIN}/api`],
            })

            // Self-hosted
            const selfHostedChallenge = await dispatchSelfHostedGateway(
                new Request(`${SELF_HOSTED_ORIGIN}/api/mcp`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({
                        jsonrpc: '2.0',
                        id: 1,
                        method: 'ping',
                    }),
                }),
            )
            expect(selfHostedChallenge.status).toBe(401)
            const selfHostedMetadataUrl = extractResourceMetadataUrl(
                selfHostedChallenge.headers.get('www-authenticate'),
            )
            expect(selfHostedMetadataUrl).toBe(
                `${SELF_HOSTED_ORIGIN}/api/.well-known/oauth-protected-resource/mcp`,
            )

            const selfHostedMetadata = await dispatchSelfHostedGateway(
                new Request(selfHostedMetadataUrl, { method: 'GET' }),
            )
            expect(selfHostedMetadata.status).toBe(200)
            expect(await selfHostedMetadata.json()).toMatchObject({
                resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
                authorization_servers: [`${SELF_HOSTED_ORIGIN}/api`],
            })
        })

        it('routes all OAuth well-known paths in self-hosted gateway and preserves public origin behind a reverse proxy', async () => {
            const { dispatchSelfHostedGateway, dispatchMcpServer } =
                createTestHarness()

            for (const pathname of wellKnownPaths) {
                const response = await dispatchSelfHostedGateway(
                    new Request(`${SELF_HOSTED_ORIGIN}${pathname}`, {
                        method: 'GET',
                    }),
                )
                expect(response.status).toBe(200)
                const body = (await response.json()) as Record<string, unknown>
                if (pathname.includes('oauth-authorization-server')) {
                    expect(body.issuer).toBe(`${SELF_HOSTED_ORIGIN}/api`)
                    expect(body.revocation_endpoint).toBe(
                        `${SELF_HOSTED_ORIGIN}/api/oauth/revoke`,
                    )
                } else if (pathname.includes('/api/mcp')) {
                    expect(body.resource).toBe(`${SELF_HOSTED_ORIGIN}/api/mcp`)
                } else {
                    expect(body.resource).toBe(SELF_HOSTED_ORIGIN)
                }
            }

            // Reverse-proxied request arriving on internal 127.0.0.1:8787 with comma-separated forwarded headers
            const proxiedDiscovery = await dispatchSelfHostedGateway(
                new Request(
                    'http://127.0.0.1:8787/.well-known/oauth-authorization-server',
                    {
                        method: 'GET',
                        headers: {
                            'x-forwarded-host':
                                'memex.example.com, 127.0.0.1:8787',
                            'x-forwarded-proto': 'https, http',
                        },
                    },
                ),
            )
            expect(proxiedDiscovery.status).toBe(200)
            expect(await proxiedDiscovery.json()).toMatchObject({
                issuer: `${SELF_HOSTED_ORIGIN}/api`,
                authorization_endpoint: `${SELF_HOSTED_ORIGIN}/api/oauth/authorize`,
                token_endpoint: `${SELF_HOSTED_ORIGIN}/api/oauth/token`,
                revocation_endpoint: `${SELF_HOSTED_ORIGIN}/api/oauth/revoke`,
            })

            // Register and start authorize behind the reverse proxy -> must redirect to https://memex.example.com/auth (never memex.garden)
            const registered = await registerClient(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                {
                    client_name: 'Self-Hosted Reverse Proxy Client',
                    redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
                },
            )
            const pkce = createPkcePair()
            const authUrl = new URL(
                'http://127.0.0.1:8787/api/v1/functions/mcp-server/oauth/authorize',
            )
            authUrl.searchParams.set(
                'client_id',
                String(registered.payload.client_id),
            )
            authUrl.searchParams.set(
                'redirect_uri',
                'https://claude.ai/api/mcp/auth_callback',
            )
            authUrl.searchParams.set('response_type', 'code')
            authUrl.searchParams.set('code_challenge', pkce.challenge)
            authUrl.searchParams.set('code_challenge_method', 'S256')
            authUrl.searchParams.set('state', 'proxy-state')

            const authorizeResponse = await dispatchMcpServer(
                new Request(authUrl.toString(), {
                    method: 'GET',
                    headers: {
                        'x-forwarded-host': 'memex.example.com, 127.0.0.1:8787',
                        'x-forwarded-proto': 'https, http',
                        'x-forwarded-path': '/api/oauth/authorize',
                    },
                }),
            )
            expect(authorizeResponse.status).toBe(302)
            const redirectLocation = new URL(
                authorizeResponse.headers.get('location') ?? '',
            )
            expect(redirectLocation.origin).toBe(SELF_HOSTED_ORIGIN)
            expect(redirectLocation.pathname).toBe('/auth')
            expect(redirectLocation.searchParams.get('mode')).toBe(
                'oauth-authorize',
            )

            // Direct local functions path resolves /api/v1/functions/mcp-server
            const localMetadata = await dispatchMcpServer(
                new Request(
                    'http://127.0.0.1:54321/api/v1/functions/mcp-server/.well-known/oauth-protected-resource/api/v1/functions/mcp-server',
                    { method: 'GET' },
                ),
            )
            expect(localMetadata.status).toBe(200)
            expect(await localMetadata.json()).toMatchObject({
                resource: 'http://127.0.0.1:54321/api/v1/functions/mcp-server',
                authorization_servers: [
                    'http://127.0.0.1:54321/api/v1/functions/mcp-server',
                ],
            })
        })
    })

    describe('Workflow 2: Dynamic Client Registration (RFC 7591)', () => {
        it('registers HTTPS, loopback, and custom-scheme clients and tolerates empty optional metadata strings', async () => {
            const { dispatchSelfHostedGateway } = createTestHarness()

            const httpsClient = await registerClient(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                {
                    client_name: 'Claude',
                    redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
                },
            )
            expect(httpsClient.response.status).toBe(201)
            expect(httpsClient.payload.client_id).toEqual(expect.any(String))
            expect(httpsClient.payload.client_name).toBe('Claude')

            const loopbackClient = await registerClient(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                {
                    client_name: 'Codex CLI',
                    redirect_uris: ['http://127.0.0.1:43123/callback'],
                },
            )
            expect(loopbackClient.response.status).toBe(201)

            const customSchemeClient = await registerClient(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                {
                    client_name: 'Cursor Desktop',
                    redirect_uris: [
                        'cursor://anysphere.cursor-retrieval/oauth/callback',
                    ],
                },
            )
            expect(customSchemeClient.response.status).toBe(201)

            const emptyOptionalFieldsClient = await registerClient(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                {
                    client_name: '',
                    client_uri: '',
                    logo_uri: '   ',
                    software_id: '',
                    software_version: '',
                    redirect_uris: [
                        'https://chatgpt.com/connector_platform_oauth_redirect',
                    ],
                },
            )
            expect(emptyOptionalFieldsClient.response.status).toBe(201)
            expect(emptyOptionalFieldsClient.payload.client_name).toBe(
                'Memex API client',
            )
        })

        it('returns RFC 7591 400 errors (never 500) for malformed JSON, unsupported auth methods, and disallowed redirect URIs', async () => {
            const { dispatchSelfHostedGateway } = createTestHarness()

            const malformedJson = await dispatchSelfHostedGateway(
                new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/register`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: '{"broken":',
                }),
            )
            expect(malformedJson.status).toBe(400)
            expect(await malformedJson.json()).toMatchObject({
                error: 'invalid_client_metadata',
            })

            const unsupportedAuthMethod = await registerClient(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                {
                    client_name: 'Confidential Client',
                    redirect_uris: ['https://example.com/callback'],
                    token_endpoint_auth_method: 'client_secret_post',
                },
            )
            expect(unsupportedAuthMethod.response.status).toBe(400)
            expect(unsupportedAuthMethod.payload.error).toBe(
                'invalid_client_metadata',
            )

            const javascriptRedirect = await registerClient(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                {
                    client_name: 'XSS Client',
                    redirect_uris: ['javascript:alert(1)'],
                },
            )
            expect(javascriptRedirect.response.status).toBe(400)
            expect(javascriptRedirect.payload.error).toBe(
                'invalid_redirect_uri',
            )

            const nonLoopbackHttpRedirect = await registerClient(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                {
                    client_name: 'Plain HTTP Client',
                    redirect_uris: ['http://evil.example/callback'],
                },
            )
            expect(nonLoopbackHttpRedirect.response.status).toBe(400)
            expect(nonLoopbackHttpRedirect.payload.error).toBe(
                'invalid_redirect_uri',
            )

            const missingRedirects = await registerClient(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                {
                    client_name: 'Missing Redirects',
                    redirect_uris: [],
                },
            )
            expect(missingRedirects.response.status).toBe(400)
            expect(missingRedirects.payload.error).toBe('invalid_redirect_uri')
        })
    })

    describe('Workflow 3: Authorization, Loopback Port Rotation, Verification, Complete & Deny', () => {
        it('supports RFC 8252 loopback ephemeral port rotation across authorize, client lookup, complete, token, and deny while rejecting mismatched paths and non-loopback port changes', async () => {
            const { dispatchSelfHostedGateway } = createTestHarness()

            const loopbackClient = await registerClient(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                {
                    client_name: 'Local Loopback CLI',
                    redirect_uris: ['http://127.0.0.1:41000/callback'],
                },
            )
            const clientId = String(loopbackClient.payload.client_id)
            const rotatedRedirectUri = 'http://127.0.0.1:52000/callback'
            const wrongPathRedirectUri = 'http://127.0.0.1:52000/other'
            const pkce = createPkcePair()

            // 1. /authorize succeeds with rotated port
            const authorizeUrl = new URL(
                `${SELF_HOSTED_ORIGIN}/api/oauth/authorize`,
            )
            authorizeUrl.searchParams.set('client_id', clientId)
            authorizeUrl.searchParams.set('redirect_uri', rotatedRedirectUri)
            authorizeUrl.searchParams.set('response_type', 'code')
            authorizeUrl.searchParams.set('code_challenge', pkce.challenge)
            authorizeUrl.searchParams.set('code_challenge_method', 'S256')
            authorizeUrl.searchParams.set('state', 'loopback-state')
            const authorizeResponse = await dispatchSelfHostedGateway(
                new Request(authorizeUrl.toString(), { method: 'GET' }),
            )
            expect(authorizeResponse.status).toBe(302)
            expect(
                new URL(
                    authorizeResponse.headers.get('location') ?? '',
                ).searchParams.get('oauthRedirectUri'),
            ).toBe(rotatedRedirectUri)

            // 2. /authorize/client succeeds with rotated port and rejects wrong path
            const lookupOkUrl = new URL(
                `${SELF_HOSTED_ORIGIN}/api/oauth/authorize/client`,
            )
            lookupOkUrl.searchParams.set('client_id', clientId)
            lookupOkUrl.searchParams.set('redirect_uri', rotatedRedirectUri)
            const lookupOk = await dispatchSelfHostedGateway(
                new Request(lookupOkUrl.toString(), { method: 'GET' }),
            )
            expect(lookupOk.status).toBe(200)
            expect(await lookupOk.json()).toEqual({
                client_name: 'Local Loopback CLI',
            })

            const lookupBadPathUrl = new URL(
                `${SELF_HOSTED_ORIGIN}/api/oauth/authorize/client`,
            )
            lookupBadPathUrl.searchParams.set('client_id', clientId)
            lookupBadPathUrl.searchParams.set(
                'redirect_uri',
                wrongPathRedirectUri,
            )
            const lookupBadPath = await dispatchSelfHostedGateway(
                new Request(lookupBadPathUrl.toString(), { method: 'GET' }),
            )
            expect(lookupBadPath.status).toBe(404)

            // 3. /authorize/deny succeeds with rotated port
            const denyUrl = new URL(
                `${SELF_HOSTED_ORIGIN}/api/oauth/authorize/deny`,
            )
            denyUrl.searchParams.set('client_id', clientId)
            denyUrl.searchParams.set('redirect_uri', rotatedRedirectUri)
            denyUrl.searchParams.set('state', 'deny-state-123')
            const denyResponse = await dispatchSelfHostedGateway(
                new Request(denyUrl.toString(), { method: 'GET' }),
            )
            expect(denyResponse.status).toBe(302)
            const deniedTarget = new URL(
                denyResponse.headers.get('location') ?? '',
            )
            expect(`${deniedTarget.origin}${deniedTarget.pathname}`).toBe(
                rotatedRedirectUri,
            )
            expect(deniedTarget.searchParams.get('error')).toBe('access_denied')
            expect(deniedTarget.searchParams.get('state')).toBe(
                'deny-state-123',
            )

            // 4. /authorize/complete + /oauth/token succeed with rotated port
            const completeResponse = await dispatchSelfHostedGateway(
                new Request(
                    `${SELF_HOSTED_ORIGIN}/api/oauth/authorize/complete`,
                    {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/json',
                            authorization: `Bearer ${VALID_SESSION_TOKEN}`,
                        },
                        body: JSON.stringify({
                            authorizationRequest: {
                                client_id: clientId,
                                redirect_uri: rotatedRedirectUri,
                                response_type: 'code',
                                state: 'loopback-state',
                                scope: 'api:read api:write',
                                code_challenge: pkce.challenge,
                                code_challenge_method: 'S256',
                                resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
                            },
                        }),
                    },
                ),
            )
            expect(completeResponse.status).toBe(200)
            const { redirectTo } = (await completeResponse.json()) as {
                redirectTo: string
            }
            const callbackUrl = new URL(redirectTo)
            const code = callbackUrl.searchParams.get('code')
            expect(code).toBeTruthy()
            expect(callbackUrl.searchParams.get('state')).toBe('loopback-state')

            const tokenResponse = await dispatchSelfHostedGateway(
                new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/x-www-form-urlencoded',
                    },
                    body: new URLSearchParams({
                        grant_type: 'authorization_code',
                        code: code!,
                        redirect_uri: rotatedRedirectUri,
                        client_id: clientId,
                        code_verifier: pkce.verifier,
                        resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
                    }).toString(),
                }),
            )
            expect(tokenResponse.status).toBe(200)

            // 5. Non-loopback HTTPS client does NOT allow port changes
            const httpsClient = await registerClient(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                {
                    client_name: 'HTTPS Client',
                    redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
                },
            )
            const httpsPortChangedUrl = new URL(
                `${SELF_HOSTED_ORIGIN}/api/oauth/authorize/client`,
            )
            httpsPortChangedUrl.searchParams.set(
                'client_id',
                String(httpsClient.payload.client_id),
            )
            httpsPortChangedUrl.searchParams.set(
                'redirect_uri',
                'https://claude.ai:8443/api/mcp/auth_callback',
            )
            const httpsPortChanged = await dispatchSelfHostedGateway(
                new Request(httpsPortChangedUrl.toString(), { method: 'GET' }),
            )
            expect(httpsPortChanged.status).toBe(404)
        })

        it('follows RFC 6749 §4.1.2.1 error redirects for verified clients and refuses redirects for unknown clients or unregistered redirect URIs', async () => {
            const { dispatchSelfHostedGateway } = createTestHarness()

            const registered = await registerClient(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                {
                    client_name: 'Verified Client',
                    redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
                },
            )
            const clientId = String(registered.payload.client_id)
            const validRedirect = 'https://claude.ai/api/mcp/auth_callback'
            const pkce = createPkcePair()

            // Verified client + unsupported scope -> 302 redirect with error=invalid_scope
            const badScopeUrl = new URL(
                `${SELF_HOSTED_ORIGIN}/api/oauth/authorize`,
            )
            badScopeUrl.searchParams.set('client_id', clientId)
            badScopeUrl.searchParams.set('redirect_uri', validRedirect)
            badScopeUrl.searchParams.set('response_type', 'code')
            badScopeUrl.searchParams.set('code_challenge', pkce.challenge)
            badScopeUrl.searchParams.set('code_challenge_method', 'S256')
            badScopeUrl.searchParams.set('scope', 'admin:everything')
            badScopeUrl.searchParams.set('state', 'scope-err-state')
            const badScopeRes = await dispatchSelfHostedGateway(
                new Request(badScopeUrl.toString(), { method: 'GET' }),
            )
            expect(badScopeRes.status).toBe(302)
            const badScopeLoc = new URL(
                badScopeRes.headers.get('location') ?? '',
            )
            expect(badScopeLoc.searchParams.get('error')).toBe('invalid_scope')
            expect(badScopeLoc.searchParams.get('state')).toBe(
                'scope-err-state',
            )

            // Verified client + response_type=token -> 302 redirect with error=unsupported_response_type
            const badRespTypeUrl = new URL(
                `${SELF_HOSTED_ORIGIN}/api/oauth/authorize`,
            )
            badRespTypeUrl.searchParams.set('client_id', clientId)
            badRespTypeUrl.searchParams.set('redirect_uri', validRedirect)
            badRespTypeUrl.searchParams.set('response_type', 'token')
            badRespTypeUrl.searchParams.set('state', 'rt-err-state')
            const badRespTypeRes = await dispatchSelfHostedGateway(
                new Request(badRespTypeUrl.toString(), { method: 'GET' }),
            )
            expect(badRespTypeRes.status).toBe(302)
            const badRespTypeLoc = new URL(
                badRespTypeRes.headers.get('location') ?? '',
            )
            expect(badRespTypeLoc.searchParams.get('error')).toBe(
                'unsupported_response_type',
            )
            expect(badRespTypeLoc.searchParams.get('state')).toBe(
                'rt-err-state',
            )

            // Verified client + missing PKCE -> 302 redirect with error=invalid_request
            const missingPkceUrl = new URL(
                `${SELF_HOSTED_ORIGIN}/api/oauth/authorize`,
            )
            missingPkceUrl.searchParams.set('client_id', clientId)
            missingPkceUrl.searchParams.set('redirect_uri', validRedirect)
            missingPkceUrl.searchParams.set('response_type', 'code')
            missingPkceUrl.searchParams.set('state', 'pkce-err-state')
            const missingPkceRes = await dispatchSelfHostedGateway(
                new Request(missingPkceUrl.toString(), { method: 'GET' }),
            )
            expect(missingPkceRes.status).toBe(302)
            expect(
                new URL(
                    missingPkceRes.headers.get('location') ?? '',
                ).searchParams.get('error'),
            ).toBe('invalid_request')

            // Verified client + cross-origin resource -> 302 redirect with error=invalid_target
            const badResourceUrl = new URL(
                `${SELF_HOSTED_ORIGIN}/api/oauth/authorize`,
            )
            badResourceUrl.searchParams.set('client_id', clientId)
            badResourceUrl.searchParams.set('redirect_uri', validRedirect)
            badResourceUrl.searchParams.set('response_type', 'code')
            badResourceUrl.searchParams.set('code_challenge', pkce.challenge)
            badResourceUrl.searchParams.set('code_challenge_method', 'S256')
            badResourceUrl.searchParams.set(
                'resource',
                'https://attacker.example/api/mcp',
            )
            const badResourceRes = await dispatchSelfHostedGateway(
                new Request(badResourceUrl.toString(), { method: 'GET' }),
            )
            expect(badResourceRes.status).toBe(302)
            expect(
                new URL(
                    badResourceRes.headers.get('location') ?? '',
                ).searchParams.get('error'),
            ).toBe('invalid_target')

            // Unknown client -> 400 HTML (NEVER redirects)
            const unknownClientUrl = new URL(
                `${SELF_HOSTED_ORIGIN}/api/oauth/authorize`,
            )
            unknownClientUrl.searchParams.set('client_id', 'unknown-client')
            unknownClientUrl.searchParams.set('redirect_uri', validRedirect)
            unknownClientUrl.searchParams.set('response_type', 'code')
            unknownClientUrl.searchParams.set('code_challenge', pkce.challenge)
            unknownClientUrl.searchParams.set('code_challenge_method', 'S256')
            const unknownClientRes = await dispatchSelfHostedGateway(
                new Request(unknownClientUrl.toString(), { method: 'GET' }),
            )
            expect(unknownClientRes.status).toBe(400)
            expect(unknownClientRes.headers.get('location')).toBeNull()

            // Unregistered redirect_uri on /authorize and /authorize/deny -> 400 HTML (NEVER redirects)
            const forgedRedirectUrl = new URL(
                `${SELF_HOSTED_ORIGIN}/api/oauth/authorize/deny`,
            )
            forgedRedirectUrl.searchParams.set('client_id', clientId)
            forgedRedirectUrl.searchParams.set(
                'redirect_uri',
                'https://attacker.example/steal',
            )
            forgedRedirectUrl.searchParams.set('state', 'forged')
            const forgedDenyRes = await dispatchSelfHostedGateway(
                new Request(forgedRedirectUrl.toString(), { method: 'GET' }),
            )
            expect(forgedDenyRes.status).toBe(400)
            expect(forgedDenyRes.headers.get('location')).toBeNull()
        })

        it('returns clean 401/400 JSON errors (never 500) on /oauth/authorize/complete', async () => {
            const { dispatchSelfHostedGateway } = createTestHarness()

            const registered = await registerClient(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                {
                    client_name: 'Complete Error Client',
                    redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
                },
            )
            const clientId = String(registered.payload.client_id)
            const pkce = createPkcePair()

            const unauthenticated = await dispatchSelfHostedGateway(
                new Request(
                    `${SELF_HOSTED_ORIGIN}/api/oauth/authorize/complete`,
                    {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({}),
                    },
                ),
            )
            expect(unauthenticated.status).toBe(401)
            expect(await unauthenticated.json()).toMatchObject({
                error: 'access_denied',
            })

            const malformedJson = await dispatchSelfHostedGateway(
                new Request(
                    `${SELF_HOSTED_ORIGIN}/api/oauth/authorize/complete`,
                    {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/json',
                            authorization: `Bearer ${VALID_SESSION_TOKEN}`,
                        },
                        body: '{bad-json',
                    },
                ),
            )
            expect(malformedJson.status).toBe(400)
            expect(await malformedJson.json()).toMatchObject({
                error: 'invalid_request',
            })

            const badScope = await dispatchSelfHostedGateway(
                new Request(
                    `${SELF_HOSTED_ORIGIN}/api/oauth/authorize/complete`,
                    {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/json',
                            authorization: `Bearer ${VALID_SESSION_TOKEN}`,
                        },
                        body: JSON.stringify({
                            authorizationRequest: {
                                client_id: clientId,
                                redirect_uri:
                                    'https://claude.ai/api/mcp/auth_callback',
                                response_type: 'code',
                                scope: 'bogus:scope',
                                code_challenge: pkce.challenge,
                                code_challenge_method: 'S256',
                                resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
                            },
                        }),
                    },
                ),
            )
            expect(badScope.status).toBe(400)
            expect(await badScope.json()).toMatchObject({
                error: 'invalid_scope',
            })
        })
    })

    describe('Workflow 4: Token Exchange, Refresh Rotation, Revocation, MCP Auth & Full E2E Lifecycle', () => {
        it.each([
            {
                label: 'hosted (https://memex.garden)',
                mode: 'hosted' as const,
                origin: HOSTED_ORIGIN,
            },
            {
                label: 'self-hosted (https://memex.example.com)',
                mode: 'self-hosted' as const,
                origin: SELF_HOSTED_ORIGIN,
            },
        ])(
            'completes full E2E OAuth lifecycle on $label: discover -> register -> authorize -> lookup -> complete -> token -> MCP initialize -> refresh -> revoke',
            async ({ mode, origin }) => {
                const harness = createTestHarness()
                const dispatch =
                    mode === 'hosted'
                        ? async (req: Request) =>
                              (await harness.dispatchHostedGateway(req))
                                  .response
                        : (req: Request) =>
                              harness.dispatchSelfHostedGateway(req, origin)

                // 1. Unauthenticated MCP call yields 401 + resource_metadata URL
                const challenge = await callMcpInitialize(dispatch, origin)
                expect(challenge.status).toBe(401)
                const resourceMetadataUrl = extractResourceMetadataUrl(
                    challenge.headers.get('www-authenticate'),
                )

                // 2. Discover Protected Resource Metadata + Authorization Server Metadata
                const prmRes = await dispatch(
                    new Request(resourceMetadataUrl, { method: 'GET' }),
                )
                expect(prmRes.status).toBe(200)
                const prm = (await prmRes.json()) as {
                    resource: string
                    authorization_servers: string[]
                }
                expect(prm.resource).toBe(`${origin}/api/mcp`)
                expect(prm.authorization_servers).toEqual([`${origin}/api`])

                const asMetadataRes = await dispatch(
                    new Request(
                        `${origin}/.well-known/oauth-authorization-server/api`,
                        { method: 'GET' },
                    ),
                )
                expect(asMetadataRes.status).toBe(200)
                const asMetadata = (await asMetadataRes.json()) as {
                    registration_endpoint: string
                    authorization_endpoint: string
                    token_endpoint: string
                    revocation_endpoint: string
                }
                expect(asMetadata.revocation_endpoint).toBe(
                    `${origin}/api/oauth/revoke`,
                )

                // 3. Dynamic Client Registration
                const redirectUri = 'https://claude.ai/api/mcp/auth_callback'
                const regRes = await dispatch(
                    new Request(asMetadata.registration_endpoint, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({
                            client_name: 'Claude E2E Connector',
                            redirect_uris: [redirectUri],
                        }),
                    }),
                )
                expect(regRes.status).toBe(201)
                const registered = (await regRes.json()) as {
                    client_id: string
                }

                // 4. Start Authorization (GET /api/oauth/authorize)
                const pkce = createPkcePair()
                const state = 'e2e-opaque-state'
                const authStartUrl = new URL(asMetadata.authorization_endpoint)
                authStartUrl.searchParams.set('client_id', registered.client_id)
                authStartUrl.searchParams.set('redirect_uri', redirectUri)
                authStartUrl.searchParams.set('response_type', 'code')
                authStartUrl.searchParams.set('scope', 'api:read api:write')
                authStartUrl.searchParams.set('code_challenge', pkce.challenge)
                authStartUrl.searchParams.set('code_challenge_method', 'S256')
                authStartUrl.searchParams.set('state', state)
                authStartUrl.searchParams.set('resource', prm.resource)

                const authStartRes = await dispatch(
                    new Request(authStartUrl.toString(), { method: 'GET' }),
                )
                expect(authStartRes.status).toBe(302)
                const consentPageUrl = new URL(
                    authStartRes.headers.get('location') ?? '',
                )
                expect(consentPageUrl.origin).toBe(origin)
                expect(consentPageUrl.pathname).toBe('/auth')
                expect(consentPageUrl.searchParams.get('mode')).toBe(
                    'oauth-authorize',
                )

                // 5. Consent page verifies client identity from server
                const lookupUrl = new URL(
                    `${origin}/api/oauth/authorize/client`,
                )
                lookupUrl.searchParams.set('client_id', registered.client_id)
                lookupUrl.searchParams.set('redirect_uri', redirectUri)
                const lookupRes = await dispatch(
                    new Request(lookupUrl.toString(), { method: 'GET' }),
                )
                expect(lookupRes.status).toBe(200)
                expect(await lookupRes.json()).toEqual({
                    client_name: 'Claude E2E Connector',
                })

                // 6. Consent page submits approval with session Bearer token
                const completeRes = await dispatch(
                    new Request(`${origin}/api/oauth/authorize/complete`, {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/json',
                            authorization: `Bearer ${VALID_SESSION_TOKEN}`,
                        },
                        body: JSON.stringify({
                            authorizationRequest: {
                                client_id: registered.client_id,
                                redirect_uri: redirectUri,
                                response_type: 'code',
                                state,
                                scope: 'api:read api:write',
                                code_challenge: pkce.challenge,
                                code_challenge_method: 'S256',
                                resource: prm.resource,
                            },
                        }),
                    }),
                )
                expect(completeRes.status).toBe(200)
                const { redirectTo } = (await completeRes.json()) as {
                    redirectTo: string
                }
                const callbackUrl = new URL(redirectTo)
                const authCode = callbackUrl.searchParams.get('code')
                expect(authCode).toBeTruthy()
                expect(callbackUrl.searchParams.get('state')).toBe(state)

                // 7. Exchange code for tokens
                const tokenRes = await dispatch(
                    new Request(asMetadata.token_endpoint, {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/x-www-form-urlencoded',
                        },
                        body: new URLSearchParams({
                            grant_type: 'authorization_code',
                            code: authCode!,
                            redirect_uri: redirectUri,
                            client_id: registered.client_id,
                            code_verifier: pkce.verifier,
                            resource: prm.resource,
                        }).toString(),
                    }),
                )
                expect(tokenRes.status).toBe(200)
                const tokens = (await tokenRes.json()) as {
                    access_token: string
                    refresh_token: string
                    token_type: string
                    resource: string
                }
                expect(tokens.token_type).toBe('Bearer')
                expect(tokens.resource).toBe(prm.resource)

                // 8. Authenticated MCP initialize call succeeds
                const mcpRes = await callMcpInitialize(
                    dispatch,
                    origin,
                    tokens.access_token,
                )
                expect(mcpRes.status).toBe(200)
                const mcpBody = (await mcpRes.json()) as {
                    jsonrpc: string
                    id: number
                    result?: { serverInfo?: { name?: string } }
                }
                expect(mcpBody.jsonrpc).toBe('2.0')
                expect(mcpBody.result?.serverInfo?.name).toBeTruthy()

                // 9. Refresh token rotation: old refresh fails, new access token works
                const refreshRes = await dispatch(
                    new Request(asMetadata.token_endpoint, {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/x-www-form-urlencoded',
                        },
                        body: new URLSearchParams({
                            grant_type: 'refresh_token',
                            refresh_token: tokens.refresh_token,
                            client_id: registered.client_id,
                            resource: prm.resource,
                        }).toString(),
                    }),
                )
                expect(refreshRes.status).toBe(200)
                const refreshed = (await refreshRes.json()) as {
                    access_token: string
                    refresh_token: string
                }
                expect(refreshed.access_token).not.toBe(tokens.access_token)
                expect(refreshed.refresh_token).not.toBe(tokens.refresh_token)

                const mcpWithRefreshedToken = await callMcpInitialize(
                    dispatch,
                    origin,
                    refreshed.access_token,
                )
                expect(mcpWithRefreshedToken.status).toBe(200)

                // 10. Revoke access & refresh tokens -> subsequent MCP call & refresh fail
                const revokeAccess = await dispatch(
                    new Request(asMetadata.revocation_endpoint, {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/x-www-form-urlencoded',
                        },
                        body: new URLSearchParams({
                            token: refreshed.access_token,
                            token_type_hint: 'access_token',
                            client_id: registered.client_id,
                        }).toString(),
                    }),
                )
                expect(revokeAccess.status).toBe(200)

                const mcpAfterRevoke = await callMcpInitialize(
                    dispatch,
                    origin,
                    refreshed.access_token,
                )
                expect(mcpAfterRevoke.status).toBe(401)
                expect(
                    mcpAfterRevoke.headers.get('www-authenticate'),
                ).toContain('error="invalid_token"')

                const revokeRefresh = await dispatch(
                    new Request(asMetadata.revocation_endpoint, {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/x-www-form-urlencoded',
                        },
                        body: new URLSearchParams({
                            token: refreshed.refresh_token,
                            token_type_hint: 'refresh_token',
                            client_id: registered.client_id,
                        }).toString(),
                    }),
                )
                expect(revokeRefresh.status).toBe(200)

                const refreshAfterRevoke = await dispatch(
                    new Request(asMetadata.token_endpoint, {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/x-www-form-urlencoded',
                        },
                        body: new URLSearchParams({
                            grant_type: 'refresh_token',
                            refresh_token: refreshed.refresh_token,
                            client_id: registered.client_id,
                            resource: prm.resource,
                        }).toString(),
                    }),
                )
                expect(refreshAfterRevoke.status).toBe(400)
                expect(await refreshAfterRevoke.json()).toMatchObject({
                    error: 'invalid_grant',
                })

                // Replay revokes the first access token too, even after the
                // connector explicitly revoked its replacement.
                const replayOldRefresh = await dispatch(
                    new Request(asMetadata.token_endpoint, {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/x-www-form-urlencoded',
                        },
                        body: new URLSearchParams({
                            grant_type: 'refresh_token',
                            refresh_token: tokens.refresh_token,
                            client_id: registered.client_id,
                            resource: prm.resource,
                        }).toString(),
                    }),
                )
                expect(replayOldRefresh.status).toBe(400)
                expect(await replayOldRefresh.json()).toMatchObject({
                    error: 'invalid_grant',
                })

                const original = await callMcpInitialize(
                    dispatch,
                    origin,
                    tokens.access_token,
                )
                expect(original.status).toBe(401)
            },
        )

        it('supports JSON bodies, Authorization: Basic client_id, and root-origin-to-MCP grant upgrade', async () => {
            const { dispatchSelfHostedGateway } = createTestHarness()

            const registered = await registerClient(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                {
                    client_name: 'ChatGPT Connector',
                    redirect_uris: [
                        'https://chatgpt.com/connector_platform_oauth_redirect',
                    ],
                },
            )
            const clientId = String(registered.payload.client_id)
            const redirectUri =
                'https://chatgpt.com/connector_platform_oauth_redirect'
            const pkce = createPkcePair()

            // Issue code with root origin resource (simulating ChatGPT omitting `resource` on /authorize)
            const completeRes = await dispatchSelfHostedGateway(
                new Request(
                    `${SELF_HOSTED_ORIGIN}/api/oauth/authorize/complete`,
                    {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/json',
                            authorization: `Bearer ${VALID_SESSION_TOKEN}`,
                        },
                        body: JSON.stringify({
                            authorizationRequest: {
                                client_id: clientId,
                                redirect_uri: redirectUri,
                                response_type: 'code',
                                code_challenge: pkce.challenge,
                                code_challenge_method: 'S256',
                                resource: SELF_HOSTED_ORIGIN,
                            },
                        }),
                    },
                ),
            )
            expect(completeRes.status).toBe(200)
            const { redirectTo } = (await completeRes.json()) as {
                redirectTo: string
            }
            const code = new URL(redirectTo).searchParams.get('code')!

            // Exchange using JSON body + Authorization: Basic for client_id + upgraded resource=/api/mcp
            const basicHeader = `Basic ${Buffer.from(`${clientId}:`).toString('base64')}`
            const tokenRes = await dispatchSelfHostedGateway(
                new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        authorization: basicHeader,
                    },
                    body: JSON.stringify({
                        grant_type: 'authorization_code',
                        code,
                        redirect_uri: redirectUri,
                        code_verifier: pkce.verifier,
                        resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
                    }),
                }),
            )
            expect(tokenRes.status).toBe(200)
            const tokens = (await tokenRes.json()) as {
                access_token: string
                refresh_token: string
                resource: string
            }
            expect(tokens.resource).toBe(`${SELF_HOSTED_ORIGIN}/api/mcp`)

            const mcpRes = await callMcpInitialize(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                tokens.access_token,
            )
            expect(mcpRes.status).toBe(200)
        })

        it('enforces single-use atomic refresh rotation under concurrent Promise.all requests', async () => {
            const { dispatchSelfHostedGateway } = createTestHarness()

            const registered = await registerClient(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                {
                    client_name: 'Concurrent Refresh Client',
                    redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
                },
            )
            const clientId = String(registered.payload.client_id)
            const redirectUri = 'https://claude.ai/api/mcp/auth_callback'
            const pkce = createPkcePair()

            const completeRes = await dispatchSelfHostedGateway(
                new Request(
                    `${SELF_HOSTED_ORIGIN}/api/oauth/authorize/complete`,
                    {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/json',
                            authorization: `Bearer ${VALID_SESSION_TOKEN}`,
                        },
                        body: JSON.stringify({
                            authorizationRequest: {
                                client_id: clientId,
                                redirect_uri: redirectUri,
                                response_type: 'code',
                                code_challenge: pkce.challenge,
                                code_challenge_method: 'S256',
                                resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
                            },
                        }),
                    },
                ),
            )
            const code = new URL(
                ((await completeRes.json()) as { redirectTo: string })
                    .redirectTo,
            ).searchParams.get('code')!

            const tokenRes = await dispatchSelfHostedGateway(
                new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/x-www-form-urlencoded',
                    },
                    body: new URLSearchParams({
                        grant_type: 'authorization_code',
                        code,
                        redirect_uri: redirectUri,
                        client_id: clientId,
                        code_verifier: pkce.verifier,
                        resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
                    }).toString(),
                }),
            )
            const { refresh_token: refreshToken } = (await tokenRes.json()) as {
                refresh_token: string
            }

            const makeRefreshRequest = () =>
                dispatchSelfHostedGateway(
                    new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/x-www-form-urlencoded',
                        },
                        body: new URLSearchParams({
                            grant_type: 'refresh_token',
                            refresh_token: refreshToken,
                            client_id: clientId,
                            resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
                        }).toString(),
                    }),
                )

            const [first, second] = await Promise.all([
                makeRefreshRequest(),
                makeRefreshRequest(),
            ])

            const statuses = [first.status, second.status].sort((a, b) => a - b)
            expect(statuses).toEqual([200, 400])

            const winner = first.status === 200 ? first : second
            const pair = (await winner.json()) as { access_token: string }
            const mcp = await callMcpInitialize(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                pair.access_token,
            )
            expect(mcp.status).toBe(401)

            const failedResponse = first.status === 400 ? first : second
            expect(await failedResponse.json()).toMatchObject({
                error: 'invalid_grant',
            })
        })

        it('rejects code replay, wrong PKCE verifier, wrong redirect_uri, wrong client_id, expired code, cross-origin resource, and malformed JSON', async () => {
            const { storage, dispatchSelfHostedGateway } = createTestHarness()

            const clientA = await registerClient(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                {
                    client_name: 'Client A',
                    redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
                },
            )
            const clientB = await registerClient(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                {
                    client_name: 'Client B',
                    redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
                },
            )
            const clientAId = String(clientA.payload.client_id)
            const clientBId = String(clientB.payload.client_id)
            const redirectUri = 'https://claude.ai/api/mcp/auth_callback'

            const issueCode = async (pkce = createPkcePair()) => {
                const res = await dispatchSelfHostedGateway(
                    new Request(
                        `${SELF_HOSTED_ORIGIN}/api/oauth/authorize/complete`,
                        {
                            method: 'POST',
                            headers: {
                                'content-type': 'application/json',
                                authorization: `Bearer ${VALID_SESSION_TOKEN}`,
                            },
                            body: JSON.stringify({
                                authorizationRequest: {
                                    client_id: clientAId,
                                    redirect_uri: redirectUri,
                                    response_type: 'code',
                                    code_challenge: pkce.challenge,
                                    code_challenge_method: 'S256',
                                    resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
                                },
                            }),
                        },
                    ),
                )
                const { redirectTo } = (await res.json()) as {
                    redirectTo: string
                }
                return {
                    code: new URL(redirectTo).searchParams.get('code')!,
                    pkce,
                }
            }

            // Malformed JSON -> 400 invalid_request
            const badJson = await dispatchSelfHostedGateway(
                new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: '{"grant_type":',
                }),
            )
            expect(badJson.status).toBe(400)
            expect(await badJson.json()).toMatchObject({
                error: 'invalid_request',
            })

            // Wrong PKCE verifier -> 400 invalid_grant
            const c1 = await issueCode()
            const wrongVerifier = await dispatchSelfHostedGateway(
                new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/x-www-form-urlencoded',
                    },
                    body: new URLSearchParams({
                        grant_type: 'authorization_code',
                        code: c1.code,
                        redirect_uri: redirectUri,
                        client_id: clientAId,
                        code_verifier:
                            'wrong-verifier-value-that-is-long-enough-123456',
                    }).toString(),
                }),
            )
            expect(wrongVerifier.status).toBe(400)
            expect(await wrongVerifier.json()).toMatchObject({
                error: 'invalid_grant',
            })

            // Wrong redirect_uri -> 400 invalid_grant
            const c2 = await issueCode()
            const wrongRedirect = await dispatchSelfHostedGateway(
                new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/x-www-form-urlencoded',
                    },
                    body: new URLSearchParams({
                        grant_type: 'authorization_code',
                        code: c2.code,
                        redirect_uri: 'https://claude.ai/other',
                        client_id: clientAId,
                        code_verifier: c2.pkce.verifier,
                    }).toString(),
                }),
            )
            expect(wrongRedirect.status).toBe(400)
            expect(await wrongRedirect.json()).toMatchObject({
                error: 'invalid_grant',
            })

            // Wrong client_id -> 400 invalid_grant
            const c3 = await issueCode()
            const wrongClient = await dispatchSelfHostedGateway(
                new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/x-www-form-urlencoded',
                    },
                    body: new URLSearchParams({
                        grant_type: 'authorization_code',
                        code: c3.code,
                        redirect_uri: redirectUri,
                        client_id: clientBId,
                        code_verifier: c3.pkce.verifier,
                    }).toString(),
                }),
            )
            expect(wrongClient.status).toBe(400)
            expect(await wrongClient.json()).toMatchObject({
                error: 'invalid_grant',
            })

            // Expired code -> 400 invalid_grant
            const c4 = await issueCode()
            storage.expireAuthorizationCode(c4.code)
            const expiredCode = await dispatchSelfHostedGateway(
                new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/x-www-form-urlencoded',
                    },
                    body: new URLSearchParams({
                        grant_type: 'authorization_code',
                        code: c4.code,
                        redirect_uri: redirectUri,
                        client_id: clientAId,
                        code_verifier: c4.pkce.verifier,
                    }).toString(),
                }),
            )
            expect(expiredCode.status).toBe(400)
            expect(await expiredCode.json()).toMatchObject({
                error: 'invalid_grant',
            })

            // Cross-origin resource -> 400 invalid_target
            const c5 = await issueCode()
            const crossOriginResource = await dispatchSelfHostedGateway(
                new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/x-www-form-urlencoded',
                    },
                    body: new URLSearchParams({
                        grant_type: 'authorization_code',
                        code: c5.code,
                        redirect_uri: redirectUri,
                        client_id: clientAId,
                        code_verifier: c5.pkce.verifier,
                        resource: 'https://evil.example/api/mcp',
                    }).toString(),
                }),
            )
            expect(crossOriginResource.status).toBe(400)
            expect(await crossOriginResource.json()).toMatchObject({
                error: 'invalid_target',
            })

            // Code replay -> first succeeds, second fails with 400 invalid_grant
            const c6 = await issueCode()
            const firstExchange = await dispatchSelfHostedGateway(
                new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/x-www-form-urlencoded',
                    },
                    body: new URLSearchParams({
                        grant_type: 'authorization_code',
                        code: c6.code,
                        redirect_uri: redirectUri,
                        client_id: clientAId,
                        code_verifier: c6.pkce.verifier,
                        resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
                    }).toString(),
                }),
            )
            expect(firstExchange.status).toBe(200)

            const replayExchange = await dispatchSelfHostedGateway(
                new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/x-www-form-urlencoded',
                    },
                    body: new URLSearchParams({
                        grant_type: 'authorization_code',
                        code: c6.code,
                        redirect_uri: redirectUri,
                        client_id: clientAId,
                        code_verifier: c6.pkce.verifier,
                        resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
                    }).toString(),
                }),
            )
            expect(replayExchange.status).toBe(400)
            expect(await replayExchange.json()).toMatchObject({
                error: 'invalid_grant',
            })
        })

        it('enforces RFC 7009 token revocation semantics and rejects expired tokens and disabled clients on /api/mcp', async () => {
            const { storage, dispatchSelfHostedGateway } = createTestHarness()

            const clientA = await registerClient(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                {
                    client_name: 'Client A',
                    redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
                },
            )
            const clientB = await registerClient(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                {
                    client_name: 'Client B',
                    redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
                },
            )
            const clientAId = String(clientA.payload.client_id)
            const clientBId = String(clientB.payload.client_id)
            const redirectUri = 'https://claude.ai/api/mcp/auth_callback'

            const mintTokenPair = async (clientId: string) => {
                const pkce = createPkcePair()
                const completeRes = await dispatchSelfHostedGateway(
                    new Request(
                        `${SELF_HOSTED_ORIGIN}/api/oauth/authorize/complete`,
                        {
                            method: 'POST',
                            headers: {
                                'content-type': 'application/json',
                                authorization: `Bearer ${VALID_SESSION_TOKEN}`,
                            },
                            body: JSON.stringify({
                                authorizationRequest: {
                                    client_id: clientId,
                                    redirect_uri: redirectUri,
                                    response_type: 'code',
                                    code_challenge: pkce.challenge,
                                    code_challenge_method: 'S256',
                                    resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
                                },
                            }),
                        },
                    ),
                )
                const code = new URL(
                    ((await completeRes.json()) as { redirectTo: string })
                        .redirectTo,
                ).searchParams.get('code')!
                const tokenRes = await dispatchSelfHostedGateway(
                    new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/token`, {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/x-www-form-urlencoded',
                        },
                        body: new URLSearchParams({
                            grant_type: 'authorization_code',
                            code,
                            redirect_uri: redirectUri,
                            client_id: clientId,
                            code_verifier: pkce.verifier,
                            resource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
                        }).toString(),
                    }),
                )
                return (await tokenRes.json()) as {
                    access_token: string
                    refresh_token: string
                }
            }

            const tokensA = await mintTokenPair(clientAId)
            const tokensB = await mintTokenPair(clientBId)

            // Cross-client revocation returns 200 without revoking Client A's token
            const crossClientRevoke = await dispatchSelfHostedGateway(
                new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/revoke`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({
                        token: tokensA.access_token,
                        client_id: clientBId,
                    }),
                }),
            )
            expect(crossClientRevoke.status).toBe(200)
            expect(
                (
                    await callMcpInitialize(
                        dispatchSelfHostedGateway,
                        SELF_HOSTED_ORIGIN,
                        tokensA.access_token,
                    )
                ).status,
            ).toBe(200)

            // Unknown token returns idempotent 200
            const unknownTokenRevoke = await dispatchSelfHostedGateway(
                new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/revoke`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/x-www-form-urlencoded',
                    },
                    body: new URLSearchParams({
                        token: 'nonexistent-token',
                        client_id: clientAId,
                    }).toString(),
                }),
            )
            expect(unknownTokenRevoke.status).toBe(200)

            // Unknown client_id returns 401 invalid_client
            const unknownClientRevoke = await dispatchSelfHostedGateway(
                new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/revoke`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/x-www-form-urlencoded',
                    },
                    body: new URLSearchParams({
                        token: tokensA.access_token,
                        client_id: 'unknown-client-id',
                    }).toString(),
                }),
            )
            expect(unknownClientRevoke.status).toBe(401)
            expect(await unknownClientRevoke.json()).toMatchObject({
                error: 'invalid_client',
            })

            // Malformed JSON returns 400 invalid_request
            const badRevokeJson = await dispatchSelfHostedGateway(
                new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/revoke`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: '{not-json',
                }),
            )
            expect(badRevokeJson.status).toBe(400)
            expect(await badRevokeJson.json()).toMatchObject({
                error: 'invalid_request',
            })

            // Revoke via Authorization: Basic without token_type_hint works for refresh tokens too
            const basicA = `Basic ${Buffer.from(`${clientAId}:`).toString('base64')}`
            const revokeARefresh = await dispatchSelfHostedGateway(
                new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/revoke`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/x-www-form-urlencoded',
                        authorization: basicA,
                    },
                    body: new URLSearchParams({
                        token: tokensA.refresh_token,
                    }).toString(),
                }),
            )
            expect(revokeARefresh.status).toBe(200)
            // Idempotent repeat revocation returns 200
            const repeatRevoke = await dispatchSelfHostedGateway(
                new Request(`${SELF_HOSTED_ORIGIN}/api/oauth/revoke`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/x-www-form-urlencoded',
                        authorization: basicA,
                    },
                    body: new URLSearchParams({
                        token: tokensA.refresh_token,
                    }).toString(),
                }),
            )
            expect(repeatRevoke.status).toBe(200)

            // Expired access token is rejected on /api/mcp with 401 invalid_token
            storage.expireAccessToken(tokensA.access_token)
            const expiredMcpRes = await callMcpInitialize(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                tokensA.access_token,
            )
            expect(expiredMcpRes.status).toBe(401)
            expect(expiredMcpRes.headers.get('www-authenticate')).toContain(
                'error="invalid_token"',
            )

            // Disabling Client B immediately rejects Client B's otherwise active access token on /api/mcp
            expect(
                (
                    await callMcpInitialize(
                        dispatchSelfHostedGateway,
                        SELF_HOSTED_ORIGIN,
                        tokensB.access_token,
                    )
                ).status,
            ).toBe(200)
            storage.disableClient(clientBId)
            const disabledClientMcpRes = await callMcpInitialize(
                dispatchSelfHostedGateway,
                SELF_HOSTED_ORIGIN,
                tokensB.access_token,
            )
            expect(disabledClientMcpRes.status).toBe(401)
            expect(
                disabledClientMcpRes.headers.get('www-authenticate'),
            ).toContain('error="invalid_token"')
        })
    })
})
