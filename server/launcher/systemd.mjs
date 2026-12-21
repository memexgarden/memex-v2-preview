import { spawn } from 'node:child_process'
import { access, mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import {
    resolveIdleSleepMinutes,
    resolveServiceIdleSleepMinutes,
} from './performance.mjs'
import { resolveDependencyOrder } from './supervisor.mjs'

export const DEFAULT_SYSTEMD_UNIT_DIR = '/etc/systemd/system'
export const DEFAULT_SYSTEMD_ENV_FILE = '/etc/memex/memex.env'
export const SYSTEMD_SOCKET_PROXYD_BIN =
    '/usr/lib/systemd/systemd-socket-proxyd'

const NATIVE_SOCKET_SLEEP_SERVICES = new Set(['workers', 'provider-runtime'])
const PROXIED_SOCKET_SLEEP_SERVICES = new Set([
    'qdrant',
    'realtime',
    'rest',
    'object-storage',
])
const ALL_SOCKET_SLEEP_SERVICES = new Set([
    ...NATIVE_SOCKET_SLEEP_SERVICES,
    ...PROXIED_SOCKET_SLEEP_SERVICES,
])

const PROXIED_BACKEND_PORT_SPECS = {
    qdrant: {
        envKey: 'MEMEX_QDRANT_BACKEND_PORT',
        base: 16333,
        servicePortEnv: 'QDRANT_PORT',
    },
    realtime: {
        envKey: 'MEMEX_REALTIME_BACKEND_PORT',
        base: 14000,
        servicePortEnv: 'REALTIME_INTERNAL_PORT',
    },
    rest: {
        envKey: 'MEMEX_REST_BACKEND_PORT',
        base: 13000,
        servicePortEnv: 'PGRST_SERVER_PORT',
    },
    'object-storage': {
        envKey: 'MEMEX_OBJECT_STORAGE_BACKEND_PORT',
        base: 17070,
        servicePortEnv: 'MEMEX_OBJECT_STORAGE_PORT',
    },
}

function unitNameForService(serviceName) {
    return `memex-${serviceName}.service`
}

function socketUnitNameForService(serviceName) {
    return `memex-${serviceName}.socket`
}

function proxyUnitNameForService(serviceName) {
    return `memex-${serviceName}-proxy.service`
}

function dependencyUnitForService(serviceName, idleSleepMinutesForService) {
    const minutes =
        typeof idleSleepMinutesForService === 'function'
            ? idleSleepMinutesForService(serviceName)
            : Number(idleSleepMinutesForService ?? 0)
    if (minutes > 0 && ALL_SOCKET_SLEEP_SERVICES.has(serviceName)) {
        return socketUnitNameForService(serviceName)
    }
    return unitNameForService(serviceName)
}

function resolveSystemdServiceIdleSleepMinutes(serviceName, config) {
    if (config?.mode !== 'self-hosted') return 0
    return resolveServiceIdleSleepMinutes(serviceName, config)
}

function resolveSocketListenPort(serviceName, config) {
    if (serviceName === 'qdrant') return config.ports.qdrant
    if (serviceName === 'realtime') return config.ports.realtimeInternal
    if (serviceName === 'rest') return config.ports.rest
    if (serviceName === 'object-storage') return config.ports.objectStorage
    if (serviceName === 'workers') return config.ports.workers
    if (serviceName === 'provider-runtime') return config.ports.providerRuntime
    throw new Error(
        `No socket listen port defined for service "${serviceName}"`,
    )
}

function resolveProxiedBackendPort(serviceName, config, publicPort) {
    const spec = PROXIED_BACKEND_PORT_SPECS[serviceName]
    const rawOverride = config?.env?.[spec.envKey]?.trim()
    if (rawOverride) {
        const parsed = Number(rawOverride)
        if (
            !Number.isInteger(parsed) ||
            parsed < 1 ||
            parsed > 65535 ||
            parsed === publicPort
        ) {
            throw new Error(
                `Invalid ${spec.envKey}: ${rawOverride} (must be 1..65535 and distinct from ${publicPort})`,
            )
        }
        return parsed
    }
    const offsetPort = spec.base + (config?.portOffset ?? 0)
    return offsetPort === publicPort ? publicPort + 10000 : offsetPort
}

function quoteSystemdArg(value) {
    const str = String(value)
    if (/^[A-Za-z0-9_./:@=+-]+$/.test(str)) return str
    return `"${str.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

function formatExecStart(parts) {
    return parts.map(quoteSystemdArg).join(' ')
}

function renderTargetUnit(serviceNames, idleSleepMinutesForService = () => 0) {
    const serviceUnits = serviceNames.map((name) =>
        dependencyUnitForService(name, idleSleepMinutesForService),
    )
    return [
        '[Unit]',
        'Description=Memex Native Self-Hosted Stack',
        `After=network-online.target memex-prepare.service`,
        `Wants=network-online.target memex-pgbackrest.timer`,
        `Requires=memex-prepare.service ${serviceUnits.join(' ')}`,
        '',
        '[Install]',
        'WantedBy=multi-user.target',
        '',
    ].join('\n')
}

function renderPrepareUnit({
    nodeBin,
    cliPath,
    repoRoot,
    envFile,
    user,
    group,
}) {
    const execStart = formatExecStart([
        nodeBin,
        cliPath,
        'prepare',
        '--mode',
        'self-hosted',
        '--skip-seed',
        '--env-file',
        envFile,
    ])
    return [
        '[Unit]',
        'Description=Memex Stack Prepare (Postgres init, Realtime schemas, SQL migrations)',
        'After=network-online.target',
        'Wants=network-online.target',
        'PartOf=memex.target',
        '',
        '[Service]',
        'Type=oneshot',
        'RemainAfterExit=yes',
        `User=${user}`,
        `Group=${group}`,
        `WorkingDirectory=${repoRoot}`,
        `EnvironmentFile=${envFile}`,
        `ExecStart=${execStart}`,
        'TimeoutStartSec=300s',
        '',
        '[Install]',
        'WantedBy=memex.target',
        '',
    ].join('\n')
}

function renderSocketUnit(
    serviceName,
    { listenPort, listenPorts = [listenPort], targetService },
) {
    return [
        '[Unit]',
        `Description=Memex ${serviceName} socket`,
        'PartOf=memex.target',
        '',
        '[Socket]',
        ...listenPorts.map((port) => `ListenStream=127.0.0.1:${port}`),
        `Service=${targetService}`,
        '',
        '[Install]',
        'WantedBy=sockets.target memex.target',
        '',
    ].join('\n')
}

function renderSocketProxyServiceUnit(
    serviceName,
    { user, group, backendPort, idleSleepMinutes },
) {
    const backendUnit = unitNameForService(serviceName)
    const socketUnit = socketUnitNameForService(serviceName)
    const execStart = formatExecStart([
        SYSTEMD_SOCKET_PROXYD_BIN,
        `--exit-idle-time=${idleSleepMinutes}m`,
        `127.0.0.1:${backendPort}`,
    ])
    return [
        '[Unit]',
        `Description=Memex ${serviceName} idle socket proxy`,
        `Requires=${backendUnit} ${socketUnit}`,
        `BindsTo=${backendUnit}`,
        `After=${backendUnit} ${socketUnit}`,
        'PartOf=memex.target',
        '',
        '[Service]',
        'Type=simple',
        `User=${user}`,
        `Group=${group}`,
        `ExecStart=${execStart}`,
        'PrivateTmp=yes',
        'PrivateDevices=yes',
        '',
    ].join('\n')
}

function renderServiceUnit(
    service,
    {
        nodeBin,
        cliPath,
        execScriptPath,
        repoRoot,
        envFile,
        user,
        group,
        activeSet,
        getIdleSleepMinutes = null,
        idleSleepMinutes = 0,
        backendPort = null,
        // Core with idle sleep: memex-core.socket holds its listening sockets
        // and core restarts itself when idle after use.
        holdsListenSockets = false,
    },
) {
    const resolveMinutes =
        typeof getIdleSleepMinutes === 'function'
            ? getIdleSleepMinutes
            : () => idleSleepMinutes
    const serviceIdleSleepMinutes = resolveMinutes(service.name)
    const isNativeSocketSleep =
        serviceIdleSleepMinutes > 0 &&
        NATIVE_SOCKET_SLEEP_SERVICES.has(service.name)
    const isProxiedSocketSleep =
        serviceIdleSleepMinutes > 0 &&
        PROXIED_SOCKET_SLEEP_SERVICES.has(service.name)
    const depUnits = (service.dependsOn ?? [])
        .filter((dep) => activeSet.has(dep))
        .map((dep) => dependencyUnitForService(dep, resolveMinutes))
    const afterUnits = [
        'network-online.target',
        'memex-prepare.service',
        ...depUnits,
        ...(isNativeSocketSleep || holdsListenSockets
            ? [socketUnitNameForService(service.name)]
            : []),
    ]
    const requiresUnits = [
        'memex-prepare.service',
        ...depUnits,
        ...(isNativeSocketSleep || holdsListenSockets
            ? [socketUnitNameForService(service.name)]
            : []),
    ]
    const execStart = formatExecStart([
        '/bin/sh',
        execScriptPath,
        service.name,
        '--mode',
        'self-hosted',
        '--env-file',
        envFile,
        '--node-bin',
        nodeBin,
    ])
    const execStartPost = isProxiedSocketSleep
        ? formatExecStart([
              nodeBin,
              cliPath,
              'wait-ready',
              service.name,
              '--mode',
              'self-hosted',
              '--env-file',
              envFile,
          ])
        : null

    const isPostgres = service.name === 'postgres'
    const isGateway = service.name === 'gateway'
    const isCore = service.name === 'core'
    const backendSpec = isProxiedSocketSleep
        ? PROXIED_BACKEND_PORT_SPECS[service.name]
        : null

    const lines = [
        '[Unit]',
        `Description=Memex ${service.name} service`,
        `After=${afterUnits.join(' ')}`,
        `Requires=${requiresUnits.join(' ')}`,
        ...(isProxiedSocketSleep
            ? [
                  `PartOf=${proxyUnitNameForService(service.name)} memex.target`,
                  'StopWhenUnneeded=yes',
              ]
            : ['PartOf=memex.target']),
        '',
        '[Service]',
        'Type=simple',
        `User=${user}`,
        `Group=${group}`,
        `WorkingDirectory=${repoRoot}`,
        `EnvironmentFile=${envFile}`,
        ...(backendSpec && backendPort !== null
            ? [`Environment=${backendSpec.servicePortEnv}=${backendPort}`]
            : []),
        `ExecStart=${execStart}`,
        ...(execStartPost ? [`ExecStartPost=${execStartPost}`] : []),
        // A clean idle exit of core must restart it too.
        `Restart=${holdsListenSockets ? 'always' : 'on-failure'}`,
        `RestartSec=${isCore ? '2s' : '5s'}`,
        `TimeoutStopSec=${isPostgres ? '120s' : '30s'}`,
        ...(isPostgres ? ['KillSignal=SIGINT'] : []),
        ...(isGateway
            ? [
                  'AmbientCapabilities=CAP_NET_BIND_SERVICE',
                  'CapabilityBoundingSet=CAP_NET_BIND_SERVICE',
              ]
            : []),
        'LimitNOFILE=65536',
        '',
        ...(!isNativeSocketSleep && !isProxiedSocketSleep
            ? ['[Install]', 'WantedBy=memex.target', '']
            : []),
    ]
    return lines.join('\n')
}

function renderPgBackRestServiceUnit({
    nodeBin,
    cliPath,
    repoRoot,
    envFile,
    user,
    group,
}) {
    const execStart = formatExecStart([
        nodeBin,
        cliPath,
        'backup',
        'run',
        '--mode',
        'self-hosted',
        '--env-file',
        envFile,
    ])
    return [
        '[Unit]',
        'Description=Memex pgBackRest Backup Run (self-hosted cloud PITR)',
        'After=network-online.target memex-postgres.service',
        'Requires=memex-postgres.service',
        '',
        '[Service]',
        'Type=oneshot',
        `User=${user}`,
        `Group=${group}`,
        `WorkingDirectory=${repoRoot}`,
        `EnvironmentFile=${envFile}`,
        `ExecStart=${execStart}`,
        'TimeoutStartSec=3600s',
        '',
    ].join('\n')
}

function renderPgBackRestTimerUnit() {
    return [
        '[Unit]',
        'Description=Memex pgBackRest Scheduled Backup Check (every 15 minutes)',
        'PartOf=memex.target',
        '',
        '[Timer]',
        'OnBootSec=2min',
        'OnUnitActiveSec=15min',
        'Persistent=true',
        'Unit=memex-pgbackrest.service',
        '',
        '[Install]',
        'WantedBy=timers.target memex.target',
        '',
    ].join('\n')
}

export function renderSystemdUnits({
    config,
    registry,
    services = null,
    envFile = DEFAULT_SYSTEMD_ENV_FILE,
    user = 'memex',
    group = user,
    nodeBin = config.nodeBin,
    repoRoot = config.repoRoot,
}) {
    const requested =
        Array.isArray(services) && services.length > 0
            ? services
            : [...registry.keys()]
    const ordered = resolveDependencyOrder(registry, requested)
    const activeNames = ordered.map((service) => service.name)
    const activeSet = new Set(activeNames)
    const getIdleSleepMinutes = (serviceName) =>
        resolveSystemdServiceIdleSleepMinutes(serviceName, config)
    const coreIdleSleepMinutes =
        config?.mode === 'self-hosted' ? resolveIdleSleepMinutes(config) : 0
    const cliPath = path.join(repoRoot, 'server/launcher/cli.mjs')
    const execScriptPath = path.join(repoRoot, 'server/launcher/exec.sh')
    const shared = {
        nodeBin,
        cliPath,
        execScriptPath,
        repoRoot,
        envFile,
        user,
        group,
    }

    const units = new Map()
    units.set(
        'memex.target',
        renderTargetUnit(activeNames, getIdleSleepMinutes),
    )
    units.set('memex-prepare.service', renderPrepareUnit(shared))
    for (const service of ordered) {
        if (service.name === 'core' && coreIdleSleepMinutes > 0) {
            // Fd order must match core's module order (core.mjs checks it).
            units.set(
                socketUnitNameForService(service.name),
                renderSocketUnit(service.name, {
                    listenPorts: [service.port, ...(service.extraPorts ?? [])],
                    targetService: unitNameForService(service.name),
                }),
            )
            units.set(
                unitNameForService(service.name),
                renderServiceUnit(service, {
                    ...shared,
                    activeSet,
                    getIdleSleepMinutes,
                    holdsListenSockets: true,
                }),
            )
            continue
        }
        const serviceIdleSleepMinutes = getIdleSleepMinutes(service.name)
        if (
            serviceIdleSleepMinutes > 0 &&
            NATIVE_SOCKET_SLEEP_SERVICES.has(service.name)
        ) {
            const listenPort = resolveSocketListenPort(service.name, config)
            units.set(
                socketUnitNameForService(service.name),
                renderSocketUnit(service.name, {
                    listenPort,
                    targetService: unitNameForService(service.name),
                }),
            )
            units.set(
                unitNameForService(service.name),
                renderServiceUnit(service, {
                    ...shared,
                    activeSet,
                    getIdleSleepMinutes,
                }),
            )
            continue
        }

        if (
            serviceIdleSleepMinutes > 0 &&
            PROXIED_SOCKET_SLEEP_SERVICES.has(service.name)
        ) {
            const listenPort = resolveSocketListenPort(service.name, config)
            const backendPort = resolveProxiedBackendPort(
                service.name,
                config,
                listenPort,
            )
            units.set(
                socketUnitNameForService(service.name),
                renderSocketUnit(service.name, {
                    listenPort,
                    targetService: proxyUnitNameForService(service.name),
                }),
            )
            units.set(
                proxyUnitNameForService(service.name),
                renderSocketProxyServiceUnit(service.name, {
                    user,
                    group,
                    backendPort,
                    idleSleepMinutes: serviceIdleSleepMinutes,
                }),
            )
            units.set(
                unitNameForService(service.name),
                renderServiceUnit(service, {
                    ...shared,
                    activeSet,
                    getIdleSleepMinutes,
                    backendPort,
                }),
            )
            continue
        }

        units.set(
            unitNameForService(service.name),
            renderServiceUnit(service, {
                ...shared,
                activeSet,
                getIdleSleepMinutes,
            }),
        )
    }
    units.set('memex-pgbackrest.service', renderPgBackRestServiceUnit(shared))
    units.set('memex-pgbackrest.timer', renderPgBackRestTimerUnit())

    return units
}

function pathExists(filePath) {
    return access(filePath).then(
        () => true,
        () => false,
    )
}

function runSystemctl(args) {
    return new Promise((resolve, reject) => {
        const child = spawn('systemctl', args, { stdio: 'inherit' })
        child.once('error', reject)
        child.once('close', (code) => {
            if (code === 0) resolve()
            else
                reject(
                    new Error(
                        `systemctl ${args.join(' ')} exited with ${code}`,
                    ),
                )
        })
    })
}

export async function writeSystemdUnits({
    units,
    outputDir,
    log = (line) => process.stdout.write(`[launcher:systemd] ${line}\n`),
}) {
    await mkdir(outputDir, { recursive: true })
    const written = []
    for (const [filename, content] of units.entries()) {
        const filePath = path.join(outputDir, filename)
        await writeFile(filePath, content, { mode: 0o644 })
        written.push(filePath)
        log(`Wrote ${filePath}`)
    }
    return written
}

export async function installSystemdUnits({
    config,
    registry,
    services = null,
    unitDir = DEFAULT_SYSTEMD_UNIT_DIR,
    envFile = DEFAULT_SYSTEMD_ENV_FILE,
    user = 'memex',
    group = user,
    nodeBin = config.nodeBin,
    repoRoot = config.repoRoot,
    enable = true,
    start = false,
    log = (line) => process.stdout.write(`[launcher:systemd] ${line}\n`),
}) {
    const units = renderSystemdUnits({
        config,
        registry,
        services,
        envFile,
        user,
        group,
        nodeBin,
        repoRoot,
    })
    const written = await writeSystemdUnits({ units, outputDir: unitDir, log })

    // Older releases installed separate units for services that now run inside
    // gateway (public-proxy) or core (auth, storage-gateway, functions, server).
    // Also remove optional idle-sleep socket/proxy units when sleep is disabled.
    const targetedInstall = Array.isArray(services) && services.length > 0
    const optionalIdleSleepUnits = ['core', ...ALL_SOCKET_SLEEP_SERVICES]
        .filter((name) => !targetedInstall || units.has(unitNameForService(name)))
        .flatMap((name) =>
            PROXIED_SOCKET_SLEEP_SERVICES.has(name)
                ? [socketUnitNameForService(name), proxyUnitNameForService(name)]
                : [socketUnitNameForService(name)],
        )
    const removableUnits = [
        'memex-public-proxy.service',
        'memex-auth.service',
        'memex-storage-gateway.service',
        'memex-functions-always-on.service',
        'memex-functions-serverless.service',
        'memex-server.service',
        ...optionalIdleSleepUnits,
    ]
    for (const obsoleteUnitName of removableUnits) {
        if (units.has(obsoleteUnitName)) continue
        const obsoleteUnitPath = path.join(unitDir, obsoleteUnitName)
        if (await pathExists(obsoleteUnitPath)) {
            log(`Removing obsolete ${obsoleteUnitName}...`)
            await runSystemctl(['disable', '--now', obsoleteUnitName]).catch(
                () => undefined,
            )
            await rm(obsoleteUnitPath, { force: true })
        }
    }

    log('Reloading systemd daemon...')
    await runSystemctl(['daemon-reload'])

    const socketUnitNames = [...units.keys()].filter((name) =>
        name.endsWith('.socket'),
    )
    if (enable) {
        const enableUnits = [
            'memex.target',
            'memex-pgbackrest.timer',
            ...socketUnitNames,
        ]
        log(`Enabling ${enableUnits.join(', ')}...`)
        await runSystemctl(['enable', ...enableUnits])
    }
    if (start) {
        if (socketUnitNames.length > 0) {
            for (const serviceName of ALL_SOCKET_SLEEP_SERVICES) {
                if (!units.has(socketUnitNameForService(serviceName))) continue
                if (PROXIED_SOCKET_SLEEP_SERVICES.has(serviceName)) {
                    await runSystemctl([
                        'stop',
                        proxyUnitNameForService(serviceName),
                    ]).catch(() => undefined)
                }
                await runSystemctl([
                    'stop',
                    unitNameForService(serviceName),
                ]).catch(() => undefined)
            }
            // A running core may hold its ports itself; stop it so
            // memex-core.socket can bind them.
            if (units.has(socketUnitNameForService('core'))) {
                await runSystemctl(['stop', unitNameForService('core')]).catch(
                    () => undefined,
                )
            }
        }
        log('Starting memex.target and memex-pgbackrest.timer...')
        await runSystemctl(['start', 'memex.target', 'memex-pgbackrest.timer'])
    }
    return { written, unitNames: [...units.keys()] }
}
