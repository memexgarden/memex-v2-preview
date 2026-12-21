#!/usr/bin/env node
import { assertSafeLocalReset } from './local-reset-safety.mjs'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import {
    renderPgBackRestConfig,
    runPgBackRestBackupLoop,
    runPgBackRestBackupOnce,
} from './backup.mjs'
import { loadLauncherConfig, readJson } from './config.mjs'
import {
    prepareServiceExecPlan,
    stripExecInternalArgs,
    writeAllSync,
} from './exec.mjs'
import { runFunctionsWatch } from './functions-watch.mjs'
import {
    installPrograms,
    installSelfHostedNodeDependencies,
} from './installer.mjs'
import { detectPlatform, loadManifest } from './manifest.mjs'
import { migrateFromCompose } from './migrate-from-compose.mjs'
import { prepareStack, seedLocalDemoSearch } from './prepare.mjs'
import { runRailwaySetup } from './railway-setup.mjs'
import {
    applyRuntimeModeOverrides,
    buildLegacyServerService,
} from './service-overrides.mjs'
import {
    LEGACY_MERGED_SERVICES,
    buildLegacySingleService,
    buildServiceRegistry,
} from './services.mjs'
import {
    DEFAULT_SYSTEMD_ENV_FILE,
    DEFAULT_SYSTEMD_UNIT_DIR,
    installSystemdUnits,
    renderSystemdUnits,
    writeSystemdUnits,
} from './systemd.mjs'
import {
    getServicesStatus,
    startServices,
    stopServices,
    tailServiceLogs,
    waitForReady,
} from './supervisor.mjs'

const CLI_PATH = fileURLToPath(import.meta.url)

const SERVICE_ALIASES = {
    provider: 'provider-runtime',
    auth: 'core',
    storage: 'core',
    'storage-gateway': 'core',
    functions: 'core',
    'functions-always-on': 'core',
    'functions-serverless': 'core',
    functionsAlwaysOn: 'core',
    functionsServerless: 'core',
    server: 'core',
    db: 'postgres',
}

function normalizeServiceTarget(target) {
    return SERVICE_ALIASES[target] ?? target
}

function normalizeUniqueTargets(targets) {
    return [...new Set(targets.map(normalizeServiceTarget))]
}

async function withStartupLock(stateDir, fn) {
    await mkdir(stateDir, { recursive: true, mode: 0o700 })
    const lockDir = path.join(stateDir, 'startup.lock')
    const temporaryLockDir = await mkdtemp(`${lockDir}-`)
    try {
        await writeFile(
            path.join(temporaryLockDir, 'owner.json'),
            JSON.stringify({ pid: process.pid }),
            { mode: 0o600 },
        )
        try {
            // Rename replaces an empty directory but cannot replace a published lock.
            await rename(temporaryLockDir, lockDir)
        } catch (error) {
            if (error?.code !== 'EEXIST' && error?.code !== 'ENOTEMPTY') {
                throw error
            }
            const owner = await readJson(path.join(lockDir, 'owner.json'))
            if (!Number.isInteger(owner?.pid) || owner.pid <= 0) {
                throw new Error(
                    `Cannot determine who holds the backend setup lock at ${lockDir}.`,
                )
            }
            let live = false
            try {
                process.kill(owner.pid, 0)
                live = true
            } catch (error) {
                if (error?.code !== 'ESRCH') throw error
            }
            if (live) {
                throw new Error(
                    `Backend setup is already running (PID ${owner.pid}).`,
                )
            }
            await rm(lockDir, { recursive: true, force: true })
            await rename(temporaryLockDir, lockDir)
        }
    } finally {
        await rm(temporaryLockDir, { recursive: true, force: true })
    }
    try {
        return await fn()
    } finally {
        await rm(lockDir, { recursive: true, force: true }).catch(() => {})
    }
}

const VALUE_FLAGS = new Set([
    'port-offset',
    'home',
    'cache-dir',
    'data-dir',
    'state-dir',
    'mode',
    'env-file',
    'lines',
    'unit-dir',
    'output-dir',
    'user',
    'group',
    'node-bin',
    'repo-root',
    'compose-dir',
    'target-env-file',
    'source-db-url',
    'source-s3-endpoint',
    'source-s3-region',
    'source-s3-bucket',
    'source-s3-access-key-id',
    'source-s3-secret-access-key',
    'type',
    'exec-plan-fd',
    'exec-pid',
])

function parseArgs(argv) {
    const positionals = []
    const flags = {}
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i]
        if (!arg.startsWith('--')) {
            positionals.push(arg)
            continue
        }
        const eq = arg.indexOf('=')
        if (eq !== -1) {
            flags[arg.slice(2, eq)] = arg.slice(eq + 1)
        } else {
            const name = arg.slice(2)
            const next = argv[i + 1]
            if (VALUE_FLAGS.has(name) && next !== undefined) {
                flags[name] = next
                i += 1
            } else {
                flags[name] = true
            }
        }
    }
    return { positionals, flags }
}

function printHelp() {
    process.stdout.write(`Memex Native Launcher (no Docker)

Usage:
  node server/launcher/cli.mjs <command> [targets...] [options]
  /bin/sh server/launcher/exec.sh <service> [options]

Commands:
  up                               Install (if needed), prepare, and start all local services
  down [service|all]               Stop running services while keeping persistent data
  reset                            Reset ONLY the local launcher Postgres DB, reseed, and restart
  functions                        Watch local function config/bundles, restart on change, and stream logs
  install [program|node-deps|all]  Download/verify pinned programs (and frozen prod Node deps in self-hosted mode)
  setup                            Provision per-service credentials via the Railway API (railway mode)
  prepare                          Init Postgres, run Realtime prepare, migrations, and local seed
  start [service|all]              Start services in dependency order and wait for health checks
  exec <service>                   Resolve service config and emit exec handoff plan (invoke via server/launcher/exec.sh)
  stop [service|all]               Gracefully stop running services in reverse order
  status                           Show process state, PID, port, and health of every service
  logs <service>                   Print or follow (--follow) a service log
  env                              Print non-secret ports/endpoints and paths (JSON)
  manifest                         Print the resolved platform manifest (JSON)
  systemd <render|install>         Render or install systemd units for self-hosted VPS mode
  backup <run|loop|config>         Run cloud-only pgBackRest backups (railway/self-hosted)
  migrate-from-compose             Migrate a Docker Compose install to the native launcher

Options:
  --mode <local|self-hosted|railway>   Runtime mode (default: local)
  --home <dir>                         Launcher home directory (default: .cache/native-backend)
  --repo-root <dir>                    Repo or unpacked release root directory
  --cache-dir <dir>                    Program binary cache directory
  --data-dir <dir>                     Persistent data directory (Postgres, Qdrant, provider state)
  --state-dir <dir>                    Runtime state directory (credentials, PIDs, logs)
  --env-file <path>                    Optional .env file to load
  --port-offset <N>                    Add N to all default service ports (e.g. --port-offset 100)
  --foreground                         Keep process(es) in foreground (for Railway / systemd)
  --no-deps                            Start requested services without ordering them by dependency
  --service-env-only                   Railway: take every setting from the service's own variables
  --force                              Re-download and re-unpack on install
  --no-optional                        Skip optional tools (ffmpeg, muse) on install all
  --node-deps                          Also install frozen self-hosted production Node dependencies
  --skip-node-deps                     Skip frozen self-hosted production Node dependencies during install
  --no-seed / --skip-seed              Skip local development SQL/catalog seeding on prepare
  --skip-realtime                      Skip Realtime schema/seed preparation on prepare
  --skip-functions-build               Skip local functions and Node runtime bundle preparation
  --follow                             Follow log output for logs command
  --json                               JSON output for status / migrate-from-compose
  --output-dir <dir>                   Write rendered systemd units to <dir> instead of stdout
  --unit-dir <dir>                     Target systemd unit directory (default: /etc/systemd/system)
  --user <user> / --group <group>      Unix user/group for rendered systemd units (default: memex)
  --compose-dir <dir>                  Source Docker Compose directory for migrate-from-compose
  --skip-compose-down                  Do not run docker compose down after migration
  --skip-deploys                       Do not trigger service redeploys after setup writes variables
`)
}

async function main() {
    const { positionals, flags } = parseArgs(process.argv.slice(2))
    const [command, ...targets] = positionals

    if (!command || command === 'help' || flags.help) {
        printHelp()
        return
    }

    if (command === 'manifest') {
        const platform = detectPlatform()
        const manifest = await loadManifest()
        process.stdout.write(
            `${JSON.stringify({ platform, ...manifest }, null, 2)}\n`,
        )
        return
    }

    if (command === 'setup') {
        const mode =
            typeof flags.mode === 'string'
                ? flags.mode
                : process.env.MEMEX_LAUNCHER_MODE ||
                  (process.env.RAILWAY_SERVICE_ID ? 'railway' : 'local')
        if (mode !== 'railway') {
            throw new Error(
                `setup command is only supported in --mode railway (got "${mode}"). For VPS setup, run client/touchpoints/self-hosting/setup/configure.mjs.`,
            )
        }
        const summary = await runRailwaySetup({
            env: process.env,
            skipDeploys: flags['skip-deploys'] === true,
        })
        if (flags.json === true) {
            process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`)
        }
        return
    }

    const config = await loadLauncherConfig({
        repoRoot:
            typeof flags['repo-root'] === 'string'
                ? flags['repo-root']
                : undefined,
        mode:
            typeof flags.mode === 'string'
                ? flags.mode
                : command === 'systemd'
                  ? 'self-hosted'
                  : undefined,
        serviceEnvOnly: flags['service-env-only'] === true,
        homeDir: typeof flags.home === 'string' ? flags.home : undefined,
        cacheDir:
            typeof flags['cache-dir'] === 'string'
                ? flags['cache-dir']
                : undefined,
        dataDir:
            typeof flags['data-dir'] === 'string'
                ? flags['data-dir']
                : undefined,
        stateDir:
            typeof flags['state-dir'] === 'string'
                ? flags['state-dir']
                : undefined,
        envFile:
            typeof flags['env-file'] === 'string'
                ? flags['env-file']
                : undefined,
        portOffset:
            typeof flags['port-offset'] === 'string'
                ? Number(flags['port-offset'])
                : undefined,
    })

    if (command === 'env') {
        process.stdout.write(
            `${JSON.stringify(
                {
                    mode: config.mode,
                    homeDir: config.homeDir,
                    envFile: config.envFilePath,
                    cacheDir: config.cacheDir,
                    dataDir: config.dataDir,
                    stateDir: config.stateDir,
                    nodeBin: config.nodeBin,
                    portOffset: config.portOffset,
                    ports: config.ports,
                    endpoints: {
                        api: config.apiOrigin,
                        publicOrigin: config.publicOrigin,
                        server: config.serverOrigin,
                        auth: config.authOrigin,
                        objectStorage: config.objectStorage.endpoint,
                        storage: config.storageOrigin,
                        functionsAlwaysOn: config.alwaysOnFunctionsOrigin,
                        functionsServerless: config.serverlessFunctionsOrigin,
                        workers: config.workersOrigin,
                        providerRuntime: config.providerOrigin,
                        qdrant: config.qdrantUrl,
                    },
                    objectStorage: {
                        backend: config.objectStorage.backend,
                        source: config.objectStorage.source,
                        endpoint: config.objectStorage.endpoint,
                        region: config.objectStorage.region,
                        bucket: config.objectStorage.bucket,
                        ...(config.objectStorage.backend === 'posix'
                            ? {
                                  posixDir: config.objectStorage.posix.dir,
                                  ...(config.objectStorage.posix.sidecarDir
                                      ? {
                                            sidecarDir:
                                                config.objectStorage.posix
                                                    .sidecarDir,
                                        }
                                      : {}),
                              }
                            : {
                                  s3Endpoint:
                                      config.objectStorage.s3.endpoint || null,
                                  s3Region: config.objectStorage.s3.region,
                                  s3ForcePathStyle:
                                      config.objectStorage.s3.forcePathStyle,
                                  s3DisableDataIntegrityCheck:
                                      config.objectStorage.s3
                                          .disableDataIntegrityCheck,
                              }),
                    },
                },
                null,
                2,
            )}\n`,
        )
        return
    }

    if (command === 'install') {
        const requestedTargets = targets.length > 0 ? targets : ['all']
        const wantsNodeDepsOnly =
            requestedTargets.length === 1 && requestedTargets[0] === 'node-deps'
        const binaryTargets = requestedTargets.filter((t) => t !== 'node-deps')
        const wantsNodeDeps =
            flags['skip-node-deps'] !== true &&
            (requestedTargets.includes('node-deps') ||
                flags['node-deps'] === true ||
                (config.mode === 'self-hosted' &&
                    (binaryTargets.length === 0 ||
                        binaryTargets.includes('all'))))

        if (!wantsNodeDepsOnly && binaryTargets.length > 0) {
            await installPrograms({
                cacheDir: config.cacheDir,
                targets: binaryTargets,
                force: flags.force === true,
                includeOptional: flags['no-optional'] !== true,
            })
        }
        if (wantsNodeDeps) {
            await installSelfHostedNodeDependencies({
                repoRoot: config.repoRoot,
                nodeBin: config.nodeBin,
                force: flags.force === true,
            })
        }
        return
    }

    if (command === 'prepare') {
        await prepareStack({
            config,
            seed: flags['no-seed'] !== true && flags['skip-seed'] !== true,
            skipRealtime: flags['skip-realtime'] === true,
            skipFunctionsBuild: flags['skip-functions-build'] === true,
        })
        return
    }

    if (command === 'backup') {
        const [subcommand] = targets
        if (subcommand === 'config') {
            process.stdout.write(renderPgBackRestConfig(config))
            return
        }
        if (subcommand === 'run') {
            await runPgBackRestBackupOnce({
                config,
                forceType: typeof flags.type === 'string' ? flags.type : null,
            })
            return
        }
        if (subcommand === 'loop') {
            const controller = new AbortController()
            const onSig = () => controller.abort()
            process.once('SIGINT', onSig)
            process.once('SIGTERM', onSig)
            try {
                await runPgBackRestBackupLoop({
                    config,
                    signal: controller.signal,
                })
            } finally {
                process.off('SIGINT', onSig)
                process.off('SIGTERM', onSig)
            }
            return
        }
        throw new Error(
            'Usage: backup <run|loop|config> [--mode railway|self-hosted] [--type full|diff]',
        )
    }

    if (command === 'migrate-from-compose') {
        const sourceS3 =
            typeof flags['source-s3-endpoint'] === 'string'
                ? {
                      endpoint: flags['source-s3-endpoint'],
                      region:
                          typeof flags['source-s3-region'] === 'string'
                              ? flags['source-s3-region']
                              : 'garage',
                      bucket:
                          typeof flags['source-s3-bucket'] === 'string'
                              ? flags['source-s3-bucket']
                              : 'memex-media',
                      accessKeyId:
                          typeof flags['source-s3-access-key-id'] === 'string'
                              ? flags['source-s3-access-key-id']
                              : '',
                      secretAccessKey:
                          typeof flags['source-s3-secret-access-key'] ===
                          'string'
                              ? flags['source-s3-secret-access-key']
                              : '',
                  }
                : null

        const summary = await migrateFromCompose({
            config,
            composeDir:
                typeof flags['compose-dir'] === 'string'
                    ? flags['compose-dir']
                    : null,
            targetEnvFile:
                typeof flags['target-env-file'] === 'string'
                    ? flags['target-env-file']
                    : null,
            sourceDbUrl:
                typeof flags['source-db-url'] === 'string'
                    ? flags['source-db-url']
                    : null,
            sourceS3,
            skipComposeDown:
                flags['skip-compose-down'] === true ||
                flags['read-only-source'] === true,
        })
        if (flags.json === true) {
            process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`)
        }
        return
    }

    if (command === 'up' || command === 'reset') {
        if (command === 'reset') {
            assertSafeLocalReset(config)
        }
        await withStartupLock(config.stateDir, async () => {
            if (command === 'reset') {
                const existingRegistry = await applyRuntimeModeOverrides(
                    await buildServiceRegistry(config),
                    config,
                )
                await stopServices({
                    config,
                    registry: existingRegistry,
                    targets: ['all'],
                })
                await rm(config.pgDataDir, { recursive: true, force: true })
                await rm(path.join(config.stateDir, 'migration-status.json'), {
                    force: true,
                })
                process.stdout.write(
                    `[launcher] Local Postgres data at ${config.pgDataDir} removed (object-storage, Qdrant, and credentials retained); rebuilding local database...\n`,
                )
            }
            await installPrograms({
                cacheDir: config.cacheDir,
                targets: ['all'],
                force: flags.force === true,
                includeOptional: flags['no-optional'] !== true,
            })
            await prepareStack({
                config,
                seed: flags['no-seed'] !== true && flags['skip-seed'] !== true,
                skipRealtime: flags['skip-realtime'] === true,
                skipFunctionsBuild: flags['skip-functions-build'] === true,
            })
            const readyRegistry = await applyRuntimeModeOverrides(
                await buildServiceRegistry(config),
                config,
            )
            await startServices({
                config,
                registry: readyRegistry,
                targets: ['all'],
                foreground: false,
                noDeps: false,
            })
            if (flags['no-seed'] !== true && flags['skip-seed'] !== true) {
                await seedLocalDemoSearch(config)
            }
            process.stdout.write(
                `[launcher] Memex native backend ready — Auth: :${config.ports.auth}, Server: :${config.ports.server}, Functions: :${config.ports.functionsAlwaysOn}/:${config.ports.functionsServerless}, Storage: :${config.ports.storageGateway}, REST/Realtime: :${config.ports.gateway}, Postgres: :${config.ports.postgres}, Object storage: :${config.ports.objectStorage}.\n`,
            )
        })
        return
    }

    const registry = await applyRuntimeModeOverrides(
        await buildServiceRegistry(config),
        config,
    )

    if (command === 'systemd') {
        const [subcommand, ...serviceTargets] = targets
        const systemdConfig =
            config.mode === 'self-hosted'
                ? config
                : await loadLauncherConfig({
                      mode: 'self-hosted',
                      homeDir:
                          typeof flags.home === 'string'
                              ? flags.home
                              : undefined,
                      cacheDir:
                          typeof flags['cache-dir'] === 'string'
                              ? flags['cache-dir']
                              : undefined,
                      dataDir:
                          typeof flags['data-dir'] === 'string'
                              ? flags['data-dir']
                              : undefined,
                      stateDir:
                          typeof flags['state-dir'] === 'string'
                              ? flags['state-dir']
                              : undefined,
                      envFile:
                          typeof flags['env-file'] === 'string'
                              ? flags['env-file']
                              : undefined,
                      portOffset:
                          typeof flags['port-offset'] === 'string'
                              ? Number(flags['port-offset'])
                              : undefined,
                  })
        const systemdRegistry =
            config.mode === 'self-hosted'
                ? registry
                : await applyRuntimeModeOverrides(
                      await buildServiceRegistry(systemdConfig),
                      systemdConfig,
                  )

        const sharedOptions = {
            config: systemdConfig,
            registry: systemdRegistry,
            services:
                serviceTargets.length > 0
                    ? normalizeUniqueTargets(serviceTargets)
                    : null,
            envFile:
                typeof flags['env-file'] === 'string'
                    ? flags['env-file']
                    : DEFAULT_SYSTEMD_ENV_FILE,
            user: typeof flags.user === 'string' ? flags.user : 'memex',
            group:
                typeof flags.group === 'string'
                    ? flags.group
                    : typeof flags.user === 'string'
                      ? flags.user
                      : 'memex',
            nodeBin:
                typeof flags['node-bin'] === 'string'
                    ? flags['node-bin']
                    : systemdConfig.nodeBin,
            repoRoot:
                typeof flags['repo-root'] === 'string'
                    ? flags['repo-root']
                    : systemdConfig.repoRoot,
        }

        if (subcommand === 'render') {
            const units = renderSystemdUnits(sharedOptions)
            if (typeof flags['output-dir'] === 'string') {
                await writeSystemdUnits({
                    units,
                    outputDir: flags['output-dir'],
                })
                return
            }
            for (const [filename, content] of units.entries()) {
                process.stdout.write(`# === ${filename} ===\n${content}\n`)
            }
            return
        }

        if (subcommand === 'install') {
            await installSystemdUnits({
                ...sharedOptions,
                unitDir:
                    typeof flags['unit-dir'] === 'string'
                        ? flags['unit-dir']
                        : DEFAULT_SYSTEMD_UNIT_DIR,
                enable: flags['no-enable'] !== true,
                start: flags.start === true,
            })
            return
        }

        throw new Error(
            'Usage: systemd <render|install> [services...] [--output-dir <dir>] [--unit-dir <dir>] [--env-file <path>] [--user <user>]',
        )
    }

    if (command === 'wait-ready') {
        const [serviceName] = targets
        const service = serviceName ? registry.get(serviceName) : null
        if (!service) {
            throw new Error(
                'Usage: wait-ready <service> [--mode self-hosted] [--env-file <path>]',
            )
        }
        await waitForReady(service, {
            timeoutMs: service.readyTimeoutMs ?? 120_000,
        })
        return
    }

    const buildLegacyRailwayRegistry = async (legacyTargets) => {
        const legacyRegistry = new Map()
        for (const target of legacyTargets) {
            const service =
                target === 'server'
                    ? buildLegacyServerService(config)
                    : buildLegacySingleService(target, config)
            if (service) {
                legacyRegistry.set(service.name, service)
            }
        }
        return applyRuntimeModeOverrides(legacyRegistry, config)
    }

    if (command === 'exec') {
        if (targets.length !== 1) {
            throw new Error(
                'Usage: /bin/sh server/launcher/exec.sh <service> [--mode self-hosted|railway] [options]',
            )
        }
        const rawPlanFd = flags['exec-plan-fd']
        if (
            typeof rawPlanFd !== 'string' ||
            !/^\d+$/.test(rawPlanFd) ||
            Number(rawPlanFd) < 3
        ) {
            throw new Error(
                'Direct "cli.mjs exec" cannot replace the Node process; run: /bin/sh server/launcher/exec.sh <service> [options]',
            )
        }
        const planFd = Number(rawPlanFd)
        const rawExecPid = flags['exec-pid']
        if (
            rawExecPid !== undefined &&
            (typeof rawExecPid !== 'string' ||
                !/^\d+$/.test(rawExecPid) ||
                Number(rawExecPid) <= 0)
        ) {
            throw new Error(`Invalid --exec-pid value: ${String(rawExecPid)}`)
        }
        const execPid = rawExecPid ? Number(rawExecPid) : process.pid

        const [rawTarget] = targets
        let service = null
        if (
            config.mode === 'railway' &&
            LEGACY_MERGED_SERVICES.has(rawTarget)
        ) {
            const configuredLegacy = await buildLegacyRailwayRegistry([
                rawTarget,
            ])
            service = configuredLegacy.get(rawTarget) ?? null
        } else {
            const normalizedTarget = normalizeServiceTarget(rawTarget)
            service = registry.get(normalizedTarget) ?? null
        }
        if (!service) {
            throw new Error(
                `Unknown service "${rawTarget}". Available: ${[...registry.keys()].join(', ')}`,
            )
        }

        const forwardedArgs = stripExecInternalArgs(
            process.argv.slice(3),
            VALUE_FLAGS,
        )
        const plan = await prepareServiceExecPlan({
            config,
            service,
            rawTarget,
            forwardedArgs,
            execPid,
            cliPath: CLI_PATH,
        })
        writeAllSync(planFd, plan)
        return
    }

    if (command === 'start') {
        const isLegacyRailwaySingleService =
            config.mode === 'railway' &&
            flags['no-deps'] === true &&
            targets.length > 0 &&
            targets.every((target) => LEGACY_MERGED_SERVICES.has(target))

        if (isLegacyRailwaySingleService) {
            const configuredLegacy = await buildLegacyRailwayRegistry(targets)
            await startServices({
                config,
                registry: configuredLegacy,
                targets,
                foreground: flags.foreground === true,
                noDeps: true,
            })
            return
        }

        await startServices({
            config,
            registry,
            targets:
                targets.length > 0 ? normalizeUniqueTargets(targets) : ['all'],
            foreground: flags.foreground === true,
            noDeps: flags['no-deps'] === true,
        })
        return
    }

    if (command === 'stop' || command === 'down') {
        await stopServices({
            config,
            registry,
            targets:
                targets.length > 0 ? normalizeUniqueTargets(targets) : ['all'],
        })
        return
    }

    if (command === 'status') {
        const rows = await getServicesStatus({ config, registry })
        if (flags.json === true) {
            process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`)
            return
        }
        const header = `${'SERVICE'.padEnd(22)} ${'STATE'.padEnd(9)} ${'HEALTH'.padEnd(9)} ${'PID'.padEnd(8)} ${'PORT'.padEnd(7)} LOG`
        process.stdout.write(`${header}\n`)
        for (const row of rows) {
            const healthLabel =
                row.state === 'running'
                    ? row.healthy
                        ? 'healthy'
                        : 'unhealthy'
                    : row.state === 'sleeping'
                      ? 'armed'
                      : row.state === 'starting'
                        ? 'waking'
                        : row.state === 'stopping'
                          ? 'stopping'
                          : row.state === 'error'
                            ? 'error'
                            : '-'
            process.stdout.write(
                `${row.name.padEnd(22)} ${row.state.padEnd(9)} ${healthLabel.padEnd(9)} ${String(row.pid ?? '-').padEnd(8)} ${String(row.port ?? '-').padEnd(7)} ${row.logPath}\n`,
            )
        }
        return
    }

    if (command === 'logs') {
        const [rawServiceName] = targets
        if (!rawServiceName) {
            throw new Error('Usage: logs <service> [--follow] [--lines N]')
        }
        const serviceName = normalizeServiceTarget(rawServiceName)
        await tailServiceLogs({
            config,
            serviceName,
            follow: flags.follow === true,
            lines: typeof flags.lines === 'string' ? Number(flags.lines) : 80,
        })
        return
    }

    if (command === 'functions') {
        await runFunctionsWatch({ config, flags })
        return
    }

    throw new Error(`Unknown command "${command}". Run with --help for usage.`)
}

main().catch((error) => {
    process.stderr.write(
        `[launcher] ${error instanceof Error ? error.message : String(error)}\n`,
    )
    process.exitCode = 1
})
