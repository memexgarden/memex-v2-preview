import { spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'
import { mkdir, readFile, rename, rm } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { withoutInstallationAccess } from './service-access.mjs'
import { privateWrite, readJson } from './config.mjs'
import {
    NATIVE_SOCKET_SLEEP_SERVICES,
    PROXIED_SOCKET_SLEEP_SERVICES,
    resolveProxiedBackendPort,
    resolveServiceIdleSleepMinutes,
    resolveSocketListenPort,
} from './performance.mjs'
import {
    objectStorageReadyOnPort,
    qdrantReadyOnPort,
    realtimeReadyOnPort,
    restReadyOnPort,
} from './probes.mjs'

import {
    ACTIVATOR_SERVICE_NAME,
    activatorLogPath,
    activatorPidFilePath,
    activatorSpecPath,
    isPidAlive,
    readActivatorState,
} from './activator-paths.mjs'

export {
    ACTIVATOR_SERVICE_NAME,
    activatorLogPath,
    activatorPidFilePath,
    activatorSpecPath,
    readActivatorState,
}

export async function checkProxiedBackendReady(readyCheck) {
    if (!readyCheck || typeof readyCheck !== 'object') {
        throw new Error('Missing readyCheck configuration for proxied service')
    }
    if (readyCheck.type === 'qdrant') {
        return qdrantReadyOnPort({
            port: readyCheck.port,
            useTls: Boolean(readyCheck.useTls),
            certPath: readyCheck.certPath ?? '',
            apiKey: readyCheck.apiKey ?? '',
        })
    }
    if (readyCheck.type === 'realtime') {
        return realtimeReadyOnPort({
            port: readyCheck.port,
            tenantName: readyCheck.tenantName || 'realtime-dev',
        })
    }
    if (readyCheck.type === 'rest') {
        return restReadyOnPort({ adminPort: readyCheck.adminPort })
    }
    if (readyCheck.type === 'object-storage') {
        return objectStorageReadyOnPort({ port: readyCheck.port })
    }
    throw new Error(
        `Unsupported proxied service readyCheck type: "${String(readyCheck.type)}"`,
    )
}

function resolveSpecIdleSleepMinutes(
    serviceSpec,
    fallbackIdleSleepMinutes = 0,
) {
    const candidate =
        serviceSpec?.idleSleepMinutes !== undefined &&
        serviceSpec?.idleSleepMinutes !== null
            ? Number(serviceSpec.idleSleepMinutes)
            : Number(fallbackIdleSleepMinutes ?? 0)
    return Number.isInteger(candidate) && candidate > 0 ? candidate : 0
}

export function buildActivatorServiceSpec(
    config,
    service,
    explicitIdleSleepMinutes = null,
) {
    const listenPort = resolveSocketListenPort(service.name, config)
    const logPath = path.join(config.logsDir, `${service.name}.log`)
    const pidFile = path.join(config.pidsDir, `${service.name}.json`)
    const resolvedIdleSleepMinutes =
        explicitIdleSleepMinutes !== null &&
        explicitIdleSleepMinutes !== undefined
            ? Number(explicitIdleSleepMinutes)
            : resolveServiceIdleSleepMinutes(service.name, config)
    const baseSpec = {
        name: service.name,
        listenPort,
        ...(Number.isInteger(resolvedIdleSleepMinutes) &&
        resolvedIdleSleepMinutes > 0
            ? { idleSleepMinutes: resolvedIdleSleepMinutes }
            : {}),
        command: service.command,
        args: Array.isArray(service.args) ? service.args : [],
        cwd: service.cwd ?? config.repoRoot,
        logPath,
        pidFile,
        stopSignal: service.stopSignal ?? 'SIGTERM',
        readyTimeoutMs: service.readyTimeoutMs ?? 120_000,
    }

    if (NATIVE_SOCKET_SLEEP_SERVICES.has(service.name)) {
        return {
            ...baseSpec,
            kind: 'native',
            env: { ...(service.env ?? {}) },
        }
    }

    if (PROXIED_SOCKET_SLEEP_SERVICES.has(service.name)) {
        const backendPort = resolveProxiedBackendPort(
            service.name,
            config,
            listenPort,
        )
        const env = { ...(service.env ?? {}) }
        let args = baseSpec.args
        let readyCheck
        if (service.name === 'qdrant') {
            env.QDRANT_PORT = String(backendPort)
            env.QDRANT__SERVICE__HTTP_PORT = String(backendPort)
            readyCheck = {
                type: 'qdrant',
                port: backendPort,
                useTls: Boolean(config.qdrantUseTls),
                certPath: config.qdrantCertPath,
                apiKey: config.credentials.qdrantApiKey,
            }
        } else if (service.name === 'realtime') {
            env.REALTIME_INTERNAL_PORT = String(backendPort)
            readyCheck = {
                type: 'realtime',
                port: backendPort,
                tenantName: config.env.SELF_HOST_TENANT_NAME || 'realtime-dev',
            }
        } else if (service.name === 'rest') {
            env.PGRST_SERVER_PORT = String(backendPort)
            // PostgREST answers /ready on its admin port only once its schema
            // cache has loaded, so a wake never serves a stale schema.
            readyCheck = {
                type: 'rest',
                adminPort: config.ports.restAdmin,
            }
        } else if (service.name === 'object-storage') {
            // The registry passes versitygw's listen address in --port.
            args = args.map((arg, index) =>
                index > 0 && args[index - 1] === '--port'
                    ? `127.0.0.1:${backendPort}`
                    : arg,
            )
            readyCheck = {
                type: 'object-storage',
                port: backendPort,
            }
        }
        return {
            ...baseSpec,
            kind: 'proxied',
            backendPort,
            args,
            env,
            readyCheck,
        }
    }

    throw new Error(
        `Service "${service.name}" is not configured for idle-sleep activation`,
    )
}

function buildChildEnv(serviceEnv) {
    const env = {
        ...withoutInstallationAccess(process.env),
        ...(serviceEnv ?? {}),
    }
    for (const key of [
        'MEMEX_IDLE_SLEEP_MINUTES',
        'MEMEX_REALTIME_IDLE_SLEEP_MINUTES',
    ]) {
        if (!Object.prototype.hasOwnProperty.call(serviceEnv ?? {}, key)) {
            delete env[key]
        }
    }
    return env
}

function logInfo(message) {
    process.stdout.write(`[activator ${new Date().toISOString()}] ${message}\n`)
}

function logError(message, error) {
    const detail =
        error === undefined
            ? ''
            : `: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`
    process.stderr.write(
        `[activator ${new Date().toISOString()}] ERROR ${message}${detail}\n`,
    )
}

async function readLogTail(logPath, maxLines = 25) {
    try {
        const text = await readFile(logPath, 'utf8')
        return text.split(/\r?\n/).slice(-maxLines).join('\n').trim()
    } catch {
        return ''
    }
}

async function stopProcessGroup(pid, signal = 'SIGTERM', graceMs = 15_000) {
    if (!isPidAlive(pid)) return
    const tryKill = (target, sig) => {
        try {
            process.kill(target, sig)
            return true
        } catch {
            return false
        }
    }
    if (!tryKill(-pid, signal)) {
        tryKill(pid, signal)
    }
    const deadline = Date.now() + graceMs
    while (Date.now() < deadline) {
        if (!isPidAlive(pid)) return
        await delay(150)
    }
    if (!tryKill(-pid, 'SIGKILL')) {
        tryKill(pid, 'SIGKILL')
    }
    const killDeadline = Date.now() + 3_000
    while (Date.now() < killDeadline && isPidAlive(pid)) {
        await delay(100)
    }
}

function isBenignSocketError(error) {
    const code = error && typeof error === 'object' ? error.code : undefined
    return (
        code === 'ECONNRESET' ||
        code === 'EPIPE' ||
        code === 'ERR_STREAM_DESTROYED'
    )
}

function closeSocketAfterFlush(socket) {
    if (socket.destroyed) return
    if (socket.writableFinished) {
        socket.destroy()
        return
    }
    socket.once('finish', () => {
        if (!socket.destroyed) {
            socket.destroy()
        }
    })
    socket.end()
}

async function writeJsonAtomic(filePath, data) {
    const tmpPath = `${filePath}.${process.pid}.tmp`
    await privateWrite(tmpPath, `${JSON.stringify(data, null, 2)}\n`)
    await rename(tmpPath, filePath)
}

function listenLoopback(port) {
    return new Promise((resolve, reject) => {
        const server = net.createServer({ pauseOnConnect: true })
        const onError = (error) => {
            server.off('listening', onListening)
            reject(error)
        }
        const onListening = () => {
            server.off('error', onError)
            resolve(server)
        }
        server.once('error', onError)
        server.once('listening', onListening)
        server.listen({ host: '127.0.0.1', port, exclusive: true })
    })
}

async function waitForProxiedReady(
    spec,
    { timeoutMs = 120_000, intervalMs = 100, isAlive },
) {
    const deadline = Date.now() + timeoutMs
    let lastError = null
    while (Date.now() < deadline) {
        if (!isAlive()) {
            throw new Error(
                `Proxied service "${spec.name}" exited before becoming ready on 127.0.0.1:${spec.backendPort}.`,
            )
        }
        try {
            if (await checkProxiedBackendReady(spec.readyCheck)) return
        } catch (error) {
            lastError = error
        }
        await delay(intervalMs)
    }
    throw new Error(
        `Proxied service "${spec.name}" did not become ready on 127.0.0.1:${spec.backendPort} within ${timeoutMs}ms${lastError ? `: ${lastError.message}` : ''}`,
    )
}

function createNativeServiceController(spec, ctx) {
    let server = null
    let child = null
    let stopped = false
    let state = 'starting'
    let lastError = null
    let idleSleepMinutes = resolveSpecIdleSleepMinutes(
        spec,
        ctx.getIdleSleepMinutes(),
    )
    const activeBridges = new Set()
    const pendingSockets = new Set()

    const snapshot = () => ({
        kind: 'native',
        listenPort: spec.listenPort,
        idleSleepMinutes,
        state,
        pid: child && child.exitCode === null ? child.pid : null,
        logPath: spec.logPath,
        ...(lastError ? { error: lastError } : {}),
    })

    const updateIdleSleepMinutes = (nextMinutes) => {
        if (!Number.isInteger(nextMinutes) || nextMinutes <= 0) return
        idleSleepMinutes = nextMinutes
    }

    const destroyBridges = () => {
        for (const socket of pendingSockets) socket.destroy()
        pendingSockets.clear()
        for (const bridge of activeBridges) {
            bridge.clientSocket.destroy()
            bridge.upstream.destroy()
        }
        activeBridges.clear()
    }

    const writeServicePidFile = async (childPid) => {
        const record = {
            name: spec.name,
            pid: childPid,
            activatorPid: process.pid,
            port: spec.listenPort,
            command: spec.command,
            args: spec.args,
            logPath: spec.logPath,
            startedAt: new Date().toISOString(),
        }
        await privateWrite(spec.pidFile, `${JSON.stringify(record, null, 2)}\n`)
    }

    const handleConnection = (clientSocket) => {
        if (stopped || ctx.isShuttingDown()) {
            clientSocket.destroy()
            return
        }

        if (!child) {
            const currentServer = server
            const listenFd = currentServer?._handle?.fd
            if (!Number.isInteger(listenFd) || listenFd < 0) {
                const err = new Error(
                    `Listening socket fd unavailable for native service "${spec.name}" on 127.0.0.1:${spec.listenPort}`,
                )
                lastError = err.message
                state = 'error'
                logError(err.message)
                ctx.persistState()
                clientSocket.destroy()
                return
            }

            let logFd
            try {
                logFd = openSync(spec.logPath, 'a', 0o600)
            } catch (error) {
                lastError = `Failed to open log file ${spec.logPath}: ${error.message}`
                state = 'error'
                logError(lastError, error)
                ctx.persistState()
                clientSocket.destroy()
                return
            }

            logInfo(
                `Waking native service "${spec.name}" via fd 3 (127.0.0.1:${spec.listenPort})...`,
            )

            let spawned
            try {
                spawned = spawn(
                    '/bin/sh',
                    [
                        '-c',
                        'export LISTEN_FDS=1; export LISTEN_PID=$$; exec "$@"',
                        '--',
                        spec.command,
                        ...spec.args,
                    ],
                    {
                        cwd: spec.cwd,
                        env: buildChildEnv(spec.env),
                        detached: true,
                        stdio: ['ignore', logFd, logFd, listenFd],
                    },
                )
            } catch (error) {
                closeSync(logFd)
                lastError = `Failed to spawn native service "${spec.name}": ${error.message}`
                state = 'error'
                logError(lastError, error)
                ctx.persistState()
                clientSocket.destroy()
                return
            }
            closeSync(logFd)

            child = spawned
            state = 'starting'

            spawned.once('spawn', () => {
                if (stopped || ctx.isShuttingDown()) return

                // The child holds fd 3. Release the activator's copy before bridging.
                server = null
                currentServer.close()
                state = 'running'
                lastError = null
                logInfo(
                    `Started native service "${spec.name}" (PID ${spawned.pid}, fd 3 on 127.0.0.1:${spec.listenPort}).`,
                )
                void writeServicePidFile(spawned.pid).catch((error) =>
                    logError(
                        `Failed to write PID file for "${spec.name}"`,
                        error,
                    ),
                )
                ctx.persistState()
                for (const socket of pendingSockets) bridgeConnection(socket)
                pendingSockets.clear()
            })

            spawned.once('error', (error) => {
                const message = `Native service "${spec.name}" child process error`
                logError(message, error)
                if (server === currentServer && child === spawned) {
                    child = null
                    lastError = `${message}: ${error.message}`
                    state = 'error'
                    destroyBridges()
                    ctx.persistState()
                }
            })

            spawned.once('exit', (code, signal) => {
                if (child === spawned) {
                    child = null
                }
                destroyBridges()
                void rm(spec.pidFile, { force: true }).catch(() => {})

                if (stopped || ctx.isShuttingDown()) {
                    state = 'stopped'
                    ctx.persistState()
                    return
                }

                if (code === 0 && !signal) {
                    logInfo(
                        `Native service "${spec.name}" (PID ${spawned.pid}) exited cleanly (code=0, idle sleep); re-arming 127.0.0.1:${spec.listenPort}.`,
                    )
                    void armWithRetry()
                } else {
                    void readLogTail(spec.logPath).then((tail) => {
                        logError(
                            `Native service "${spec.name}" (PID ${spawned.pid}) exited unexpectedly (code=${code}, signal=${signal})${tail ? `\n--- tail ${spec.logPath} ---\n${tail}` : ''}`,
                        )
                    })
                    void armWithRetry()
                }
            })
        }
        if (server) pendingSockets.add(clientSocket)
        else bridgeConnection(clientSocket)
    }

    const bridgeConnection = (clientSocket) => {
        // Forward this wake-up connection into the kernel listen backlog owned
        // by the child's fd 3. Subsequent connections go directly to the child.
        const upstream = net.connect({
            host: '127.0.0.1',
            port: spec.listenPort,
        })
        const bridge = { clientSocket, upstream }
        activeBridges.add(bridge)

        const cleanup = () => {
            activeBridges.delete(bridge)
        }
        clientSocket.once('close', () => {
            cleanup()
            upstream.destroy()
        })
        upstream.once('close', () => {
            cleanup()
            closeSocketAfterFlush(clientSocket)
        })
        clientSocket.on('error', (error) => {
            if (!isBenignSocketError(error)) {
                logError(
                    `Wake bridge client socket error for "${spec.name}"`,
                    error,
                )
            }
            upstream.destroy()
        })
        upstream.on('error', (error) => {
            if (!isBenignSocketError(error)) {
                logError(
                    `Wake bridge upstream error for "${spec.name}" on 127.0.0.1:${spec.listenPort}`,
                    error,
                )
            }
            clientSocket.destroy()
        })

        clientSocket.pipe(upstream)
        upstream.pipe(clientSocket)
        clientSocket.resume()
    }

    const arm = async () => {
        if (stopped || ctx.isShuttingDown()) return
        const listeningServer = await listenLoopback(spec.listenPort)
        const fd = listeningServer._handle?.fd
        if (!Number.isInteger(fd) || fd < 0) {
            listeningServer.close()
            throw new Error(
                `Node did not expose a valid listening socket fd for "${spec.name}" on 127.0.0.1:${spec.listenPort}`,
            )
        }
        if (stopped || ctx.isShuttingDown()) {
            listeningServer.close()
            return
        }
        server = listeningServer
        server.on('error', (error) => {
            lastError = error.message
            logError(
                `Listening socket error for native service "${spec.name}" on 127.0.0.1:${spec.listenPort}`,
                error,
            )
            ctx.persistState()
        })
        server.on('connection', handleConnection)
        state = 'sleeping'
        lastError = null
        logInfo(
            `Armed native service "${spec.name}" on 127.0.0.1:${spec.listenPort} (fd=${fd}).`,
        )
        ctx.persistState()
    }

    const armWithRetry = async () => {
        const deadline = Date.now() + 5_000
        let attemptError = null
        // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- stopped is mutated asynchronously by stop() while awaiting
        while (!stopped && !ctx.isShuttingDown() && Date.now() < deadline) {
            try {
                await arm()
                return
            } catch (error) {
                attemptError = error
                if (error?.code !== 'EADDRINUSE') break
                await delay(50)
            }
        }
        if (stopped || ctx.isShuttingDown()) return
        lastError = `Failed to re-arm 127.0.0.1:${spec.listenPort}: ${attemptError?.message ?? 'unknown error'}`
        state = 'error'
        logError(
            `Failed to re-arm native service "${spec.name}" on 127.0.0.1:${spec.listenPort}`,
            attemptError,
        )
        ctx.persistState()
    }

    const stop = async () => {
        stopped = true
        destroyBridges()
        if (server) {
            const s = server
            server = null
            await new Promise((resolve) => s.close(() => resolve()))
        }
        const activeChild = child
        child = null
        if (activeChild && activeChild.exitCode === null) {
            logInfo(
                `Stopping native service "${spec.name}" (PID ${activeChild.pid})...`,
            )
            await stopProcessGroup(activeChild.pid, spec.stopSignal)
        }
        await rm(spec.pidFile, { force: true }).catch(() => {})
        state = 'stopped'
    }

    return {
        name: spec.name,
        kind: 'native',
        arm,
        stop,
        snapshot,
        updateIdleSleepMinutes,
    }
}

function createProxiedServiceController(spec, ctx) {
    let server = null
    let child = null
    let stopped = false
    let state = 'starting'
    let lastError = null
    let startPromise = null
    let stopPromise = null
    let idleStopping = false
    let idleTimer = null
    let idleSleepMinutes = resolveSpecIdleSleepMinutes(
        spec,
        ctx.getIdleSleepMinutes(),
    )
    const openConnections = new Set()

    const snapshot = () => ({
        kind: 'proxied',
        listenPort: spec.listenPort,
        backendPort: spec.backendPort,
        idleSleepMinutes,
        state,
        pid: child && child.exitCode === null ? child.pid : null,
        openConnections: openConnections.size,
        logPath: spec.logPath,
        readyCheck: spec.readyCheck,
        ...(lastError ? { error: lastError } : {}),
    })

    const cancelIdleTimer = () => {
        if (idleTimer !== null) {
            clearTimeout(idleTimer)
            idleTimer = null
        }
    }

    const scheduleIdleStop = () => {
        cancelIdleTimer()
        if (
            stopped ||
            ctx.isShuttingDown() ||
            !child ||
            child.exitCode !== null ||
            openConnections.size > 0 ||
            startPromise ||
            stopPromise
        ) {
            return
        }
        const idleMinutes =
            idleSleepMinutes > 0 ? idleSleepMinutes : ctx.getIdleSleepMinutes()
        if (idleMinutes <= 0) return
        const idleMs = idleMinutes * 60_000
        idleTimer = setTimeout(() => {
            idleTimer = null
            void stopBackendForIdle()
        }, idleMs)
    }

    const updateIdleSleepMinutes = (nextMinutes) => {
        if (!Number.isInteger(nextMinutes) || nextMinutes <= 0) return
        if (nextMinutes === idleSleepMinutes) return
        const previous = idleSleepMinutes
        idleSleepMinutes = nextMinutes
        logInfo(
            `Updated idleSleepMinutes for proxied service "${spec.name}" (${previous}m -> ${idleSleepMinutes}m).`,
        )
        if (idleTimer !== null) {
            scheduleIdleStop()
        }
    }

    const writeServicePidFile = async (childPid) => {
        const record = {
            name: spec.name,
            pid: childPid,
            activatorPid: process.pid,
            port: spec.listenPort,
            backendPort: spec.backendPort,
            command: spec.command,
            args: spec.args,
            logPath: spec.logPath,
            startedAt: new Date().toISOString(),
        }
        await privateWrite(spec.pidFile, `${JSON.stringify(record, null, 2)}\n`)
    }

    const stopBackendForIdle = async () => {
        if (
            stopped ||
            ctx.isShuttingDown() ||
            !child ||
            child.exitCode !== null ||
            openConnections.size > 0 ||
            startPromise ||
            stopPromise
        ) {
            return
        }
        const targetChild = child
        const idleMinutes =
            idleSleepMinutes > 0 ? idleSleepMinutes : ctx.getIdleSleepMinutes()
        idleStopping = true
        state = 'stopping'
        ctx.persistState()
        logInfo(
            `Stopping idle proxied service "${spec.name}" (PID ${targetChild.pid}) after ${idleMinutes}m with 0 open connections...`,
        )

        stopPromise = (async () => {
            try {
                await stopProcessGroup(targetChild.pid, spec.stopSignal)
            } finally {
                if (child === targetChild) {
                    child = null
                }
                idleStopping = false
                stopPromise = null
                await rm(spec.pidFile, { force: true }).catch(() => {})
                if (!stopped && !ctx.isShuttingDown()) {
                    state = 'sleeping'
                    lastError = null
                    logInfo(
                        `Proxied service "${spec.name}" is now asleep (127.0.0.1:${spec.listenPort} armed).`,
                    )
                    ctx.persistState()
                }
            }
        })()
        await stopPromise
    }

    const ensureBackendReady = async () => {
        if (stopPromise) {
            await stopPromise
        }
        if (stopped || ctx.isShuttingDown()) {
            throw new Error(
                `Activator stopping; refusing to wake "${spec.name}"`,
            )
        }
        if (state === 'running' && child && child.exitCode === null) {
            return
        }
        if (startPromise) {
            return startPromise
        }

        cancelIdleTimer()
        state = 'starting'
        lastError = null
        ctx.persistState()

        const startedAt = Date.now()
        startPromise = (async () => {
            let logFd
            try {
                logFd = openSync(spec.logPath, 'a', 0o600)
            } catch (error) {
                throw new Error(
                    `Failed to open log file ${spec.logPath}: ${error.message}`,
                )
            }

            logInfo(
                `Waking proxied service "${spec.name}" (127.0.0.1:${spec.listenPort} -> 127.0.0.1:${spec.backendPort})...`,
            )

            let spawned
            try {
                spawned = spawn(spec.command, spec.args, {
                    cwd: spec.cwd,
                    env: buildChildEnv(spec.env),
                    detached: true,
                    stdio: ['ignore', logFd, logFd],
                })
            } finally {
                closeSync(logFd)
            }

            child = spawned
            void writeServicePidFile(spawned.pid).catch((error) =>
                logError(`Failed to write PID file for "${spec.name}"`, error),
            )
            ctx.persistState()

            spawned.once('error', (error) => {
                logError(
                    `Proxied service "${spec.name}" child process error`,
                    error,
                )
            })

            spawned.once('exit', (code, signal) => {
                if (child === spawned) {
                    child = null
                }
                cancelIdleTimer()
                void rm(spec.pidFile, { force: true }).catch(() => {})

                if (idleStopping || stopped || ctx.isShuttingDown()) {
                    return
                }

                // Unexpected crash while awake.
                for (const conn of openConnections) {
                    conn.upstream?.destroy()
                    conn.clientSocket.destroy()
                }
                openConnections.clear()
                state = 'sleeping'
                lastError = `Exited unexpectedly (code=${code}, signal=${signal})`
                ctx.persistState()
                void readLogTail(spec.logPath).then((tail) => {
                    logError(
                        `Proxied service "${spec.name}" (PID ${spawned.pid}) exited unexpectedly (code=${code}, signal=${signal})${tail ? `\n--- tail ${spec.logPath} ---\n${tail}` : ''}`,
                    )
                })
            })

            try {
                await waitForProxiedReady(spec, {
                    timeoutMs: spec.readyTimeoutMs ?? 120_000,
                    intervalMs: 100,
                    isAlive: () =>
                        child === spawned &&
                        spawned.exitCode === null &&
                        !stopped &&
                        !ctx.isShuttingDown(),
                })
            } catch (error) {
                const tail = await readLogTail(spec.logPath)
                logError(
                    `Proxied service "${spec.name}" failed readiness check${tail ? `\n--- tail ${spec.logPath} ---\n${tail}` : ''}`,
                    error,
                )
                if (spawned.exitCode === null) {
                    await stopProcessGroup(spawned.pid, spec.stopSignal)
                }
                if (child === spawned) {
                    child = null
                }
                await rm(spec.pidFile, { force: true }).catch(() => {})
                state = 'sleeping'
                lastError = error.message
                ctx.persistState()
                throw error
            }

            const elapsedMs = Date.now() - startedAt
            state = 'running'
            lastError = null
            logInfo(
                `Proxied service "${spec.name}" ready on 127.0.0.1:${spec.backendPort} (PID ${spawned.pid}, wake ${elapsedMs}ms).`,
            )
            ctx.persistState()
        })().finally(() => {
            startPromise = null
            if (openConnections.size === 0) {
                scheduleIdleStop()
            }
        })

        return startPromise
    }

    const handleConnection = (clientSocket) => {
        if (stopped || ctx.isShuttingDown()) {
            clientSocket.destroy()
            return
        }

        const conn = { clientSocket, upstream: null }
        openConnections.add(conn)
        cancelIdleTimer()

        clientSocket.once('close', () => {
            openConnections.delete(conn)
            conn.upstream?.destroy()
            if (openConnections.size === 0) {
                scheduleIdleStop()
            }
        })

        clientSocket.on('error', (error) => {
            if (!isBenignSocketError(error)) {
                logError(`Proxy client socket error for "${spec.name}"`, error)
            }
            conn.upstream?.destroy()
        })

        void ensureBackendReady()
            .then(() => {
                if (clientSocket.destroyed || stopped || ctx.isShuttingDown()) {
                    clientSocket.destroy()
                    return
                }
                const upstream = net.connect({
                    host: '127.0.0.1',
                    port: spec.backendPort,
                })
                conn.upstream = upstream

                upstream.once('close', () => {
                    closeSocketAfterFlush(clientSocket)
                })
                upstream.on('error', (error) => {
                    if (!isBenignSocketError(error)) {
                        logError(
                            `Proxy upstream socket error for "${spec.name}" (127.0.0.1:${spec.backendPort})`,
                            error,
                        )
                    }
                    clientSocket.destroy()
                })

                clientSocket.pipe(upstream)
                upstream.pipe(clientSocket)
                clientSocket.resume()
            })
            .catch((error) => {
                logError(
                    `Closing client connection to "${spec.name}" after wake failure`,
                    error,
                )
                clientSocket.destroy()
            })
    }

    const arm = async () => {
        if (stopped || ctx.isShuttingDown()) return
        const listeningServer = await listenLoopback(spec.listenPort)
        if (stopped || ctx.isShuttingDown()) {
            listeningServer.close()
            return
        }
        server = listeningServer
        server.on('error', (error) => {
            lastError = error.message
            logError(
                `Listening socket error for proxied service "${spec.name}" on 127.0.0.1:${spec.listenPort}`,
                error,
            )
            ctx.persistState()
        })
        server.on('connection', handleConnection)
        state = 'sleeping'
        lastError = null
        logInfo(
            `Armed proxied service "${spec.name}" on 127.0.0.1:${spec.listenPort} -> backend 127.0.0.1:${spec.backendPort} (idle=${idleSleepMinutes}m).`,
        )
        ctx.persistState()
    }

    const stop = async () => {
        stopped = true
        cancelIdleTimer()
        for (const conn of openConnections) {
            conn.upstream?.destroy()
            conn.clientSocket.destroy()
        }
        openConnections.clear()
        if (server) {
            const s = server
            server = null
            await new Promise((resolve) => s.close(() => resolve()))
        }
        if (stopPromise) {
            await stopPromise.catch(() => {})
        }
        const activeChild = child
        child = null
        if (activeChild && activeChild.exitCode === null) {
            logInfo(
                `Stopping proxied service "${spec.name}" (PID ${activeChild.pid})...`,
            )
            await stopProcessGroup(activeChild.pid, spec.stopSignal)
        }
        await rm(spec.pidFile, { force: true }).catch(() => {})
        state = 'stopped'
    }

    return {
        name: spec.name,
        kind: 'proxied',
        arm,
        stop,
        snapshot,
        updateIdleSleepMinutes,
    }
}

function parseTopLevelIdleSleepMinutes(raw) {
    if (raw === undefined || raw === null || raw === '') return 0
    const parsed = Number(raw)
    return Number.isInteger(parsed) && parsed > 0 ? parsed : 0
}

async function runActivatorProcess(specPath) {
    let spec = JSON.parse(await readFile(specPath, 'utf8'))
    const initialServices = Array.isArray(spec.services) ? spec.services : []
    let idleSleepMinutes = parseTopLevelIdleSleepMinutes(spec.idleSleepMinutes)
    if (initialServices.length === 0 && idleSleepMinutes <= 0) {
        throw new Error(
            `Activator requires positive integer idleSleepMinutes (got ${JSON.stringify(spec.idleSleepMinutes)})`,
        )
    }
    for (const serviceSpec of initialServices) {
        const serviceIdle = resolveSpecIdleSleepMinutes(
            serviceSpec,
            idleSleepMinutes,
        )
        if (serviceIdle <= 0) {
            throw new Error(
                `Activator service "${serviceSpec?.name ?? 'unknown'}" requires positive integer idleSleepMinutes (got ${JSON.stringify(serviceSpec?.idleSleepMinutes ?? spec.idleSleepMinutes)})`,
            )
        }
    }

    await mkdir(path.dirname(spec.pidFile), { recursive: true, mode: 0o700 })
    await mkdir(path.dirname(spec.logPath), { recursive: true, mode: 0o700 })

    const startedAt = new Date().toISOString()
    const controllers = new Map()
    let shuttingDown = false
    let ready = false
    let stateWriteChain = Promise.resolve()

    const persistState = () => {
        const servicesState = {}
        for (const [name, controller] of controllers.entries()) {
            servicesState[name] = controller.snapshot()
        }
        const payload = {
            name: ACTIVATOR_SERVICE_NAME,
            pid: process.pid,
            ready,
            idleSleepMinutes,
            logPath: spec.logPath,
            specPath,
            startedAt,
            updatedAt: new Date().toISOString(),
            services: servicesState,
        }
        stateWriteChain = stateWriteChain
            .then(() => writeJsonAtomic(spec.pidFile, payload))
            .catch((error) => {
                logError(
                    `Failed to persist activator state ${spec.pidFile}`,
                    error,
                )
            })
        return stateWriteChain
    }

    const ctx = {
        isShuttingDown: () => shuttingDown,
        getIdleSleepMinutes: () => idleSleepMinutes,
        persistState,
    }

    const createController = (serviceSpec) => {
        if (serviceSpec.kind === 'native') {
            return createNativeServiceController(serviceSpec, ctx)
        }
        if (serviceSpec.kind === 'proxied') {
            return createProxiedServiceController(serviceSpec, ctx)
        }
        throw new Error(
            `Unknown activator service kind "${String(serviceSpec.kind)}" for "${serviceSpec.name}"`,
        )
    }

    const shutdown = async (reason = 'SIGTERM', exitCode = 0) => {
        if (shuttingDown) return
        shuttingDown = true
        ready = false
        logInfo(
            `Received ${reason}; stopping ${controllers.size} managed service(s)...`,
        )
        await Promise.allSettled(
            [...controllers.values()].map((controller) => controller.stop()),
        )
        controllers.clear()
        await stateWriteChain.catch(() => {})
        await rm(spec.pidFile, { force: true }).catch(() => {})
        await rm(specPath, { force: true }).catch(() => {})
        logInfo('Activator stopped cleanly.')
        process.exit(exitCode)
    }

    let reloadChain = Promise.resolve()
    const reloadFromSpec = () => {
        reloadChain = reloadChain
            .then(async () => {
                if (shuttingDown) return
                const nextSpec = JSON.parse(await readFile(specPath, 'utf8'))
                if (nextSpec.idleSleepMinutes !== undefined) {
                    const parsedTopLevel = Number(nextSpec.idleSleepMinutes)
                    if (
                        Number.isInteger(parsedTopLevel) &&
                        parsedTopLevel >= 0
                    ) {
                        idleSleepMinutes = parsedTopLevel
                    }
                }
                const nextByName = new Map(
                    (nextSpec.services ?? []).map((entry) => [
                        entry.name,
                        entry,
                    ]),
                )
                for (const [name, controller] of controllers.entries()) {
                    if (!nextByName.has(name)) {
                        logInfo(`Reload: removing "${name}" from activator...`)
                        controllers.delete(name)
                        await controller.stop()
                    }
                }
                for (const [name, serviceSpec] of nextByName.entries()) {
                    const serviceIdle = resolveSpecIdleSleepMinutes(
                        serviceSpec,
                        idleSleepMinutes,
                    )
                    if (!controllers.has(name)) {
                        if (serviceIdle <= 0) {
                            logError(
                                `Reload: skipping "${name}" with invalid idleSleepMinutes (${JSON.stringify(serviceSpec?.idleSleepMinutes ?? nextSpec.idleSleepMinutes)})`,
                            )
                            continue
                        }
                        logInfo(`Reload: adding "${name}" to activator...`)
                        const controller = createController(serviceSpec)
                        await controller.arm()
                        controllers.set(name, controller)
                    } else if (serviceIdle > 0) {
                        controllers
                            .get(name)
                            ?.updateIdleSleepMinutes?.(serviceIdle)
                    }
                }
                spec = nextSpec
                if (controllers.size === 0) {
                    logInfo(
                        'Reload left 0 managed services; shutting down activator.',
                    )
                    await shutdown('empty-reload', 0)
                    return
                }
                await persistState()
            })
            .catch((error) => {
                logError('Reload from spec failed', error)
            })
    }

    process.once('SIGTERM', () => void shutdown('SIGTERM', 0))
    process.once('SIGINT', () => void shutdown('SIGINT', 0))
    process.on('SIGHUP', () => reloadFromSpec())
    process.on('uncaughtException', (error) => {
        logError('Uncaught exception in activator', error)
        void shutdown('uncaughtException', 1)
    })
    process.on('unhandledRejection', (reason) => {
        logError('Unhandled promise rejection in activator', reason)
    })

    try {
        for (const serviceSpec of spec.services ?? []) {
            const controller = createController(serviceSpec)
            await controller.arm()
            controllers.set(serviceSpec.name, controller)
        }
    } catch (error) {
        logError('Activator startup failed while arming listeners', error)
        await shutdown('startup-failure', 1)
        return
    }

    ready = true
    await persistState()
    const serviceSummary = [...controllers.entries()]
        .map(([name, controller]) => {
            const minutes = controller.snapshot().idleSleepMinutes
            return minutes ? `${name}(${minutes}m)` : name
        })
        .join(', ')
    logInfo(
        `Activator ready (PID ${process.pid}, idleSleepMinutes=${idleSleepMinutes}, services=[${serviceSummary}]).`,
    )
}

// True through a symlinked install root too (/opt/memex/current).
const isEntrypoint = import.meta.main

if (isEntrypoint) {
    const specPathArg = process.argv[2]
    if (!specPathArg) {
        process.stderr.write('Usage: node activator.mjs <spec.json>\n')
        process.exit(1)
    }
    runActivatorProcess(specPathArg).catch((error) => {
        logError('Fatal activator error', error)
        process.exit(1)
    })
}
