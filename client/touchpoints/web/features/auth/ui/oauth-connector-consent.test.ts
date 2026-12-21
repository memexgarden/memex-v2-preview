import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GlobalWithMemexWebRuntimeConfig } from '@app/common/features/self-hosting/runtime-config'
import { MEMEX_RUNTIME_CONFIG_GLOBAL } from '@app/common/features/self-hosting/runtime-config-global'
// @ts-expect-error Cloudflare Pages worker runtime is plain ESM JS without declaration files.
import { CloudflarePagesWorkerLogic } from '../../../edge/cloudflare-pages-runtime.js'
import {
    OAuthRelayService,
    type OAuthAuthorizationRequest,
} from '../services/oauth-relay'
import { OAuthConnectorConsentLogic } from './oauth-connector-consent-logic'
import {
    getOAuthAuthorizeRouteState,
    resolveConnectorProviderIcon,
    resolveOAuthAuthorizationClientUrl,
    resolveOAuthAuthorizationCompleteUrl,
    resolveOAuthAuthorizationDenyUrl,
} from './oauth-connector-consent'

const HOSTED_ORIGIN = 'https://memex.garden'
const SELF_HOSTED_ORIGIN = 'https://memex.example.com'
const VALID_CODE_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'

function setRuntimePublicOrigin(publicOrigin: string | undefined): void {
    const target = globalThis as GlobalWithMemexWebRuntimeConfig
    if (publicOrigin === undefined) {
        delete target[MEMEX_RUNTIME_CONFIG_GLOBAL]
        return
    }
    target[MEMEX_RUNTIME_CONFIG_GLOBAL] = {
        publicOrigin,
        publishableKey: 'test-publishable-key',
    }
}

function buildValidAuthorizeSearch(
    overrides: Record<string, string | undefined> = {},
): string {
    const params = new URLSearchParams({
        mode: 'oauth-authorize',
        oauthClientName: 'Claude',
        oauthClientId: 'mcp_client_123',
        oauthRedirectUri: 'https://claude.ai/api/mcp/auth_callback',
        oauthResponseType: 'code',
        oauthState: 'state-abc',
        oauthScope: 'api:read api:write',
        oauthCodeChallenge: VALID_CODE_CHALLENGE,
        oauthCodeChallengeMethod: 'S256',
        oauthResource: `${HOSTED_ORIGIN}/api/mcp`,
    })
    for (const [key, value] of Object.entries(overrides)) {
        if (value === undefined) {
            params.delete(key)
        } else {
            params.set(key, value)
        }
    }
    return `?${params.toString()}`
}

describe('OAuth connector consent and web edge routing (black-box)', () => {
    const originalRuntimeConfig = (
        globalThis as GlobalWithMemexWebRuntimeConfig
    )[MEMEX_RUNTIME_CONFIG_GLOBAL]

    beforeEach(() => {
        setRuntimePublicOrigin(HOSTED_ORIGIN)
    })

    afterEach(() => {
        const target = globalThis as GlobalWithMemexWebRuntimeConfig
        if (originalRuntimeConfig === undefined) {
            delete target[MEMEX_RUNTIME_CONFIG_GLOBAL]
        } else {
            target[MEMEX_RUNTIME_CONFIG_GLOBAL] = originalRuntimeConfig
        }
        vi.restoreAllMocks()
    })

    describe('CloudflarePagesWorkerLogic OAuth discovery routing', () => {
        it('forwards all RFC 8414 & RFC 9728 OAuth well-known paths to edgeRouterService instead of static assets or website', async () => {
            const edgeFetch = vi.fn(
                async (request: Request) =>
                    new Response(
                        JSON.stringify({
                            forwardedPath: new URL(request.url).pathname,
                        }),
                        {
                            status: 200,
                            headers: { 'content-type': 'application/json' },
                        },
                    ),
            )
            const assetsFetch = vi.fn(
                async () => new Response('static asset', { status: 200 }),
            )
            const websiteFetch = vi.fn(
                async () => new Response('marketing website', { status: 200 }),
            )

            const worker = new CloudflarePagesWorkerLogic(
                { fetch: assetsFetch },
                { fetch: edgeFetch },
                new Set(['/index.html']),
                { fetch: websiteFetch },
            )

            const wellKnownPaths = [
                '/.well-known/oauth-authorization-server',
                '/.well-known/oauth-authorization-server/api',
                '/.well-known/oauth-protected-resource',
                '/.well-known/oauth-protected-resource/api/mcp',
            ]

            for (const pathname of wellKnownPaths) {
                const response = await worker.handleRequest(
                    new Request(`${HOSTED_ORIGIN}${pathname}`, {
                        method: 'GET',
                    }),
                )
                expect(response.status).toBe(200)
                expect(await response.json()).toEqual({
                    forwardedPath: pathname,
                })
            }

            expect(edgeFetch).toHaveBeenCalledTimes(wellKnownPaths.length)
            expect(assetsFetch).not.toHaveBeenCalled()
            expect(websiteFetch).not.toHaveBeenCalled()
        })
    })

    describe('Route state parsing and authorization endpoint resolution', () => {
        it('returns inactive when mode is not oauth-authorize', () => {
            expect(getOAuthAuthorizeRouteState('')).toEqual({
                type: 'inactive',
            })
            expect(getOAuthAuthorizeRouteState('?mode=login')).toEqual({
                type: 'inactive',
            })
        })

        it('parses valid hosted and self-hosted authorization queries and rejects external resources or unsafe redirect URIs', () => {
            // Hosted valid
            const hostedState = getOAuthAuthorizeRouteState(
                buildValidAuthorizeSearch(),
            )
            expect(hostedState.type).toBe('active')
            if (hostedState.type === 'active') {
                expect(hostedState.config.authorizationRequest).toMatchObject({
                    client_id: 'mcp_client_123',
                    redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
                    response_type: 'code',
                    code_challenge_method: 'S256',
                    resource: `${HOSTED_ORIGIN}/api/mcp`,
                })
            }

            // Self-hosted valid (including root-origin resource)
            setRuntimePublicOrigin(SELF_HOSTED_ORIGIN)
            const selfHostedState = getOAuthAuthorizeRouteState(
                buildValidAuthorizeSearch({
                    oauthResource: SELF_HOSTED_ORIGIN,
                }),
            )
            expect(selfHostedState.type).toBe('active')

            // External resource pointing at memex.garden while on self-hosted instance is rejected
            const crossOriginState = getOAuthAuthorizeRouteState(
                buildValidAuthorizeSearch({
                    oauthResource: `${HOSTED_ORIGIN}/api/mcp`,
                }),
            )
            expect(crossOriginState).toEqual({
                type: 'invalid',
                error: 'This approval link points to a server outside this Memex instance.',
            })

            // Disallowed redirect URI schemes
            expect(
                getOAuthAuthorizeRouteState(
                    buildValidAuthorizeSearch({
                        oauthResource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
                        oauthRedirectUri: 'javascript:alert(1)',
                    }),
                ),
            ).toEqual({
                type: 'invalid',
                error: 'Unsupported connector redirect URI.',
            })

            expect(
                getOAuthAuthorizeRouteState(
                    buildValidAuthorizeSearch({
                        oauthResource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
                        oauthRedirectUri: 'http://evil.example/callback',
                    }),
                ),
            ).toEqual({
                type: 'invalid',
                error: 'Unsupported connector redirect URI.',
            })

            // Unsupported response_type and PKCE method
            expect(
                getOAuthAuthorizeRouteState(
                    buildValidAuthorizeSearch({
                        oauthResource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
                        oauthResponseType: 'token',
                    }),
                ),
            ).toEqual({
                type: 'invalid',
                error: 'Unsupported connector response type.',
            })

            expect(
                getOAuthAuthorizeRouteState(
                    buildValidAuthorizeSearch({
                        oauthResource: `${SELF_HOSTED_ORIGIN}/api/mcp`,
                        oauthCodeChallengeMethod: 'plain',
                    }),
                ),
            ).toEqual({
                type: 'invalid',
                error: 'Unsupported connector PKCE method.',
            })
        })

        it('resolves complete, client lookup, and deny endpoints cleanly across hosted, self-hosted, root-origin, omitted, and localhost resources', () => {
            // Hosted /api/mcp
            setRuntimePublicOrigin(HOSTED_ORIGIN)
            expect(
                resolveOAuthAuthorizationCompleteUrl(
                    `${HOSTED_ORIGIN}/api/mcp`,
                ),
            ).toBe(`${HOSTED_ORIGIN}/api/oauth/authorize/complete`)
            expect(
                resolveOAuthAuthorizationClientUrl(`${HOSTED_ORIGIN}/api/mcp`),
            ).toBe(`${HOSTED_ORIGIN}/api/oauth/authorize/client`)

            // Hosted root-origin resource (e.g. ChatGPT omitted resource) MUST route under /api/oauth/authorize/*
            expect(resolveOAuthAuthorizationCompleteUrl(HOSTED_ORIGIN)).toBe(
                `${HOSTED_ORIGIN}/api/oauth/authorize/complete`,
            )
            expect(
                resolveOAuthAuthorizationClientUrl(`${HOSTED_ORIGIN}/`),
            ).toBe(`${HOSTED_ORIGIN}/api/oauth/authorize/client`)

            // Omitted resource falls back to deployment functions URL
            expect(resolveOAuthAuthorizationCompleteUrl(undefined)).toBe(
                `${HOSTED_ORIGIN}/api/v1/functions/mcp-server/oauth/authorize/complete`,
            )
            expect(resolveOAuthAuthorizationClientUrl(undefined)).toBe(
                `${HOSTED_ORIGIN}/api/v1/functions/mcp-server/oauth/authorize/client`,
            )

            // Self-hosted root-origin and /api/mcp
            setRuntimePublicOrigin(SELF_HOSTED_ORIGIN)
            expect(
                resolveOAuthAuthorizationCompleteUrl(SELF_HOSTED_ORIGIN),
            ).toBe(`${SELF_HOSTED_ORIGIN}/api/oauth/authorize/complete`)
            expect(
                resolveOAuthAuthorizationClientUrl(
                    `${SELF_HOSTED_ORIGIN}/api/mcp`,
                ),
            ).toBe(`${SELF_HOSTED_ORIGIN}/api/oauth/authorize/client`)

            const denyUrl = new URL(
                resolveOAuthAuthorizationDenyUrl({
                    client_id: 'client-xyz',
                    redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
                    response_type: 'code',
                    state: 'deny-state-1',
                    code_challenge: VALID_CODE_CHALLENGE,
                    code_challenge_method: 'S256',
                    resource: SELF_HOSTED_ORIGIN,
                }),
            )
            expect(`${denyUrl.origin}${denyUrl.pathname}`).toBe(
                `${SELF_HOSTED_ORIGIN}/api/oauth/authorize/deny`,
            )
            expect(denyUrl.searchParams.get('client_id')).toBe('client-xyz')
            expect(denyUrl.searchParams.get('redirect_uri')).toBe(
                'https://claude.ai/api/mcp/auth_callback',
            )
            expect(denyUrl.searchParams.get('state')).toBe('deny-state-1')

            // Local Supabase development server
            setRuntimePublicOrigin('http://localhost:54321')
            expect(
                resolveOAuthAuthorizationCompleteUrl(
                    'http://localhost:54321/api/v1/functions/mcp-server',
                ),
            ).toBe('http://localhost:8787/oauth/authorize/complete')
            expect(
                resolveOAuthAuthorizationClientUrl(
                    'http://localhost:54321/api/v1/functions/mcp-server',
                ),
            ).toBe('http://localhost:8787/oauth/authorize/client')
        })
    })

    describe('OAuthConnectorConsentLogic + OAuthRelayService', () => {
        const baseAuthRequest: OAuthAuthorizationRequest = {
            client_id: 'mcp_client_verified',
            redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
            response_type: 'code',
            state: 'consent-state-99',
            scope: 'api:read api:write',
            code_challenge: VALID_CODE_CHALLENGE,
            code_challenge_method: 'S256',
            resource: `${HOSTED_ORIGIN}/api/mcp`,
        }

        it('verifies the real client_name from the server on initialize, approves with a fresh session token, and redirects to redirectTo', async () => {
            const requests: Array<{
                url: string
                method: string
                authHeader: string | null
                body: string | null
            }> = []

            const fakeFetch: typeof globalThis.fetch = async (input, init) => {
                const url =
                    typeof input === 'string'
                        ? input
                        : input instanceof URL
                          ? input.toString()
                          : input.url
                const headers = new Headers(init?.headers)
                requests.push({
                    url,
                    method: init?.method ?? 'GET',
                    authHeader: headers.get('authorization'),
                    body: typeof init?.body === 'string' ? init.body : null,
                })

                if (url.includes('/oauth/authorize/client')) {
                    return new Response(
                        JSON.stringify({
                            client_name: 'Verified Server Client Name',
                        }),
                        {
                            status: 200,
                            headers: { 'content-type': 'application/json' },
                        },
                    )
                }

                if (url.includes('/oauth/authorize/complete')) {
                    return new Response(
                        JSON.stringify({
                            redirectTo:
                                'https://claude.ai/api/mcp/auth_callback?code=auth-code-123&state=consent-state-99',
                        }),
                        {
                            status: 200,
                            headers: { 'content-type': 'application/json' },
                        },
                    )
                }

                return new Response('Not Found', { status: 404 })
            }

            const refreshIdToken = vi.fn(async () => ({
                accessToken: 'fresh-session-jwt',
            }))
            const assignLocation = vi.fn()
            const emitDetached = vi.fn()

            const logic = new OAuthConnectorConsentLogic({
                auth: { refreshIdToken } as never,
                errorHandling: { events: { emitDetached } } as never,
                initialInputs: {
                    oauthRelay: new OAuthRelayService(fakeFetch),
                    endpoint: resolveOAuthAuthorizationCompleteUrl(
                        baseAuthRequest.resource,
                    ),
                    clientLookupEndpoint: resolveOAuthAuthorizationClientUrl(
                        baseAuthRequest.resource,
                    ),
                    authorizationRequest: baseAuthRequest,
                    accessDeniedRedirectUrl:
                        resolveOAuthAuthorizationDenyUrl(baseAuthRequest),
                    assignLocation,
                },
            })

            await logic.initialize()

            // Server-verified name is stored (never trusting query-string spoof)
            expect(logic.state.verifyClientState).toBe('success')
            expect(logic.state.verifiedClientName).toBe(
                'Verified Server Client Name',
            )
            expect(requests).toHaveLength(1)
            const lookupUrl = new URL(requests[0].url)
            expect(`${lookupUrl.origin}${lookupUrl.pathname}`).toBe(
                `${HOSTED_ORIGIN}/api/oauth/authorize/client`,
            )
            expect(lookupUrl.searchParams.get('client_id')).toBe(
                baseAuthRequest.client_id,
            )
            expect(lookupUrl.searchParams.get('redirect_uri')).toBe(
                baseAuthRequest.redirect_uri,
            )

            // Approve sends POST /api/oauth/authorize/complete with fresh Bearer token
            await logic.authorize()

            expect(refreshIdToken).toHaveBeenCalledTimes(1)
            expect(requests).toHaveLength(2)
            expect(requests[1].method).toBe('POST')
            expect(requests[1].url).toBe(
                `${HOSTED_ORIGIN}/api/oauth/authorize/complete`,
            )
            expect(requests[1].authHeader).toBe('Bearer fresh-session-jwt')
            expect(JSON.parse(requests[1].body ?? '{}')).toEqual({
                authorizationRequest: baseAuthRequest,
            })
            expect(assignLocation).toHaveBeenCalledWith(
                'https://claude.ai/api/mcp/auth_callback?code=auth-code-123&state=consent-state-99',
            )
            expect(emitDetached).not.toHaveBeenCalled()

            logic.cleanup()
        })

        it('blocks authorize when client verification fails and routes cancel through the server-validated deny URL', async () => {
            const fakeFetch = vi.fn(
                async () =>
                    new Response(JSON.stringify({ error: 'invalid_client' }), {
                        status: 404,
                        headers: { 'content-type': 'application/json' },
                    }),
            )
            const refreshIdToken = vi.fn(async () => ({
                accessToken: 'should-not-be-called',
            }))
            const assignLocation = vi.fn()
            const denyUrl = resolveOAuthAuthorizationDenyUrl(baseAuthRequest)

            const logic = new OAuthConnectorConsentLogic({
                auth: { refreshIdToken } as never,
                initialInputs: {
                    oauthRelay: new OAuthRelayService(fakeFetch),
                    endpoint: resolveOAuthAuthorizationCompleteUrl(
                        baseAuthRequest.resource,
                    ),
                    clientLookupEndpoint: resolveOAuthAuthorizationClientUrl(
                        baseAuthRequest.resource,
                    ),
                    authorizationRequest: baseAuthRequest,
                    accessDeniedRedirectUrl: denyUrl,
                    assignLocation,
                },
            })

            await logic.initialize()

            expect(logic.state.verifyClientState).toBe('error')
            expect(logic.state.verifiedClientName).toBeNull()
            expect(logic.state.verifyClientError).toBe(
                'This connector request is invalid or no longer registered.',
            )

            // Attempting to approve while client verification failed is blocked
            await logic.authorize()
            expect(refreshIdToken).not.toHaveBeenCalled()
            expect(fakeFetch).toHaveBeenCalledTimes(1)
            expect(assignLocation).not.toHaveBeenCalled()

            // Cancel navigates through the server-validated /oauth/authorize/deny endpoint
            logic.cancel()
            expect(assignLocation).toHaveBeenCalledWith(denyUrl)
            expect(new URL(denyUrl).pathname).toBe('/api/oauth/authorize/deny')

            logic.cleanup()
        })

        it('captures authorization failures via errorHandling.events.emitDetached and surfaces the server error', async () => {
            const fakeFetch: typeof globalThis.fetch = async (input) => {
                const url =
                    typeof input === 'string'
                        ? input
                        : input instanceof URL
                          ? input.toString()
                          : input.url
                if (url.includes('/oauth/authorize/client')) {
                    return new Response(
                        JSON.stringify({ client_name: 'Claude' }),
                        {
                            status: 200,
                            headers: { 'content-type': 'application/json' },
                        },
                    )
                }
                return new Response(
                    JSON.stringify({
                        error: 'invalid_scope',
                        error_description: 'Unsupported scope requested.',
                    }),
                    {
                        status: 400,
                        headers: { 'content-type': 'application/json' },
                    },
                )
            }

            const assignLocation = vi.fn()
            const emitDetached = vi.fn()

            const logic = new OAuthConnectorConsentLogic({
                auth: {
                    refreshIdToken: async () => ({
                        accessToken: 'session-jwt',
                    }),
                } as never,
                errorHandling: { events: { emitDetached } } as never,
                initialInputs: {
                    oauthRelay: new OAuthRelayService(fakeFetch),
                    endpoint: resolveOAuthAuthorizationCompleteUrl(
                        baseAuthRequest.resource,
                    ),
                    clientLookupEndpoint: resolveOAuthAuthorizationClientUrl(
                        baseAuthRequest.resource,
                    ),
                    authorizationRequest: baseAuthRequest,
                    accessDeniedRedirectUrl:
                        resolveOAuthAuthorizationDenyUrl(baseAuthRequest),
                    assignLocation,
                },
            })

            await logic.initialize()
            await logic.authorize()

            expect(logic.state.authorizeState).toBe('error')
            expect(logic.state.authorizeError).toBe(
                'Unsupported scope requested.',
            )
            expect(assignLocation).not.toHaveBeenCalled()
            expect(emitDetached).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'captureError',
                    options: {
                        context: 'oauth connector consent',
                        errorClass: 'red',
                    },
                }),
            )

            logic.cleanup()
        })
    })

    describe('Provider icon resolution', () => {
        it('matches known providers by client name or redirect URI and falls back to the MCP logo', () => {
            expect(
                resolveConnectorProviderIcon(
                    'Claude',
                    'https://claude.ai/api/mcp/auth_callback',
                ),
            ).toEqual({ icon: 'claude', originalImage: true })

            expect(
                resolveConnectorProviderIcon(
                    'ChatGPT',
                    'https://chatgpt.com/connector_platform_oauth_redirect',
                ),
            ).toEqual({ icon: 'appChatgpt', originalImage: false })

            expect(
                resolveConnectorProviderIcon(
                    'Grok',
                    'https://grok.com/connectors/callback',
                ),
            ).toEqual({ icon: 'grok', originalImage: false })

            expect(
                resolveConnectorProviderIcon(
                    'Custom Connector',
                    'https://claude.ai/api/mcp/auth_callback',
                ),
            ).toEqual({ icon: 'claude', originalImage: true })

            expect(
                resolveConnectorProviderIcon(
                    'Unknown Local Client',
                    'http://127.0.0.1:4321/callback',
                ),
            ).toEqual({ icon: 'mcp', originalImage: false })
        })
    })
})
