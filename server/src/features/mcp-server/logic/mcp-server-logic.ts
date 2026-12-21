import { Effect } from 'effect'
import { assertUserCanWrite } from '@app/common/features/demo-mode/read-only-error'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import {
    getMemexAction,
    getMemexActionByBinding,
    MEMEX_MCP_SERVER_INFO,
    MEMEX_MCP_SERVER_INSTRUCTIONS,
} from '@app/common/features/agent-actions'
import {
    AI_RUNTIME_SOURCE_PROTOCOL_HEADER,
    AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
} from '@app/common/features/ai-runtime/sources'
import { USAGE_LIST_PRICE_MICROS } from '@app/common/features/entitlements/constants'
import {
    BILLING_PLAN_CATALOG,
    isCreditPackPlanId,
} from '@app/common/features/entitlements/plan-catalog'
import type { FunctionHandlerDeps } from '../../../functions/types'
import {
    buildApiAuthContext,
    buildMcpAuthContext,
    ensureAuthenticatedMcpUser,
    handleAuthorizationClientLookup,
    handleAuthorizationComplete,
    handleAuthorizationRequest,
    handleAuthorizationServerMetadata,
    handleDynamicClientRegistration,
    handleProtectedResourceMetadata,
    handleTokenExchange,
    handleTokenRevocation,
    isAuthorizationServerMetadataRequest,
    isAuthorizeCompleteRequest,
    isAuthorizeDenyRequest,
    isAuthorizeClientRequest,
    isAuthorizeRequest,
    isMcpResourceRequest,
    isProtectedResourceMetadataRequest,
    isRegistrationRequest,
    isRevokeRequest,
    isTokenRequest,
    resolveProtectedResourceMetadataContext,
} from '../oauth'
import { runBoundaryEffect } from '../../core/handlers/handler-effect'
import { registerMemexApp } from '../register-memex-app'
import { registerMcpToolsFromCatalog } from '../register-tools-from-catalog'
import { captureBackendSentryException } from '../../../runtime/core/process-error-handler'

const MCP_INSUFFICIENT_CREDITS_ERROR =
    'Insufficient Usage balance for API request. Please top up.'

const SMALLEST_CREDIT_PACK = BILLING_PLAN_CATALOG.filter((plan) =>
    isCreditPackPlanId(plan.id),
).reduce((smallest, plan) => (plan.amount < smallest.amount ? plan : smallest))

/** The payment link of the smallest credit pack, sent with the 402. It calls no Stripe API. */
function createInsufficientCreditsPaymentLinkEffect(
    deps: FunctionHandlerDeps,
    userId: string,
): Effect.Effect<string | null, unknown> {
    return Effect.gen(function* () {
        const result = yield* Effect.tryPromise({
            try: () =>
                deps.checkoutWorkflow.checkout({
                    userId,
                    payload: { planId: SMALLEST_CREDIT_PACK.id },
                    isSignedInSession: false,
                }),
            catch: (error) => error,
        })
        if (result.status !== 'payment_link') {
            return yield* Effect.fail(
                new Error(`Unexpected checkout status ${result.status}`),
            )
        }
        return result.checkoutUrl
    }).pipe(
        Effect.catch((error) =>
            Effect.tryPromise({
                try: () =>
                    captureBackendSentryException(error, {
                        context: 'mcp-server:insufficient-credits-payment-link',
                        extras: { userId },
                    }),
                catch: (captureError) => captureError,
            }).pipe(Effect.as(null)),
        ),
    )
}

export function resolveSourceProtocolVersion(
    request: Request,
    authType: string,
):
    | typeof AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION
    | undefined
    | Response {
    const headerValue = request.headers.get(AI_RUNTIME_SOURCE_PROTOCOL_HEADER)
    if (headerValue == null) {
        return undefined
    }
    if (
        headerValue.trim() !==
        String(AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION)
    ) {
        return new Response(
            JSON.stringify({
                error: 'Unsupported Memex source protocol version',
            }),
            {
                status: 400,
                headers: { 'Content-Type': 'application/json' },
            },
        )
    }
    if (authType !== 'runtime') {
        return new Response(
            JSON.stringify({
                error: 'Memex source protocol requires runtime authentication',
            }),
            {
                status: 403,
                headers: { 'Content-Type': 'application/json' },
            },
        )
    }
    return AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION
}

function getRequiredMcpScopeForTool(
    toolName?: string,
    actionId?: string,
): string | null {
    if (toolName === 'open_memex' || toolName === 'search_memex_mentions') {
        return 'api:read'
    }

    if (
        (toolName === 'read_action' || toolName === 'write_action') &&
        actionId
    ) {
        try {
            const action = getMemexAction(actionId as never)
            return action.bindings.mcp
                ? (action.requiredScopes[0] ?? null)
                : null
        } catch {
            return null
        }
    }

    if (toolName === 'read_action' || toolName === 'write_action') {
        return null
    }

    const registeredAction = getMemexActionByBinding({
        surface: 'mcp',
        name: toolName ?? '',
    })
    return registeredAction?.requiredScopes[0] ?? null
}

function extractMcpToolCallInfo(parsedBody: unknown): {
    isToolCall: boolean
    toolName?: string
    actionId?: string
} {
    const requests = Array.isArray(parsedBody) ? parsedBody : [parsedBody]

    for (const request of requests) {
        if (!request || typeof request !== 'object') {
            continue
        }

        const record = request as {
            method?: unknown
            params?: {
                name?: unknown
                arguments?: { actionId?: unknown }
            }
        }

        if (record.method === 'tools/call') {
            return {
                isToolCall: true,
                toolName:
                    typeof record.params?.name === 'string'
                        ? record.params.name
                        : undefined,
                actionId:
                    typeof record.params?.arguments?.actionId === 'string'
                        ? record.params.arguments.actionId
                        : undefined,
            }
        }
    }

    return { isToolCall: false }
}

export function chargeMcpApiRequestEffect(params: {
    deps: FunctionHandlerDeps
    userId: string
    parsedBody: unknown
    authType?: 'session' | 'oauth' | 'apiKey' | 'runtime'
    grantedScopes?: string[] | null
}): Effect.Effect<Response | null, unknown> {
    return Effect.gen(function* () {
        const toolCallInfo = extractMcpToolCallInfo(params.parsedBody)
        if (!toolCallInfo.isToolCall) {
            return null
        }

        const requiredScope = getRequiredMcpScopeForTool(
            toolCallInfo.toolName,
            toolCallInfo.actionId,
        )

        // Buying credits must work when the balance is empty.
        if (
            requiredScope == null ||
            (toolCallInfo.toolName === 'write_action' &&
                toolCallInfo.actionId === 'billing.checkout')
        ) {
            return null
        }

        if (
            params.authType === 'oauth' &&
            !params.grantedScopes?.includes(requiredScope)
        ) {
            return null
        }

        return yield* Effect.tryPromise({
            try: () =>
                params.deps.mcpRuntimeWorkflow.chargeUsageBalance({
                    userId: params.userId,
                    usageMicros: USAGE_LIST_PRICE_MICROS.API_PER_REQUEST,
                    action: 'mcp_api_request',
                    details: {
                        source: 'mcp-server',
                        toolName: toolCallInfo.toolName,
                    },
                }),
            catch: (error) => error,
        }).pipe(
            Effect.as<Response | null>(null),
            Effect.catch(() =>
                createInsufficientCreditsPaymentLinkEffect(
                    params.deps,
                    params.userId,
                ).pipe(
                    Effect.map(
                        (checkoutUrl) =>
                            new Response(
                                JSON.stringify({
                                    error: MCP_INSUFFICIENT_CREDITS_ERROR,
                                    ...(checkoutUrl
                                        ? {
                                              planId: SMALLEST_CREDIT_PACK.id,
                                              checkoutUrl,
                                          }
                                        : {}),
                                }),
                                {
                                    status: 402,
                                    headers: {
                                        'Content-Type': 'application/json',
                                    },
                                },
                            ),
                    ),
                ),
            ),
        )
    })
}

export function chargeMcpApiRequest(params: {
    deps: FunctionHandlerDeps
    userId: string
    parsedBody: unknown
    authType?: 'session' | 'oauth' | 'apiKey' | 'runtime'
    grantedScopes?: string[] | null
}): Promise<Response | null> {
    return runBoundaryEffect(chargeMcpApiRequestEffect(params))
}

async function executeMcpServer(
    payload: unknown,
    deps: FunctionHandlerDeps,
): Promise<Response> {
    const { request } = deps

    if (!request) {
        throw new Error('Missing request object')
    }

    if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204 })
    }

    if (isProtectedResourceMetadataRequest(request)) {
        const metadataContext =
            resolveProtectedResourceMetadataContext(request) ??
            buildApiAuthContext(request)
        return handleProtectedResourceMetadata(metadataContext)
    }

    if (isAuthorizationServerMetadataRequest(request)) {
        return handleAuthorizationServerMetadata(buildApiAuthContext(request))
    }

    if (isRegistrationRequest(request)) {
        if (request.method !== 'POST') {
            return new Response('Method Not Allowed', { status: 405 })
        }

        return handleDynamicClientRegistration(request, deps)
    }

    if (isAuthorizeRequest(request)) {
        if (request.method !== 'GET') {
            return new Response('Method Not Allowed', { status: 405 })
        }

        return handleAuthorizationRequest(request, deps)
    }

    if (isAuthorizeDenyRequest(request)) {
        if (request.method !== 'GET') {
            return new Response('Method Not Allowed', { status: 405 })
        }

        return handleAuthorizationRequest(request, deps, 'denied')
    }

    if (isAuthorizeClientRequest(request)) {
        if (request.method !== 'GET') {
            return new Response('Method Not Allowed', { status: 405 })
        }

        return handleAuthorizationClientLookup(request, deps)
    }

    if (isAuthorizeCompleteRequest(request)) {
        if (request.method !== 'POST') {
            return new Response('Method Not Allowed', { status: 405 })
        }

        return handleAuthorizationComplete(request, deps)
    }

    if (isTokenRequest(request)) {
        if (request.method !== 'POST') {
            return new Response('Method Not Allowed', { status: 405 })
        }

        return handleTokenExchange(request, deps)
    }

    if (isRevokeRequest(request)) {
        if (request.method !== 'POST') {
            return new Response('Method Not Allowed', { status: 405 })
        }

        return handleTokenRevocation(request, deps)
    }

    if (!isMcpResourceRequest(request)) {
        return new Response('Not Found', { status: 404 })
    }

    const authContext = buildMcpAuthContext(request)
    const authentication = await ensureAuthenticatedMcpUser(
        request,
        deps,
        authContext,
    )
    if (authentication instanceof Response) {
        return authentication
    }
    // MCP authenticates here instead of using the function dispatcher's session.
    assertUserCanWrite(authentication.userId)
    const sourceProtocolVersion = resolveSourceProtocolVersion(
        request,
        authentication.authType,
    )
    if (sourceProtocolVersion instanceof Response) {
        return sourceProtocolVersion
    }

    const userDeps: FunctionHandlerDeps = {
        ...deps,
        userId: authentication.userId,
        invokeRegisteredFunction: deps.invokeRegisteredFunction
            ? (name, input, options) =>
                  deps.invokeRegisteredFunction!(name, input, {
                      ...options,
                      userId: options?.userId ?? authentication.userId,
                  })
            : undefined,
    }

    const server = new McpServer(MEMEX_MCP_SERVER_INFO, {
        instructions: MEMEX_MCP_SERVER_INSTRUCTIONS,
    })

    const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
    })

    registerMcpToolsFromCatalog(server, {
        userDeps,
        enforceScopes:
            authentication.authType === 'oauth' ||
            authentication.authType === 'runtime',
        grantedScopes: authentication.grantedScopes ?? undefined,
        authType: authentication.authType,
        oauthClientId: authentication.clientId,
        runtimeExecutionId: authentication.runtimeExecutionId,
        sourceProtocolVersion,
    })
    registerMemexApp(server, {
        userDeps,
        enforceScopes:
            authentication.authType === 'oauth' ||
            authentication.authType === 'runtime',
        grantedScopes: authentication.grantedScopes ?? undefined,
        authType: authentication.authType,
    })

    try {
        let parsedBody: unknown = payload

        if (request.method === 'POST') {
            parsedBody = await request
                .json()
                .catch(() => (typeof payload === 'object' ? payload : {}))
        }

        const creditError = await chargeMcpApiRequest({
            deps: userDeps,
            userId: authentication.userId,
            parsedBody,
            authType: authentication.authType,
            grantedScopes: authentication.grantedScopes,
        })
        if (creditError) {
            return creditError
        }

        await server.connect(transport)
        return await transport.handleRequest(request, {
            parsedBody,
        })
    } catch (error) {
        userDeps.services.logger.error('MCP request failed', { error })
        return new Response(
            JSON.stringify({ error: 'Internal Server Error' }),
            {
                status: 500,
                headers: { 'Content-Type': 'application/json' },
            },
        )
    }
}

/** Keeps HTTP handler composition thin while owning the MCP request workflow. */
export class McpServerLogic {
    constructor(private readonly deps: FunctionHandlerDeps) {}

    execute = (payload: unknown): Promise<Response> =>
        executeMcpServer(payload, this.deps)
}
