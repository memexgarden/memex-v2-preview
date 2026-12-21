import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import {
    getPitrMode,
    preparePostgresBackupArgs,
    runPgBackRestBackupLoop,
} from './backup.mjs'
import { applySelfHostedGatewayProxy } from './caddy.mjs'
import { applyPerformanceSettings } from './performance.mjs'
import { resolveInstalledBinaries } from './services.mjs'
import { isPortListeningOnLoopback } from './supervisor.mjs'

const LAUNCHER_OWNED_ENV_KEYS = new Set([
    'CADDY_BIN',
    'CADDYFILE',
    'MEMEX_GATEWAY_CADDYFILE',
    'QDRANT_BIN',
    'REALTIME_BIN',
    'REALTIME_SERVER_BIN',
    'REALTIME_PREPARE_BIN',
    'REALTIME_PREPARE_SCRIPT',
    'MEMEX_AUTH_PROVISION_SQL',
    'FFMPEG_BIN',
    'NODE_BIN',
    'PATH',
])

// What a service that runs alone in its container gets besides its own
// variables. Everything else the launcher derives assumes the other services run
// beside it, and falls back to local addresses and secrets.
const SERVICE_ENV_DEFAULTS = {
    core: {
        NODE_ENV: 'production',
        HOST: '::',
        MEMEX_CORE_ENABLE_AUTH: 'true',
        MEMEX_CORE_ENABLE_STORAGE: 'true',
        MEMEX_CORE_ENABLE_FUNCTIONS: 'true',
        MEMEX_CORE_ENABLE_SERVER: 'false',
        MEMEX_CORE_AUTH_PORT: '9999',
        MEMEX_CORE_STORAGE_PORT: '8083',
        MEMEX_CORE_FUNCTIONS_ALWAYS_ON_PORT: '18081',
        MEMEX_CORE_FUNCTIONS_SERVERLESS_PORT: '8085',
        MEMEX_CORE_SERVER_PORT: '3210',
    },
    auth: { NODE_ENV: 'production' },
    'storage-gateway': { NODE_ENV: 'production' },
    rest: {
        PGRST_DB_ANON_ROLE: 'anon',
        PGRST_DB_SCHEMAS: 'public',
        PGRST_DB_EXTRA_SEARCH_PATH: 'public,extensions',
        PGRST_DB_MAX_ROWS: '1000',
        PGRST_SERVER_PORT: '3000',
    },
    gateway: { MEMEX_GATEWAY_LISTEN_PORT: '8000' },
    realtime: {},
    qdrant: {},
    'functions-always-on': {
        NODE_ENV: 'production',
        MEMEX_FUNCTIONS_TIER: 'always-on',
    },
    'functions-serverless': {
        NODE_ENV: 'production',
        MEMEX_FUNCTIONS_TIER: 'serverless',
    },
    workers: { NODE_ENV: 'production', MEMEX_RUNTIME_MODE: 'railway' },
    'provider-runtime': { NODE_ENV: 'production' },
}

// Paths inside the container that only the launcher knows.
const LAUNCHER_PATH_ENV_KEYS = [
    'MEMEX_BACKEND_REPO_ROOT',
    'TSX_TSCONFIG_PATH',
    'MEMEX_CORE_AUTH_ENTRY',
    'MEMEX_CORE_STORAGE_ENTRY',
    'MEMEX_CORE_FUNCTIONS_ENTRY',
    'MEMEX_CORE_SERVER_ENTRY',
    'MEMEX_CORE_ERROR_HANDLER_ENTRY',
    'MEMEX_CORE_IDLE_WAKER_ENTRY',
    'MEMEX_WEB_DIST_DIR',
]

function applyServiceEnvOnly(service, processEnv) {
    const defaults = SERVICE_ENV_DEFAULTS[service.name]
    if (!defaults) return
    const launcherEnv = Object.fromEntries(
        Object.entries(service.env ?? {}).filter(
            ([key]) =>
                LAUNCHER_OWNED_ENV_KEYS.has(key) ||
                LAUNCHER_PATH_ENV_KEYS.includes(key),
        ),
    )
    service.env = mergeRailwayEnv({ ...defaults, ...launcherEnv }, processEnv)
    const port =
        service.name === 'rest'
            ? service.env.PGRST_SERVER_PORT
            : service.name === 'gateway'
              ? service.env.MEMEX_GATEWAY_LISTEN_PORT
              : service.name === 'core'
                ? service.env.PORT ||
                  (service.env.MEMEX_CORE_ENABLE_SERVER === 'true'
                      ? service.env.MEMEX_CORE_SERVER_PORT
                      : service.env.MEMEX_CORE_FUNCTIONS_ALWAYS_ON_PORT)
                : service.env.PORT
    if (port) service.port = Number(port)
}

function mergeRailwayEnv(serviceEnv, processEnv) {
    const merged = { ...serviceEnv }
    for (const [key, value] of Object.entries(processEnv)) {
        if (LAUNCHER_OWNED_ENV_KEYS.has(key)) continue
        if (typeof value === 'string' && value.length > 0) {
            merged[key] = value
        }
    }
    return merged
}

function runCommand(command, args, { env = {} } = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, {
            env: { ...process.env, ...env },
            stdio: 'inherit',
        })
        child.once('error', reject)
        child.once('close', (code) => {
            if (code === 0) resolve()
            else reject(new Error(`${command} exited with ${code}`))
        })
    })
}

async function ensureRailwayPostgresInitialized(config, pgDataDir, pgPort) {
    if (existsSync(path.join(pgDataDir, 'PG_VERSION'))) return
    const { resolveBin } = await resolveInstalledBinaries(config)
    const initdbBin = await resolveBin('postgres', 'initdb')
    await mkdir(pgDataDir, { recursive: true, mode: 0o700 })
    await mkdir(config.stateDir, { recursive: true, mode: 0o700 })
    const pwFile = path.join(config.stateDir, '.pg-init-pw')
    const password =
        process.env.POSTGRES_PASSWORD?.trim() ||
        config.credentials.databasePassword ||
        'postgres'
    await writeFile(pwFile, `${password}\n`, { mode: 0o600 })
    try {
        process.stdout.write(
            `[launcher] Initializing Postgres cluster at ${pgDataDir} (port ${pgPort})...\n`,
        )
        await runCommand(initdbBin, [
            '-D',
            pgDataDir,
            '-U',
            config.pgUser,
            '--auth-host=scram-sha-256',
            '--auth-local=trust',
            '--encoding=UTF8',
            '--locale=C',
            '--pwfile',
            pwFile,
        ])
    } finally {
        await rm(pwFile, { force: true }).catch(() => {})
    }
}

function replaceFlagValue(args, flag, newValue) {
    const next = [...args]
    const index = next.indexOf(flag)
    if (index !== -1 && index + 1 < next.length) {
        next[index + 1] = newValue
    }
    return next
}

function resolveSelfHostedServerPort(config) {
    return Number(
        config.env.MEMEX_SERVER_PORT?.trim() ||
            config.env.MEMEX_CORE_SERVER_PORT?.trim() ||
            (config.mode === 'railway' ? process.env.PORT?.trim() : '') ||
            String(config.ports?.server ?? 3210),
    )
}

function resolveSelfHostedRuntimePaths(config) {
    const runtimeRoot =
        config.env.MEMEX_RUNTIME_ROOT?.trim() ||
        path.join(config.repoRoot, 'dist/server/self-hosted')
    const bundledServerEntry = existsSync(
        path.join(runtimeRoot, 'runtime/server.js'),
    )
        ? path.join(runtimeRoot, 'runtime/server.js')
        : path.join(runtimeRoot, 'server.mjs')
    const hasBundledServer = existsSync(bundledServerEntry)
    const serverEntry = hasBundledServer
        ? bundledServerEntry
        : path.join(config.repoRoot, 'server/src/runtime/self-hosted/index.ts')
    const bundledWebDir = path.join(runtimeRoot, 'web')
    return {
        runtimeRoot,
        hasBundledServer,
        serverEntry,
        bundledWebDir,
        functionsEntry: path.join(runtimeRoot, 'functions/server.mjs'),
        coreErrorHandlerEntry: path.join(
            runtimeRoot,
            'runtime/core-error-handler.js',
        ),
    }
}

// Pre-cutover compatibility for Railway `self-hosted-server` containers started
// with `cli.mjs start server --mode railway --no-deps`.
export function buildLegacyServerService(config) {
    const { hasBundledServer, serverEntry, bundledWebDir } =
        resolveSelfHostedRuntimePaths(config)
    const serverPort = resolveSelfHostedServerPort(config)

    return {
        name: 'server',
        port: serverPort,
        dependsOn: [],
        command: config.nodeBin,
        args: hasBundledServer
            ? [serverEntry]
            : ['--import', 'tsx', serverEntry],
        env: {
            ...config.sharedRuntimeEnv,
            PORT: String(serverPort),
            MEMEX_SELF_HOSTED_RUNTIME: 'native',
            MEMEX_RUNTIME_MODE: config.mode,
            MEMEX_WEB_DIST_DIR:
                config.env.MEMEX_WEB_DIST_DIR?.trim() ||
                (existsSync(bundledWebDir)
                    ? bundledWebDir
                    : path.join(config.repoRoot, 'dist/web')),
            TSX_TSCONFIG_PATH: path.join(
                config.repoRoot,
                'server/tsconfig.json',
            ),
        },
        ready: async () => {
            try {
                const res = await fetch(
                    `http://127.0.0.1:${serverPort}/api/v1/health`,
                    { signal: AbortSignal.timeout(3_000) },
                )
                return res.ok
            } catch {
                return false
            }
        },
    }
}

async function buildAdditionalCloudServices(config) {
    const serverPort = resolveSelfHostedServerPort(config)

    // On self-hosted hosts, gateway serves both the internal API routes and the
    // public TLS proxy in a single Caddy process. Railway runs memex-caddy as a
    // separate single-service container via `start public-proxy --mode railway`.
    if (config.mode !== 'railway') {
        return []
    }

    const { resolveBin } = await resolveInstalledBinaries(config)
    const caddyBin = await resolveBin('caddy', 'caddy', { optional: true })
    const proxyPort = Number(
        process.env.PORT?.trim() ||
            config.env.MEMEX_PUBLIC_PROXY_PORT?.trim() ||
            '8080',
    )
    const caddySiteAddress =
        config.env.MEMEX_CADDY_SITE_ADDRESS?.trim() || `:${proxyPort}`
    const customCaddyfile = config.env.MEMEX_PROXY_CADDYFILE?.trim()
    const siteAddressMatch = customCaddyfile
        ? null
        : /^(?:(https?):\/\/)?(?:\[[^\]\s,]+\]|[^:/,\s]*)(?::(\d+))?(?:\/[^,\s]*)?$/i.exec(
              caddySiteAddress,
          )
    const defaultSitePort =
        siteAddressMatch?.[1]?.toLowerCase() === 'http' ? 80 : 443
    const readinessPort = siteAddressMatch
        ? Number(siteAddressMatch[2] ?? defaultSitePort)
        : proxyPort
    const proxyCaddyfile =
        customCaddyfile ||
        path.join(
            config.repoRoot,
            'client/touchpoints/self-hosting/proxy/Caddyfile',
        )
    const proxyService = {
        name: 'public-proxy',
        port: proxyPort,
        dependsOn: ['core'],
        get command() {
            if (!caddyBin) {
                throw new Error(
                    `Program "caddy" is not installed in ${config.cacheDir}. Run: node server/launcher/cli.mjs install caddy`,
                )
            }
            return caddyBin
        },
        args: ['run', '--config', proxyCaddyfile, '--adapter', 'caddyfile'],
        env: {
            MEMEX_CADDY_SITE_ADDRESS: caddySiteAddress,
            MEMEX_SERVER_UPSTREAM:
                config.env.MEMEX_SERVER_UPSTREAM?.trim() ||
                `127.0.0.1:${serverPort}`,
            MEMEX_AUTH_GATEWAY_SECRET: config.credentials.authGatewaySecret,
            XDG_DATA_HOME:
                config.env.XDG_DATA_HOME?.trim() ||
                path.join(config.dataDir, 'caddy'),
            XDG_CONFIG_HOME:
                config.env.XDG_CONFIG_HOME?.trim() ||
                path.join(config.stateDir, 'caddy'),
        },
        async beforeStart() {
            if (!caddyBin) {
                throw new Error(
                    `Program "caddy" is not installed in ${config.cacheDir}. Run: node server/launcher/cli.mjs install caddy`,
                )
            }
            await mkdir(path.join(config.dataDir, 'caddy'), {
                recursive: true,
                mode: 0o700,
            })
            await mkdir(path.join(config.stateDir, 'caddy'), {
                recursive: true,
                mode: 0o700,
            })
        },
        ready: () => isPortListeningOnLoopback(readinessPort),
    }

    return [proxyService]
}

export async function applyRuntimeModeOverrides(registry, config) {
    for (const [name, key] of [
        ['realtime', 'MEMEX_REALTIME_ENABLED'],
        ['provider-runtime', 'MEMEX_PROVIDER_RUNTIME_ENABLED'],
        ['workers', 'MEMEX_WORKERS_ENABLED'],
    ]) {
        const enabled = config.env[key]?.trim()
        if (enabled === undefined) continue
        if (enabled !== 'true' && enabled !== 'false') {
            throw new Error(`${key} must be true or false`)
        }
        const core = registry.get('core')
        if (core) core.env[key] = enabled
        if (enabled === 'false') {
            registry.delete(name)
            for (const service of registry.values()) {
                service.dependsOn = service.dependsOn.filter(
                    (dependency) => dependency !== name,
                )
            }
        }
    }

    if (config.mode === 'local') {
        return registry
    }

    for (const extra of await buildAdditionalCloudServices(config)) {
        if (!registry.has(extra.name)) {
            registry.set(extra.name, extra)
        }
    }

    // In self-hosted mode, serve both the internal gateway site and the public
    // TLS proxy site from the single `gateway` Caddy process.
    if (config.mode === 'self-hosted') {
        const gateway = registry.get('gateway')
        if (gateway) {
            applySelfHostedGatewayProxy(
                gateway,
                config,
                resolveSelfHostedServerPort(config),
            )
        }
    }

    // Postgres PITR (cloud-only: railway + self-hosted).
    const postgres = registry.get('postgres')
    if (postgres) {
        const pgDataDir = config.env.PGDATA?.trim() || config.pgDataDir
        const pgPort =
            config.mode === 'railway'
                ? Number(
                      process.env.POSTGRES_PORT?.trim() ||
                          process.env.PGPORT?.trim() ||
                          '5432',
                  )
                : config.ports.postgres
        const listenAddr =
            config.env.POSTGRES_LISTEN_ADDRESSES?.trim() ||
            (config.mode === 'railway' ? '0.0.0.0' : config.pgHost)

        const baseArgs = replaceFlagValue(
            replaceFlagValue(
                replaceFlagValue(postgres.args, '-D', pgDataDir),
                '-h',
                listenAddr,
            ),
            '-p',
            String(pgPort),
        )

        const effectiveConfig = {
            ...config,
            pgDataDir,
            ports: { ...config.ports, postgres: pgPort },
        }

        const originalBeforeStart = postgres.beforeStart
        postgres.port = pgPort
        postgres.args = baseArgs
        postgres.env = {
            ...postgres.env,
            PGDATA: pgDataDir,
            PGPORT: String(pgPort),
        }
        postgres.beforeStart = async () => {
            if (
                config.mode === 'railway' &&
                getPitrMode(effectiveConfig) !== 'restore'
            ) {
                await ensureRailwayPostgresInitialized(
                    effectiveConfig,
                    pgDataDir,
                    pgPort,
                )
            }
            if (originalBeforeStart) {
                await originalBeforeStart({ pgDataDir })
            }
            const pitrArgs = await preparePostgresBackupArgs(effectiveConfig)
            postgres.args = [...baseArgs, ...pitrArgs]
        }

        // On Railway, there is no systemd timer, so the launcher supervises
        // the pgBackRest backup loop alongside Postgres when archive mode is on.
        if (
            config.mode === 'railway' &&
            getPitrMode(effectiveConfig) === 'archive'
        ) {
            postgres.sidecar = ({ signal, log }) =>
                runPgBackRestBackupLoop({
                    config: effectiveConfig,
                    signal,
                    log,
                })
        }
    }

    if (config.mode !== 'railway') {
        return applyPerformanceSettings(registry, config)
    }

    // Railway container overrides: bind on 0.0.0.0, respect Railway's PORT and
    // explicit service variables without breaking launcher binary paths.
    const railwayPort = process.env.PORT?.trim()

    for (const service of registry.values()) {
        if (config.serviceEnvOnly) {
            applyServiceEnvOnly(service, process.env)
            continue
        }
        service.env = mergeRailwayEnv(service.env ?? {}, process.env)

        if (service.name === 'rest') {
            service.env.PGRST_SERVER_HOST =
                process.env.PGRST_SERVER_HOST?.trim() || '0.0.0.0'
            service.env.PGRST_SERVER_PORT =
                process.env.PGRST_SERVER_PORT?.trim() ||
                railwayPort ||
                String(service.port)
            service.port = Number(service.env.PGRST_SERVER_PORT)
        } else if (service.name === 'qdrant') {
            service.env.QDRANT__SERVICE__HOST =
                process.env.QDRANT__SERVICE__HOST?.trim() || '0.0.0.0'
            service.env.QDRANT__SERVICE__HTTP_PORT =
                process.env.QDRANT__SERVICE__HTTP_PORT?.trim() ||
                railwayPort ||
                String(service.port)
            service.env.QDRANT_STORAGE_ROOT =
                process.env.QDRANT_STORAGE_ROOT?.trim() || config.qdrantDataDir
            service.port = Number(service.env.QDRANT__SERVICE__HTTP_PORT)
        } else if (service.name === 'object-storage') {
            const port =
                process.env.MEMEX_OBJECT_STORAGE_PORT?.trim() ||
                railwayPort ||
                String(service.port)
            const explicitHost = process.env.MEMEX_OBJECT_STORAGE_HOST?.trim()
            const listenAddress =
                !explicitHost || explicitHost === '*' || explicitHost === '::'
                    ? `:${port}`
                    : explicitHost.includes(':') &&
                        !explicitHost.startsWith('[')
                      ? `[${explicitHost}]:${port}`
                      : `${explicitHost}:${port}`
            service.args = replaceFlagValue(
                service.args,
                '--port',
                listenAddress,
            )
            service.port = Number(port)
        } else if (service.name === 'gateway') {
            const listenPort =
                process.env.MEMEX_GATEWAY_LISTEN_PORT?.trim() ||
                railwayPort ||
                String(service.port)
            service.env.MEMEX_GATEWAY_LISTEN_PORT = listenPort
            service.port = Number(listenPort)
        } else if (service.name === 'core') {
            const serverEnabled =
                service.env.MEMEX_CORE_ENABLE_SERVER === 'true'
            if (serverEnabled) {
                const serverPort =
                    process.env.MEMEX_SERVER_PORT?.trim() ||
                    process.env.MEMEX_CORE_SERVER_PORT?.trim() ||
                    railwayPort ||
                    '3210'
                service.env.MEMEX_CORE_SERVER_PORT = serverPort
                service.env.PORT = serverPort
                service.port = Number(serverPort)
            } else {
                const primaryPort =
                    process.env.MEMEX_CORE_FUNCTIONS_ALWAYS_ON_PORT?.trim() ||
                    railwayPort ||
                    '8081'
                service.env.MEMEX_CORE_FUNCTIONS_ALWAYS_ON_PORT = primaryPort
                service.env.PORT = primaryPort
                service.port = Number(primaryPort)
            }
        } else if (
            railwayPort &&
            service.name !== 'postgres' &&
            service.name !== 'public-proxy'
        ) {
            service.env.PORT = railwayPort
            service.port = Number(railwayPort)
        }
    }

    return applyPerformanceSettings(registry, config)
}
