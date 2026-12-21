import { oldestFileMtimeMs, newestMtimeMs } from './runtime-mtimes.mjs'
import { spawn } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { buildPostgresPerformanceArgs } from './performance.mjs'
import { resolveInstalledBinaries } from './services.mjs'
import { makeSocketDir } from './state-dirs.mjs'
import { assertPortAvailable, readServiceState } from './supervisor.mjs'

function run(command, args, { cwd, env = {}, inherit = false } = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, {
            cwd,
            env: { ...process.env, ...env },
            stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
        })
        let output = ''
        if (!inherit) {
            child.stdout.on('data', (chunk) => {
                output += chunk
            })
            child.stderr.on('data', (chunk) => {
                output += chunk
            })
        }
        child.once('error', reject)
        child.once('close', (code) => {
            if (code === 0) resolve(output)
            else {
                reject(
                    new Error(
                        `${command} ${args.join(' ')} exited with ${code}${output ? `:\n${output.slice(-2000)}` : ''}`,
                    ),
                )
            }
        })
    })
}

async function isPostgresReady(pgIsReadyBin, config) {
    try {
        await run(pgIsReadyBin, [
            '-h',
            config.pgHost,
            '-p',
            String(config.ports.postgres),
            '-U',
            config.pgUser,
            '-d',
            config.pgDatabase,
        ])
        return true
    } catch {
        return false
    }
}

async function ensureQdrantTls(config, log) {
    if (!config.qdrantUseTls) return
    if (existsSync(config.qdrantCertPath) && existsSync(config.qdrantKeyPath)) {
        const parsed = new X509Certificate(
            await readFile(config.qdrantCertPath),
        )
        if (
            parsed.checkHost('localhost') &&
            Date.parse(parsed.validTo) > Date.now() + 86_400_000
        ) {
            return
        }
    }
    await mkdir(config.qdrantTlsDir, { recursive: true, mode: 0o700 })
    log('Generating local self-signed TLS certificate for Qdrant...')
    await run('openssl', [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-sha256',
        '-nodes',
        '-days',
        '365',
        '-subj',
        '/CN=Memex native Qdrant',
        '-addext',
        'subjectAltName=DNS:localhost,IP:127.0.0.1',
        '-addext',
        'basicConstraints=critical,CA:TRUE',
        '-addext',
        'extendedKeyUsage=serverAuth',
        '-keyout',
        config.qdrantKeyPath,
        '-out',
        config.qdrantCertPath,
    ])
}

async function ensurePostgresCluster(config, initdbBin, log) {
    if (existsSync(path.join(config.pgDataDir, 'PG_VERSION'))) {
        log(`Postgres cluster already initialized at ${config.pgDataDir}.`)
        return false
    }
    await mkdir(config.pgDataDir, { recursive: true, mode: 0o700 })
    const pwFile = path.join(config.stateDir, '.pg-init-pw')
    await mkdir(config.stateDir, { recursive: true, mode: 0o700 })
    await writeFile(pwFile, `${config.credentials.databasePassword}\n`, {
        mode: 0o600,
    })
    try {
        log(`Initializing Postgres 17 cluster at ${config.pgDataDir}...`)
        await run(initdbBin, [
            '-D',
            config.pgDataDir,
            '-U',
            config.pgUser,
            '--auth-host=scram-sha-256',
            '--auth-local=trust',
            '--encoding=UTF8',
            '--locale=C',
            '--pwfile',
            pwFile,
        ])
        return true
    } finally {
        await rm(pwFile, { force: true }).catch(() => {})
    }
}

async function withTempPostgres(
    config,
    { postgresBin, pgIsReadyBin },
    log,
    fn,
) {
    const ownedPostgres = await readServiceState(config, 'postgres')
    if (ownedPostgres && (await isPostgresReady(pgIsReadyBin, config))) {
        return fn()
    }
    await assertPortAvailable(config.ports.postgres, 'postgres', config)
    await makeSocketDir(config.pgSocketDir)
    const postgresArgs = await buildPostgresPerformanceArgs(
        [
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
        ],
        config,
    )
    log(`Starting temporary Postgres on 127.0.0.1:${config.ports.postgres}...`)
    const child = spawn(postgresBin, postgresArgs, {
        env: { ...process.env, PGDATA: config.pgDataDir },
        stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stderr = ''
    child.stderr.on('data', (chunk) => {
        stderr += chunk
    })

    const isAlive = () =>
        child.pid !== undefined &&
        child.exitCode === null &&
        child.signalCode === null

    const stopTemp = async () => {
        if (!isAlive()) return
        child.kill('SIGINT')
        const deadline = Date.now() + 15_000
        while (isAlive() && Date.now() < deadline) {
            await delay(150)
        }
        if (isAlive()) child.kill('SIGKILL')
    }

    try {
        await once(child, 'spawn')
        const deadline = Date.now() + 60_000
        while (Date.now() < deadline) {
            if (!isAlive()) {
                throw new Error(
                    `Temporary Postgres exited early (${child.exitCode ?? child.signalCode}):\n${stderr.slice(-2000)}`,
                )
            }
            if (await isPostgresReady(pgIsReadyBin, config)) break
            await delay(250)
        }
        if (!(await isPostgresReady(pgIsReadyBin, config))) {
            throw new Error(
                `Temporary Postgres did not become ready on port ${config.ports.postgres}:\n${stderr.slice(-2000)}`,
            )
        }
        return await fn()
    } finally {
        await stopTemp()
    }
}

async function prepareRealtimeDatabase(
    config,
    { realtimeBin, realtimePrepareBin },
    log,
) {
    const realtimeEnv = {
        DB_HOST: config.pgHost,
        DB_IP_VERSION: config.mode === 'railway' ? 'ipv6' : 'ipv4',
        DB_PORT: String(config.ports.postgres),
        DB_USER: config.pgUser,
        DB_PASSWORD: config.credentials.databasePassword,
        DB_NAME: config.pgDatabase,
        DB_AFTER_CONNECT_QUERY: 'SET search_path TO _realtime',
        API_JWT_SECRET: config.access.realtime.API_JWT_SECRET,
        API_JWT_JWKS: config.access.realtime.API_JWT_JWKS,
        METRICS_JWT_SECRET: config.access.realtime.METRICS_JWT_SECRET,
        SECRET_KEY_BASE: config.credentials.realtimeSecret,
        DB_ENC_KEY: config.credentials.realtimeEncryptionKey,
        ANON_KEY: config.credentials.anonKey,
        MEMEX_PUBLISHABLE_KEY: config.credentials.publishableKey,
        SELF_HOST_TENANT_NAME:
            config.env.SELF_HOST_TENANT_NAME || 'realtime-dev',
        APP_NAME: 'realtime',
        POD_IP: '127.0.0.1',
        ERL_AFLAGS: '-proto_dist inet_tcp',
        REALTIME_IP_VERSION: 'ipv4',
        SEED_SELF_HOST: 'true',
        RUN_JANITOR: 'false',
        ERL_CRASH_DUMP: path.join(config.logsDir, 'erl_crash.dump'),
    }
    const prepareScript = path.join(
        config.repoRoot,
        'server/services/railway/realtime/prepare-database.exs',
    )
    await mkdir(config.logsDir, { recursive: true, mode: 0o700 })
    log('Preparing Realtime schemas and roles (_realtime, realtime)...')
    const result = await run(realtimeBin, ['eval', `Code.eval_file("${prepareScript}")`], {
        cwd: config.repoRoot,
        env: realtimeEnv,
    })
    if (!result.includes('MEMEX_REALTIME_PREPARED')) {
        log('Bootstrapping Realtime schemas with the installer login...')
        await run(realtimePrepareBin, [], {
            cwd: config.repoRoot,
            env: realtimeEnv,
            inherit: true,
        })
    }
    // bin/prepare persists the connection in the tenant, including its
    // password. Replace the bootstrap connection before starting any service.
    return async () => {
        log('Provisioning the Realtime tenant with its runtime login...')
        // The one-shot preparer also creates the tenant schema. The restricted
        // login only needs to replace the installer connection in the seed.
        await run(realtimeBin, ['eval', 'Realtime.Release.seeds(Realtime.Repo)'], {
            cwd: config.repoRoot,
            env: {
                ...realtimeEnv,
                ...config.access.realtime,
                PORT: String(config.ports.realtimeInternal),
                GEN_RPC_TCP_SERVER_PORT: String(5369 + config.portOffset),
                GEN_RPC_TCP_CLIENT_PORT: String(5369 + config.portOffset),
            },
            inherit: true,
        })
    }
}

async function runMigrationsAndProvisionLogins(config, log, migrationsDir) {
    log('Applying migrations and provisioning auth/PostgREST logins...')
    await run(
        config.nodeBin,
        [
            path.join(config.repoRoot, 'server/scripts/database/migrate.mjs'),
        ],
        {
            cwd: config.repoRoot,
            env: {
                MEMEX_DATABASE_URL: config.superuserDatabaseUrl,
                JWT_SECRET: config.credentials.jwtSecret,
                ...(config.env.MEMEX_AUTH_DATABASE_PASSWORD?.trim()
                    ? {
                          MEMEX_AUTH_DATABASE_PASSWORD:
                              config.env.MEMEX_AUTH_DATABASE_PASSWORD.trim(),
                      }
                    : {}),
                ...(config.restDatabasePassword
                    ? {
                          MEMEX_REST_DATABASE_PASSWORD:
                              config.restDatabasePassword,
                      }
                    : {}),
                MEMEX_STATE_ROOT: config.stateDir,
                MEMEX_MIGRATIONS_DIR: migrationsDir ?? path.join(
                    config.repoRoot,
                    'server/database/migrations',
                ),
                MEMEX_AUTH_PROVISION_SQL: path.join(
                    config.repoRoot,
                    'server/services/railway/auth/provision-role.sql',
                ),
            },
            inherit: true,
        },
    )
}

async function seedLocalDatabase(config, psqlBin, log) {
    const sqlPaths = config.localDbConfig.db?.seed?.sql_paths ?? []
    if (sqlPaths.length > 0) {
        log(`Applying ${sqlPaths.length} local development seed SQL file(s)...`)
        await run(
            psqlBin,
            [
                config.superuserDatabaseUrl,
                '-v',
                'ON_ERROR_STOP=1',
                ...sqlPaths.flatMap((filename) => [
                    '-f',
                    path.join(config.repoRoot, 'server/database', filename),
                ]),
            ],
            { cwd: config.repoRoot },
        )
    }
    await seedLocalObjectStorage(config, log)
    const modelSeedScript = path.join(
        config.repoRoot,
        'scripts/dev/seed-openrouter-model-catalog.mjs',
    )
    if (existsSync(modelSeedScript)) {
        log('Seeding local OpenRouter model catalog...')
        await run(config.nodeBin, [modelSeedScript], {
            cwd: config.repoRoot,
            env: { MEMEX_LOCAL_DATABASE_URL: config.superuserDatabaseUrl },
        })
    }
}

// Text search needs the API and Qdrant, both offline during SQL seeding.
export async function seedLocalDemoSearch(config) {
    if (config.mode !== 'local') return
    const marker = path.join(config.pgDataDir, '.landing-demo-search-seeded')
    if (!existsSync(path.join(config.pgDataDir, '.seeded')) || existsSync(marker)) {
        return
    }
    await run(config.nodeBin, ['--import', 'tsx', 'server/scripts/dev/seed-landing-demo-search.ts'], {
        cwd: config.repoRoot,
        // The script reads the credentials and ports of this stack, not of
        // the default dev backend (an e2e namespace has its own home).
        env: {
            TSX_TSCONFIG_PATH: 'server/tsconfig.json',
            MEMEX_LAUNCHER_HOME: config.homeDir,
            MEMEX_LAUNCHER_DATA_DIR: config.dataDir,
            MEMEX_ENV_FILE: config.envFilePath,
            MEMEX_LAUNCHER_PORT_OFFSET: String(config.portOffset),
        },
        inherit: true,
    })
    await writeFile(marker, new Date().toISOString())
}

// Seeded items keep their content bodies, PDFs, and images in object storage,
// laid out under <memex-bucket>/<object-path> to match storage-gateway's
// objectKey() layout. versitygw's posix backend serves S3 keys directly as
// files under <posix.dir>/<bucket>/.
async function seedLocalObjectStorage(config, log) {
    const sourceDir = path.join(
        config.repoRoot,
        'server/database/seed/object-storage',
    )
    if (!existsSync(sourceDir)) return
    if (config.objectStorage.backend !== 'posix') {
        throw new Error(
            'Seeding demo object storage needs the posix object storage backend; ' +
                `this install uses "${config.objectStorage.backend}".`,
        )
    }
    log('Copying demo object storage files into local object storage...')
    const targetDir = path.join(
        config.objectStorage.posix.dir,
        config.objectStorage.bucket,
    )
    await mkdir(targetDir, { recursive: true })
    await cp(sourceDir, targetDir, { recursive: true })
}

async function ensureLocalRuntimeBuilt(config, log) {
    const customRuntimeRoot = config.env.MEMEX_RUNTIME_ROOT?.trim()
    const baseRoot =
        customRuntimeRoot ||
        path.join(config.repoRoot, 'dist/server/self-hosted')
    const functionsRoot = path.join(baseRoot, 'functions')
    const runtimeRoot = path.join(baseRoot, 'runtime')
    const functionArtifacts = [
        path.join(functionsRoot, 'server.mjs'),
        path.join(functionsRoot, 'always-on/manifest.json'),
        path.join(functionsRoot, 'serverless/manifest.json'),
    ]
    const runtimeArtifacts = [
        path.join(runtimeRoot, 'core-error-handler.js'),
        path.join(runtimeRoot, 'core-idle-waker.js'),
        path.join(runtimeRoot, 'server.js'),
        path.join(runtimeRoot, 'workers.js'),
        path.join(runtimeRoot, 'provider-runtime.js'),
    ]

    if (customRuntimeRoot) {
        const missing = [...functionArtifacts, ...runtimeArtifacts].filter(
            (filePath) => !existsSync(filePath),
        )
        if (missing.length > 0) {
            throw new Error(
                `MEMEX_RUNTIME_ROOT is set to ${customRuntimeRoot}, but required bundle(s) are missing: ${missing.join(', ')}`,
            )
        }
        return
    }

    const oldestFunctionsMtime = oldestFileMtimeMs(functionArtifacts)
    const oldestRuntimeMtime = oldestFileMtimeMs(runtimeArtifacts)
    const sharedSourceMtime = newestMtimeMs([
        path.join(config.repoRoot, 'server/src'),
        path.join(config.repoRoot, 'common/src'),
        path.join(
            config.repoRoot,
            'scripts/build-tools/build-self-hosted-runtime.mjs',
        ),
    ])
    const functionsSourceMtime = Math.max(
        sharedSourceMtime,
        newestMtimeMs([
            path.join(config.repoRoot, 'server/functions'),
            path.join(config.repoRoot, 'server/services/railway/functions'),
        ]),
    )
    const runtimeSourceMtime = Math.max(
        sharedSourceMtime,
        newestMtimeMs([
            path.join(
                config.repoRoot,
                'server/services/railway/provider-runtime/src',
            ),
        ]),
    )

    const needsFunctions =
        oldestFunctionsMtime === null ||
        functionsSourceMtime > oldestFunctionsMtime
    const needsRuntime =
        oldestRuntimeMtime === null || runtimeSourceMtime > oldestRuntimeMtime
    if (!needsFunctions && !needsRuntime) return

    log('Building local Node runtime and functions bundles...')
    await run(
        config.nodeBin,
        [
            path.join(
                config.repoRoot,
                'scripts/build-tools/build-self-hosted-runtime.mjs',
            ),
            '--development',
            ...(needsFunctions ? ['--functions'] : []),
        ],
        { cwd: config.repoRoot, inherit: true },
    )
}

export async function prepareStack({
    config,
    migrationsDir,
    seed = true,
    skipRealtime = false,
    skipFunctionsBuild = false,
    log = (line) => process.stdout.write(`[launcher] ${line}\n`),
}) {
    const { resolveBin } = await resolveInstalledBinaries(config)
    const remotePostgres =
        config.mode === 'railway' ||
        (config.pgHost !== '127.0.0.1' && config.pgHost !== 'localhost')

    await mkdir(config.stateDir, { recursive: true, mode: 0o700 })
    await mkdir(config.dataDir, { recursive: true, mode: 0o700 })

    if (remotePostgres) {
        log(
            `Running remote prepare (mode=${config.mode}) against configured Postgres...`,
        )
        const seedRealtime = skipRealtime ? null : await prepareRealtimeDatabase(
            config,
            {
                realtimeBin: await resolveBin('realtime', 'realtime'),
                realtimePrepareBin: await resolveBin('realtime', 'prepare'),
            },
            log,
        )
        await runMigrationsAndProvisionLogins(config, log)
        await seedRealtime?.()
        log('Prepare complete.')
        return
    }

    const initdbBin = await resolveBin('postgres', 'initdb')
    const postgresBin = await resolveBin('postgres', 'postgres')
    const pgIsReadyBin = await resolveBin('postgres', 'pg_isready')
    const psqlBin = await resolveBin('postgres', 'psql')
    const realtimeBin = skipRealtime
        ? null
        : await resolveBin('realtime', 'realtime')
    const realtimePrepareBin = skipRealtime
        ? null
        : await resolveBin('realtime', 'prepare')

    await ensureQdrantTls(config, log)
    const freshCluster = await ensurePostgresCluster(config, initdbBin, log)
    const realtimeMarker = path.join(config.pgDataDir, '.realtime-restricted-login')
    const seededMarker = path.join(config.pgDataDir, '.seeded')

    await withTempPostgres(
        config,
        { postgresBin, pgIsReadyBin },
        log,
        async () => {
            let seedRealtime
            if (
                !skipRealtime &&
                (freshCluster || !existsSync(realtimeMarker))
            ) {
                seedRealtime = await prepareRealtimeDatabase(
                    config,
                    { realtimeBin, realtimePrepareBin },
                    log,
                )
            }
            await runMigrationsAndProvisionLogins(config, log, migrationsDir)
            if (seedRealtime) {
                await seedRealtime()
                await writeFile(realtimeMarker, `${new Date().toISOString()}\n`)
            }
            if (
                config.mode === 'local' &&
                seed &&
                (freshCluster || !existsSync(seededMarker))
            ) {
                await seedLocalDatabase(config, psqlBin, log)
                await writeFile(seededMarker, `${new Date().toISOString()}\n`)
            }
        },
    )

    if (config.mode === 'local' && !skipFunctionsBuild) {
        await ensureLocalRuntimeBuilt(config, log)
    }

    log('Prepare complete.')
}
