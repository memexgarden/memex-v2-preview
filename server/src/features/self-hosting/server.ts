import { Effect } from 'effect'
import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import {
    MEMEX_CLIENT_HEADERS,
    evaluateMemexCompatibility,
} from '@app/common/features/self-hosting/contracts'
import { existsSync } from 'node:fs'
import { access } from 'node:fs/promises'
import {
    createServer,
    type IncomingMessage,
    type ServerResponse,
} from 'node:http'
import path from 'node:path'
import {
    compatibilityMessage,
    createCompatibilityEnvelope,
    missingClientMetadataResponse,
    readClientDescriptor,
} from './client-compatibility'
import {
    MEMEX_DISCOVERY_PATH,
    loadSelfHostedServerConfig,
    type SelfHostedServerConfig,
} from './config'
import { corsHeaders, readHeader, writeJson } from './http'
import { createPublicGatewayRuntime } from './public-gateway-runtime'
import { setSafeOutboundTransport } from '../../services/safe-outbound-request-service'
import { nodePinnedOutboundTransport } from '../../services/safe-outbound-node-transport'

const VIEWER_PROXY_PATH = '/api/proxy'
const PAIRING_PATHS = new Set([
    '/api/auth/extension-pairing/code',
    '/api/auth/extension-pairing/exchange',
])
const AUTO_UPDATE_CHECK_INTERVAL_MS = 15 * 60 * 1000
const AUTO_UPDATE_INITIAL_DELAY_MS = 60 * 1000
const BACKUP_CHECK_INTERVAL_MS = 60 * 1000

function createLazyLoader<T>(load: () => Promise<T>): () => Promise<T> {
    let promise: Promise<T> | null = null
    return () => {
        if (!promise) {
            promise = load().catch((error) => {
                promise = null
                throw error
            })
        }
        return promise
    }
}

function parseOriginFormTarget(
    target: string,
    publicOrigin: string,
): URL | null {
    if (!/^\/(?![/\\])/.test(target)) {
        return null
    }

    try {
        const url = new URL(target, publicOrigin)
        return url.origin === new URL(publicOrigin).origin ? url : null
    } catch {
        return null
    }
}

export function createSelfHostedServer(config: SelfHostedServerConfig) {
    const logger = new ConsoleLoggerService({ minLevel: 'info' })
    const publicGatewayRuntime = createPublicGatewayRuntime(config)

    const getFunctionRuntime = createLazyLoader(async () => {
        const { createSelfHostedFunctionRuntime } =
            await import('./function-runtime')
        return createSelfHostedFunctionRuntime({ config, logger })
    })
    const getPairingRuntime = createLazyLoader(async () => {
        const { createExtensionPairingRuntime } =
            await import('./pairing-runtime')
        return createExtensionPairingRuntime(config)
    })
    const getStaticWebRuntime = createLazyLoader(async () => {
        const { createSelfHostedStaticWebRuntime } =
            await import('./static-web')
        return createSelfHostedStaticWebRuntime(config)
    })
    const getReleaseRuntime = createLazyLoader(async () => {
        const [{ createReleaseRuntime }, { UpdatePreferencesStorage }] =
            await Promise.all([
                import('./release-runtime'),
                import('./storage/update-preferences-storage'),
            ])
        const updatePreferencesStorage = new UpdatePreferencesStorage(
            path.join(config.stateRoot, 'update-preferences.json'),
        )
        return createReleaseRuntime({
            config,
            updatePreferencesStorage,
            logger,
        })
    })
    const getDiagnosticsRuntime = createLazyLoader(async () => {
        const [{ createDiagnosticsRuntime }, releaseRuntime] =
            await Promise.all([
                import('./diagnostics-runtime'),
                getReleaseRuntime(),
            ])
        return createDiagnosticsRuntime({
            config,
            releaseRuntime,
        })
    })
    const getPerformanceRuntime = createLazyLoader(async () => {
        const [{ createPerformanceRuntime }, { PerformanceSettingsStorage }] =
            await Promise.all([
                import('./performance-runtime'),
                import('./storage/performance-settings-storage'),
            ])
        const performanceSettingsStorage = new PerformanceSettingsStorage(
            path.join(config.stateRoot, 'performance-settings.json'),
            config.operationsDirectory,
        )
        return createPerformanceRuntime({
            config,
            storage: performanceSettingsStorage,
        })
    })
    const getBackupRuntime = createLazyLoader(() =>
        Effect.runPromise(
            Effect.all(
                [
                    Effect.tryPromise({
                        try: () => import('./backup-runtime'),
                        catch: (error) => error,
                    }),
                    Effect.tryPromise({
                        try: () => getInstanceSettingsDependencies(),
                        catch: (error) => error,
                    }),
                ],
                { concurrency: 'unbounded' },
            ).pipe(
                Effect.map(([{ createBackupRuntime }, { storage }]) =>
                    createBackupRuntime(config, storage),
                ),
            ),
        ),
    )
    const getInstanceSettingsDependencies = createLazyLoader(async () => {
        const [
            { InstanceSetupStorage },
            { createRoutedDatabaseClient },
            { createInstanceRestartService },
            { createInstanceAuthAdminService },
            { createProviderVerification },
        ] = await Promise.all([
            import('./storage/instance-setup-storage'),
            import('./database-client'),
            import('./instance-restart-service'),
            import('./instance-auth-service'),
            import('./provider-verification'),
        ])
        const authAdmin = createInstanceAuthAdminService(
            config,
            process.env.MEMEX_AUTH_KEY?.trim() ?? '',
        )
        return {
            storage: new InstanceSetupStorage(
                config.stateRoot,
                process.env.MEMEX_RUNTIME_MODE === 'self-hosted'
                    ? process.env.MEMEX_ENV_FILE
                    : undefined,
                createRoutedDatabaseClient(),
                config.operationsDirectory,
            ),
            restartService: createInstanceRestartService({
                stateRoot: config.stateRoot,
            }),
            authAdmin,
            providerVerification: createProviderVerification(authAdmin),
        }
    })
    const getAdminRuntime = createLazyLoader(async () => {
        const [
            { createAdminRuntime },
            releaseRuntime,
            diagnosticsRuntime,
            performanceRuntime,
            backupRuntime,
            settingsDependencies,
        ] = await Promise.all([
            import('./admin-runtime'),
            getReleaseRuntime(),
            getDiagnosticsRuntime(),
            getPerformanceRuntime(),
            getBackupRuntime(),
            getInstanceSettingsDependencies(),
        ])
        return createAdminRuntime({
            config,
            releaseRuntime,
            diagnosticsRuntime,
            performanceRuntime,
            backupRuntime,
            settingsDependencies,
        })
    })
    const getSetupRuntime = createLazyLoader(async () => {
        const [{ createSetupRuntime }, settingsDependencies] =
            await Promise.all([
                import('./setup-runtime'),
                getInstanceSettingsDependencies(),
            ])
        return createSetupRuntime({ config, ...settingsDependencies })
    })
    const getViewerProxyRuntime = createLazyLoader(async () => {
        const { createViewerProxyRuntime } =
            await import('./viewer-proxy-runtime')
        return createViewerProxyRuntime(config)
    })

    const handleRequest = async (
        request: IncomingMessage,
        response: ServerResponse,
    ): Promise<void> => {
        const parsedUrl = parseOriginFormTarget(
            request.url ?? '/',
            config.discovery.publicOrigin,
        )
        if (!parsedUrl) {
            writeJson(response, 400, {
                error: 'invalid_request_target',
                message: 'The request target is not supported.',
            })
            return
        }
        let url = parsedUrl

        if (
            url.pathname === VIEWER_PROXY_PATH &&
            (await (
                await getViewerProxyRuntime()
            ).handle({ request, response, url }))
        ) {
            return
        }

        if (
            await publicGatewayRuntime.handleProxyRequest({
                request,
                response,
                url,
            })
        ) {
            return
        }

        url = publicGatewayRuntime.normalizeLocalRequest(request, url) ?? url

        if (url.pathname.startsWith('/api/v1/functions/')) {
            if (request.method !== 'OPTIONS') {
                const clientType = readHeader(
                    request,
                    MEMEX_CLIENT_HEADERS.type,
                )
                const client = readClientDescriptor(request)
                if (clientType && !client) {
                    writeJson(
                        response,
                        426,
                        missingClientMetadataResponse(config),
                    )
                    return
                }
                if (client) {
                    const result = evaluateMemexCompatibility({
                        discovery: config.discovery,
                        client,
                    })
                    if (result.blocked) {
                        writeJson(
                            response,
                            426,
                            createCompatibilityEnvelope({ result, config }),
                        )
                        return
                    }
                }
            }

            if (
                await publicGatewayRuntime.proxyFunctionRequest({
                    request,
                    response,
                    url,
                })
            ) {
                return
            }

            const functionRuntime = await getFunctionRuntime()
            await functionRuntime.dispatch({ request, response, url })
            return
        }

        if (request.method === 'OPTIONS') {
            response.writeHead(204, corsHeaders())
            response.end()
            return
        }

        if (request.method === 'GET' && url.pathname === MEMEX_DISCOVERY_PATH) {
            writeJson(response, 200, config.discovery)
            return
        }

        if (request.method === 'GET' && url.pathname === '/healthz') {
            writeJson(response, 200, {
                ok: true,
                service: 'memex-self-hosted-server',
            })
            return
        }

        if (request.method === 'GET' && url.pathname === '/readyz') {
            const diagnosticsRuntime = await getDiagnosticsRuntime()
            const readiness = await diagnosticsRuntime.publicReadiness()
            writeJson(response, readiness.ready ? 200 : 503, readiness)
            return
        }

        if (request.method === 'GET' && url.pathname === '/version') {
            writeJson(response, 200, {
                serverVersion: config.discovery.serverVersion,
                protocolVersion: config.discovery.protocolVersion,
                schemaVersion: config.schemaVersion,
                minExtensionVersion: config.discovery.minExtensionVersion,
                maxExtensionVersion: config.discovery.maxExtensionVersion,
                recommendedExtensionVersion:
                    config.discovery.recommendedExtensionVersion,
                releaseChannel: config.releaseChannel,
                compatibilityRecordId: config.compatibilityRecordId,
            })
            return
        }

        if (request.method === 'GET' && url.pathname === '/api/compatibility') {
            const client = readClientDescriptor(request)
            if (!client) {
                writeJson(response, 400, missingClientMetadataResponse(config))
                return
            }

            const result = evaluateMemexCompatibility({
                discovery: config.discovery,
                client,
            })
            writeJson(response, result.blocked ? 426 : 200, {
                ...result,
                message: compatibilityMessage(result),
                compatibilityRecordId: config.compatibilityRecordId,
                ...(config.updateHelpUrl
                    ? { helpUrl: config.updateHelpUrl }
                    : {}),
            })
            return
        }

        if (
            PAIRING_PATHS.has(url.pathname) &&
            (await (
                await getPairingRuntime()
            ).handle({ request, response, url }))
        ) {
            return
        }

        if (
            url.pathname.startsWith('/api/admin/') &&
            (await (await getAdminRuntime()).handle({ request, response, url }))
        ) {
            return
        }

        if (
            url.pathname.startsWith('/api/setup/') &&
            (await (await getSetupRuntime()).handle({ request, response, url }))
        ) {
            return
        }

        if (
            (request.method === 'GET' || request.method === 'HEAD') &&
            (await (
                await getStaticWebRuntime()
            ).serve({ request, response, url }))
        ) {
            return
        }

        writeJson(response, 404, {
            error: 'not_found',
            message: 'Route not found',
        })
    }

    const server = createServer((request, response) => {
        void handleRequest(request, response).catch((error: unknown) => {
            logger.error('Unhandled self-hosted server request error', {
                error,
            })
            if (!response.headersSent) {
                writeJson(response, 500, {
                    error: 'internal_server_error',
                    message: 'The server could not process this request.',
                })
            } else {
                response.destroy(error as Error)
            }
        })
    })
    server.on('upgrade', (request, socket, head) => {
        // Node drops its own socket error handler for upgrades, so a client
        // reset with no listener here would end the process.
        socket.on('error', () => socket.destroy())
        try {
            if (!publicGatewayRuntime.handleUpgrade(request, socket, head)) {
                socket.destroy()
            }
        } catch (error) {
            logger.error('Self-hosted upgrade request failed', { error })
            socket.destroy()
        }
    })
    const updatePreferencesPath = path.join(
        config.stateRoot,
        'update-preferences.json',
    )
    const runScheduledAutomaticUpdateCheck = async (): Promise<void> => {
        try {
            await access(updatePreferencesPath)
        } catch (error) {
            if (
                error &&
                typeof error === 'object' &&
                'code' in error &&
                error.code === 'ENOENT'
            ) {
                return
            }
            throw error
        }
        const releaseRuntime = await getReleaseRuntime()
        await releaseRuntime.runAutomaticUpdateCheck()
    }
    const triggerAutomaticUpdateCheck = () => {
        void runScheduledAutomaticUpdateCheck().catch((error) => {
            logger.error('Automatic Memex update check failed', { error })
        })
    }
    const initialUpdateTimer = setTimeout(
        triggerAutomaticUpdateCheck,
        AUTO_UPDATE_INITIAL_DELAY_MS,
    )
    const intervalUpdateTimer = setInterval(
        triggerAutomaticUpdateCheck,
        AUTO_UPDATE_CHECK_INTERVAL_MS,
    )
    // The backup code loads only on an instance that has backups set up.
    const backupSettingsPath = path.join(
        config.stateRoot,
        'backup-settings.json',
    )
    const backupTimer = setInterval(() => {
        if (!existsSync(backupSettingsPath)) return
        void getBackupRuntime()
            .then((runtime) => runtime.runDue())
            .catch((error) => {
                logger.error('Backup check failed', { error })
            })
    }, BACKUP_CHECK_INTERVAL_MS)
    initialUpdateTimer.unref()
    intervalUpdateTimer.unref()
    backupTimer.unref()
    server.once('close', () => {
        clearTimeout(initialUpdateTimer)
        clearInterval(intervalUpdateTimer)
        clearInterval(backupTimer)
    })
    return server
}

export function startSelfHostedServer(
    config: SelfHostedServerConfig = loadSelfHostedServerConfig(),
    // A listening socket fd that core's supervisor holds across restarts.
    options: { listenFd?: number } = {},
) {
    setSafeOutboundTransport(nodePinnedOutboundTransport)
    const server = createSelfHostedServer(config)
    if (options.listenFd !== undefined) {
        server.listen({ fd: options.listenFd }, () => {
            process.stdout.write(
                `Memex self-hosted server listening on fd ${options.listenFd} (port ${config.port})\n`,
            )
        })
        return server
    }
    server.listen(config.port, config.host, () => {
        process.stdout.write(
            `Memex self-hosted server listening on http://${config.host}:${config.port}\n`,
        )
    })
    return server
}
