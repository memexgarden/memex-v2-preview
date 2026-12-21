import type { IncomingMessage, ServerResponse } from 'node:http'
import { Effect } from 'effect'
import { createAdminRequestGuard } from './admin-request-guard'
import type { SelfHostedServerConfig } from './config'
import { RequestBodyError, readJsonBody, writeJson } from './http'
import {
    InstanceAuthRequestError,
    type InstanceAuthAdminService,
} from './instance-auth-service'
import type { InstanceRestartService } from './instance-restart-service'
import {
    InstanceRestartError,
    createInstanceSetupRuntime,
} from './instance-setup-runtime'
import type { ProviderVerification } from './provider-verification'
import type { InstanceSetupStorage } from './storage/instance-setup-storage'
import { captureBackendSentryException } from '../../runtime/core/process-error-handler'

const SETUP_PREFIX = '/api/setup/'

const SETUP_FAILURES: Record<string, { context: string; message: string }> = {
    '/api/setup/admin': {
        context: 'self-hosting:setup-admin',
        message:
            'Memex could not create the admin account. Try again in a moment.',
    },
    '/api/setup/provider-verification': {
        context: 'self-hosting:setup-provider-verification',
        message:
            'Memex could not check the sign-up provider. Try again in a moment.',
    },
    '/api/setup/features': {
        context: 'self-hosting:setup-features',
        message:
            'Memex could not save the instance settings. Try again in a moment.',
    },
}

// /api/setup/*: the first-run steps of /get-started on a self-hosted instance.
export function createSetupRuntime(params: {
    config: SelfHostedServerConfig
    storage: InstanceSetupStorage
    restartService: InstanceRestartService
    authAdmin: InstanceAuthAdminService
    providerVerification: ProviderVerification
}) {
    const guard = createAdminRequestGuard(params.config)
    const setup = createInstanceSetupRuntime(params)

    const route = async (
        request: IncomingMessage,
        response: ServerResponse,
        url: URL,
    ): Promise<boolean> => {
        const method = request.method
        const pathname = url.pathname

        if (method === 'GET' && pathname === '/api/setup/state') {
            writeJson(response, 200, await setup.state())
            return true
        }
        if (method === 'POST' && pathname === '/api/setup/admin') {
            writeJson(
                response,
                201,
                await setup.claimAdmin(await readJsonBody(request, 16 * 1024)),
            )
            return true
        }
        if (pathname === '/api/setup/provider-verification') {
            if (method === 'POST') {
                await guard.authenticate(request)
                writeJson(
                    response,
                    200,
                    await Effect.runPromise(
                        params.providerVerification.start(
                            await readJsonBody(request, 16 * 1024),
                        ),
                    ),
                )
                return true
            }
            if (method === 'GET') {
                await guard.authenticate(request)
                writeJson(
                    response,
                    200,
                    await Effect.runPromise(
                        params.providerVerification.status(
                            url.searchParams.get('id'),
                        ),
                    ),
                )
                return true
            }
        }
        if (method === 'POST' && pathname === '/api/setup/features') {
            const admin = await guard.authenticate(request)
            writeJson(
                response,
                202,
                await setup.applyFeatures(
                    admin.email,
                    await readJsonBody(request, 64 * 1024),
                ),
            )
            return true
        }
        return false
    }

    return {
        async handle(input: {
            request: IncomingMessage
            response: ServerResponse
            url: URL
        }): Promise<boolean> {
            if (!input.url.pathname.startsWith(SETUP_PREFIX)) return false
            try {
                guard.assertOrigin(input.request)
                if (await route(input.request, input.response, input.url)) {
                    return true
                }
                writeJson(input.response, 404, {
                    error: 'not_found',
                    message: 'Setup route not found',
                })
                return true
            } catch (error) {
                if (error instanceof RequestBodyError) {
                    writeJson(input.response, error.statusCode, {
                        error: 'setup_request_failed',
                        message: error.message,
                    })
                    return true
                }
                if (
                    error instanceof InstanceAuthRequestError &&
                    error.status >= 400 &&
                    error.status < 500 &&
                    error.authMessage
                ) {
                    writeJson(input.response, error.status, {
                        error: 'setup_request_failed',
                        message: error.authMessage,
                    })
                    return true
                }
                if (error instanceof InstanceRestartError) {
                    void captureBackendSentryException(error, {
                        context: 'self-hosting:setup-restart',
                    })
                    writeJson(input.response, 500, {
                        error: 'setup_restart_failed',
                        message: `Memex saved the settings but could not restart its services. Run "${error.command}" on the server, then continue.`,
                    })
                    return true
                }
                const failure = SETUP_FAILURES[input.url.pathname] ?? {
                    context: 'self-hosting:setup',
                    message:
                        'Memex could not finish this setup step. Try again in a moment.',
                }
                void captureBackendSentryException(error, {
                    context: failure.context,
                })
                writeJson(input.response, 502, {
                    error: 'setup_failed',
                    message: failure.message,
                })
                return true
            }
        },
    }
}
