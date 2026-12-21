import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
    DEFAULT_REALTIME_DB_POOL,
    DEFAULT_REALTIME_REPLICA_POOL,
    DEFAULT_REST_DB_POOL,
    applyPostgresPerformanceArgs,
    assertPostgresMaxConnections,
} from './postgres-performance.mjs'

const launcherDir = path.dirname(fileURLToPath(import.meta.url))
export const PERFORMANCE_PROFILES_PATH = path.join(
    launcherDir,
    'performance-profiles.json',
)

// Dependency-safe restart order matching services.mjs dependsOn edges:
// stateful stores first, then API/data layers, then core, gateway, and workers/provider-runtime.
export const SERVICE_RESTART_ORDER = [
    'postgres',
    'qdrant',
    'object-storage',
    'realtime',
    'rest',
    'core',
    'gateway',
    'workers',
    'provider-runtime',
    'public-proxy',
]

const LEGACY_MERGED_SERVICE_NAMES = new Set([
    'auth',
    'storage-gateway',
    'functions-always-on',
    'functions-serverless',
    'server',
])

const NODE_APP_SERVICES = [
    'core',
    'provider-runtime',
    // Retained for pre-cutover Railway single-service containers.
    'auth',
    'storage-gateway',
    'functions-always-on',
    'functions-serverless',
    'server',
]

const QDRANT_CLIENT_SERVICES = [
    'core',
    'workers',
    // Retained for pre-cutover Railway single-service containers.
    'functions-always-on',
    'functions-serverless',
    'server',
]

const FUNCTIONS_SERVICES = [
    'core',
    // Retained for pre-cutover Railway single-service containers.
    'functions-always-on',
    'functions-serverless',
]

const IDLE_SLEEP_SERVICES = ['core', 'workers', 'provider-runtime']

export const NATIVE_SOCKET_SLEEP_SERVICES = new Set([
    'workers',
    'provider-runtime',
])
export const PROXIED_SOCKET_SLEEP_SERVICES = new Set([
    'qdrant',
    'realtime',
    'rest',
    'object-storage',
])
export const ALL_SOCKET_SLEEP_SERVICES = new Set([
    ...NATIVE_SOCKET_SLEEP_SERVICES,
    ...PROXIED_SOCKET_SLEEP_SERVICES,
])

export const PROXIED_BACKEND_PORT_SPECS = {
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

function parseIdleSleepMinutesValue(raw) {
    if (!raw || raw === '0') return 0
    if (!/^\d+$/.test(raw)) return 0
    const parsed = Number.parseInt(raw, 10)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0
}

export function parseIdleSleepMinutesFromEnv(env) {
    return parseIdleSleepMinutesValue(
        readTrimmedEnv(env, 'MEMEX_IDLE_SLEEP_MINUTES'),
    )
}

export function parseRealtimeIdleSleepMinutesFromEnv(env) {
    const raw = readTrimmedEnv(env, 'MEMEX_REALTIME_IDLE_SLEEP_MINUTES')
    if (raw) {
        return parseIdleSleepMinutesValue(raw)
    }
    return parseIdleSleepMinutesFromEnv(env)
}

export function resolveIdleSleepMinutes(config) {
    if (config?.mode === 'railway') return 0
    return parseIdleSleepMinutesFromEnv(config?.env)
}

export function resolveServiceIdleSleepMinutes(serviceName, config) {
    if (config?.mode === 'railway') return 0
    if (!ALL_SOCKET_SLEEP_SERVICES.has(serviceName)) return 0
    if (serviceName === 'realtime') {
        return parseRealtimeIdleSleepMinutesFromEnv(config?.env)
    }
    return parseIdleSleepMinutesFromEnv(config?.env)
}

export function resolveSocketListenPort(serviceName, config) {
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

export function resolveProxiedBackendPort(serviceName, config, publicPort) {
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

// Loads Realtime's code on demand and sizes the Erlang VM and its worker sets
// for one person or a small team. ERL_ZFLAGS is appended last, so the release's
// own defaults do not override it.
const REALTIME_COMPACT_MEMORY_ENV = {
    RELEASE_MODE: 'interactive',
    ERL_ZFLAGS: '+Q 4096 +P 32768 +zdbbl 4096 +SDcpu 1',
    ERL_FULLSWEEP_AFTER: '10',
    NUM_ACCEPTORS: '10',
    MAX_CONNECTIONS: '200',
    POSTGRES_CDC_SCOPE_SHARDS: '1',
    JANITOR_MAX_CHILDREN: '1',
}

const profilesCache = new Map()

export async function loadPerformanceProfiles(
    profilesPath = PERFORMANCE_PROFILES_PATH,
) {
    const resolved = path.resolve(profilesPath)
    if (!profilesCache.has(resolved)) {
        const parsed = JSON.parse(await readFile(resolved, 'utf8'))
        profilesCache.set(resolved, parsed)
    }
    return profilesCache.get(resolved)
}

export function sortServicesForRestart(serviceNames) {
    const normalized = serviceNames
        .filter(Boolean)
        .map((name) => (LEGACY_MERGED_SERVICE_NAMES.has(name) ? 'core' : name))
    const unique = [...new Set(normalized)]
    const orderIndex = new Map(
        SERVICE_RESTART_ORDER.map((name, index) => [name, index]),
    )
    return unique.sort((left, right) => {
        const leftIdx = orderIndex.get(left) ?? Number.MAX_SAFE_INTEGER
        const rightIdx = orderIndex.get(right) ?? Number.MAX_SAFE_INTEGER
        if (leftIdx !== rightIdx) return leftIdx - rightIdx
        return left.localeCompare(right)
    })
}

function readTrimmedEnv(env, key) {
    const value = env?.[key]
    if (typeof value !== 'string') return ''
    return value.trim()
}

function parseSettingValue(setting, rawValue, sourceLabel = setting.env) {
    if (setting.type === 'boolean') {
        if (typeof rawValue === 'boolean') return rawValue
        if (typeof rawValue === 'string') {
            const normalized = rawValue.trim().toLowerCase()
            if (['true', '1', 'on'].includes(normalized)) return true
            if (['false', '0', 'off'].includes(normalized)) return false
        }
        throw new Error(
            `Invalid boolean value for ${sourceLabel}: ${JSON.stringify(rawValue)}`,
        )
    }

    if (setting.type === 'enum') {
        const allowed = (setting.options ?? []).map((option) => option.value)
        const normalized =
            typeof rawValue === 'string' ? rawValue.trim() : String(rawValue)
        if (!allowed.includes(normalized)) {
            throw new Error(
                `Invalid value for ${sourceLabel}: ${JSON.stringify(rawValue)}. Expected one of: ${allowed.join(', ')}`,
            )
        }
        return normalized
    }

    const numeric =
        typeof rawValue === 'number'
            ? rawValue
            : typeof rawValue === 'string' && rawValue.trim().length > 0
              ? Number(rawValue.trim())
              : Number.NaN
    if (
        !Number.isInteger(numeric) ||
        (typeof setting.min === 'number' && numeric < setting.min) ||
        (typeof setting.max === 'number' && numeric > setting.max)
    ) {
        throw new Error(
            `Invalid integer value for ${sourceLabel}: ${JSON.stringify(rawValue)} (expected ${setting.min}..${setting.max})`,
        )
    }
    return numeric
}

function serializeSettingEnvValue(setting, value) {
    if (setting.type === 'boolean') return value ? 'true' : 'false'
    return String(value)
}

export function validatePerformanceValues(values, profiles) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) {
        throw new Error('Performance settings values must be an object')
    }
    const byId = new Map(
        profiles.settings.map((setting) => [setting.id, setting]),
    )
    const settingValues = {}
    const envVars = {}

    for (const [id, rawValue] of Object.entries(values)) {
        const setting = byId.get(id)
        if (!setting) {
            throw new Error(`Unknown performance setting "${id}"`)
        }
        const parsed = parseSettingValue(setting, rawValue, id)
        settingValues[id] = parsed
        envVars[setting.env] = serializeSettingEnvValue(setting, parsed)
    }

    if (settingValues['postgres.maxConnections'] !== undefined) {
        const restPool = settingValues['rest.dbPool'] ?? DEFAULT_REST_DB_POOL
        const realtimeDbPool =
            settingValues['realtime.dbPoolSize'] ?? DEFAULT_REALTIME_DB_POOL
        const realtimeReplicaPool =
            settingValues['realtime.dbPoolSize'] !== undefined
                ? Math.max(1, settingValues['realtime.dbPoolSize'])
                : DEFAULT_REALTIME_REPLICA_POOL
        assertPostgresMaxConnections({
            maxConnections: settingValues['postgres.maxConnections'],
            restPool,
            realtimeDbPool,
            realtimeReplicaPool,
        })
    }

    return { settingValues, envVars }
}

function splitTokens(raw) {
    return typeof raw === 'string' && raw.trim().length > 0
        ? raw.trim().split(/\s+/).filter(Boolean)
        : []
}

function setNodeMaxOldSpaceSize(existingNodeOptions, heapMb) {
    const tokens = splitTokens(existingNodeOptions).filter(
        (token) => !token.startsWith('--max-old-space-size='),
    )
    tokens.push(`--max-old-space-size=${heapMb}`)
    return tokens.join(' ')
}

// Node rejects --optimize-for-size in NODE_OPTIONS, so the V8 memory flags go
// on the command line, before the entry script.
function setNodeCliFlag(args, flagName, flag) {
    const rest = (args ?? []).filter(
        (arg) => arg !== flagName && !String(arg).startsWith(`${flagName}=`),
    )
    return flag ? [flag, ...rest] : rest
}

function buildGhcRts(existingGhcRts, { cpuCores, maxHeapMb }) {
    const tokens = splitTokens(existingGhcRts).filter((token) => {
        if (cpuCores !== undefined && /^-N\d*$/.test(token)) return false
        if (maxHeapMb !== undefined && /^-M\S+$/.test(token)) return false
        return true
    })
    if (typeof cpuCores === 'number' && cpuCores > 0) {
        tokens.push(`-N${cpuCores}`)
    }
    if (typeof maxHeapMb === 'number' && maxHeapMb > 0) {
        tokens.push(`-M${maxHeapMb}m`)
    }
    return tokens.length > 0 ? tokens.join(' ') : null
}

function buildRealtimeErlAflags(existingErlAflags, schedulers) {
    const base = existingErlAflags?.trim() || '-proto_dist inet_tcp'
    const rawTokens = splitTokens(base)
    const tokens = []
    for (let i = 0; i < rawTokens.length; i += 1) {
        if (rawTokens[i] === '+S') {
            i += 1
            continue
        }
        if (rawTokens[i].startsWith('+S')) {
            continue
        }
        tokens.push(rawTokens[i])
    }
    if (schedulers > 0) {
        tokens.push('+S', `${schedulers}:${schedulers}`)
    }
    return tokens.join(' ')
}

function readConfiguredSettings(env, profiles) {
    const parsed = {}
    for (const setting of profiles.settings) {
        const raw = readTrimmedEnv(env, setting.env)
        if (!raw) continue
        parsed[setting.id] = parseSettingValue(setting, raw, setting.env)
    }
    return parsed
}

export async function buildPostgresPerformanceArgs(
    baseArgs,
    config,
    { serviceEnv = null, profiles: providedProfiles = null } = {},
) {
    const profiles = providedProfiles ?? (await loadPerformanceProfiles())
    const pgEnv = {
        ...(config?.env ?? {}),
        ...(serviceEnv ?? {}),
    }
    const pgValues = readConfiguredSettings(pgEnv, profiles)
    return applyPostgresPerformanceArgs(baseArgs, {
        env: pgEnv,
        values: pgValues,
        isRailway: config?.mode === 'railway',
    })
}

export async function applyPerformanceSettings(
    registry,
    config,
    providedProfiles = null,
) {
    const profiles = providedProfiles ?? (await loadPerformanceProfiles())

    const getServicePerfEnv = (service) => ({
        ...(config?.env ?? {}),
        ...(service?.env ?? {}),
    })

    // Postgres
    const postgres = registry.get('postgres')
    if (postgres) {
        postgres.args = await buildPostgresPerformanceArgs(
            postgres.args,
            config,
            { serviceEnv: postgres.env, profiles },
        )
    }

    // PostgREST
    const rest = registry.get('rest')
    if (rest) {
        const restEnv = getServicePerfEnv(rest)
        const restValues = readConfiguredSettings(restEnv, profiles)
        if (restValues['rest.dbPool'] !== undefined) {
            rest.env.PGRST_DB_POOL = String(restValues['rest.dbPool'])
        }
        if (restValues['rest.dbPoolMaxIdleSeconds'] !== undefined) {
            rest.env.PGRST_DB_POOL_MAX_IDLETIME = String(
                restValues['rest.dbPoolMaxIdleSeconds'],
            )
            // PostgREST v16.6 bundles hasql-pool 1.3.0.4, whose reaper checks
            // only the max lifetime, never the idle time, so idle connections
            // stay open for the default 1800 s. The lifetime closes them.
            // Fixed in hasql-pool 1.3.0.5: drop this after a PostgREST upgrade.
            rest.env.PGRST_DB_POOL_MAX_LIFETIME = String(
                restValues['rest.dbPoolMaxIdleSeconds'],
            )
        }
        if (
            restValues['rest.cpuCores'] !== undefined ||
            restValues['rest.maxHeapMb'] !== undefined
        ) {
            const ghcrts = buildGhcRts(rest.env.GHCRTS, {
                cpuCores: restValues['rest.cpuCores'],
                maxHeapMb: restValues['rest.maxHeapMb'],
            })
            if (ghcrts) {
                rest.env.GHCRTS = ghcrts
            } else {
                delete rest.env.GHCRTS
            }
        }
    }

    // Qdrant server
    const qdrant = registry.get('qdrant')
    if (qdrant) {
        const qdrantEnv = getServicePerfEnv(qdrant)
        const qdrantValues = readConfiguredSettings(qdrantEnv, profiles)
        if (qdrantValues['qdrant.optimizerThreads'] !== undefined) {
            if (qdrantValues['qdrant.optimizerThreads'] > 0) {
                qdrant.env.QDRANT__STORAGE__PERFORMANCE__MAX_OPTIMIZATION_THREADS =
                    String(qdrantValues['qdrant.optimizerThreads'])
            } else {
                delete qdrant.env
                    .QDRANT__STORAGE__PERFORMANCE__MAX_OPTIMIZATION_THREADS
            }
        }
        if (qdrantValues['qdrant.walCapacityMb'] !== undefined) {
            qdrant.env.QDRANT__STORAGE__WAL__WAL_CAPACITY_MB = String(
                qdrantValues['qdrant.walCapacityMb'],
            )
        }
        if (qdrantValues['qdrant.maxWorkers'] !== undefined) {
            if (qdrantValues['qdrant.maxWorkers'] > 0) {
                qdrant.env.QDRANT__SERVICE__MAX_WORKERS = String(
                    qdrantValues['qdrant.maxWorkers'],
                )
            } else {
                delete qdrant.env.QDRANT__SERVICE__MAX_WORKERS
            }
        }
    }

    // Qdrant memory mode (read by app code that creates/patches collections)
    for (const serviceName of QDRANT_CLIENT_SERVICES) {
        const service = registry.get(serviceName)
        if (!service) continue
        const values = readConfiguredSettings(
            getServicePerfEnv(service),
            profiles,
        )
        if (values['qdrant.memoryMode'] !== undefined) {
            service.env.MEMEX_PERF_QDRANT_MEMORY_MODE =
                values['qdrant.memoryMode']
        }
    }

    // Realtime
    const realtime = registry.get('realtime')
    if (realtime) {
        const realtimeEnv = getServicePerfEnv(realtime)
        const realtimeValues = readConfiguredSettings(realtimeEnv, profiles)
        if (realtimeValues['realtime.compactMemory']) {
            Object.assign(realtime.env, REALTIME_COMPACT_MEMORY_ENV)
        }
        if (realtimeValues['realtime.schedulers'] !== undefined) {
            if (realtimeValues['realtime.schedulers'] > 0) {
                realtime.env.ERL_AFLAGS = buildRealtimeErlAflags(
                    realtime.env.ERL_AFLAGS,
                    realtimeValues['realtime.schedulers'],
                )
            }
        }
        if (realtimeValues['realtime.dbPoolSize'] !== undefined) {
            const poolSize = realtimeValues['realtime.dbPoolSize']
            realtime.env.DB_POOL_SIZE = String(poolSize)
            realtime.env.DB_REPLICA_POOL_SIZE = String(Math.max(1, poolSize))
        }
        if (realtimeValues['realtime.broadcastPoolSize'] !== undefined) {
            realtime.env.BROADCAST_POOL_SIZE = String(
                realtimeValues['realtime.broadcastPoolSize'],
            )
        }
        if (realtimeValues['realtime.presencePoolSize'] !== undefined) {
            realtime.env.PRESENCE_POOL_SIZE = String(
                realtimeValues['realtime.presencePoolSize'],
            )
        }
    }

    // Gateway (Caddy) and public-proxy (Railway Caddy)
    for (const proxyName of ['gateway', 'public-proxy']) {
        const proxy = registry.get(proxyName)
        if (!proxy) continue
        const values = readConfiguredSettings(
            getServicePerfEnv(proxy),
            profiles,
        )
        if (values['proxies.gatewayMemoryLimitMb'] !== undefined) {
            if (values['proxies.gatewayMemoryLimitMb'] > 0) {
                proxy.env.GOMEMLIMIT = `${values['proxies.gatewayMemoryLimitMb']}MiB`
            } else {
                delete proxy.env.GOMEMLIMIT
            }
        }
        if (values['proxies.gatewayGcPercent'] !== undefined) {
            if (values['proxies.gatewayGcPercent'] > 0) {
                proxy.env.GOGC = String(values['proxies.gatewayGcPercent'])
            } else {
                delete proxy.env.GOGC
            }
        }
        if (values['proxies.gatewayMaxProcs'] !== undefined) {
            if (values['proxies.gatewayMaxProcs'] > 0) {
                proxy.env.GOMAXPROCS = String(values['proxies.gatewayMaxProcs'])
            } else {
                delete proxy.env.GOMAXPROCS
            }
        }
    }

    // Object storage (versitygw)
    const objectStorage = registry.get('object-storage')
    if (objectStorage) {
        const values = readConfiguredSettings(
            getServicePerfEnv(objectStorage),
            profiles,
        )
        if (values['proxies.objectStorageMemoryLimitMb'] !== undefined) {
            if (values['proxies.objectStorageMemoryLimitMb'] > 0) {
                objectStorage.env.GOMEMLIMIT = `${values['proxies.objectStorageMemoryLimitMb']}MiB`
            } else {
                delete objectStorage.env.GOMEMLIMIT
            }
        }
    }

    // Workers (Node heap + background job concurrency)
    const workers = registry.get('workers')
    if (workers) {
        const workerValues = readConfiguredSettings(
            getServicePerfEnv(workers),
            profiles,
        )
        if (workerValues['node.workersHeapMb'] !== undefined) {
            workers.env.NODE_OPTIONS = setNodeMaxOldSpaceSize(
                workers.env.NODE_OPTIONS,
                workerValues['node.workersHeapMb'],
            )
        }
        const mediaSegmentDownload =
            workerValues['jobs.mediaSegmentDownloadConcurrency']
        const mediaRemux = workerValues['jobs.mediaRemuxConcurrency']
        if (mediaSegmentDownload !== undefined) {
            workers.env.HLS_SEGMENT_DOWNLOAD_CONCURRENCY =
                String(mediaSegmentDownload)
        }
        if (mediaRemux !== undefined) {
            workers.env.HLS_CHUNK_REMUX_MAX_CONCURRENCY = String(mediaRemux)
        }
        if (workerValues['jobs.pdfConcurrency'] !== undefined) {
            workers.env.PDF_INGESTION_RUNNER_CLAIM_BATCH_SIZE = String(
                workerValues['jobs.pdfConcurrency'],
            )
        }
        if (workerValues['jobs.searchSyncConcurrency'] !== undefined) {
            const concurrency = String(
                workerValues['jobs.searchSyncConcurrency'],
            )
            workers.env.QDRANT_SYNC_CONCURRENCY = concurrency
            workers.env.QDRANT_SYNC_BATCH_SIZE = concurrency
        }
        if (workerValues['jobs.namedEntityConcurrency'] !== undefined) {
            workers.env.NAMED_ENTITY_EXTRACTION_BATCH_CONCURRENCY = String(
                workerValues['jobs.namedEntityConcurrency'],
            )
        }
        if (workerValues['jobs.imageRenderConcurrency'] !== undefined) {
            workers.env.MEMEX_PERF_JOBS_IMAGE_RENDER_CONCURRENCY = String(
                workerValues['jobs.imageRenderConcurrency'],
            )
        }
        // The content-indexing resume embeds pending chunks in workers.
        if (workerValues['jobs.embeddingConcurrency'] !== undefined) {
            workers.env.CONTENT_EMBEDDING_CONCURRENCY = String(
                workerValues['jobs.embeddingConcurrency'],
            )
        }
    }

    // Functions (content embedding concurrency runs inside index-content)
    for (const serviceName of FUNCTIONS_SERVICES) {
        const service = registry.get(serviceName)
        if (!service) continue
        const values = readConfiguredSettings(
            getServicePerfEnv(service),
            profiles,
        )
        if (values['jobs.embeddingConcurrency'] !== undefined) {
            service.env.CONTENT_EMBEDDING_CONCURRENCY = String(
                values['jobs.embeddingConcurrency'],
            )
        }
        // Direct search Postgres pool (search/storage/pg-direct.ts)
        if (values['postgres.searchPoolMax'] !== undefined) {
            service.env.SEARCH_PG_POOL_MAX = String(
                values['postgres.searchPoolMax'],
            )
        }
    }

    // Memex Auth's Postgres pool runs in core (legacy: its own auth service)
    for (const serviceName of ['core', 'auth']) {
        const service = registry.get(serviceName)
        if (!service) continue
        const values = readConfiguredSettings(
            getServicePerfEnv(service),
            profiles,
        )
        if (values['postgres.authPoolMax'] !== undefined) {
            service.env.MEMEX_AUTH_PG_POOL_MAX = String(
                values['postgres.authPoolMax'],
            )
        }
    }

    // Other Node app services
    for (const serviceName of NODE_APP_SERVICES) {
        const service = registry.get(serviceName)
        if (!service) continue
        const values = readConfiguredSettings(
            getServicePerfEnv(service),
            profiles,
        )
        if (values['node.servicesHeapMb'] !== undefined) {
            service.env.NODE_OPTIONS = setNodeMaxOldSpaceSize(
                service.env.NODE_OPTIONS,
                values['node.servicesHeapMb'],
            )
        }
    }

    // V8 memory flags for the Node services (local, self-hosted and Railway).
    for (const serviceName of ['core', 'workers', 'provider-runtime']) {
        const service = registry.get(serviceName)
        if (!service) continue
        const values = readConfiguredSettings(
            getServicePerfEnv(service),
            profiles,
        )
        let args = setNodeCliFlag(
            service.args,
            '--optimize-for-size',
            '--optimize-for-size',
        )
        if (values['node.semiSpaceMb'] !== undefined) {
            args = setNodeCliFlag(
                args,
                '--max-semi-space-size',
                values['node.semiSpaceMb'] > 0
                    ? `--max-semi-space-size=${values['node.semiSpaceMb']}`
                    : null,
            )
        }
        service.args = args
    }

    // Idle sleep applies to both local and self-hosted modes (Railway is
    // separate: it does not wake exited processes and handles Qdrant via
    // sleepApplication).
    if (config?.mode !== 'railway') {
        for (const serviceName of IDLE_SLEEP_SERVICES) {
            const service = registry.get(serviceName)
            if (!service) continue
            const values = readConfiguredSettings(
                getServicePerfEnv(service),
                profiles,
            )
            const idleMinutes = values['sleep.idleMinutes']
            if (idleMinutes === undefined) continue
            if (idleMinutes > 0) {
                service.env.MEMEX_IDLE_SLEEP_MINUTES = String(idleMinutes)
            } else {
                delete service.env.MEMEX_IDLE_SLEEP_MINUTES
            }
        }
    }

    return registry
}
