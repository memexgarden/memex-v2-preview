import type { IncomingMessage, ServerResponse } from 'node:http'
import { Effect } from 'effect'
import { createAdminRequestGuard } from './admin-request-guard'
import { ProviderCredentialCryptoService } from '@app/common/features/provider-credentials/services/provider-credential-crypto-service'
import { MemexServicesCredentialLogic } from '../memex-services/logic/memex-services-credential-logic'
import { MemexServicesStorage } from '../memex-services/storage/memex-services-storage'
import type { BackupRuntime } from './backup-runtime'
import type { SelfHostedServerConfig } from './config'
import { createRoutedDatabaseClient } from './database-client'
import type { DiagnosticsRuntime } from './diagnostics-runtime'
import { createFeatureSettingsRuntime } from './feature-settings-runtime'
import { RequestBodyError, readJsonBody, writeJson } from './http'
import { InstanceRestartError } from './instance-setup-runtime'
import { createMemexServicesRuntime } from './memex-services-runtime'
import type { PerformanceRuntime } from './performance-runtime'
import type { ReleaseRuntime } from './release-runtime'
import { createSearchBackfillRuntime } from './search-backfill-runtime'
import { createStorageSettingsRuntime } from './storage-settings-runtime'
import { captureBackendSentryException } from '../../runtime/core/process-error-handler'

export function createAdminRuntime(params: {
    config: SelfHostedServerConfig
    releaseRuntime: ReleaseRuntime
    diagnosticsRuntime: DiagnosticsRuntime
    performanceRuntime: PerformanceRuntime
    backupRuntime: BackupRuntime
    settingsDependencies: Omit<
        Parameters<typeof createFeatureSettingsRuntime>[0],
        'memexServicesCredentials'
    >
}) {
    const { assertOrigin, authenticate } = createAdminRequestGuard(
        params.config,
    )
    const memexServicesCredentials = new MemexServicesCredentialLogic({
        storage: new MemexServicesStorage(createRoutedDatabaseClient()),
        services: {
            crypto: new ProviderCredentialCryptoService({
                encryptionKey: params.config.openRouterKeyEncryptionKey,
                encryptionKeyName: 'OPENROUTER_KEY_ENCRYPTION_KEY',
            }),
        },
    })
    const featureSettings = createFeatureSettingsRuntime({
        ...params.settingsDependencies,
        memexServicesCredentials,
    })
    const memexServices = createMemexServicesRuntime({
        discovery: params.config.discovery,
        memexServicesOrigin: params.config.memexServicesOrigin,
        credentials: memexServicesCredentials,
    })
    const storageSettings = createStorageSettingsRuntime()
    const searchBackfill = createSearchBackfillRuntime({
        backgroundWorkersUrl: params.config.upstreams.backgroundWorkers,
        backgroundWorkerServiceToken:
            params.config.backgroundWorkerServiceToken,
        readSettings: () => featureSettings.read(),
        storage: params.settingsDependencies.storage,
    })

    return {
        async handle(input: {
            request: IncomingMessage
            response: ServerResponse
            url: URL
        }): Promise<boolean> {
            if (!input.url.pathname.startsWith('/api/admin/')) {
                return false
            }

            try {
                assertOrigin(input.request)
                const admin = await authenticate(input.request)

                if (
                    input.request.method === 'GET' &&
                    input.url.pathname === '/api/admin/status'
                ) {
                    writeJson(input.response, 200, {
                        admin,
                        ...(await params.diagnosticsRuntime.snapshot()),
                    })
                    return true
                }

                if (
                    input.request.method === 'GET' &&
                    input.url.pathname === '/api/admin/updates'
                ) {
                    writeJson(
                        input.response,
                        200,
                        await params.releaseRuntime.currentForAdmin(admin.id),
                    )
                    return true
                }
                if (
                    input.request.method === 'POST' &&
                    input.url.pathname === '/api/admin/updates/check'
                ) {
                    writeJson(
                        input.response,
                        200,
                        await params.releaseRuntime.checkForAdmin(admin.id),
                    )
                    return true
                }
                if (
                    input.request.method === 'PUT' &&
                    input.url.pathname === '/api/admin/updates/preferences'
                ) {
                    writeJson(
                        input.response,
                        200,
                        await params.releaseRuntime.saveAdminChoice(
                            admin.id,
                            await readJsonBody(input.request, 16 * 1024),
                        ),
                    )
                    return true
                }
                if (
                    input.request.method === 'POST' &&
                    input.url.pathname === '/api/admin/updates/request'
                ) {
                    writeJson(
                        input.response,
                        202,
                        await params.releaseRuntime.requestUpdate(),
                    )
                    return true
                }

                if (
                    input.request.method === 'GET' &&
                    input.url.pathname === '/api/admin/diagnostics'
                ) {
                    writeJson(
                        input.response,
                        200,
                        await params.diagnosticsRuntime.snapshot(),
                    )
                    return true
                }

                if (input.url.pathname === '/api/admin/backups') {
                    if (input.request.method === 'GET') {
                        const [settings, backups] = await Effect.runPromise(
                            Effect.all(
                                [
                                    params.backupRuntime.read(),
                                    params.backupRuntime.list(),
                                ],
                                { concurrency: 'unbounded' },
                            ),
                        )
                        writeJson(input.response, 200, { settings, backups })
                        return true
                    }
                    if (input.request.method === 'PUT') {
                        writeJson(
                            input.response,
                            200,
                            await Effect.runPromise(
                                params.backupRuntime.save(
                                    await readJsonBody(
                                        input.request,
                                        16 * 1024,
                                    ),
                                ),
                            ),
                        )
                        return true
                    }
                    if (input.request.method === 'POST') {
                        writeJson(
                            input.response,
                            202,
                            await Effect.runPromise(
                                params.backupRuntime.request(),
                            ),
                        )
                        return true
                    }
                }

                if (
                    input.request.method === 'GET' &&
                    input.url.pathname === '/api/admin/backups/recovery-key'
                ) {
                    writeJson(
                        input.response,
                        200,
                        await Effect.runPromise(
                            params.backupRuntime.recoveryKey(),
                        ),
                    )
                    return true
                }

                if (input.url.pathname === '/api/admin/storage') {
                    if (input.request.method === 'GET') {
                        writeJson(
                            input.response,
                            200,
                            await storageSettings.read(),
                        )
                        return true
                    }
                    if (input.request.method === 'PUT') {
                        writeJson(
                            input.response,
                            200,
                            await storageSettings.save(
                                await readJsonBody(input.request, 16 * 1024),
                            ),
                        )
                        return true
                    }
                }

                if (input.url.pathname === '/api/admin/features') {
                    if (input.request.method === 'GET') {
                        writeJson(
                            input.response,
                            200,
                            await Effect.runPromise(featureSettings.read()),
                        )
                        return true
                    }
                    if (input.request.method === 'PUT') {
                        writeJson(
                            input.response,
                            200,
                            await Effect.runPromise(
                                featureSettings.save(
                                    await readJsonBody(
                                        input.request,
                                        16 * 1024,
                                    ),
                                ),
                            ),
                        )
                        return true
                    }
                }

                if (input.url.pathname === '/api/admin/memex-services') {
                    if (input.request.method === 'GET') {
                        writeJson(
                            input.response,
                            200,
                            await Effect.runPromise(memexServices.read()),
                        )
                        return true
                    }
                    if (input.request.method === 'POST') {
                        writeJson(
                            input.response,
                            200,
                            memexServices.requestConnection(),
                        )
                        return true
                    }
                    if (input.request.method === 'PUT') {
                        writeJson(
                            input.response,
                            200,
                            await Effect.runPromise(
                                memexServices.confirmConnection(),
                            ),
                        )
                        return true
                    }
                    if (input.request.method === 'DELETE') {
                        writeJson(
                            input.response,
                            200,
                            await Effect.runPromise(memexServices.disconnect()),
                        )
                        return true
                    }
                }

                if (
                    input.request.method === 'PUT' &&
                    input.url.pathname === '/api/admin/memex-services/api-key'
                ) {
                    writeJson(
                        input.response,
                        200,
                        await Effect.runPromise(
                            memexServices.saveApiKey(
                                await readJsonBody(input.request, 16 * 1024),
                            ),
                        ),
                    )
                    return true
                }

                if (input.url.pathname === '/api/admin/search-backfill') {
                    if (input.request.method === 'GET') {
                        writeJson(
                            input.response,
                            200,
                            await Effect.runPromise(searchBackfill.read()),
                        )
                        return true
                    }
                    if (input.request.method === 'POST') {
                        writeJson(
                            input.response,
                            202,
                            await Effect.runPromise(searchBackfill.queue()),
                        )
                        return true
                    }
                }

                if (
                    input.request.method === 'POST' &&
                    input.url.pathname === '/api/admin/restart'
                ) {
                    writeJson(
                        input.response,
                        202,
                        await Effect.runPromise(featureSettings.restart()),
                    )
                    return true
                }

                if (input.url.pathname === '/api/admin/performance') {
                    if (input.request.method === 'GET') {
                        writeJson(
                            input.response,
                            200,
                            await params.performanceRuntime.getStatus(),
                        )
                        return true
                    }
                    if (input.request.method === 'PUT') {
                        writeJson(
                            input.response,
                            202,
                            await params.performanceRuntime.apply(
                                admin.email,
                                await readJsonBody(input.request, 64 * 1024),
                            ),
                        )
                        return true
                    }
                }

                writeJson(input.response, 405, {
                    error: 'method_not_allowed',
                    message: 'Admin route does not support this method',
                })
                return true
            } catch (error) {
                if (error instanceof RequestBodyError) {
                    writeJson(input.response, error.statusCode, {
                        error: 'admin_request_failed',
                        message: error.message,
                    })
                    return true
                }
                if (error && typeof error === 'object' && 'issues' in error) {
                    writeJson(input.response, 400, {
                        error: 'invalid_admin_request',
                        message: 'Admin request fields are invalid',
                    })
                    return true
                }
                if (error instanceof InstanceRestartError) {
                    void captureBackendSentryException(error, {
                        context: 'self-hosting:admin-restart',
                    })
                    writeJson(input.response, 500, {
                        error: 'admin_restart_failed',
                        message: `Memex could not restart its services. Run "${error.command}" on the server.`,
                    })
                    return true
                }
                if (
                    input.url.pathname === '/api/admin/features' ||
                    input.url.pathname.startsWith('/api/admin/memex-services')
                ) {
                    void captureBackendSentryException(error, {
                        context: 'self-hosting:admin-features',
                    })
                    writeJson(input.response, 500, {
                        error: 'admin_features_failed',
                        message:
                            'Memex could not access the instance configuration.',
                    })
                    return true
                }
                if (input.url.pathname === '/api/admin/storage') {
                    void captureBackendSentryException(error, {
                        context: 'self-hosting:admin-storage',
                    })
                    writeJson(input.response, 500, {
                        error: 'admin_storage_failed',
                        message:
                            'Memex could not access the storage configuration.',
                    })
                    return true
                }
                if (input.url.pathname === '/api/admin/search-backfill') {
                    void captureBackendSentryException(error, {
                        context: 'self-hosting:admin-search-backfill',
                    })
                    writeJson(input.response, 500, {
                        error: 'admin_search_backfill_failed',
                        message: 'Memex could not access its search index.',
                    })
                    return true
                }
                writeJson(input.response, 409, {
                    error: 'admin_operation_failed',
                    message:
                        error instanceof Error
                            ? error.message
                            : 'Admin operation failed',
                })
                return true
            }
        },
    }
}
