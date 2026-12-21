import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { isProgramInstalled } from './installer.mjs'
import {
    detectPlatform,
    loadManifest,
    programBinaryPath,
    resolveProgramEntry,
} from './manifest.mjs'
import {
    applyPerformanceSettings,
    resolveIdleSleepMinutes,
} from './performance.mjs'
import {
    httpReady,
    objectStorageReadyOnPort,
    qdrantReadyOnPort,
    realtimeReadyOnPort,
    restReadyOnPort,
} from './probes.mjs'
import { makeSocketDir } from './state-dirs.mjs'

async function realtimeReady(config) {
    if (config.mode === 'railway') {
        return httpReady(`http://127.0.0.1:${config.ports.realtime}/healthz`)
    }
    const tenantName = config.env.SELF_HOST_TENANT_NAME || 'realtime-dev'
    return realtimeReadyOnPort({
        port: config.ports.realtimeInternal,
        tenantName,
    })
}

async function qdrantReady(config) {
    return qdrantReadyOnPort({
        port: config.ports.qdrant,
        useTls: config.qdrantUseTls,
        certPath: config.qdrantCertPath,
        apiKey: config.credentials.qdrantApiKey,
    })
}

async function pgIsReady(pgIsReadyBin, config) {
    return new Promise((resolve) => {
        const child = spawn(
            pgIsReadyBin,
            [
                '-h',
                config.pgHost,
                '-p',
                String(config.ports.postgres),
                '-U',
                config.pgUser,
                '-d',
                config.pgDatabase,
            ],
            { stdio: 'ignore' },
        )
        child.once('error', () => resolve(false))
        child.once('exit', (code) => resolve(code === 0))
    })
}

export async function resolveInstalledBinaries(config) {
    const manifest = await loadManifest()
    const platform = detectPlatform()

    const resolveBin = async (
        programName,
        binaryName,
        { optional = false } = {},
    ) => {
        const entry = resolveProgramEntry(manifest, programName, platform)
        const installed = await isProgramInstalled(config.cacheDir, entry)
        if (!installed) {
            if (optional) return null
            throw new Error(
                `Program "${programName}" (${entry.version}) is not installed. Run: node server/launcher/cli.mjs install ${programName}`,
            )
        }
        return programBinaryPath(config.cacheDir, entry, binaryName)
    }

    return {
        platform,
        resolveBin,
    }
}

function parseOptionalPositiveIntMb(env, key) {
    const raw = env?.[key]?.trim()
    if (!raw) return null
    if (!/^[1-9]\d*$/.test(raw)) {
        throw new Error(
            `${key} must be a positive integer in MB (got ${JSON.stringify(raw)}).`,
        )
    }
    const parsed = Number(raw)
    if (!Number.isSafeInteger(parsed)) {
        throw new Error(
            `${key} must be a positive integer in MB (got ${JSON.stringify(raw)}).`,
        )
    }
    return parsed
}

export async function buildServiceRegistry(config) {
    const { resolveBin } = await resolveInstalledBinaries(config)

    const postgresBin = await resolveBin('postgres', 'postgres', {
        optional: true,
    })
    const pgIsReadyBin = await resolveBin('postgres', 'pg_isready', {
        optional: true,
    })
    const realtimeBin = await resolveBin('realtime', 'realtime', {
        optional: true,
    })
    const realtimeServerBin = await resolveBin('realtime', 'server', {
        optional: true,
    })
    const realtimePrepareBin = await resolveBin('realtime', 'prepare', {
        optional: true,
    })
    const postgrestBin = await resolveBin('postgrest', 'postgrest', {
        optional: true,
    })
    const qdrantBin = await resolveBin('qdrant', 'qdrant', { optional: true })
    const caddyBin = await resolveBin('caddy', 'caddy', { optional: true })
    const versitygwBin = await resolveBin('versitygw', 'versitygw', {
        optional: true,
    })
    const ffmpegBin = await resolveBin('ffmpeg', 'ffmpeg', { optional: true })
    const museBin = await resolveBin('muse', 'muse', { optional: true })

    const requireBin = (value, programName) => {
        if (!value) {
            throw new Error(
                `Program "${programName}" is not installed in ${config.cacheDir}. Run: node server/launcher/cli.mjs install`,
            )
        }
        return value
    }

    const runtimeRoot =
        config.env.MEMEX_RUNTIME_ROOT?.trim() ||
        path.join(config.repoRoot, 'dist/server/self-hosted')
    const functionsServerEntry = path.join(runtimeRoot, 'functions/server.mjs')
    const bundledWorkersEntry = path.join(runtimeRoot, 'runtime/workers.js')
    const bundledProviderEntry = path.join(
        runtimeRoot,
        'runtime/provider-runtime.js',
    )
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
    const enableServer =
        config.mode === 'railway' && config.serviceEnvOnly
            ? process.env.MEMEX_CORE_ENABLE_SERVER === 'true'
            : config.env.MEMEX_CORE_ENABLE_SERVER !== 'false'

    const realtimeUsesCaddy = config.mode === 'railway'
    const realtimeTenantName =
        config.env.SELF_HOST_TENANT_NAME || 'realtime-dev'
    const useLocalWatch =
        config.mode === 'local' && resolveIdleSleepMinutes(config) === 0
    const pgEffectiveCacheSizeMb = parseOptionalPositiveIntMb(
        config.env,
        'MEMEX_PERF_PG_EFFECTIVE_CACHE_SIZE_MB',
    )

    const services = [
        {
            name: 'postgres',
            port: config.ports.postgres,
            dependsOn: [],
            stopSignal: 'SIGINT',
            get command() {
                return requireBin(postgresBin, 'postgres')
            },
            args: [
                '-D',
                config.pgDataDir,
                '-h',
                config.pgHost,
                '-p',
                String(config.ports.postgres),
                '-k',
                config.pgSocketDir,
                '-c',
                'wal_level=logical',
                '-c',
                'output_plugin_libraries=pgoutput,test_decoding,wal2json',
                '-c',
                'shared_preload_libraries=pg_cron',
                '-c',
                `cron.database_name=${config.pgDatabase}`,
                // Memex uses no Postgres subscriptions, so the logical
                // replication launcher process is not needed. Realtime's
                // replication slot does not use these workers.
                '-c',
                'max_logical_replication_workers=0',
                // Same as the hosted image: commits do not wait for the WAL
                // flush and checkpoints run less often; disable LLVM JIT and
                // tune random_page_cost for SSD/NVMe storage.
                '-c',
                'synchronous_commit=off',
                '-c',
                'checkpoint_timeout=15min',
                '-c',
                'max_wal_size=4GB',
                '-c',
                'jit=off',
                '-c',
                'random_page_cost=1.1',
                // Per-deployment cache sizing (MEMEX_PERF_PG_SHARED_BUFFERS_MB
                // is applied via applyPerformanceSettings).
                ...(pgEffectiveCacheSizeMb !== null
                    ? ['-c', `effective_cache_size=${pgEffectiveCacheSizeMb}MB`]
                    : []),
            ],
            env: {
                PGDATA: config.pgDataDir,
            },
            async beforeStart({ pgDataDir = config.pgDataDir } = {}) {
                requireBin(postgresBin, 'postgres')
                if (!existsSync(path.join(pgDataDir, 'PG_VERSION'))) {
                    throw new Error(
                        `Postgres data directory ${pgDataDir} is not initialized. Run: node server/launcher/cli.mjs prepare`,
                    )
                }
                await makeSocketDir(config.pgSocketDir)
            },
            ready: () =>
                pgIsReadyBin ? pgIsReady(pgIsReadyBin, config) : false,
        },
        {
            name: 'realtime',
            port: realtimeUsesCaddy
                ? config.ports.realtime
                : config.ports.realtimeInternal,
            ...(realtimeUsesCaddy
                ? { extraPorts: [config.ports.realtimeInternal] }
                : {}),
            dependsOn: ['postgres'],
            command: '/bin/sh',
            args: [
                path.join(
                    config.repoRoot,
                    'server/services/railway/realtime/start.sh',
                ),
            ],
            env: {
                ...(realtimeUsesCaddy
                    ? {
                          PORT: String(config.ports.realtime),
                          CADDY_BIN: caddyBin ?? 'caddy',
                          CADDYFILE: path.join(
                              config.repoRoot,
                              'server/services/railway/realtime/Caddyfile',
                          ),
                          REALTIME_ENABLE_CADDY: 'true',
                      }
                    : {
                          REALTIME_ENABLE_CADDY: 'false',
                      }),
                REALTIME_INTERNAL_PORT: String(config.ports.realtimeInternal),
                SELF_HOST_TENANT_NAME: realtimeTenantName,
                GEN_RPC_TCP_SERVER_PORT:
                    config.env.GEN_RPC_TCP_SERVER_PORT?.trim() ||
                    String(5369 + config.portOffset),
                GEN_RPC_TCP_CLIENT_PORT:
                    config.env.GEN_RPC_TCP_CLIENT_PORT?.trim() ||
                    String(5369 + config.portOffset),
                DB_HOST: config.pgHost,
                DB_IP_VERSION: 'ipv4',
                DB_PORT: String(config.ports.postgres),
                ...config.access.realtime,
                DB_NAME: config.pgDatabase,

                SECRET_KEY_BASE: config.credentials.realtimeSecret,
                DB_ENC_KEY: config.credentials.realtimeEncryptionKey,
                ANON_KEY: config.credentials.anonKey,
                MEMEX_PUBLISHABLE_KEY: config.credentials.publishableKey,
                SEED_SELF_HOST: 'true',
                RUN_JANITOR: 'true',
                RLIMIT_NOFILE: '10000',
                ERL_CRASH_DUMP: path.join(config.logsDir, 'erl_crash.dump'),
                REALTIME_BIN: realtimeBin ?? '',
                REALTIME_SERVER_BIN: realtimeServerBin ?? '',
                REALTIME_PREPARE_BIN: realtimePrepareBin ?? '',
                REALTIME_RUN_SCRIPT: '',
                REALTIME_PREPARE_SCRIPT: path.join(
                    config.repoRoot,
                    'server/services/railway/realtime/prepare-database.exs',
                ),
                NODE_BIN: config.nodeBin,
            },
            async beforeStart() {
                requireBin(realtimeBin, 'realtime')
                requireBin(realtimeServerBin, 'realtime')
                if (realtimeUsesCaddy) {
                    requireBin(caddyBin, 'caddy')
                }
            },
            ready: () => realtimeReady(config),
        },
        {
            name: 'rest',
            port: config.ports.rest,
            extraPorts: [config.ports.restAdmin],
            dependsOn: ['postgres'],
            get command() {
                return requireBin(postgrestBin, 'postgrest')
            },
            args: [],
            env: {
                PGRST_DB_URI: `postgresql://authenticator:${encodeURIComponent(config.restDatabasePassword)}@${config.pgHost}:${config.ports.postgres}/${config.pgDatabase}?connect_timeout=5`,
                PGRST_DB_SCHEMAS: (
                    config.localDbConfig.api?.schemas ?? ['public']
                ).join(','),
                PGRST_DB_EXTRA_SEARCH_PATH: (
                    config.localDbConfig.api?.extra_search_path ?? [
                        'public',
                        'extensions',
                    ]
                ).join(','),
                PGRST_DB_ANON_ROLE: 'anon',
                ...config.access.rest,
                PGRST_DB_MAX_ROWS: String(
                    config.localDbConfig.api?.max_rows ?? 1000,
                ),
                PGRST_SERVER_HOST: '127.0.0.1',
                PGRST_SERVER_PORT: String(config.ports.rest),
                PGRST_ADMIN_SERVER_HOST: '127.0.0.1',
                PGRST_ADMIN_SERVER_PORT: String(config.ports.restAdmin),
            },
            async beforeStart() {
                requireBin(postgrestBin, 'postgrest')
            },
            ready: () => restReadyOnPort({ adminPort: config.ports.restAdmin }),
        },
        {
            name: 'qdrant',
            port: config.ports.qdrant,
            extraPorts: [config.ports.qdrantGrpc],
            cwd: config.qdrantDataDir,
            dependsOn: [],
            command: '/bin/sh',
            args: [
                path.join(
                    config.repoRoot,
                    'server/services/railway/qdrant/start.sh',
                ),
            ],
            env: {
                QDRANT_BIN: qdrantBin ?? '',
                QDRANT_STORAGE_ROOT: config.qdrantDataDir,
                QDRANT__SERVICE__HOST: '127.0.0.1',
                QDRANT__SERVICE__HTTP_PORT: String(config.ports.qdrant),
                QDRANT__SERVICE__GRPC_PORT: String(config.ports.qdrantGrpc),
                QDRANT__SERVICE__API_KEY: config.credentials.qdrantApiKey,
                QDRANT_READ_API_KEY:
                    config.env.QDRANT_READ_API_KEY?.trim() || '',
                QDRANT__SERVICE__ENABLE_TLS: config.qdrantUseTls
                    ? 'true'
                    : 'false',
                ...(config.qdrantUseTls
                    ? {
                          QDRANT__TLS__CERT: config.qdrantCertPath,
                          QDRANT__TLS__KEY: config.qdrantKeyPath,
                      }
                    : {}),
                QDRANT_DISABLE_STORAGE_MONITOR:
                    config.env.QDRANT_DISABLE_STORAGE_MONITOR?.trim() ||
                    'false',
            },
            async beforeStart() {
                requireBin(qdrantBin, 'qdrant')
                await mkdir(config.qdrantDataDir, { recursive: true })
            },
            ready: () => qdrantReady(config),
        },
        {
            name: 'object-storage',
            port: config.ports.objectStorage,
            dependsOn: [],
            get command() {
                return requireBin(versitygwBin, 'versitygw')
            },
            args: [
                '--port',
                `127.0.0.1:${config.ports.objectStorage}`,
                '--region',
                config.objectStorage.region,
                '--health',
                '/healthz',
                ...(config.objectStorage.backend === 'posix'
                    ? [
                          'posix',
                          ...(config.objectStorage.posix.sidecarDir
                              ? [
                                    '--sidecar',
                                    config.objectStorage.posix.sidecarDir,
                                ]
                              : []),
                          config.objectStorage.posix.dir,
                      ]
                    : [
                          's3',
                          ...(config.objectStorage.s3.endpoint
                              ? ['--endpoint', config.objectStorage.s3.endpoint]
                              : []),
                          '--region',
                          config.objectStorage.s3.region,
                          ...(config.objectStorage.s3.forcePathStyle
                              ? ['--use-path-style']
                              : []),
                          ...(config.objectStorage.s3.disableDataIntegrityCheck
                              ? ['--disable-data-integrity-check']
                              : []),
                      ]),
            ],
            env: {
                ROOT_ACCESS_KEY_ID: config.objectStorage.accessKeyId,
                ROOT_SECRET_ACCESS_KEY: config.objectStorage.secretAccessKey,
                ...(config.objectStorage.backend === 's3'
                    ? {
                          VGW_S3_ACCESS_KEY:
                              config.objectStorage.s3.accessKeyId,
                          VGW_S3_SECRET_KEY:
                              config.objectStorage.s3.secretAccessKey,
                      }
                    : {}),
            },
            async beforeStart() {
                requireBin(versitygwBin, 'versitygw')
                if (config.objectStorage.backend === 'posix') {
                    await mkdir(
                        path.join(
                            config.objectStorage.posix.dir,
                            config.objectStorage.bucket,
                        ),
                        { recursive: true, mode: 0o700 },
                    )
                    if (config.objectStorage.posix.sidecarDir) {
                        await mkdir(config.objectStorage.posix.sidecarDir, {
                            recursive: true,
                            mode: 0o700,
                        })
                    }
                    return
                }
                if (
                    !config.objectStorage.s3.accessKeyId ||
                    !config.objectStorage.s3.secretAccessKey
                ) {
                    throw new Error(
                        'MEMEX_OBJECT_STORAGE_BACKEND=s3 requires MEMEX_OBJECT_STORAGE_S3_ACCESS_KEY_ID and MEMEX_OBJECT_STORAGE_S3_SECRET_ACCESS_KEY.',
                    )
                }
            },
            ready: () =>
                objectStorageReadyOnPort({ port: config.ports.objectStorage }),
        },
        {
            name: 'core',
            port: config.ports.auth,
            extraPorts: [
                config.ports.storageGateway,
                config.ports.functionsAlwaysOn,
                config.ports.functionsServerless,
                ...(enableServer ? [config.ports.server] : []),
            ],
            dependsOn: [
                'postgres',
                'object-storage',
                'rest',
                'realtime',
                'qdrant',
            ],
            restartOnExit: config.mode === 'local',
            // Same delay as the systemd unit's RestartSec for core.
            restartDelayMs: 2_000,
            // With idle sleep on, core restarts itself when idle after use. The
            // watchdog then holds core's listening sockets across restarts,
            // like memex-core.socket does under systemd.
            holdListenSockets: resolveIdleSleepMinutes(config) > 0,
            command: config.nodeBin,
            args: [
                ...(enableServer && !hasBundledServer
                    ? ['--import', 'tsx']
                    : []),
                path.join(config.repoRoot, 'server/launcher/core.mjs'),
            ],
            env: {
                ...config.sharedRuntimeEnv,
                NODE_ENV:
                    config.mode === 'local' ? 'development' : 'production',
                HOST: config.mode === 'railway' ? '::' : '127.0.0.1',
                MEMEX_SELF_HOSTED_RUNTIME: 'native',
                MEMEX_RUNTIME_MODE: config.mode,
                // Only Core manages the self-hosted installation.
                ...(config.mode === 'self-hosted' && config.envFilePath
                    ? { MEMEX_ENV_FILE: path.resolve(config.envFilePath) }
                    : {}),
                // Setup restarts the stack with the same launcher flags.
                MEMEX_LAUNCHER_HOME: config.homeDir,
                MEMEX_REPO_ROOT: config.repoRoot,
                MEMEX_LAUNCHER_CACHE_DIR: config.cacheDir,
                MEMEX_CORE_ERROR_HANDLER_ENTRY: path.join(
                    runtimeRoot,
                    'runtime/core-error-handler.js',
                ),
                MEMEX_CORE_ENABLE_AUTH: 'true',
                MEMEX_CORE_ENABLE_STORAGE: 'true',
                MEMEX_CORE_ENABLE_FUNCTIONS: 'true',
                MEMEX_CORE_ENABLE_SERVER: enableServer ? 'true' : 'false',
                MEMEX_CORE_AUTH_ENTRY: path.join(
                    config.repoRoot,
                    'server/services/railway/auth/server.mjs',
                ),
                MEMEX_CORE_AUTH_PORT: String(config.ports.auth),
                MEMEX_CORE_STORAGE_ENTRY: path.join(
                    config.repoRoot,
                    'server/services/railway/storage-gateway/server.mjs',
                ),
                MEMEX_CORE_STORAGE_PORT: String(config.ports.storageGateway),
                MEMEX_CORE_FUNCTIONS_ENTRY: functionsServerEntry,
                MEMEX_CORE_FUNCTIONS_ALWAYS_ON_PORT: String(
                    config.ports.functionsAlwaysOn,
                ),
                MEMEX_CORE_FUNCTIONS_SERVERLESS_PORT: String(
                    config.ports.functionsServerless,
                ),
                MEMEX_CORE_SERVER_ENTRY: serverEntry,
                MEMEX_CORE_SERVER_PORT: String(config.ports.server),
                MEMEX_WEB_DIST_DIR:
                    config.env.MEMEX_WEB_DIST_DIR?.trim() ||
                    (existsSync(bundledWebDir)
                        ? bundledWebDir
                        : path.join(config.repoRoot, 'dist/web')),
                TSX_TSCONFIG_PATH: path.join(
                    config.repoRoot,
                    'server/tsconfig.json',
                ),
                MEMEX_AUTH_PGHOST: config.pgHost,
                MEMEX_AUTH_PGPORT: String(config.ports.postgres),
                MEMEX_AUTH_PGDATABASE: config.pgDatabase,
                MEMEX_AUTH_PGUSER: 'memex_auth_service',
                MEMEX_AUTH_MODE: 'serve',
                MEMEX_PUBLIC_ORIGIN: config.publicOrigin,
                MEMEX_AUTH_REDIRECT_URLS: config.redirectUrls,
                MEMEX_AUTH_GATEWAY_SECRET: config.credentials.authGatewaySecret,
                ...config.access.core,
                MEMEX_CORS_ALLOWED_ORIGINS: config.corsOrigins,
                MEMEX_EXTENSION_IDS:
                    config.env.MEMEX_EXTENSION_IDS ||
                    'jafcdndekgfbdajgmkiogbjackacckdp',
                PROVIDER_RUNTIME_URL: config.providerOrigin,
                MEMEX_AUTH_PROVISION_SQL: path.join(
                    config.repoRoot,
                    'server/services/railway/auth/provision-role.sql',
                ),
                MEMEX_STORAGE_GATEWAY_SECRET:
                    config.credentials.storageGatewaySecret,
                MEMEX_S3_ENDPOINT: config.s3.endpoint,
                MEMEX_S3_REGION: config.s3.region,
                MEMEX_S3_BUCKET: config.s3.bucket,
                MEMEX_S3_ACCESS_KEY_ID: config.s3.accessKeyId,
                MEMEX_S3_SECRET_ACCESS_KEY: config.s3.secretAccessKey,
                MEMEX_S3_FORCE_PATH_STYLE: config.s3.forcePathStyle,
                BACKGROUND_WORKERS_URL: config.workersOrigin,
                BACKGROUND_WORKER_SERVICE_TOKEN:
                    config.backgroundWorkerServiceToken,
                ...config.oauthEnv,
            },
            async beforeStart() {
                const entry = this.env?.MEMEX_CORE_FUNCTIONS_ENTRY
                if (
                    this.env?.MEMEX_CORE_ENABLE_FUNCTIONS !== 'false' &&
                    entry &&
                    !existsSync(entry)
                ) {
                    throw new Error(
                        `Compiled functions entrypoint not found at ${entry}. Run: node server/launcher/cli.mjs prepare`,
                    )
                }
            },
            async ready() {
                const checks = []
                if (this.env?.MEMEX_CORE_ENABLE_AUTH !== 'false') {
                    const port =
                        Number(this.env?.MEMEX_CORE_AUTH_PORT) ||
                        config.ports.auth
                    checks.push(
                        httpReady(
                            `http://127.0.0.1:${port}/api/v1/auth/healthz`,
                        ),
                    )
                }
                if (this.env?.MEMEX_CORE_ENABLE_STORAGE !== 'false') {
                    const port =
                        Number(this.env?.MEMEX_CORE_STORAGE_PORT) ||
                        config.ports.storageGateway
                    checks.push(httpReady(`http://127.0.0.1:${port}/healthz`))
                }
                if (this.env?.MEMEX_CORE_ENABLE_FUNCTIONS !== 'false') {
                    const alwaysOnPort =
                        Number(this.env?.MEMEX_CORE_FUNCTIONS_ALWAYS_ON_PORT) ||
                        config.ports.functionsAlwaysOn
                    const serverlessPort =
                        Number(
                            this.env?.MEMEX_CORE_FUNCTIONS_SERVERLESS_PORT,
                        ) || config.ports.functionsServerless
                    checks.push(
                        httpReady(`http://127.0.0.1:${alwaysOnPort}/ping`),
                        httpReady(`http://127.0.0.1:${serverlessPort}/ping`),
                    )
                }
                if (this.env?.MEMEX_CORE_ENABLE_SERVER === 'true') {
                    const serverPort =
                        Number(this.env?.MEMEX_CORE_SERVER_PORT) ||
                        config.ports.server
                    checks.push(
                        httpReady(`http://127.0.0.1:${serverPort}/healthz`),
                    )
                }
                const results = await Promise.all(checks)
                return results.every(Boolean)
            },
        },
        {
            name: 'gateway',
            port: config.ports.gateway,
            dependsOn: ['realtime', 'rest', 'core'],
            command: '/bin/sh',
            args: [
                path.join(
                    config.repoRoot,
                    'server/services/railway/rest-gateway/start.sh',
                ),
            ],
            env: {
                CADDY_BIN: caddyBin ?? 'caddy',
                MEMEX_GATEWAY_CADDYFILE: path.join(
                    config.repoRoot,
                    'server/services/railway/rest-gateway/Caddyfile',
                ),
                ...config.access.gateway,
                MEMEX_GATEWAY_LISTEN_PORT: String(config.ports.gateway),
                MEMEX_GATEWAY_AUTH_UPSTREAM: `127.0.0.1:${config.ports.auth}`,
                MEMEX_GATEWAY_REST_UPSTREAM: `127.0.0.1:${config.ports.rest}`,
                MEMEX_GATEWAY_REALTIME_UPSTREAM: `127.0.0.1:${config.ports.realtimeInternal}`,
                SELF_HOST_TENANT_NAME: realtimeTenantName,
                MEMEX_GATEWAY_STORAGE_UPSTREAM: `127.0.0.1:${config.ports.storageGateway}`,
                MEMEX_GATEWAY_FUNCTIONS_UPSTREAM: `127.0.0.1:${config.ports.functionsAlwaysOn}`,
                MEMEX_STORAGE_GATEWAY_SECRET:
                    config.credentials.storageGatewaySecret,
                ANON_KEY: config.credentials.anonKey,
                SERVICE_ROLE_KEY: config.credentials.serviceKey,
                MEMEX_PUBLISHABLE_KEY: config.credentials.publishableKey,
                MEMEX_SECRET_KEY: config.credentials.secretKey,
                ANON_KEY_ASYMMETRIC:
                    config.env.ANON_KEY_ASYMMETRIC?.trim() ||
                    config.credentials.anonKey,
                SERVICE_ROLE_KEY_ASYMMETRIC:
                    config.env.SERVICE_ROLE_KEY_ASYMMETRIC?.trim() ||
                    config.credentials.serviceKey,
            },
            async beforeStart() {
                requireBin(caddyBin, 'caddy')
            },
            ready: () =>
                httpReady(`http://127.0.0.1:${config.ports.gateway}/`, {
                    acceptStatuses: [403],
                }),
        },
        {
            name: 'workers',
            port: config.ports.workers,
            dependsOn: ['postgres', 'qdrant', 'gateway'],
            command: config.nodeBin,
            args: existsSync(bundledWorkersEntry)
                ? useLocalWatch
                    ? ['--watch', bundledWorkersEntry]
                    : [bundledWorkersEntry]
                : [
                      '--import',
                      'tsx',
                      path.join(
                          config.repoRoot,
                          'server/src/runtime/background-workers/index.ts',
                      ),
                  ],
            env: {
                ...config.sharedRuntimeEnv,
                PORT: String(config.ports.workers),
                ...config.access.workers,
                MEMEX_RUNTIME_MODE: config.mode,
                ENABLED_BACKGROUND_RUNNERS:
                    config.env.ENABLED_BACKGROUND_RUNNERS ||
                    'pdf-ingestion,auto-tagging-backfill,named-entity-indexing,save-content-bulk-import,media-transcription,chat-thread-indexing',
                // The workers load <root>/server/services/local/.env for
                // unset keys; an isolated stack points them at its home,
                // which has no such file.
                MEMEX_BACKEND_REPO_ROOT: config.isolatedEnv
                    ? config.homeDir
                    : config.repoRoot,
                TSX_TSCONFIG_PATH: path.join(
                    config.repoRoot,
                    'server/tsconfig.json',
                ),
                ...(ffmpegBin ? { FFMPEG_BIN: ffmpegBin } : {}),
            },
            ready: () =>
                httpReady(`http://127.0.0.1:${config.ports.workers}/ping`),
        },
        {
            name: 'provider-runtime',
            port: config.ports.providerRuntime,
            dependsOn: ['postgres', 'core'],
            command: config.nodeBin,
            args: existsSync(bundledProviderEntry)
                ? useLocalWatch
                    ? ['--watch', bundledProviderEntry]
                    : [bundledProviderEntry]
                : [
                      '--import',
                      'tsx',
                      path.join(
                          config.repoRoot,
                          'server/services/railway/provider-runtime/src/server.ts',
                      ),
                  ],
            env: {
                ...Object.fromEntries(
                    Object.entries(config.sharedRuntimeEnv).filter(([key]) =>
                        /^(?:PROVIDER_RUNTIME_|MEMEX_(?:PUBLIC_ORIGIN|ANON_KEY|API_URL|CORS_ALLOWED_ORIGINS|IDLE_SLEEP_MINUTES)$|AUTH_ORIGIN$|NODE_ENV$|SENTRY_)/.test(
                            key,
                        ),
                    ),
                ),
                ...config.access['provider-runtime'],
                PORT: String(config.ports.providerRuntime),
                PROVIDER_RUNTIME_AUTH_ROOT: config.providerStateDir,
                PROVIDER_RUNTIME_STATE_ROOT: path.join(
                    config.providerStateDir,
                    'state',
                ),
                PROVIDER_RUNTIME_WORKSPACE_ROOT: path.join(
                    config.providerStateDir,
                    'workspaces',
                ),
                PROVIDER_RUNTIME_MEMEX_MCP_URL: `${config.alwaysOnFunctionsOrigin}/api/v1/functions/mcp-server`,
                PROVIDER_RUNTIME_ENCRYPTION_KEY:
                    config.sharedRuntimeEnv.PROVIDER_RUNTIME_ENCRYPTION_KEY ||
                    'memex-local-provider-runtime-encryption-key-v1',
                TSX_TSCONFIG_PATH: path.join(
                    config.repoRoot,
                    'server/services/railway/provider-runtime/tsconfig.json',
                ),
                ...(museBin
                    ? {
                          PATH: `${path.dirname(museBin)}:${process.env.PATH ?? ''}`,
                      }
                    : {}),
            },
            async beforeStart() {
                await mkdir(path.join(config.providerStateDir, 'state'), {
                    recursive: true,
                    mode: 0o700,
                })
                await mkdir(path.join(config.providerStateDir, 'workspaces'), {
                    recursive: true,
                    mode: 0o700,
                })
            },
            ready: () =>
                httpReady(
                    `http://127.0.0.1:${config.ports.providerRuntime}/health`,
                ),
        },
    ]

    const registry = new Map(services.map((service) => [service.name, service]))
    return applyPerformanceSettings(registry, config)
}

export const LEGACY_MERGED_SERVICES = new Set([
    'auth',
    'storage-gateway',
    'functions-always-on',
    'functions-serverless',
    'server',
])

// Pre-cutover compatibility for existing Railway single-service containers
// (auth, storage-gateway, functions-always-on, functions-serverless, server)
// started with `--mode railway --no-deps`.
export function buildLegacySingleService(name, config) {
    const runtimeRoot =
        config.env.MEMEX_RUNTIME_ROOT?.trim() ||
        path.join(config.repoRoot, 'dist/server/self-hosted')
    const functionsServerEntry = path.join(runtimeRoot, 'functions/server.mjs')

    if (name === 'auth') {
        return {
            name: 'auth',
            port: config.ports.auth,
            dependsOn: [],
            command: config.nodeBin,
            args: [
                path.join(
                    config.repoRoot,
                    'server/services/railway/auth/server.mjs',
                ),
            ],
            env: {
                NODE_ENV: 'production',
                PORT: String(config.ports.auth),
                MEMEX_AUTH_PROVISION_SQL: path.join(
                    config.repoRoot,
                    'server/services/railway/auth/provision-role.sql',
                ),
            },
            ready: () =>
                httpReady(
                    `http://127.0.0.1:${config.ports.auth}/api/v1/auth/health`,
                ),
        }
    }

    if (name === 'storage-gateway') {
        return {
            name: 'storage-gateway',
            port: config.ports.storageGateway,
            dependsOn: [],
            command: config.nodeBin,
            args: [
                path.join(
                    config.repoRoot,
                    'server/services/railway/storage-gateway/server.mjs',
                ),
            ],
            env: {
                NODE_ENV: 'production',
                PORT: String(config.ports.storageGateway),
            },
            ready: () =>
                httpReady(
                    `http://127.0.0.1:${config.ports.storageGateway}/healthz`,
                ),
        }
    }

    if (name === 'functions-always-on' || name === 'functions-serverless') {
        const tier = name === 'functions-always-on' ? 'always-on' : 'serverless'
        const port =
            tier === 'always-on'
                ? config.ports.functionsAlwaysOn
                : config.ports.functionsServerless
        return {
            name,
            port,
            dependsOn: [],
            command: config.nodeBin,
            args: [functionsServerEntry, '--tier', tier],
            env: {
                ...config.sharedRuntimeEnv,
                PORT: String(port),
                ...config.access[name],
                MEMEX_FUNCTIONS_TIER: tier,
            },
            async beforeStart() {
                if (!existsSync(functionsServerEntry)) {
                    throw new Error(
                        `Compiled functions entrypoint not found at ${functionsServerEntry}. Run: node server/launcher/cli.mjs prepare`,
                    )
                }
            },
            ready: () => httpReady(`http://127.0.0.1:${port}/ping`),
        }
    }

    return null
}
