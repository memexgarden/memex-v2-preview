import { jsonResponse, withHeaders } from './function-response'
import { assertUserCanWrite } from '@app/common/features/demo-mode/read-only-error'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { createHash, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
    BACKGROUND_WORKER_USER_ID_HEADER,
    backgroundWorkerFunctionNames,
    backgroundWorkerServiceAuth,
} from '~/functions/background-worker-service-auth'
import {
    invokeDirectFunction,
    invokeDirectStreamFunction,
} from '~/functions/direct-invoke'
import { loadRegisteredFunctionOptions } from '~/functions/generated-options'
import {
    isRegisteredStreamFunctionName,
    isRegisteredUnaryFunctionName,
    type RegisteredFunctionName,
} from '~/functions/registry'
import type {
    BackgroundFunctionTaskTracker,
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '~/functions/types'
import { setupDatabaseDeps } from '~/functions/utils/setup-deps'
import { selfHostedOAuthRequestHandlers as oauth } from '~/runtime/self-hosted/oauth'
import {
    RequestBodyTooLargeError,
    toWebRequest,
    writeWebResponse,
} from '../../functions/utils/node-http'
import type { SelfHostedServerConfig } from './config'

const FUNCTION_PATH_PREFIX = '/api/v1/functions/'
const DEFAULT_ALLOWED_HEADERS = [
    'Authorization',
    'Content-Type',
    'Idempotency-Key',
    'Stripe-Signature',
    'x-memex-key',
    'x-api-key',
    'x-user-id',
    'x-agent-service-token',
    'x-background-worker-token',
    'x-background-worker-user-id',
    'x-memex-client-type',
    'x-memex-client-version',
    'x-memex-protocol-min',
    'x-memex-protocol-max',
    'x-memex-instance-id',
].join(', ')

function setupRuntimeDependencies() {
    return setupDatabaseDeps()
}

type RuntimeDependencies = ReturnType<typeof setupRuntimeDependencies>

function constantTimeEquals(expected: string, actual: string): boolean {
    const expectedHash = createHash('sha256').update(expected).digest()
    const actualHash = createHash('sha256').update(actual).digest()
    return (
        timingSafeEqual(expectedHash, actualHash) &&
        expected.length === actual.length
    )
}

function getServiceAuthUserId(
    request: Request,
    serviceAuth: FunctionHandlerOptions['serviceAuth'],
): string | null {
    const headerName =
        serviceAuth?.userIdHeader?.trim() ||
        (serviceAuth?.envVar === backgroundWorkerServiceAuth.envVar
            ? BACKGROUND_WORKER_USER_ID_HEADER
            : null)
    return (headerName ? request.headers.get(headerName)?.trim() : null) || null
}

function hasConfiguredServiceAuth(
    request: Request,
    serviceAuth: FunctionHandlerOptions['serviceAuth'],
): boolean {
    const expectedToken = serviceAuth?.envVar
        ? process.env[serviceAuth.envVar]?.trim()
        : undefined
    const headerName = serviceAuth?.headerName?.trim()
    const candidateToken = headerName
        ? request.headers.get(headerName)?.trim()
        : undefined

    return Boolean(
        expectedToken &&
        candidateToken &&
        constantTimeEquals(expectedToken, candidateToken),
    )
}

function createBackgroundTaskTracker(
    logger: LoggerServiceInterface,
): BackgroundFunctionTaskTracker {
    const activeTasks = new Set<Promise<unknown>>()

    return {
        track: ({ functionName, promise, contextLabel }) => {
            activeTasks.add(promise)
            void promise
                .catch((error: unknown) => {
                    logger.error('Background function task failed', {
                        functionName,
                        contextLabel,
                        error,
                    })
                })
                .finally(() => activeTasks.delete(promise))
        },
    }
}

function getFunctionName(pathname: string): RegisteredFunctionName | null {
    if (!pathname.startsWith(FUNCTION_PATH_PREFIX)) return null
    const rawName = pathname.slice(FUNCTION_PATH_PREFIX.length).split('/', 1)[0]
    if (!rawName) return null

    let name: string
    try {
        name = decodeURIComponent(rawName)
    } catch {
        return null
    }

    return isRegisteredUnaryFunctionName(name) ||
        isRegisteredStreamFunctionName(name)
        ? name
        : null
}

function resolveCorsHeaders(params: {
    request: Request
    options: FunctionHandlerOptions
    config: SelfHostedServerConfig
}): { allowed: boolean; headers: Record<string, string> } {
    const origin = params.request.headers.get('origin')
    if (!origin) return { allowed: true, headers: {} }

    const functionOrigins = params.options.cors?.allowedOrigins ?? []
    const allowed =
        functionOrigins.includes('*') ||
        functionOrigins.includes(origin) ||
        params.config.allowedCorsOrigins.includes(origin) ||
        params.config.allowedExtensionOrigins.includes(origin)
    if (!allowed) return { allowed: false, headers: {} }

    const headers: Record<string, string> = {
        'Access-Control-Allow-Origin': origin,
        Vary: 'Origin',
    }
    if (params.options.cors?.allowCredentials ?? true) {
        headers['Access-Control-Allow-Credentials'] = 'true'
    }
    return { allowed: true, headers }
}

function readValidHttpErrorStatus(value: unknown): number | undefined {
    return typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= 400 &&
        value <= 599
        ? value
        : undefined
}

function getErrorMessage(error: unknown): {
    message: string
    errorCode?: string
    httpStatus?: number
} {
    if (error instanceof Error) {
        const typedError = error as Error & {
            errorCode?: unknown
            httpStatus?: unknown
        }
        const httpStatus = readValidHttpErrorStatus(typedError.httpStatus)
        return {
            message: error.message,
            ...(typeof typedError.errorCode === 'string'
                ? { errorCode: typedError.errorCode }
                : {}),
            ...(httpStatus !== undefined ? { httpStatus } : {}),
        }
    }
    if (error && typeof error === 'object') {
        const value = error as Record<string, unknown>
        const httpStatus = readValidHttpErrorStatus(value.httpStatus)
        return {
            message:
                typeof value.message === 'string'
                    ? value.message
                    : JSON.stringify(value),
            ...(typeof value.errorCode === 'string'
                ? { errorCode: value.errorCode }
                : {}),
            ...(httpStatus !== undefined ? { httpStatus } : {}),
        }
    }
    return { message: String(error) }
}

export function createSelfHostedFunctionRuntime({
    config,
    logger,
}: {
    config: SelfHostedServerConfig
    logger: LoggerServiceInterface
}) {
    let dependenciesPromise: Promise<RuntimeDependencies> | null = null
    const backgroundTaskTracker = createBackgroundTaskTracker(logger)

    const getDependencies = async (): Promise<RuntimeDependencies> => {
        if (!dependenciesPromise) {
            dependenciesPromise = Promise.resolve().then(() =>
                setupRuntimeDependencies(),
            )
        }
        try {
            return await dependenciesPromise
        } catch (error) {
            dependenciesPromise = null
            throw error
        }
    }

    const buildHandlerDependencies = (
        dependencies: RuntimeDependencies,
        request: Request,
        userId: string | null,
        isServiceRequest = false,
        authClaims: Record<string, unknown> | null = null,
    ): FunctionHandlerDeps => {
        const handlerDependencies: FunctionHandlerDeps = {
            ...dependencies,
            getApiUrl: () => config.discovery.publicOrigin,
            getPublishableKey: () => config.discovery.publishableKey,
            request,
            userId,
            authClaims,
            isServiceRequest,
            backgroundTaskTracker,
            invokeRegisteredFunction: async (name, input, invokeOptions) => {
                const nestedUserId = invokeOptions?.userId ?? userId
                const nestedDependencies = buildHandlerDependencies(
                    dependencies,
                    request,
                    nestedUserId,
                    backgroundWorkerFunctionNames.has(name),
                    nestedUserId === userId ? authClaims : null,
                )
                if (isRegisteredUnaryFunctionName(name)) {
                    return invokeDirectFunction(
                        name,
                        input as never,
                        nestedDependencies,
                    )
                }
                if (isRegisteredStreamFunctionName(name)) {
                    return invokeDirectStreamFunction(
                        name,
                        input as never,
                        nestedDependencies,
                    )
                }
                throw new Error(`Function "${name}" is not registered`)
            },
        }
        return handlerDependencies
    }

    return {
        async dispatch(params: {
            request: IncomingMessage
            response: ServerResponse
            url: URL
        }): Promise<void> {
            const functionName = getFunctionName(params.url.pathname)
            if (!functionName) {
                await writeWebResponse({
                    requestMethod: params.request.method ?? 'GET',
                    source: jsonResponse(
                        {
                            error: 'function_not_found',
                            message: 'Function route not found',
                        },
                        404,
                    ),
                    target: params.response,
                })
                return
            }

            let request: Request | null = null
            let corsHeaders: Record<string, string> = {}
            try {
                const options =
                    await loadRegisteredFunctionOptions(functionName)
                request = await toWebRequest({
                    request: params.request,
                    url: params.url,
                    maxBodyBytes: config.maxRequestBodyBytes,
                })

                const cors = resolveCorsHeaders({ request, options, config })
                corsHeaders = cors.headers
                if (request.method === 'OPTIONS') {
                    const requestedHeaders = request.headers
                        .get('access-control-request-headers')
                        ?.trim()
                    await writeWebResponse({
                        requestMethod: request.method,
                        source: cors.allowed
                            ? new Response(null, {
                                  status: 204,
                                  headers: {
                                      ...cors.headers,
                                      'Access-Control-Allow-Methods':
                                          'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS',
                                      'Access-Control-Allow-Headers':
                                          requestedHeaders ||
                                          DEFAULT_ALLOWED_HEADERS,
                                      'Access-Control-Max-Age': '3600',
                                  },
                              })
                            : jsonResponse(
                                  { error: 'Origin not allowed' },
                                  403,
                              ),
                        target: params.response,
                    })
                    return
                }
                if (!cors.allowed) {
                    await writeWebResponse({
                        requestMethod: request.method,
                        source: jsonResponse(
                            { error: 'Origin not allowed' },
                            403,
                        ),
                        target: params.response,
                    })
                    return
                }

                if (
                    options.serviceAuth &&
                    !options.requiresAuth &&
                    !options.anonymousAccessAllowed &&
                    !hasConfiguredServiceAuth(request, options.serviceAuth)
                ) {
                    await writeWebResponse({
                        requestMethod: request.method,
                        source: withHeaders(
                            jsonResponse({ error: 'Unauthorized' }, 401),
                            corsHeaders,
                        ),
                        target: params.response,
                    })
                    return
                }

                const dependencies = await getDependencies()
                let userId: string | null = null
                let authClaims: Record<string, unknown> | null = null
                const hasServiceAuth = hasConfiguredServiceAuth(
                    request,
                    options.serviceAuth,
                )
                const serviceAuthUserId = hasServiceAuth
                    ? getServiceAuthUserId(request, options.serviceAuth)
                    : null
                const requiresAuth = options.requiresAuth ?? false
                const oauthExposure =
                    options.oauthExposure ?? (requiresAuth ? 'auto' : false)

                if (hasServiceAuth) {
                    if (
                        options.serviceAuth?.userIdHeader &&
                        !serviceAuthUserId
                    ) {
                        await writeWebResponse({
                            requestMethod: request.method,
                            source: withHeaders(
                                jsonResponse(
                                    {
                                        error: 'Missing internal service user id',
                                    },
                                    401,
                                ),
                                corsHeaders,
                            ),
                            target: params.response,
                        })
                        return
                    }
                    userId = serviceAuthUserId
                } else if (!options.skipAuthResolution) {
                    const baseDependencies = buildHandlerDependencies(
                        dependencies,
                        request,
                        null,
                    )
                    const oauthContext =
                        requiresAuth &&
                        !options.requireServerVerifiedAuth &&
                        oauthExposure === 'auto'
                            ? oauth.buildApiAuthContext(request)
                            : null
                    const authResult =
                        await oauth.resolveAuthenticatedRequestUser({
                            request,
                            deps: baseDependencies,
                            allowApiKey: options.allowApiKey,
                            requireServerVerifiedAuth:
                                options.requireServerVerifiedAuth ?? false,
                            oauth: oauthContext
                                ? {
                                      exposure: 'auto',
                                      context: oauthContext,
                                      requiredScope:
                                          oauth.deriveRequiredScopeFromMethod(
                                              request.method,
                                          ),
                                  }
                                : undefined,
                        })

                    if (!authResult.ok) {
                        if (oauthContext) {
                            await writeWebResponse({
                                requestMethod: request.method,
                                source: withHeaders(
                                    oauth.buildOAuthUnauthorizedResponse(
                                        oauthContext,
                                        authResult,
                                    ),
                                    corsHeaders,
                                ),
                                target: params.response,
                            })
                            return
                        }
                        if (
                            requiresAuth ||
                            (authResult.invalidToken &&
                                !options.passThroughInvalidAuth)
                        ) {
                            await writeWebResponse({
                                requestMethod: request.method,
                                source: withHeaders(
                                    jsonResponse(
                                        {
                                            error: authResult.invalidToken
                                                ? 'Unauthorized'
                                                : 'Authentication required',
                                        },
                                        401,
                                    ),
                                    corsHeaders,
                                ),
                                target: params.response,
                            })
                            return
                        }
                    } else {
                        userId = authResult.userId
                        authClaims = authResult.authClaims ?? null
                    }
                }

                if (options.demoAccess !== 'read') assertUserCanWrite(userId)

                const input = options.skipBodyParsing
                    ? undefined
                    : request.method === 'POST'
                      ? await request.json().catch(() => ({}))
                      : Object.fromEntries(
                            new URL(request.url).searchParams.entries(),
                        )
                const handlerDependencies = buildHandlerDependencies(
                    dependencies,
                    request,
                    userId,
                    hasServiceAuth,
                    authClaims,
                )
                const result = isRegisteredStreamFunctionName(functionName)
                    ? await invokeDirectStreamFunction(
                          functionName,
                          input as never,
                          handlerDependencies,
                      )
                    : await invokeDirectFunction(
                          functionName,
                          input as never,
                          handlerDependencies,
                      )
                const response =
                    result instanceof Response
                        ? result
                        : jsonResponse(result, 200)
                await writeWebResponse({
                    requestMethod: request.method,
                    source: withHeaders(response, corsHeaders),
                    target: params.response,
                })
            } catch (error: unknown) {
                const bodyTooLarge = error instanceof RequestBodyTooLargeError
                const normalized = getErrorMessage(error)
                const status = bodyTooLarge
                    ? 413
                    : (normalized.httpStatus ?? 500)
                if (status >= 500) {
                    logger.error('Self-hosted function failed', {
                        functionName,
                        error,
                    })
                }
                if (params.response.headersSent) {
                    params.response.destroy(error as Error)
                    return
                }
                await writeWebResponse({
                    requestMethod:
                        request?.method ?? params.request.method ?? 'GET',
                    source: withHeaders(
                        jsonResponse(
                            bodyTooLarge
                                ? {
                                      error: 'request_body_too_large',
                                      message: normalized.message,
                                  }
                                : {
                                      error:
                                          status >= 500
                                              ? 'Internal server error'
                                              : normalized.message,
                                      message: normalized.message,
                                      ...(normalized.errorCode
                                          ? {
                                                errorCode: normalized.errorCode,
                                            }
                                          : {}),
                                  },
                            status,
                        ),
                        corsHeaders,
                    ),
                    target: params.response,
                })
            }
        },
    }
}
