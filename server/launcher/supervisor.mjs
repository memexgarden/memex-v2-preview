import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, readFile, rm } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import {
    ACTIVATOR_SERVICE_NAME,
    activatorLogPath,
    activatorPidFilePath,
    activatorSpecPath,
    buildActivatorServiceSpec,
    checkProxiedBackendReady,
    readActivatorState,
} from './activator.mjs'
import {
    assertRuntimeAccess,
    withoutInstallationAccess,
} from './service-access.mjs'
import { privateWrite, readJson } from './config.mjs'
import {
    ALL_SOCKET_SLEEP_SERVICES,
    resolveIdleSleepMinutes,
    resolveServiceIdleSleepMinutes,
} from './performance.mjs'

const WATCHDOG_ENTRY_PATH = fileURLToPath(
    new URL('./watchdog.mjs', import.meta.url),
)
const ACTIVATOR_ENTRY_PATH = fileURLToPath(
    new URL('./activator.mjs', import.meta.url),
)

import {
    assertPortAvailable,
    assertServicePortsAvailable,
    isPortListeningOnLoopback,
} from './supervisor-ports.mjs'

export {
    assertPortAvailable,
    assertServicePortsAvailable,
    isPortListeningOnLoopback,
}

function servicePorts(service) {
    return [
        service.port,
        ...(Array.isArray(service.extraPorts) ? service.extraPorts : []),
    ].filter((port) => Number.isInteger(port) && port > 0)
}

// Binds a service's ports for its watchdog to hold across restarts (the local
// counterpart of a systemd socket unit). Fd order follows service.port, then
// service.extraPorts.
async function bindHeldListenSockets(service) {
    const servers = []
    try {
        for (const port of servicePorts(service)) {
            const server = net.createServer()
            await new Promise((resolve, reject) => {
                server.once('error', reject)
                server.listen(
                    { host: '127.0.0.1', port, exclusive: true },
                    () => {
                        server.off('error', reject)
                        resolve()
                    },
                )
            })
            servers.push(server)
            const fd = server._handle?.fd
            if (!Number.isInteger(fd) || fd < 0) {
                throw new Error(
                    `Node did not expose a listening socket fd for "${service.name}" on 127.0.0.1:${port}`,
                )
            }
        }
    } catch (error) {
        for (const server of servers) server.close()
        throw error
    }
    return servers
}

function pidFilePath(config, serviceName) {
    return path.join(config.pidsDir, `${serviceName}.json`)
}

function watchdogSpecPath(config, serviceName) {
    return path.join(config.pidsDir, `${serviceName}.watchdog.json`)
}

export function logFilePath(config, serviceName) {
    return path.join(config.logsDir, `${serviceName}.log`)
}

export function isPidAlive(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false
    try {
        process.kill(pid, 0)
        return true
    } catch {
        return false
    }
}

export async function readServiceState(config, serviceName) {
    const record = await readJson(pidFilePath(config, serviceName), null)
    if (!record) return null
    const alive =
        isPidAlive(record.pid) ||
        (Number.isInteger(record.supervisorPid) &&
            isPidAlive(record.supervisorPid))
    if (!alive) {
        await rm(pidFilePath(config, serviceName), { force: true }).catch(
            () => {},
        )
        await rm(watchdogSpecPath(config, serviceName), { force: true }).catch(
            () => {},
        )
        return null
    }
    return record
}

export async function waitForReady(
    service,
    { timeoutMs = 120_000, intervalMs = 500, isAlive = () => true } = {},
) {
    const deadline = Date.now() + timeoutMs
    let lastError = null
    while (Date.now() < deadline) {
        if (!isAlive()) {
            throw new Error(
                `Service "${service.name}" exited before becoming ready.`,
            )
        }
        try {
            if ((await service.ready()) && isAlive()) return
        } catch (error) {
            lastError = error
        }
        await delay(intervalMs)
    }
    throw new Error(
        `Service "${service.name}" did not become ready within ${timeoutMs}ms${lastError ? `: ${lastError.message}` : ''}`,
    )
}

export function resolveDependencyOrder(registry, requestedNames) {
    const visited = new Set()
    const visiting = new Set()
    const ordered = []

    function visit(name) {
        if (visited.has(name)) return
        if (visiting.has(name)) {
            throw new Error(`Circular service dependency involving "${name}"`)
        }
        const service = registry.get(name)
        if (!service) {
            throw new Error(
                `Unknown service "${name}". Available: ${[...registry.keys()].join(', ')}`,
            )
        }
        visiting.add(name)
        for (const dep of service.dependsOn ?? []) {
            if (requestedSet.has(dep)) visit(dep)
        }
        visiting.delete(name)
        visited.add(name)
        ordered.push(service)
    }

    const requestedSet = new Set(requestedNames)
    for (const name of requestedNames) visit(name)
    return ordered
}

export function buildChildEnv(serviceEnv) {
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

function hasAnySocketSleepService(config) {
    for (const serviceName of ALL_SOCKET_SLEEP_SERVICES) {
        if (resolveServiceIdleSleepMinutes(serviceName, config) > 0) {
            return true
        }
    }
    return false
}

export function detectSocketActivationFds(
    env = process.env,
    expectedPid = process.pid,
) {
    const rawListenFds = env.LISTEN_FDS?.trim() ?? ''
    const rawListenPid = env.LISTEN_PID?.trim() ?? ''
    if (
        /^\d+$/.test(rawListenFds) &&
        /^\d+$/.test(rawListenPid) &&
        Number(rawListenFds) >= 1 &&
        Number(rawListenPid) === expectedPid
    ) {
        return Number(rawListenFds)
    }
    return 0
}

async function spawnDetachedService(config, service, log) {
    const existing = await readServiceState(config, service.name)
    if (existing) {
        log(`${service.name} is already running (PID ${existing.pid}).`)
        return existing
    }
    assertRuntimeAccess(service.name, service.env ?? {})
    await assertServicePortsAvailable(service, config)
    if (service.beforeStart) {
        await service.beforeStart()
    }
    await mkdir(config.logsDir, { recursive: true, mode: 0o700 })
    await mkdir(config.pidsDir, { recursive: true, mode: 0o700 })
    const logPath = logFilePath(config, service.name)
    const pidPath = pidFilePath(config, service.name)

    if (service.restartOnExit) {
        const specPath = watchdogSpecPath(config, service.name)
        const spec = {
            name: service.name,
            command: service.command,
            args: service.args,
            cwd: service.cwd ?? config.repoRoot,
            env: service.env ?? {},
            logPath,
            pidFile: pidPath,
            port: service.port ?? null,
            stopSignal: service.stopSignal ?? 'SIGTERM',
            restartDelayMs: service.restartDelayMs ?? 1_000,
        }
        if (service.holdListenSockets) {
            spec.listenFdCount = servicePorts(service).length
        }
        await privateWrite(specPath, `${JSON.stringify(spec, null, 2)}\n`)
        // Bound right before the spawn so this process holds them only briefly.
        const heldSockets = service.holdListenSockets
            ? await bindHeldListenSockets(service)
            : []
        let watchdog
        try {
            watchdog = spawn(
                process.execPath,
                [WATCHDOG_ENTRY_PATH, specPath],
                {
                    cwd: service.cwd ?? config.repoRoot,
                    env: buildChildEnv({}),
                    detached: true,
                    stdio: [
                        'ignore',
                        'ignore',
                        'ignore',
                        ...heldSockets.map((server) => server._handle.fd),
                    ],
                },
            )
        } finally {
            // The watchdog now holds its own copies; this process must not
            // accept on them.
            for (const server of heldSockets) server.close()
        }
        let watchdogExited = false
        let watchdogExitCode = null
        watchdog.once('exit', (code) => {
            watchdogExited = true
            watchdogExitCode = code
        })
        watchdog.unref()

        // Wait briefly for the watchdog to spawn the service and write its PID file.
        let record = null
        const pidDeadline = Date.now() + 10_000
        // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- watchdogExited is mutated asynchronously by watchdog.once('exit') while awaiting
        while (Date.now() < pidDeadline && !watchdogExited) {
            record = await readJson(pidPath, null)
            if (record && record.supervisorPid === watchdog.pid) break
            await delay(50)
        }
        log(
            `Started ${service.name} (PID ${record?.pid ?? watchdog.pid}, watchdog ${watchdog.pid}${service.port ? `, port ${service.port}` : ''}); waiting for readiness...`,
        )
        try {
            await waitForReady(service, {
                timeoutMs: service.readyTimeoutMs ?? 120_000,
                isAlive: () => !watchdogExited && isPidAlive(watchdog.pid),
            })
            const latestRecord = (await readJson(pidPath, null)) ?? {
                name: service.name,
                pid: record?.pid ?? watchdog.pid,
                supervisorPid: watchdog.pid,
                port: service.port ?? null,
                command: service.command,
                args: service.args,
                logPath,
                startedAt: new Date().toISOString(),
            }
            log(`${service.name} ready.`)
            return latestRecord
        } catch (error) {
            const tail = await readFile(logPath, 'utf8')
                .then((text) => text.split(/\r?\n/).slice(-30).join('\n'))
                .catch(() => '')
            await stopProcessTree(watchdog.pid, 'SIGTERM').catch(() => {})
            await rm(pidPath, { force: true }).catch(() => {})
            await rm(specPath, { force: true }).catch(() => {})
            throw new Error(
                `${error.message}${watchdogExitCode !== null ? ` (exit code ${watchdogExitCode})` : ''}\n--- tail ${logPath} ---\n${tail}`,
            )
        }
    }

    const outStream = createWriteStream(logPath, { flags: 'a', mode: 0o600 })
    await new Promise((resolve, reject) => {
        outStream.once('open', resolve)
        outStream.once('error', reject)
    })

    const child = spawn(service.command, service.args, {
        cwd: service.cwd ?? config.repoRoot,
        env: buildChildEnv(service.env),
        detached: true,
        stdio: ['ignore', outStream, outStream],
    })

    let exited = false
    let exitCode = null
    child.once('exit', (code) => {
        exited = true
        exitCode = code
    })

    const record = {
        name: service.name,
        pid: child.pid,
        port: service.port ?? null,
        command: service.command,
        args: service.args,
        logPath,
        startedAt: new Date().toISOString(),
    }
    await privateWrite(pidPath, `${JSON.stringify(record, null, 2)}\n`)
    child.unref()
    outStream.close()

    log(
        `Started ${service.name} (PID ${child.pid}${service.port ? `, port ${service.port}` : ''}); waiting for readiness...`,
    )
    try {
        await waitForReady(service, {
            timeoutMs: service.readyTimeoutMs ?? 120_000,
            isAlive: () => !exited && isPidAlive(child.pid),
        })
        log(`${service.name} ready.`)
        return record
    } catch (error) {
        const tail = await readFile(logPath, 'utf8')
            .then((text) => text.split(/\r?\n/).slice(-30).join('\n'))
            .catch(() => '')
        await stopProcessTree(child.pid, service.stopSignal ?? 'SIGTERM').catch(
            () => {},
        )
        await rm(pidPath, { force: true }).catch(() => {})
        throw new Error(
            `${error.message}${exitCode !== null ? ` (exit code ${exitCode})` : ''}\n--- tail ${logPath} ---\n${tail}`,
        )
    }
}

async function stopProcessTree(pid, signal = 'SIGTERM', graceMs = 15_000) {
    if (!isPidAlive(pid)) return
    const tryKill = (target, sig) => {
        try {
            process.kill(target, sig)
            return true
        } catch {
            return false
        }
    }
    // Negative PID signals the detached process group when available.
    if (!tryKill(-pid, signal)) {
        tryKill(pid, signal)
    }
    const deadline = Date.now() + graceMs
    while (Date.now() < deadline) {
        if (!isPidAlive(pid)) return
        await delay(200)
    }
    if (!tryKill(-pid, 'SIGKILL')) {
        tryKill(pid, 'SIGKILL')
    }
    const killDeadline = Date.now() + 3_000
    while (Date.now() < killDeadline && isPidAlive(pid)) {
        await delay(100)
    }
}

async function ensureActivatorForServices(
    config,
    services,
    idleSleepMinutes,
    log,
) {
    const existingActivator = await readActivatorState(config)
    const specsToAdd = []
    const alreadyManaged = []

    for (const service of services) {
        const existingManaged = existingActivator?.services?.[service.name]
        if (existingManaged) {
            log(
                `${service.name} is already managed by activator (PID ${existingActivator.pid}, state=${existingManaged.state}).`,
            )
            alreadyManaged.push({
                name: service.name,
                pid: existingManaged.pid ?? null,
                activatorPid: existingActivator.pid,
                port: existingManaged.listenPort ?? service.port ?? null,
                logPath: logFilePath(config, service.name),
            })
            continue
        }

        const existingStandalone = await readServiceState(config, service.name)
        if (existingStandalone) {
            throw new Error(
                `Cannot arm "${service.name}" in idle-sleep activator: standalone process (PID ${existingStandalone.pid}) is already running. Stop it first.`,
            )
        }

        const serviceIdleSleepMinutes = resolveServiceIdleSleepMinutes(
            service.name,
            config,
        )
        const serviceSpec = buildActivatorServiceSpec(
            config,
            service,
            serviceIdleSleepMinutes,
        )
        const portsToCheck = [
            serviceSpec.listenPort,
            serviceSpec.backendPort,
            ...(Array.isArray(service.extraPorts) ? service.extraPorts : []),
        ].filter(
            (port, index, list) =>
                Number.isInteger(port) &&
                port > 0 &&
                list.indexOf(port) === index,
        )
        for (const port of portsToCheck) {
            await assertPortAvailable(port, service.name, config)
        }
        if (service.beforeStart) {
            await service.beforeStart()
        }
        specsToAdd.push(serviceSpec)
    }

    if (specsToAdd.length === 0) {
        return alreadyManaged
    }

    await mkdir(config.logsDir, { recursive: true, mode: 0o700 })
    await mkdir(config.pidsDir, { recursive: true, mode: 0o700 })
    const specPath = activatorSpecPath(config)
    const pidPath = activatorPidFilePath(config)
    const logPath = activatorLogPath(config)

    const addedNames = specsToAdd.map((entry) => entry.name)
    let activatorRecord = null

    if (existingActivator) {
        const currentSpec = await readJson(specPath, null)
        const existingSpecs = Array.isArray(currentSpec?.services)
            ? currentSpec.services
            : []
        const mergedByName = new Map(
            existingSpecs.map((entry) => [
                entry.name,
                entry.idleSleepMinutes !== undefined
                    ? entry
                    : currentSpec?.idleSleepMinutes > 0
                      ? {
                            ...entry,
                            idleSleepMinutes: currentSpec.idleSleepMinutes,
                        }
                      : entry,
            ]),
        )
        for (const entry of specsToAdd) {
            mergedByName.set(entry.name, entry)
        }
        const nextSpec = {
            pidFile: pidPath,
            logPath,
            idleSleepMinutes,
            services: [...mergedByName.values()],
        }
        await privateWrite(specPath, `${JSON.stringify(nextSpec, null, 2)}\n`)
        try {
            process.kill(existingActivator.pid, 'SIGHUP')
        } catch (error) {
            throw new Error(
                `Failed to signal idle-sleep activator (PID ${existingActivator.pid}) to reload: ${error instanceof Error ? error.message : String(error)}`,
            )
        }

        const deadline = Date.now() + 15_000
        while (Date.now() < deadline) {
            if (!isPidAlive(existingActivator.pid)) {
                break
            }
            const state = await readJson(pidPath, null)
            if (
                state &&
                state.pid === existingActivator.pid &&
                state.ready === true &&
                addedNames.every((name) => Boolean(state.services?.[name]))
            ) {
                activatorRecord = state
                break
            }
            await delay(50)
        }

        if (!activatorRecord) {
            const tail = await readFile(logPath, 'utf8')
                .then((text) => text.split(/\r?\n/).slice(-30).join('\n'))
                .catch(() => '')
            throw new Error(
                `Idle-sleep activator (PID ${existingActivator.pid}) did not arm [${addedNames.join(', ')}] within 15000ms.\n--- tail ${logPath} ---\n${tail}`,
            )
        }
    } else {
        const spec = {
            pidFile: pidPath,
            logPath,
            idleSleepMinutes,
            services: specsToAdd,
        }
        await privateWrite(specPath, `${JSON.stringify(spec, null, 2)}\n`)

        const outStream = createWriteStream(logPath, {
            flags: 'a',
            mode: 0o600,
        })
        await new Promise((resolve, reject) => {
            outStream.once('open', resolve)
            outStream.once('error', reject)
        })

        const child = spawn(
            process.execPath,
            [ACTIVATOR_ENTRY_PATH, specPath],
            {
                cwd: config.repoRoot,
                env: buildChildEnv({}),
                detached: true,
                stdio: ['ignore', outStream, outStream],
            },
        )

        let exited = false
        let exitCode = null
        child.once('exit', (code) => {
            exited = true
            exitCode = code
        })
        child.unref()
        outStream.close()

        const deadline = Date.now() + 15_000
        // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- exited is mutated asynchronously by child.once('exit') while awaiting
        while (Date.now() < deadline && !exited) {
            const state = await readJson(pidPath, null)
            if (
                state &&
                state.pid === child.pid &&
                state.ready === true &&
                addedNames.every((name) => Boolean(state.services?.[name]))
            ) {
                activatorRecord = state
                break
            }
            await delay(50)
        }

        if (!activatorRecord) {
            const tail = await readFile(logPath, 'utf8')
                .then((text) => text.split(/\r?\n/).slice(-30).join('\n'))
                .catch(() => '')
            await stopProcessTree(child.pid, 'SIGTERM').catch(() => {})
            await rm(pidPath, { force: true }).catch(() => {})
            await rm(specPath, { force: true }).catch(() => {})
            throw new Error(
                `Idle-sleep activator failed to arm [${addedNames.join(', ')}]${exitCode !== null ? ` (exit code ${exitCode})` : ''}.\n--- tail ${logPath} ---\n${tail}`,
            )
        }
    }

    log(
        `Armed idle-sleep activator (PID ${activatorRecord.pid}): ${specsToAdd.map((entry) => `${entry.name}:${entry.listenPort}(${entry.idleSleepMinutes ?? idleSleepMinutes}m)`).join(', ')}.`,
    )

    return [
        ...alreadyManaged,
        ...specsToAdd.map((entry) => ({
            name: entry.name,
            pid: activatorRecord.services?.[entry.name]?.pid ?? null,
            activatorPid: activatorRecord.pid,
            port: entry.listenPort,
            logPath: entry.logPath,
        })),
    ]
}

export async function startServices({
    config,
    registry,
    targets,
    foreground = false,
    noDeps = false,
    log = (line) => process.stdout.write(`[launcher] ${line}\n`),
}) {
    const requested =
        !targets || targets.length === 0 || targets.includes('all')
            ? [...registry.keys()]
            : targets
    const ordered = noDeps
        ? requested.map((name) => {
              const service = registry.get(name)
              if (!service) {
                  throw new Error(
                      `Unknown service "${name}". Available: ${[...registry.keys()].join(', ')}`,
                  )
              }
              return service
          })
        : resolveDependencyOrder(registry, requested)

    if (!foreground) {
        const idleSleepMinutes = resolveIdleSleepMinutes(config)
        const sleepingServices = ordered.filter(
            (service) =>
                ALL_SOCKET_SLEEP_SERVICES.has(service.name) &&
                resolveServiceIdleSleepMinutes(service.name, config) > 0,
        )

        if (sleepingServices.length === 0) {
            const started = []
            for (const service of ordered) {
                started.push(await spawnDetachedService(config, service, log))
            }
            return started
        }

        const sleepingNames = new Set(
            sleepingServices.map((service) => service.name),
        )
        const dependsOnSleeping = (service, seen = new Set()) => {
            if (seen.has(service.name)) return false
            seen.add(service.name)
            for (const depName of service.dependsOn ?? []) {
                if (sleepingNames.has(depName)) return true
                const dep = registry.get(depName)
                if (dep && dependsOnSleeping(dep, seen)) return true
            }
            return false
        }

        const preActivatorServices = []
        const postActivatorServices = []
        for (const service of ordered) {
            if (sleepingNames.has(service.name)) continue
            if (dependsOnSleeping(service)) {
                postActivatorServices.push(service)
            } else {
                preActivatorServices.push(service)
            }
        }

        const started = []
        for (const service of preActivatorServices) {
            started.push(await spawnDetachedService(config, service, log))
        }
        const armed = await ensureActivatorForServices(
            config,
            sleepingServices,
            idleSleepMinutes,
            log,
        )
        started.push(...armed)
        for (const service of postActivatorServices) {
            started.push(await spawnDetachedService(config, service, log))
        }
        return started
    }

    // Foreground supervision mode (used by Railway single-service containers,
    // systemd units, and interactive local debugging).
    const children = []
    const sidecarController = new AbortController()
    const sidecarPromises = []
    let shuttingDown = false

    const isChildRunning = (child) =>
        child.pid !== undefined &&
        child.exitCode === null &&
        child.signalCode === null

    let shutdownPromise
    const shutdown = (reason) => {
        if (shutdownPromise) return shutdownPromise
        shuttingDown = true
        sidecarController.abort()
        shutdownPromise = (async () => {
            log(`Stopping ${children.length} service(s) after ${reason}.`)
            for (const { service, child } of children.toReversed()) {
                if (isChildRunning(child) && !child.killed) {
                    child.kill(service.stopSignal ?? 'SIGTERM')
                }
            }
            const deadline = Date.now() + 15_000
            while (
                Date.now() < deadline &&
                children.some(({ child }) => isChildRunning(child))
            ) {
                await delay(150)
            }
            for (const { child } of children) {
                if (isChildRunning(child)) child.kill('SIGKILL')
            }
        })()
        return shutdownPromise
    }

    const onSignal = (signal) => {
        void shutdown(signal)
    }
    process.once('SIGINT', onSignal)
    process.once('SIGTERM', onSignal)

    let failureExitCode = 0
    try {
        const socketActivationFds =
            ordered.length === 1
                ? detectSocketActivationFds(process.env, process.pid)
                : 0

        for (const service of ordered) {
            if (shuttingDown) break
            if (socketActivationFds === 0) {
                await assertServicePortsAvailable(service, config)
            }
            if (service.beforeStart) {
                await service.beforeStart()
            }
            if (shuttingDown) break
            const childEnv = buildChildEnv(service.env)
            assertRuntimeAccess(service.name, childEnv)
            const spawnCommand =
                socketActivationFds > 0 ? '/bin/sh' : service.command
            const spawnArgs =
                socketActivationFds > 0
                    ? [
                          '-c',
                          'export LISTEN_PID=$$; exec "$@"',
                          '--',
                          service.command,
                          ...service.args,
                      ]
                    : service.args
            const child = spawn(spawnCommand, spawnArgs, {
                cwd: service.cwd ?? config.repoRoot,
                env: childEnv,
                stdio:
                    socketActivationFds > 0
                        ? [
                              'inherit',
                              'inherit',
                              'inherit',
                              ...Array(socketActivationFds).fill('inherit'),
                          ]
                        : ordered.length === 1
                          ? 'inherit'
                          : ['ignore', 'pipe', 'pipe'],
            })
            const entry = { service, child }
            children.push(entry)
            await once(child, 'spawn')

            if (ordered.length > 1) {
                const pipeLines = (stream, target) => {
                    let buffer = ''
                    stream.on('data', (chunk) => {
                        buffer += chunk.toString('utf8')
                        const lines = buffer.split(/\r?\n/)
                        buffer = lines.pop() ?? ''
                        for (const line of lines) {
                            target.write(`[${service.name}] ${line}\n`)
                        }
                    })
                    stream.on('end', () => {
                        if (buffer) {
                            target.write(`[${service.name}] ${buffer}\n`)
                        }
                    })
                }
                pipeLines(child.stdout, process.stdout)
                pipeLines(child.stderr, process.stderr)
            }

            if (typeof service.sidecar === 'function') {
                sidecarPromises.push(
                    Promise.resolve(
                        service.sidecar({
                            signal: sidecarController.signal,
                            log,
                        }),
                    ).catch((error) => {
                        if (!sidecarController.signal.aborted) {
                            log(
                                `Sidecar for "${service.name}" failed: ${error instanceof Error ? error.message : String(error)}`,
                            )
                        }
                    }),
                )
            }

            const allowCleanExit =
                ordered.length === 1 &&
                (socketActivationFds > 0 ||
                    Number(childEnv.MEMEX_IDLE_SLEEP_MINUTES) > 0)
            child.once('exit', (code, signal) => {
                if (!shuttingDown) {
                    if (allowCleanExit && code === 0 && !signal) {
                        log(
                            `Service "${service.name}" exited cleanly (code=0).`,
                        )
                        shuttingDown = true
                        sidecarController.abort()
                        return
                    }
                    failureExitCode = code || 1
                    log(
                        `Service "${service.name}" exited unexpectedly (code=${code}, signal=${signal}).`,
                    )
                    void shutdown('SIGTERM')
                }
            })

            if (ordered.length > 1) {
                await waitForReady(service, {
                    timeoutMs: service.readyTimeoutMs ?? 120_000,
                    isAlive: () => isChildRunning(child),
                })
                log(`${service.name} ready.`)
            }
        }

        await Promise.all(
            children.map(
                ({ child }) =>
                    new Promise((resolve) => {
                        if (isChildRunning(child)) child.once('exit', resolve)
                        else resolve()
                    }),
            ),
        )
        await shutdownPromise
        sidecarController.abort()
        await Promise.allSettled(sidecarPromises)
    } catch (error) {
        await shutdown('a startup failure')
        await Promise.allSettled(sidecarPromises)
        throw error
    } finally {
        process.off('SIGINT', onSignal)
        process.off('SIGTERM', onSignal)
    }

    if (failureExitCode !== 0) {
        process.exitCode = failureExitCode
    }
    return []
}

export async function stopServices({
    config,
    registry,
    targets,
    log = (line) => process.stdout.write(`[launcher] ${line}\n`),
}) {
    const isAll = !targets || targets.length === 0 || targets.includes('all')
    const stopActivatorExplicitly =
        !isAll && targets.includes(ACTIVATOR_SERVICE_NAME)
    const serviceTargets = isAll
        ? [...registry.keys()]
        : targets.filter((name) => name !== ACTIVATOR_SERVICE_NAME)
    const ordered =
        serviceTargets.length > 0
            ? resolveDependencyOrder(registry, serviceTargets).toReversed()
            : []

    const activatorState = await readActivatorState(config)
    if (activatorState) {
        if (isAll || stopActivatorExplicitly) {
            const managedNames = Object.keys(activatorState.services ?? {})
            log(
                `Stopping ${ACTIVATOR_SERVICE_NAME} (PID ${activatorState.pid}${managedNames.length > 0 ? `, managing: ${managedNames.join(', ')}` : ''})...`,
            )
            await stopProcessTree(activatorState.pid, 'SIGTERM', 20_000)
            await rm(activatorPidFilePath(config), { force: true }).catch(
                () => {},
            )
            await rm(activatorSpecPath(config), { force: true }).catch(() => {})
            log(`${ACTIVATOR_SERVICE_NAME} stopped.`)
        } else {
            const managedToStop = ordered.filter((service) =>
                Boolean(activatorState.services?.[service.name]),
            )
            if (managedToStop.length > 0) {
                const removeNames = new Set(
                    managedToStop.map((service) => service.name),
                )
                const specPath = activatorSpecPath(config)
                const currentSpec = await readJson(specPath, null)
                const remainingSpecs = (currentSpec?.services ?? []).filter(
                    (entry) => !removeNames.has(entry.name),
                )

                if (remainingSpecs.length === 0) {
                    log(
                        `Stopping ${ACTIVATOR_SERVICE_NAME} (PID ${activatorState.pid}) after removing [${[...removeNames].join(', ')}]...`,
                    )
                    await stopProcessTree(activatorState.pid, 'SIGTERM', 20_000)
                    await rm(activatorPidFilePath(config), {
                        force: true,
                    }).catch(() => {})
                    await rm(specPath, { force: true }).catch(() => {})
                    log(`${ACTIVATOR_SERVICE_NAME} stopped.`)
                } else {
                    const nextSpec = {
                        ...currentSpec,
                        services: remainingSpecs,
                    }
                    await privateWrite(
                        specPath,
                        `${JSON.stringify(nextSpec, null, 2)}\n`,
                    )
                    try {
                        process.kill(activatorState.pid, 'SIGHUP')
                    } catch {
                        // Activator exited concurrently; handled below.
                    }
                    const deadline = Date.now() + 20_000
                    let confirmed = false
                    while (Date.now() < deadline) {
                        const state = await readActivatorState(config)
                        if (
                            state?.pid === activatorState.pid &&
                            [...removeNames].every(
                                (name) => !state.services?.[name],
                            )
                        ) {
                            confirmed = true
                            break
                        }
                        if (!isPidAlive(activatorState.pid)) break
                        await delay(100)
                    }
                    if (confirmed) {
                        for (const name of removeNames) {
                            await rm(pidFilePath(config, name), {
                                force: true,
                            }).catch(() => {})
                            log(`${name} stopped (removed from activator).`)
                        }
                    } else if (isPidAlive(activatorState.pid)) {
                        throw new Error(
                            `Timed out waiting for the activator to remove ${[...removeNames].join(', ')}.`,
                        )
                    }
                }
            }
        }
    }

    for (const service of ordered) {
        const record = await readServiceState(config, service.name)
        if (!record) continue
        if (Number.isInteger(record.supervisorPid)) {
            log(
                `Stopping ${service.name} (PID ${record.pid}, watchdog ${record.supervisorPid})...`,
            )
            await stopProcessTree(record.supervisorPid, 'SIGTERM')
            if (isPidAlive(record.pid)) {
                await stopProcessTree(
                    record.pid,
                    service.stopSignal ?? 'SIGTERM',
                )
            }
        } else {
            log(`Stopping ${service.name} (PID ${record.pid})...`)
            await stopProcessTree(record.pid, service.stopSignal ?? 'SIGTERM')
        }
        await rm(pidFilePath(config, service.name), { force: true }).catch(
            () => {},
        )
        await rm(watchdogSpecPath(config, service.name), { force: true }).catch(
            () => {},
        )
        log(`${service.name} stopped.`)
    }
}

export async function getServicesStatus({ config, registry }) {
    const rows = []
    const activatorState = await readActivatorState(config)
    for (const service of registry.values()) {
        const managed = activatorState?.services?.[service.name] ?? null
        if (managed) {
            const managedState = managed.state || 'sleeping'
            const managedPid =
                Number.isInteger(managed.pid) && isPidAlive(managed.pid)
                    ? managed.pid
                    : null
            if (managedState === 'sleeping') {
                rows.push({
                    name: service.name,
                    state: 'sleeping',
                    healthy: true,
                    pid: null,
                    activatorPid: activatorState.pid,
                    port: managed.listenPort ?? service.port ?? null,
                    ...(managed.backendPort
                        ? { backendPort: managed.backendPort }
                        : {}),
                    logPath: logFilePath(config, service.name),
                })
                continue
            }
            if (managedState === 'starting' || managedState === 'stopping') {
                rows.push({
                    name: service.name,
                    state: managedState,
                    healthy: false,
                    pid: managedPid,
                    activatorPid: activatorState.pid,
                    port: managed.listenPort ?? service.port ?? null,
                    ...(managed.backendPort
                        ? { backendPort: managed.backendPort }
                        : {}),
                    logPath: logFilePath(config, service.name),
                })
                continue
            }
            if (managedState === 'running' && managedPid !== null) {
                let healthy = false
                try {
                    healthy =
                        managed.kind === 'proxied' && managed.readyCheck
                            ? Boolean(
                                  await checkProxiedBackendReady(
                                      managed.readyCheck,
                                  ),
                              )
                            : Boolean(await service.ready())
                } catch {
                    healthy = false
                }
                rows.push({
                    name: service.name,
                    state: 'running',
                    healthy,
                    pid: managedPid,
                    activatorPid: activatorState.pid,
                    port: managed.listenPort ?? service.port ?? null,
                    ...(managed.backendPort
                        ? { backendPort: managed.backendPort }
                        : {}),
                    logPath: logFilePath(config, service.name),
                })
                continue
            }
            rows.push({
                name: service.name,
                state: managedState === 'error' ? 'error' : 'stopped',
                healthy: false,
                pid: managedPid,
                activatorPid: activatorState.pid,
                port: managed.listenPort ?? service.port ?? null,
                ...(managed.backendPort
                    ? { backendPort: managed.backendPort }
                    : {}),
                ...(managed.error ? { error: managed.error } : {}),
                logPath: logFilePath(config, service.name),
            })
            continue
        }

        const record = await readServiceState(config, service.name)
        const running = Boolean(record)
        let healthy = false
        if (running) {
            try {
                healthy = Boolean(await service.ready())
            } catch {
                healthy = false
            }
        }
        rows.push({
            name: service.name,
            state: running ? 'running' : 'stopped',
            healthy: running ? healthy : false,
            pid: record?.pid ?? null,
            port: service.port ?? null,
            logPath: logFilePath(config, service.name),
        })
    }

    if (activatorState || hasAnySocketSleepService(config)) {
        const running = Boolean(activatorState)
        const managedStates = Object.values(activatorState?.services ?? {})
        const healthy =
            running &&
            activatorState.ready === true &&
            !managedStates.some((entry) => entry?.state === 'error')
        rows.push({
            name: ACTIVATOR_SERVICE_NAME,
            state: running ? 'running' : 'stopped',
            healthy,
            pid: activatorState?.pid ?? null,
            port: null,
            logPath: activatorLogPath(config),
        })
    }

    return rows
}

export async function tailServiceLogs({
    config,
    serviceName,
    follow = false,
    lines = 80,
}) {
    const logPath = logFilePath(config, serviceName)
    if (!existsSync(logPath)) {
        throw new Error(`No log file found for "${serviceName}" at ${logPath}`)
    }
    const args = ['-n', String(lines), ...(follow ? ['-f'] : []), logPath]
    const child = spawn('tail', args, { stdio: 'inherit' })
    await new Promise((resolve, reject) => {
        child.once('error', reject)
        child.once('exit', resolve)
    })
}
