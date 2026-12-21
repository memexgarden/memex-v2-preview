import { backendLogger } from '../core/backend-logger'
import { getEnv } from '../../utils/env'
import http from 'node:http'
import sharp from 'sharp'
import { randomUUID } from 'node:crypto'
import {
    backgroundRunnerFactories,
    getAvailableBackgroundRunnerNames,
} from './registry'
import {
    createIdleSleepController,
    listenServerWithSocketActivation,
    parseIdleSleepMinutes,
} from '@app/common/utils/runtime-idle-sleep'
import type {
    BackendSentryCaptureOptions,
    BackendSentryServiceInterface,
} from '../../features/error-handling/services/sentry'

import {
    getWorkerPayload,
    isWorkerPayload,
    type BackgroundWorkerActivityReporter,
    type BackgroundWorkerRunner,
} from './types'
import {
    ImageRenderError,
    ImageRenderLogic,
} from '../../features/images/logic/image-render-logic'
import { ImageRenderSourceService } from '../../features/images/services/image-render-source-service'
import { StorageQuotaLogic } from '../../features/storage-quota/logic/storage-quota-logic'
import { StorageQuotaStorage } from '../../features/storage-quota/storage/storage-quota-storage'
import { storageQuotaRequest } from '../../features/storage-quota/types'

const configuredImageRenderConcurrencyRaw =
    process.env.MEMEX_PERF_JOBS_IMAGE_RENDER_CONCURRENCY?.trim()
if (configuredImageRenderConcurrencyRaw) {
    const parsed = Number(configuredImageRenderConcurrencyRaw)
    if (!Number.isInteger(parsed) || parsed < 0) {
        throw new Error(
            `Invalid MEMEX_PERF_JOBS_IMAGE_RENDER_CONCURRENCY "${configuredImageRenderConcurrencyRaw}": expected a non-negative integer`,
        )
    }
    if (parsed > 0) {
        sharp.concurrency(parsed)
        if (parsed <= 1) {
            sharp.cache(false)
        }
    }
}

let processSentryService: BackendSentryServiceInterface | undefined

const PORT = Number.parseInt(process.env.PORT ?? '8082', 10)
const MAX_REQUEST_BODY_BYTES = 1_000_000
const PROCESS_ERROR_HANDLERS_INSTALLED = Symbol.for(
    'memex.backgroundWorkers.processErrorHandlersInstalled',
)

export function normalizeBackgroundWorkerProcessError(
    error: unknown,
): Error & { code?: unknown; details?: unknown; hint?: unknown } {
    if (
        error instanceof Error &&
        error.message.trim().length > 0 &&
        error.message !== '{}'
    ) {
        return error
    }

    const message = getBackgroundWorkerErrorMessage(error)
    const normalizedError: Error & {
        code?: unknown
        details?: unknown
        hint?: unknown
    } = new Error(message)
    if (error && typeof error === 'object') {
        normalizedError.cause = error
        for (const key of ['code', 'details', 'hint'] as const) {
            if (key in error) {
                normalizedError[key] = getWorkerPayload(error)[key]
            }
        }
    }
    return normalizedError
}

function getBackgroundWorkerErrorMessage(error: unknown) {
    if (
        error &&
        typeof error === 'object' &&
        'message' in error &&
        typeof error.message === 'string' &&
        error.message.trim().length > 0 &&
        error.message !== '{}'
    ) {
        return error.message
    }
    if (typeof error === 'string' && error.trim().length > 0) {
        return error
    }

    try {
        const serialized = JSON.stringify(error)
        if (serialized && serialized !== '{}') {
            return serialized
        }
    } catch {
        // Fall through to String(error).
    }

    const fallback = String(error)
    if (fallback && fallback !== '[object Object]') {
        return fallback
    }

    const constructorName =
        error && typeof error === 'object' ? error.constructor?.name : ''
    return constructorName && constructorName !== 'Object'
        ? `Unknown ${constructorName} thrown by background worker`
        : 'Unknown object thrown by background worker'
}

function serializeBackgroundWorkerError(error: unknown) {
    const normalizedError = normalizeBackgroundWorkerProcessError(error)
    const errorBody: {
        message: string
        code?: unknown
        details?: unknown
        hint?: unknown
    } = {
        message: normalizedError.message,
    }

    for (const key of ['code', 'details', 'hint'] as const) {
        if (key in normalizedError) {
            errorBody[key] = normalizedError[key]
        }
    }

    return {
        normalizedError,
        errorBody,
    }
}

function getPromiseType(promise: unknown) {
    if (!promise || typeof promise !== 'object') {
        return typeof promise
    }

    return promise.constructor?.name ?? 'object'
}

async function captureBackgroundWorkerSentryException(
    error: unknown,
    options: BackendSentryCaptureOptions,
): Promise<void> {
    try {
        const { BackendSentryService } =
            await import('../../features/error-handling/services/sentry.js')
        processSentryService ??= new BackendSentryService({
            dsn: getEnv('SENTRY_DSN'),
            isEnabled: () =>
                Boolean(getEnv('SENTRY_DSN')) &&
                process.env.NODE_ENV !== 'test',
            getEnvironment: () => process.env.NODE_ENV || 'production',
        })
        processSentryService.captureException(error, options)
    } catch (captureError) {
        backendLogger.warn(
            '[background-workers] failed to capture process error in Sentry',
            { error: captureError },
        )
    }
}

export function installBackgroundWorkerProcessErrorHandlers(
    processLike: Pick<NodeJS.Process, 'on'> = process,
) {
    if (Reflect.get(processLike, PROCESS_ERROR_HANDLERS_INSTALLED)) {
        return false
    }

    Object.defineProperty(processLike, PROCESS_ERROR_HANDLERS_INSTALLED, {
        value: true,
    })

    processLike.on('unhandledRejection', (reason, promise) => {
        const error = normalizeBackgroundWorkerProcessError(reason)
        backendLogger.error(
            '[background-workers] unhandled promise rejection',
            { error },
        )
        void captureBackgroundWorkerSentryException(error, {
            context: 'background-workers.unhandled-rejection',
            extras: {
                promiseType: getPromiseType(promise),
            },
        })
    })

    processLike.on('uncaughtExceptionMonitor', (error, origin) => {
        const normalizedError = normalizeBackgroundWorkerProcessError(error)
        backendLogger.error('[background-workers] uncaught exception monitor', {
            origin,
            error: normalizedError,
        })
        void captureBackgroundWorkerSentryException(normalizedError, {
            context: 'background-workers.uncaught-exception',
            extras: {
                origin,
            },
        })
    })

    return true
}

function sendJson(
    response: http.ServerResponse,
    status: number,
    body: unknown,
    headers: http.OutgoingHttpHeaders = {},
) {
    response.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        ...headers,
    })
    response.end(JSON.stringify(body))
}

function resolveBackgroundWorkerAuthToken() {
    return process.env.BACKGROUND_WORKER_SERVICE_TOKEN?.trim() ?? ''
}

function isAuthorizedBearer(
    request: http.IncomingMessage,
    expectedToken: string,
) {
    if (!expectedToken) {
        return false
    }

    const header = request.headers.authorization
    const authorizationHeader = Array.isArray(header)
        ? (header[0] ?? '')
        : (header ?? '')
    const bearerToken = authorizationHeader.startsWith('Bearer ')
        ? authorizationHeader.slice(7).trim()
        : ''
    return bearerToken === expectedToken
}

async function readJsonBody(request: http.IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of request) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        size += buffer.byteLength
        if (size > MAX_REQUEST_BODY_BYTES) {
            throw new Error('Request body too large')
        }
        chunks.push(buffer)
    }

    if (chunks.length === 0) {
        return {}
    }

    const rawBody = Buffer.concat(chunks).toString('utf8').trim()
    if (!rawBody) {
        return {}
    }

    try {
        return JSON.parse(rawBody)
    } catch {
        throw new Error('Invalid JSON body')
    }
}

function parseEnabledRunnerNames() {
    const rawValue = process.env.ENABLED_BACKGROUND_RUNNERS?.trim() ?? ''
    if (!rawValue) {
        return []
    }

    return [
        ...new Set(
            rawValue
                .split(',')
                .map((value) => value.trim())
                .filter(Boolean),
        ),
    ]
}

async function loadTranscriptionHandler() {
    if (process.env.MEMEX_MEDIA_TRANSCRIPTION_ENABLED === 'false') return null
    const { createTranscriptionRequestHandler, ensureFfmpegAvailable } =
        await import('../../features/media-transcription/runtime/server.mjs')
    await ensureFfmpegAvailable()
    return createTranscriptionRequestHandler({
        reportRequestError: ({ error, requestId }) =>
            captureBackgroundWorkerSentryException(error, {
                context: 'background-workers.media-transcription',
                extras: { requestId },
            }),
    })
}

const SEARCH_PG_DIRECT_POOL_GLOBAL_KEY = Symbol.for('memex.searchPgDirectPool')

type ClosablePgPool = {
    end?: () => Promise<void>
}

async function closeDirectSearchPgPool() {
    const globalWithPool = globalThis as typeof globalThis & {
        [SEARCH_PG_DIRECT_POOL_GLOBAL_KEY]?: ClosablePgPool
    }
    const pool = globalWithPool[SEARCH_PG_DIRECT_POOL_GLOBAL_KEY]
    if (!pool || typeof pool.end !== 'function') {
        return
    }
    Reflect.deleteProperty(globalWithPool, SEARCH_PG_DIRECT_POOL_GLOBAL_KEY)
    try {
        await pool.end()
    } catch (error) {
        backendLogger.error(
            '[background-workers] direct search pg pool close failed',
            {
                error,
            },
        )
    }
}

export async function startBackgroundWorkersRuntime(port = PORT) {
    installBackgroundWorkerProcessErrorHandlers()
    const handleTranscriptionRequest = await loadTranscriptionHandler()
    const imageRenderLogic = new ImageRenderLogic({
        sourceService: new ImageRenderSourceService(fetch),
    })
    let quotaLogic: StorageQuotaLogic | undefined
    const availableRunnerNames = getAvailableBackgroundRunnerNames()
    const enabledRunnerNames = parseEnabledRunnerNames()
    const unknownRunnerNames = enabledRunnerNames.filter(
        (name) => !backgroundRunnerFactories.has(name),
    )

    if (unknownRunnerNames.length > 0) {
        throw new Error(
            `Unknown background runner(s): ${unknownRunnerNames.join(', ')}`,
        )
    }

    const startedRunners: Array<{
        name: string
        runner: BackgroundWorkerRunner
    }> = []
    const startedRunnersByName = new Map<string, BackgroundWorkerRunner>()
    const activeRuns = new Set<Promise<unknown>>()
    const runnersWithPendingWork = new Set<string>()
    let stopping = false
    let shutdownPromise: Promise<void> | null = null

    const idleSleepMinutes = parseIdleSleepMinutes(
        process.env.MEMEX_IDLE_SLEEP_MINUTES,
    )
    const idleSleep = createIdleSleepController({
        idleMinutes: idleSleepMinutes,
        isBusy: () => activeRuns.size > 0,
        hasPendingWork: () => runnersWithPendingWork.size > 0,
        onIdle: ({ idleMinutes }) => {
            backendLogger.info('[background-workers] idle exit', {
                idleMinutes,
                reason: 'idle-timeout',
            })
            void shutdown('idle-sleep').finally(() => {
                process.exit(0)
            })
        },
    })

    const activityReporter: BackgroundWorkerActivityReporter | undefined =
        idleSleep.enabled
            ? {
                  beginWorkCheck(runnerName: string) {
                      const finishCheck = idleSleep.beginWorkCheck()
                      return (outcome) => {
                          if (outcome?.hasPendingWork !== undefined) {
                              if (outcome.hasPendingWork) {
                                  runnersWithPendingWork.add(runnerName)
                              } else {
                                  runnersWithPendingWork.delete(runnerName)
                              }
                          }
                          finishCheck(Boolean(outcome?.didWork))
                      }
                  },
                  noteWorkActivity() {
                      idleSleep.noteActivity()
                  },
                  setPendingWork(runnerName: string, hasPendingWork: boolean) {
                      if (hasPendingWork) {
                          runnersWithPendingWork.add(runnerName)
                      } else {
                          runnersWithPendingWork.delete(runnerName)
                      }
                  },
              }
            : undefined

    const handleHttpRequest = async (
        request: http.IncomingMessage,
        response: http.ServerResponse,
        requestId: string | string[],
        url: URL,
    ) => {
        if (stopping) {
            sendJson(
                response,
                503,
                {
                    error: 'Background workers are stopping',
                },
                { 'x-request-id': requestId },
            )
            return
        }

        if (
            startedRunnersByName.size < enabledRunnerNames.length &&
            (url.pathname === '/ping' ||
                url.pathname === '/runners' ||
                url.pathname === '/pdf/initialize' ||
                url.pathname.startsWith('/run/'))
        ) {
            sendJson(response, 503, {
                error: 'Background workers are starting',
            })
            return
        }
        if (request.method === 'GET' && url.pathname === '/ping') {
            response.writeHead(200, {
                'content-type': 'application/json; charset=utf-8',
                'x-request-id': requestId,
            })
            response.end(
                JSON.stringify({
                    ok: true,
                    enabledRunnerNames,
                    availableRunnerNames,
                }),
            )
            return
        }

        if (request.method === 'GET' && url.pathname === '/runners') {
            sendJson(
                response,
                200,
                {
                    availableRunnerNames,
                    enabledRunnerNames,
                },
                {
                    'x-request-id': requestId,
                },
            )
            return
        }

        if (request.method === 'POST' && url.pathname === '/pdf/initialize') {
            const expectedToken = resolveBackgroundWorkerAuthToken()
            if (!isAuthorizedBearer(request, expectedToken)) {
                backendLogger.warn(
                    '[background-workers] unauthorized pdf initialize request',
                    {
                        requestId,
                    },
                )
                sendJson(
                    response,
                    401,
                    { error: 'Unauthorized' },
                    { 'x-request-id': requestId },
                )
                return
            }

            const runner = startedRunnersByName.get('pdf-ingestion')
            if (!runner || typeof runner.initializeSource !== 'function') {
                sendJson(
                    response,
                    404,
                    {
                        error: 'PDF ingestion runner is not enabled',
                        enabledRunnerNames,
                    },
                    { 'x-request-id': requestId },
                )
                return
            }

            let payload: unknown = {}
            try {
                payload = await readJsonBody(request)
                const result = await runner.initializeSource(payload)
                sendJson(
                    response,
                    200,
                    {
                        ok: true,
                        result,
                    },
                    { 'x-request-id': requestId },
                )
            } catch (error) {
                if (
                    isWorkerPayload(error) &&
                    error.errorCode === 'SAVE_CONTENT_INSUFFICIENT_CREDITS'
                ) {
                    sendJson(
                        response,
                        402,
                        {
                            ok: false,
                            error: error.message,
                            errorCode: error.errorCode,
                        },
                        { 'x-request-id': requestId },
                    )
                    return
                }
                const { normalizedError, errorBody } =
                    serializeBackgroundWorkerError(error)
                backendLogger.error(
                    '[background-workers] pdf initialize failed',
                    { requestId, error: normalizedError },
                )
                void captureBackgroundWorkerSentryException(normalizedError, {
                    context: 'background-workers.pdf-initialize',
                    extras: {
                        requestId: String(requestId),
                    },
                })
                sendJson(
                    response,
                    500,
                    {
                        ok: false,
                        error: errorBody.message,
                        errorDetails: errorBody,
                    },
                    { 'x-request-id': requestId },
                )
            }
            return
        }

        if (
            request.method === 'POST' &&
            url.pathname === '/internal/storage-quota'
        ) {
            const headers = { 'x-request-id': requestId }
            if (
                !isAuthorizedBearer(
                    request,
                    process.env.MEMEX_STORAGE_WORKER_TOKEN?.trim() ?? '',
                )
            ) {
                sendJson(response, 401, { error: 'Unauthorized' }, headers)
                return
            }
            let payload: unknown
            try {
                payload = await readJsonBody(request)
            } catch {
                sendJson(
                    response,
                    400,
                    { error: 'Invalid quota request' },
                    headers,
                )
                return
            }
            const parsed = storageQuotaRequest.safeParse(payload)
            if (!parsed.success) {
                sendJson(
                    response,
                    400,
                    { error: 'Invalid quota request' },
                    headers,
                )
                return
            }
            try {
                if (!quotaLogic) {
                    const { createWorkerDatabaseClient } =
                        await import('./dependencies.js')
                    quotaLogic ??= new StorageQuotaLogic(
                        new StorageQuotaStorage(createWorkerDatabaseClient()),
                    )
                }
                const result = await quotaLogic.execute(parsed.data)
                sendJson(response, 200, result, headers)
            } catch (error) {
                void captureBackgroundWorkerSentryException(error, {
                    context: 'background-workers.storage-quota',
                })
                sendJson(
                    response,
                    503,
                    { error: 'Storage quota unavailable' },
                    headers,
                )
            }
            return
        }

        if (request.method === 'POST' && url.pathname === '/image/render') {
            const expectedToken =
                process.env.MEMEX_STORAGE_WORKER_TOKEN?.trim() ?? ''
            if (!isAuthorizedBearer(request, expectedToken)) {
                backendLogger.warn(
                    '[background-workers] unauthorized image render request',
                    {
                        requestId,
                    },
                )
                sendJson(
                    response,
                    401,
                    { error: 'Unauthorized' },
                    { 'x-request-id': requestId },
                )
                return
            }

            let payload: unknown
            try {
                payload = await readJsonBody(request)
            } catch (error) {
                sendJson(
                    response,
                    400,
                    {
                        error:
                            error instanceof Error
                                ? error.message
                                : String(error),
                    },
                    { 'x-request-id': requestId },
                )
                return
            }

            const controller = new AbortController()
            response.on('close', () => {
                if (!response.writableFinished) {
                    controller.abort()
                }
            })

            try {
                const result = await imageRenderLogic.render(payload, {
                    signal: controller.signal,
                })
                if (response.writableEnded || response.destroyed) {
                    return
                }
                if (result.kind === 'not-modified') {
                    response.writeHead(304, {
                        etag: result.etag,
                        ...(result.vary ? { vary: result.vary } : {}),
                        ...(result.lastModified
                            ? { 'last-modified': result.lastModified }
                            : {}),
                        'x-request-id': requestId,
                    })
                    response.end()
                    return
                }
                response.writeHead(200, {
                    'content-type': result.contentType,
                    'content-length': String(result.bytes.byteLength),
                    etag: result.etag,
                    ...(result.vary ? { vary: result.vary } : {}),
                    ...(result.lastModified
                        ? { 'last-modified': result.lastModified }
                        : {}),
                    'x-request-id': requestId,
                })
                response.end(result.bytes)
            } catch (error) {
                if (response.headersSent || response.destroyed) {
                    response.destroy()
                    return
                }
                if (error instanceof ImageRenderError) {
                    if (error.httpStatus === 499) {
                        response.destroy()
                        return
                    }
                    sendJson(
                        response,
                        error.httpStatus,
                        {
                            error: error.message,
                            code: error.code,
                        },
                        { 'x-request-id': requestId },
                    )
                    return
                }
                const { normalizedError, errorBody } =
                    serializeBackgroundWorkerError(error)
                backendLogger.error(
                    '[background-workers] image render failed',
                    { requestId, error: normalizedError },
                )
                void captureBackgroundWorkerSentryException(normalizedError, {
                    context: 'background-workers.image-render',
                    extras: {
                        requestId: String(requestId),
                    },
                })
                sendJson(
                    response,
                    500,
                    {
                        error: errorBody.message,
                        code: 'ImageProcessingError',
                    },
                    { 'x-request-id': requestId },
                )
            }
            return
        }

        if (request.method === 'POST' && url.pathname.startsWith('/run/')) {
            const expectedToken = resolveBackgroundWorkerAuthToken()
            if (!isAuthorizedBearer(request, expectedToken)) {
                backendLogger.warn(
                    '[background-workers] unauthorized run request',
                    {
                        path: url.pathname,
                        requestId,
                    },
                )
                sendJson(
                    response,
                    401,
                    { error: 'Unauthorized' },
                    { 'x-request-id': requestId },
                )
                return
            }

            const runnerName = url.pathname.slice('/run/'.length).trim()
            const runner = startedRunnersByName.get(runnerName)

            if (!runner) {
                backendLogger.warn(
                    '[background-workers] run request for disabled runner',
                    {
                        enabledRunnerNames,
                        requestId,
                        runnerName,
                    },
                )
                sendJson(
                    response,
                    404,
                    {
                        error: `Runner not enabled: ${runnerName}`,
                        enabledRunnerNames,
                    },
                    { 'x-request-id': requestId },
                )
                return
            }

            let payload: unknown = {}
            try {
                payload = await readJsonBody(request)
            } catch (error) {
                backendLogger.warn('[background-workers] invalid run payload', {
                    error,
                    requestId,
                    runnerName,
                })
                sendJson(
                    response,
                    400,
                    {
                        error:
                            error instanceof Error
                                ? error.message
                                : String(error),
                    },
                    { 'x-request-id': requestId },
                )
                return
            }

            const waitForCompletion = url.searchParams.get('wait') === 'true'
            backendLogger.info('[background-workers] run request accepted', {
                activeRuns: activeRuns.size,
                requestId,
                runnerName,
                waitForCompletion,
            })
            const runPromise = runner.run(payload)

            if (waitForCompletion) {
                try {
                    const result = await runPromise
                    backendLogger.info(
                        '[background-workers] run request completed',
                        {
                            requestId,
                            runnerName,
                        },
                    )
                    sendJson(
                        response,
                        200,
                        {
                            ok: true,
                            runnerName,
                            result,
                        },
                        { 'x-request-id': requestId },
                    )
                } catch (error) {
                    sendJson(
                        response,
                        500,
                        {
                            error:
                                error instanceof Error
                                    ? error.message
                                    : String(error),
                            runnerName,
                        },
                        { 'x-request-id': requestId },
                    )
                }
                return
            }

            const endAsyncRun = idleSleep.beginActive()
            activeRuns.add(runPromise)
            void runPromise
                .catch((error) => {
                    backendLogger.error(
                        '[background-workers] runner execution failed',
                        {
                            error,
                            requestId,
                            runnerName,
                        },
                    )
                })
                .finally(() => {
                    activeRuns.delete(runPromise)
                    endAsyncRun()
                })

            sendJson(
                response,
                202,
                {
                    accepted: true,
                    mode: 'async',
                    runnerName,
                    activeRuns: activeRuns.size,
                },
                { 'x-request-id': requestId },
            )
            return
        }

        if (!handleTranscriptionRequest) {
            sendJson(
                response,
                404,
                { error: 'Not found' },
                { 'x-request-id': requestId },
            )
            return
        }
        // Gateways retain this prefix so a media URL cannot dispatch a worker route.
        if (url.pathname.startsWith('/transcription/')) {
            url.pathname = url.pathname.slice('/transcription'.length)
        }
        response.setHeader('x-request-id', requestId)
        await handleTranscriptionRequest(request, response, url, requestId)
    }

    const server = http.createServer(async (request, response) => {
        const requestId = request.headers['x-request-id'] || randomUUID()
        const url = new URL(
            request.url ?? '/',
            `http://${request.headers.host ?? '127.0.0.1'}`,
        )
        const isHealthRequest =
            request.method === 'GET' &&
            (url.pathname === '/ping' ||
                url.pathname === '/runners' ||
                url.pathname === '/transcription/ping')

        if (isHealthRequest) {
            await handleHttpRequest(request, response, requestId, url)
            return
        }

        const endRequest = idleSleep.beginActive()
        try {
            await handleHttpRequest(request, response, requestId, url)
        } finally {
            endRequest()
        }
    })

    const shutdown = async (signal: string) => {
        if (shutdownPromise) {
            return shutdownPromise
        }
        stopping = true
        idleSleep.stop()

        shutdownPromise = (async () => {
            backendLogger.info('[background-workers] runtime stopping', {
                signal,
                startedRunnerCount: startedRunners.length,
            })

            for (const { name, runner } of startedRunners.toReversed()) {
                if (typeof runner.stop === 'function') {
                    try {
                        await runner.stop()
                    } catch (error) {
                        backendLogger.error(
                            '[background-workers] runner stop failed',
                            {
                                error,
                                name,
                            },
                        )
                    }
                }
            }

            await closeDirectSearchPgPool()

            if (server.listening) {
                await new Promise<void>((resolve, reject) => {
                    server.close((error) => {
                        if (error) {
                            reject(error)
                            return
                        }
                        resolve(undefined)
                    })
                    server.closeIdleConnections?.()
                })
            }
        })()

        return shutdownPromise
    }

    await new Promise<void>((resolve, reject) => {
        const handleListenError = (error: Error) => {
            reject(error)
        }

        server.once('error', handleListenError)
        listenServerWithSocketActivation(
            server,
            {
                port,
                env: process.env,
                pid: process.pid,
            },
            (target) => {
                server.off('error', handleListenError)
                backendLogger.info(
                    '[background-workers] health server listening',
                    target.kind === 'fd'
                        ? { fd: target.fd }
                        : { port: target.port },
                )
                resolve(undefined)
            },
        )
    })

    // Startup sweeps can submit media requests to this same listener.
    const address = server.address()
    if (address && typeof address === 'object') {
        process.env.MEDIA_TRANSCRIPTION_SERVICE_URL ||= `http://127.0.0.1:${address.port}/transcribe`
    }
    try {
        for (const runnerName of enabledRunnerNames) {
            const createRunner = backgroundRunnerFactories.get(runnerName)
            if (!createRunner)
                throw new Error(`Unknown background runner: ${runnerName}`)
            const runner = await createRunner(
                activityReporter ? { activity: activityReporter } : undefined,
            )
            startedRunners.push({ name: runnerName, runner })
            await runner.start()
            startedRunnersByName.set(runnerName, runner)
        }
    } catch (error) {
        await shutdown('startup failed')
        throw error
    }

    const handleSignal = (signal: string) => {
        void shutdown(signal).finally(() => {
            process.exit(0)
        })
    }
    process.once('SIGINT', () => {
        handleSignal('SIGINT')
    })
    process.once('SIGTERM', () => {
        handleSignal('SIGTERM')
    })

    idleSleep.start()

    backendLogger.info('[background-workers] runtime started', {
        availableRunnerNames,
        enabledRunnerNames,
        startedRunnerCount: startedRunners.length,
        ...(idleSleep.enabled
            ? { idleSleepMinutes: idleSleep.idleMinutes }
            : {}),
    })

    return server
}
