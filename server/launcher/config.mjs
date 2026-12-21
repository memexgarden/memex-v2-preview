import { Buffer } from 'node:buffer'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { instanceAuthKey } from '../services/railway/auth/credential.mjs'
import { parseEnvFile } from './storage-environment.mjs'
import { resolveObjectStorageConfig } from './object-storage-config.mjs'
import { stateDirs } from './state-dirs.mjs'

import {
    serviceAccess,
    signProjectJwt,
    withoutInstallationAccess,
} from './service-access.mjs'

export { parseEnvFile, signProjectJwt }

const launcherDir = path.dirname(fileURLToPath(import.meta.url))
export const defaultRepoRoot = path.resolve(launcherDir, '../..')

const DEFAULT_PORTS = {
    gateway: 54321,
    postgres: 54322,
    rest: 3000,
    restAdmin: 3001,
    realtime: 4080,
    realtimeInternal: 4000,
    qdrant: 6333,
    qdrantGrpc: 6334,
    auth: 9999,
    objectStorage: 7070,
    storageGateway: 8083,
    functionsAlwaysOn: 18081,
    functionsServerless: 8085,
    workers: 8082,
    providerRuntime: 18084,
    publicGateway: 8787,
    server: 3210,
}

const OAUTH_PROVIDER_KEYS = [
    ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
    ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'],
    ['TWITTER_CLIENT_ID', 'TWITTER_CLIENT_SECRET'],
    ['FACEBOOK_CLIENT_ID', 'FACEBOOK_CLIENT_SECRET'],
    ['APPLE_CLIENT_ID', 'APPLE_CLIENT_SECRET'],
    [
        'PROVIDER_RUNTIME_CHATGPT_LOGIN_CLIENT_ID',
        'PROVIDER_RUNTIME_CHATGPT_LOGIN_CLIENT_SECRET',
    ],
    [
        'PROVIDER_RUNTIME_CLAUDE_LOGIN_CLIENT_ID',
        'PROVIDER_RUNTIME_CLAUDE_LOGIN_CLIENT_SECRET',
    ],
    [
        'PROVIDER_RUNTIME_GROK_LOGIN_CLIENT_ID',
        'PROVIDER_RUNTIME_GROK_LOGIN_CLIENT_SECRET',
    ],
]

export async function privateWrite(filename, content) {
    await mkdir(path.dirname(filename), { recursive: true, mode: 0o700 })
    await writeFile(filename, content, { mode: 0o600 })
}

export async function readJson(filename, fallback = null) {
    try {
        return JSON.parse(await readFile(filename, 'utf8'))
    } catch (error) {
        if (error && typeof error === 'object' && error.code === 'ENOENT') {
            return fallback
        }
        throw error
    }
}

export function createFreshCredentials() {
    const jwtSecret = randomBytes(32).toString('hex')
    return {
        jwtSecret,
        anonKey: signProjectJwt(jwtSecret, 'anon'),
        serviceKey: signProjectJwt(jwtSecret, 'service_role'),
        publishableKey: `mx_publishable_${randomBytes(24).toString('base64url')}`,
        secretKey: `mx_secret_${randomBytes(24).toString('base64url')}`,
        storageGatewaySecret: randomBytes(32).toString('hex'),
        authGatewaySecret: randomBytes(32).toString('hex'),
        databasePassword: 'postgres',
        realtimeSecret: randomBytes(32).toString('hex'),
        realtimeEncryptionKey: randomBytes(8).toString('hex'),
        qdrantApiKey: randomBytes(32).toString('hex'),
        backgroundWorkerServiceToken: randomBytes(32).toString('hex'),
        mediaTranscriptionServiceToken: randomBytes(32).toString('hex'),
        // versitygw frontend root credentials (override via MEMEX_OBJECT_STORAGE_*).
        objectStorageAccessKeyId: `GK${randomBytes(12).toString('hex')}`,
        objectStorageSecretAccessKey: randomBytes(32).toString('hex'),
    }
}

function ensureCredentialCompleteness(credentials) {
    let changed = false
    if (!credentials.publishableKey?.startsWith('mx_publishable_')) {
        credentials.publishableKey = `mx_publishable_${randomBytes(24).toString('base64url')}`
        changed = true
    }
    if (!credentials.secretKey?.startsWith('mx_secret_')) {
        credentials.secretKey = `mx_secret_${randomBytes(24).toString('base64url')}`
        changed = true
    }
    if (
        typeof credentials.storageGatewaySecret !== 'string' ||
        credentials.storageGatewaySecret.length < 32
    ) {
        credentials.storageGatewaySecret = randomBytes(32).toString('hex')
        changed = true
    }
    if (
        typeof credentials.authGatewaySecret !== 'string' ||
        credentials.authGatewaySecret.length < 32
    ) {
        credentials.authGatewaySecret = randomBytes(32).toString('hex')
        changed = true
    }
    if (
        typeof credentials.qdrantApiKey !== 'string' ||
        credentials.qdrantApiKey.length < 24
    ) {
        credentials.qdrantApiKey = randomBytes(32).toString('hex')
        changed = true
    }
    if (
        typeof credentials.backgroundWorkerServiceToken !== 'string' ||
        credentials.backgroundWorkerServiceToken.length < 24
    ) {
        credentials.backgroundWorkerServiceToken =
            randomBytes(32).toString('hex')
        changed = true
    }
    if (
        typeof credentials.mediaTranscriptionServiceToken !== 'string' ||
        credentials.mediaTranscriptionServiceToken.length < 24
    ) {
        credentials.mediaTranscriptionServiceToken =
            randomBytes(32).toString('hex')
        changed = true
    }
    if (
        typeof credentials.realtimeEncryptionKey !== 'string' ||
        credentials.realtimeEncryptionKey.length !== 16
    ) {
        credentials.realtimeEncryptionKey = randomBytes(8).toString('hex')
        changed = true
    }
    if (!credentials.objectStorageAccessKeyId) {
        credentials.objectStorageAccessKeyId = `GK${randomBytes(12).toString('hex')}`
        credentials.objectStorageSecretAccessKey =
            randomBytes(32).toString('hex')
        changed = true
    }
    return changed
}

function dedupeCsv(values) {
    return [
        ...new Set(
            values
                .flatMap((value) =>
                    typeof value === 'string' ? value.split(',') : [],
                )
                .map((value) => value.trim())
                .filter(Boolean),
        ),
    ].join(',')
}

function formatEnvValue(value) {
    const str = String(value ?? '')
    if (str === '') return ''
    if (/[\s#"'\\]/.test(str)) {
        return JSON.stringify(str)
    }
    return str
}

export function extractCredentialsFromEnv(env) {
    const jwtSecret =
        env.JWT_SECRET?.trim() || env.MEMEX_JWT_SECRET?.trim() || ''
    return {
        jwtSecret,
        anonKey: env.ANON_KEY?.trim() || env.MEMEX_ANON_KEY?.trim() || '',
        serviceKey:
            env.SERVICE_ROLE_KEY?.trim() ||
            env.MEMEX_SERVICE_ROLE_KEY?.trim() ||
            '',
        publishableKey: env.MEMEX_PUBLISHABLE_KEY?.trim() || '',
        secretKey: env.MEMEX_SECRET_KEY?.trim() || '',
        storageGatewaySecret:
            env.MEMEX_STORAGE_GATEWAY_SECRET?.trim() ||
            env.STORAGE_GATEWAY_SECRET?.trim() ||
            '',
        authGatewaySecret: env.MEMEX_AUTH_GATEWAY_SECRET?.trim() || '',
        databasePassword: env.POSTGRES_PASSWORD?.trim() || 'postgres',
        realtimeSecret: env.SECRET_KEY_BASE?.trim() || '',
        realtimeEncryptionKey:
            env.DB_ENC_KEY?.trim() || env.REALTIME_DB_ENC_KEY?.trim() || '',
        qdrantApiKey:
            env.QDRANT_API_KEY?.trim() ||
            env.QDRANT__SERVICE__API_KEY?.trim() ||
            '',
        backgroundWorkerServiceToken:
            env.BACKGROUND_WORKER_SERVICE_TOKEN?.trim() || '',
        mediaTranscriptionServiceToken:
            env.MEDIA_TRANSCRIPTION_SERVICE_TOKEN?.trim() || '',
        objectStorageAccessKeyId:
            env.MEMEX_OBJECT_STORAGE_ACCESS_KEY_ID?.trim() ||
            env.MEMEX_S3_ACCESS_KEY_ID?.trim() ||
            '',
        objectStorageSecretAccessKey:
            env.MEMEX_OBJECT_STORAGE_SECRET_ACCESS_KEY?.trim() ||
            env.MEMEX_S3_SECRET_ACCESS_KEY?.trim() ||
            '',
    }
}

async function readReleaseVersion(repoRoot) {
    const release = await readJson(
        path.join(repoRoot, 'config/release-version.json'),
        null,
    )
    const version =
        typeof release?.version === 'string' ? release.version.trim() : ''
    return /^\d+\.\d+\.\d+$/.test(version) ? version : '2026.8.8'
}

function renderDefaultLocalEnvFile({
    credentials,
    releaseVersion,
    migratedFromCredentialsJson = false,
}) {
    const betterAuthSecret = instanceAuthKey(
        credentials.jwtSecret,
        'session-signing',
    )
    const authDatabasePassword = instanceAuthKey(
        credentials.jwtSecret,
        'postgres-login',
    )
    const restDatabasePassword = instanceAuthKey(
        credentials.jwtSecret,
        'authenticator-login',
    )
    const kv = (key, value) => `${key}=${formatEnvValue(value)}`

    return [
        '# Memex local launcher environment (same key layout as self-hosted .env).',
        ...(migratedFromCredentialsJson
            ? [
                  '# Migrated once from state/credentials.json; state/credentials.json can be removed.',
              ]
            : ['# Generated automatically on first local start.']),
        '',
        '# Loopback host/port overrides (left commented so --port-offset works dynamically).',
        '# HOST=127.0.0.1',
        '# PORT=3210',
        '',
        kv('MEMEX_INSTANCE_ID', randomUUID()),
        kv('MEMEX_INSTANCE_NAME', 'Memex Local'),
        '# MEMEX_PUBLIC_ORIGIN=http://localhost:8787',
        '# MEMEX_MCP_AUTH_URL=http://localhost:8787/auth',
        kv('MEMEX_SERVER_VERSION', releaseVersion),
        kv('MEMEX_MIN_EXTENSION_VERSION', releaseVersion),
        kv('MEMEX_RECOMMENDED_EXTENSION_VERSION', releaseVersion),
        kv('MEMEX_COMPATIBILITY_RECORD_ID', `${releaseVersion}:protocol-1`),
        '# MEMEX_UPDATE_HELP_URL=',
        '',
        '# Database, JWT signing, and gateway API keys.',
        kv('POSTGRES_DB', 'postgres'),
        kv('POSTGRES_USER', 'postgres'),
        kv('POSTGRES_PASSWORD', credentials.databasePassword),
        kv('JWT_SECRET', credentials.jwtSecret),
        kv('ANON_KEY', credentials.anonKey),
        kv('MEMEX_ANON_KEY', credentials.anonKey),
        kv('SERVICE_ROLE_KEY', credentials.serviceKey),
        kv('MEMEX_SERVICE_ROLE_KEY', credentials.serviceKey),
        kv('MEMEX_PUBLISHABLE_KEY', credentials.publishableKey),
        kv('MEMEX_SECRET_KEY', credentials.secretKey),
        kv('ANON_KEY_ASYMMETRIC', credentials.anonKey),
        kv('SERVICE_ROLE_KEY_ASYMMETRIC', credentials.serviceKey),
        '',
        '# Internal service URLs (derived from ports/--port-offset unless uncommented).',
        '# MEMEX_API_URL=http://127.0.0.1:54321',
        '# MEMEX_INTERNAL_REST_URL=http://127.0.0.1:54321',
        '# MEMEX_INTERNAL_STORAGE_URL=http://127.0.0.1:8083',
        '# REALTIME_ORIGIN=http://127.0.0.1:4000',
        '# ALWAYS_ON_FUNCTIONS_ORIGIN=http://127.0.0.1:18081',
        '# SERVERLESS_FUNCTIONS_ORIGIN=http://127.0.0.1:8085',
        '# AUTH_ORIGIN=http://127.0.0.1:9999',
        '# MEMEX_PUBLIC_API_URL=http://localhost:8787',
        '# PROVIDER_RUNTIME_URL=http://127.0.0.1:18084',
        '# MEMEX_TRANSCRIPTION_RUNTIME_URL=http://127.0.0.1:8082',
        kv('MEMEX_MODEL_ORIGIN', 'https://huggingface.co'),
        '# MEMEX_WEB_ROOT=',
        '',
        '# Qdrant vector search (internal loopback HTTP, matching self-hosted).',
        '# QDRANT_URL=http://127.0.0.1:6333',
        kv('QDRANT_PRIVATE_HTTP_HOST', '127.0.0.1'),
        kv('QDRANT_API_KEY', credentials.qdrantApiKey),
        '# QDRANT_READ_API_KEY=',
        kv('QDRANT_COLLECTION', 'memex_search_v1'),
        kv('QDRANT_SYNC_ENABLED', 'true'),
        '',
        '# Core auth, storage-gateway, realtime, and worker credentials.',
        kv('MEMEX_AUTH_MODE', 'serve'),
        kv('BETTER_AUTH_SECRET', betterAuthSecret),
        kv('MEMEX_AUTH_GATEWAY_SECRET', credentials.authGatewaySecret),
        kv('MEMEX_STORAGE_GATEWAY_SECRET', credentials.storageGatewaySecret),
        kv('MEMEX_STORAGE_WRITES_PAUSED', '0'),
        kv('MEMEX_AUTH_DATABASE_PASSWORD', authDatabasePassword),
        kv('MEMEX_REST_DATABASE_PASSWORD', restDatabasePassword),
        kv('SECRET_KEY_BASE', credentials.realtimeSecret),
        kv('REALTIME_DB_ENC_KEY', credentials.realtimeEncryptionKey),
        kv(
            'BACKGROUND_WORKER_SERVICE_TOKEN',
            credentials.backgroundWorkerServiceToken,
        ),
        kv(
            'MEDIA_TRANSCRIPTION_SERVICE_TOKEN',
            credentials.mediaTranscriptionServiceToken,
        ),
        '',
        '# Object storage (bundled VersityGW).',
        '# MEMEX_S3_ENDPOINT=http://127.0.0.1:7070',
        kv('MEMEX_S3_REGION', 'us-east-1'),
        kv('MEMEX_S3_BUCKET', 'memex'),
        kv('MEMEX_S3_ACCESS_KEY_ID', credentials.objectStorageAccessKeyId),
        kv(
            'MEMEX_S3_SECRET_ACCESS_KEY',
            credentials.objectStorageSecretAccessKey,
        ),
        kv('MEMEX_S3_FORCE_PATH_STYLE', 'true'),
        kv(
            'MEMEX_OBJECT_STORAGE_ACCESS_KEY_ID',
            credentials.objectStorageAccessKeyId,
        ),
        kv(
            'MEMEX_OBJECT_STORAGE_SECRET_ACCESS_KEY',
            credentials.objectStorageSecretAccessKey,
        ),
        '',
        '# Auth & feature flags.',
        kv('MEMEX_EMAIL_AUTH_ENABLED', 'true'),
        'MEMEX_OAUTH_PROVIDERS=',
        'GOOGLE_CLIENT_ID=',
        'GOOGLE_CLIENT_SECRET=',
        'GITHUB_CLIENT_ID=',
        'GITHUB_CLIENT_SECRET=',
        'APPLE_CLIENT_ID=',
        'APPLE_CLIENT_SECRET=',
        'TWITTER_CLIENT_ID=',
        'TWITTER_CLIENT_SECRET=',
        'FACEBOOK_CLIENT_ID=',
        'FACEBOOK_CLIENT_SECRET=',
        'MEMEX_AUTH_REDIRECT_URLS=',
        kv('MEMEX_AI_CHAT_ENABLED', 'false'),
        kv('MEMEX_MEDIA_TRANSCRIPTION_ENABLED', 'false'),
        'MEMEX_ADMIN_EMAILS=',
        '# MEMEX_STATE_ROOT=',
        '',
        '# Release metadata.',
        '# MEMEX_RELEASE_MANIFEST_URL=https://releases.memex.garden/self-hosted/stable.json',
        '# MEMEX_RELEASE_PUBLIC_KEY_FILE=',
        '# MEMEX_RELEASE_KEY_ID=memex-release-v1',
        kv('MEMEX_RELEASE_CHANNEL', 'stable'),
        kv('MEMEX_SCHEMA_VERSION', '0'),
        '',
        '# Social-content acquisition.',
        kv('MEMEX_SOCIAL_PROVIDER_MODE', 'disabled'),
        kv(
            'MEMEX_SOCIAL_PROVIDER_OPERATIONS',
            'youtube-transcript,youtube-video,x-post,x-profile,instagram-post,instagram-profile,tiktok-post',
        ),
        kv('MEMEX_SOCIAL_PROVIDER_TIMEOUT_MS', '20000'),
        'SOCIALCRAWL_API_KEY=',
        kv('SOCIALCRAWL_BASE_URL', 'https://www.socialcrawl.dev'),
        '# MEMEX_SOCIAL_RAPIDAPI_HOST=',
        '',
        '# Extensions, CORS, and body limits.',
        kv('MEMEX_EXTENSION_IDS', 'jafcdndekgfbdajgmkiogbjackacckdp'),
        'MEMEX_CORS_ALLOWED_ORIGINS=',
        kv('MEMEX_MAX_REQUEST_BODY_BYTES', '26214400'),
        '',
    ].join('\n')
}

async function ensureLocalEnvFile({ envFilePath, stateDir, repoRoot }) {
    if (existsSync(envFilePath)) return false
    const legacyCredentialsFile = path.join(stateDir, 'credentials.json')
    const legacyCredentials = await readJson(legacyCredentialsFile, null)
    const migratedFromCredentialsJson = Boolean(
        legacyCredentials && typeof legacyCredentials === 'object',
    )
    const credentials = migratedFromCredentialsJson
        ? { ...legacyCredentials }
        : createFreshCredentials()
    if (migratedFromCredentialsJson) {
        ensureCredentialCompleteness(credentials)
    }
    const releaseVersion = await readReleaseVersion(repoRoot)
    const content = renderDefaultLocalEnvFile({
        credentials,
        releaseVersion,
        migratedFromCredentialsJson,
    })
    await privateWrite(envFilePath, content)
    return true
}

function resolvePort(env, envName, defaultBase, portOffset) {
    const raw = env[envName]?.trim()
    const port = raw ? Number(raw) : defaultBase + portOffset
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(`Invalid port in ${envName}: ${raw || port}`)
    }
    return port
}

async function resolveLauncherPorts({ repoRoot, env, portOffsetOverride }) {
    const portOffset = Number(
        portOffsetOverride ?? env.MEMEX_LAUNCHER_PORT_OFFSET ?? 0,
    )
    if (
        !Number.isSafeInteger(portOffset) ||
        portOffset < 0 ||
        portOffset > 20000
    ) {
        throw new Error(`Invalid port offset: ${portOffset}`)
    }

    const localDbConfig = await readJson(
        path.join(repoRoot, 'server/database/local.config.json'),
        {
            api: {
                port: DEFAULT_PORTS.gateway,
                schemas: ['public'],
                extra_search_path: ['public', 'extensions'],
                max_rows: 1000,
            },
            db: { port: DEFAULT_PORTS.postgres, seed: { sql_paths: [] } },
        },
    )

    const ports = {
        gateway: resolvePort(
            env,
            'MEMEX_GATEWAY_PORT',
            Number(localDbConfig.api?.port ?? DEFAULT_PORTS.gateway),
            portOffset,
        ),
        postgres: resolvePort(
            env,
            'POSTGRES_PORT',
            Number(localDbConfig.db?.port ?? DEFAULT_PORTS.postgres),
            portOffset,
        ),
        rest: resolvePort(
            env,
            'PGRST_SERVER_PORT',
            DEFAULT_PORTS.rest,
            portOffset,
        ),
        restAdmin: resolvePort(
            env,
            'PGRST_ADMIN_SERVER_PORT',
            DEFAULT_PORTS.restAdmin,
            portOffset,
        ),
        realtime: resolvePort(
            env,
            'REALTIME_PORT',
            DEFAULT_PORTS.realtime,
            portOffset,
        ),
        realtimeInternal: resolvePort(
            env,
            'REALTIME_INTERNAL_PORT',
            DEFAULT_PORTS.realtimeInternal,
            portOffset,
        ),
        qdrant: resolvePort(
            env,
            'QDRANT_PORT',
            DEFAULT_PORTS.qdrant,
            portOffset,
        ),
        qdrantGrpc: resolvePort(
            env,
            'QDRANT_GRPC_PORT',
            DEFAULT_PORTS.qdrantGrpc,
            portOffset,
        ),
        auth: resolvePort(
            env,
            'MEMEX_AUTH_PORT',
            DEFAULT_PORTS.auth,
            portOffset,
        ),
        objectStorage: resolvePort(
            env,
            'MEMEX_OBJECT_STORAGE_PORT',
            DEFAULT_PORTS.objectStorage,
            portOffset,
        ),
        storageGateway: resolvePort(
            env,
            'MEMEX_STORAGE_GATEWAY_PORT',
            DEFAULT_PORTS.storageGateway,
            portOffset,
        ),
        functionsAlwaysOn: resolvePort(
            env,
            'MEMEX_FUNCTIONS_ALWAYS_ON_PORT',
            DEFAULT_PORTS.functionsAlwaysOn,
            portOffset,
        ),
        functionsServerless: resolvePort(
            env,
            'MEMEX_FUNCTIONS_SERVERLESS_PORT',
            DEFAULT_PORTS.functionsServerless,
            portOffset,
        ),
        workers: resolvePort(
            env,
            'MEMEX_WORKERS_PORT',
            DEFAULT_PORTS.workers,
            portOffset,
        ),
        providerRuntime: resolvePort(
            env,
            'MEMEX_PROVIDER_RUNTIME_PORT',
            DEFAULT_PORTS.providerRuntime,
            portOffset,
        ),
        publicGateway: resolvePort(
            env,
            'MEMEX_PUBLIC_GATEWAY_PORT',
            DEFAULT_PORTS.publicGateway,
            portOffset,
        ),
        server: resolvePort(
            env,
            env.MEMEX_SERVER_PORT?.trim()
                ? 'MEMEX_SERVER_PORT'
                : 'MEMEX_CORE_SERVER_PORT',
            DEFAULT_PORTS.server,
            portOffset,
        ),
    }

    return { localDbConfig, portOffset, ports }
}

export function resolveNodeBin(env = process.env) {
    if (env.MEMEX_NODE_BIN?.trim()) return env.MEMEX_NODE_BIN.trim()
    const currentMajor = Number(process.versions.node.split('.')[0])
    if (currentMajor >= 24) return process.execPath
    // Prefer an installed Node 24 binary if present alongside an older default node.
    const candidates = [
        env.NVM_DIR
            ? path.join(env.NVM_DIR, 'versions/node/v24.18.0/bin/node')
            : null,
        env.HOME
            ? path.join(env.HOME, '.nvm/versions/node/v24.18.0/bin/node')
            : null,
        '/opt/homebrew/opt/node@24/bin/node',
    ].filter(Boolean)
    for (const candidate of candidates) {
        if (existsSync(candidate)) return candidate
    }
    return process.execPath
}

export async function loadLauncherConfig(options = {}) {
    const repoRoot = path.resolve(
        options.repoRoot ?? process.env.MEMEX_REPO_ROOT ?? defaultRepoRoot,
    )
    const mode =
        options.mode ??
        process.env.MEMEX_LAUNCHER_MODE ??
        (process.env.RAILWAY_SERVICE_ID ? 'railway' : 'local')
    if (!['local', 'self-hosted', 'railway'].includes(mode)) {
        throw new Error(
            `Unsupported MEMEX_LAUNCHER_MODE "${mode}". Expected local, self-hosted, or railway.`,
        )
    }

    const homeDir = path.resolve(
        options.homeDir ??
            process.env.MEMEX_LAUNCHER_HOME ??
            (mode === 'local'
                ? path.join(repoRoot, '.cache/native-backend')
                : '/var/lib/memex'),
    )
    const cacheDir = path.resolve(
        options.cacheDir ??
            process.env.MEMEX_LAUNCHER_CACHE_DIR ??
            path.join(homeDir, 'programs'),
    )
    const dataDir = path.resolve(
        options.dataDir ??
            process.env.MEMEX_LAUNCHER_DATA_DIR ??
            path.join(homeDir, 'data'),
    )
    const stateDir = path.resolve(
        options.stateDir ??
            process.env.MEMEX_LAUNCHER_STATE_DIR ??
            path.join(homeDir, 'state'),
    )

    const hasExplicitEnvFile = Boolean(
        options.envFile ?? process.env.MEMEX_ENV_FILE,
    )
    const envFilePath =
        options.envFile ??
        process.env.MEMEX_ENV_FILE ??
        (mode === 'railway' ? null : path.join(homeDir, '.env'))
    if (
        mode === 'local' &&
        !hasExplicitEnvFile &&
        envFilePath &&
        !existsSync(envFilePath)
    ) {
        await ensureLocalEnvFile({ envFilePath, stateDir, repoRoot })
    }
    const fileEnv =
        envFilePath && existsSync(envFilePath)
            ? parseEnvFile(await readFile(envFilePath, 'utf8'))
            : {}
    const env = { ...fileEnv, ...process.env }

    const { localDbConfig, portOffset, ports } = await resolveLauncherPorts({
        repoRoot,
        env,
        portOffsetOverride: options.portOffset,
    })

    const credentials = extractCredentialsFromEnv(env)

    const pgHost = env.POSTGRES_HOST?.trim() || '127.0.0.1'
    const pgDatabase = env.POSTGRES_DB?.trim() || 'postgres'
    const pgUser = env.POSTGRES_USER?.trim() || 'postgres'
    const superuserDatabaseUrl =
        env.MEMEX_DATABASE_URL?.trim() ||
        `postgresql://${encodeURIComponent(pgUser)}:${encodeURIComponent(credentials.databasePassword)}@${pgHost}:${ports.postgres}/${pgDatabase}?connect_timeout=5`

    const restDatabasePassword =
        env.MEMEX_REST_DATABASE_PASSWORD?.trim() ||
        (credentials.jwtSecret
            ? instanceAuthKey(credentials.jwtSecret, 'authenticator-login')
            : '')

    const apiOrigin =
        env.MEMEX_API_URL?.trim() || `http://127.0.0.1:${ports.gateway}`
    const publicOrigin =
        env.MEMEX_PUBLIC_ORIGIN?.trim() ||
        `http://localhost:${ports.publicGateway}`
    const authOrigin =
        env.AUTH_ORIGIN?.trim() || `http://127.0.0.1:${ports.auth}`
    const storageOrigin =
        env.STORAGE_ORIGIN?.trim() || `http://127.0.0.1:${ports.storageGateway}`
    const alwaysOnFunctionsOrigin =
        env.ALWAYS_ON_FUNCTIONS_ORIGIN?.trim() ||
        `http://127.0.0.1:${ports.functionsAlwaysOn}`
    const serverlessFunctionsOrigin =
        env.SERVERLESS_FUNCTIONS_ORIGIN?.trim() ||
        `http://127.0.0.1:${ports.functionsServerless}`
    const workersOrigin =
        env.BACKGROUND_WORKERS_URL?.trim() ||
        `http://127.0.0.1:${ports.workers}`
    const providerOrigin =
        env.PROVIDER_RUNTIME_URL?.trim() ||
        `http://127.0.0.1:${ports.providerRuntime}`
    const serverOrigin =
        env.MEMEX_SERVER_ORIGIN?.trim() || `http://127.0.0.1:${ports.server}`
    const qdrantUseTls = (env.MEMEX_QDRANT_TLS ?? 'false') === 'true'
    const qdrantUrl =
        env.QDRANT_URL?.trim() ||
        `${qdrantUseTls ? 'https' : 'http'}://127.0.0.1:${ports.qdrant}`

    const qdrantTlsDir = path.join(dataDir, 'qdrant-tls')
    const qdrantCertPath = path.join(qdrantTlsDir, 'cert.pem')
    const qdrantKeyPath = path.join(qdrantTlsDir, 'key.pem')

    // MEMEX_LAUNCHER_ISOLATED_ENV=true makes local defaults skip repository
    // env files. The launcher still overlays its process environment on the
    // stack's own .env, and services still inherit process variables.
    const isolatedEnv =
        mode === 'local' && env.MEMEX_LAUNCHER_ISOLATED_ENV?.trim() === 'true'
    let localDefaults = {}
    if (mode === 'local') {
        const localEnvScript = path.join(
            repoRoot,
            'scripts/dev/local-functions-env.mjs',
        )
        if (existsSync(localEnvScript)) {
            const { createLocalFunctionsEnvironment } = await import(
                localEnvScript
            )
            localDefaults = await createLocalFunctionsEnvironment({
                statusEnv: {
                    API_URL: apiOrigin,
                    ANON_KEY: credentials.anonKey,
                    SERVICE_ROLE_KEY: credentials.serviceKey,
                },
                overrides: {},
                ...(isolatedEnv
                    ? { sourcePaths: [], processEnvironment: fileEnv }
                    : {}),
            })
        }
    }

    const webPort = env.MEMEX_WEB_PORT?.trim() || '3002'
    const webAppOrigin =
        env.MEMEX_WEB_APP_ORIGIN?.trim() || `http://localhost:${webPort}`

    const corsOrigins = dedupeCsv([
        publicOrigin,
        `http://localhost:${ports.publicGateway}`,
        `http://127.0.0.1:${ports.publicGateway}`,
        webAppOrigin,
        `http://localhost:${webPort}`,
        `http://127.0.0.1:${webPort}`,
        `http://localhost:${ports.gateway}`,
        `http://127.0.0.1:${ports.gateway}`,
        env.MEMEX_CORS_ALLOWED_ORIGINS || '',
    ])
    const redirectUrls = dedupeCsv([
        ...(localDbConfig.auth?.additional_redirect_urls || []),
        `${webAppOrigin}/**`,
        `http://localhost:${webPort}/**`,
        `http://127.0.0.1:${webPort}/**`,
        `http://localhost:${ports.publicGateway}/**`,
        `http://127.0.0.1:${ports.publicGateway}/**`,
        env.MEMEX_AUTH_REDIRECT_URLS || '',
    ])

    const oauthEnv = {}
    for (const [idKey, secretKey] of OAUTH_PROVIDER_KEYS) {
        const clientId = (env[idKey] || localDefaults[idKey] || '').trim()
        const clientSecret = (
            env[secretKey] ||
            localDefaults[secretKey] ||
            ''
        ).trim()
        if (clientId && clientSecret) {
            oauthEnv[idKey] = clientId
            oauthEnv[secretKey] = clientSecret
        }
    }

    const backgroundWorkerServiceToken =
        env.BACKGROUND_WORKER_SERVICE_TOKEN?.trim() ||
        localDefaults.BACKGROUND_WORKER_SERVICE_TOKEN?.trim() ||
        credentials.backgroundWorkerServiceToken ||
        ''

    const objectStorage = resolveObjectStorageConfig(env, {
        dataDir,
        ports,
        credentials,
    })

    const releaseVersion = await readReleaseVersion(repoRoot)
    const fileEnvForRuntime = Object.fromEntries(
        Object.entries(fileEnv).filter(
            ([key, value]) =>
                key !== 'MEMEX_IDLE_SLEEP_MINUTES' &&
                key !== 'MEMEX_REALTIME_IDLE_SLEEP_MINUTES' &&
                value !== '',
        ),
    )

    const sharedRuntimeEnv = {
        ...withoutInstallationAccess(fileEnvForRuntime),
        ...withoutInstallationAccess(localDefaults),
        ...(mode === 'self-hosted' && envFilePath
            ? {
                  MEMEX_STORAGE_SETTINGS_REVISION:
                      env.MEMEX_STORAGE_SETTINGS_REVISION || '',
              }
            : {}),
        MEMEX_OBJECT_STORAGE_BACKEND: objectStorage.backend,
        NODE_ENV: mode === 'local' ? 'development' : 'production',
        ...(env.MEMEX_INSTANCE_ID?.trim()
            ? { MEMEX_INSTANCE_ID: env.MEMEX_INSTANCE_ID.trim() }
            : {}),
        MEMEX_INSTANCE_NAME: env.MEMEX_INSTANCE_NAME?.trim() || 'Memex',
        MEMEX_SERVER_VERSION:
            env.MEMEX_SERVER_VERSION?.trim() || releaseVersion,
        MEMEX_MIN_EXTENSION_VERSION:
            env.MEMEX_MIN_EXTENSION_VERSION?.trim() || releaseVersion,
        MEMEX_RECOMMENDED_EXTENSION_VERSION:
            env.MEMEX_RECOMMENDED_EXTENSION_VERSION?.trim() || releaseVersion,
        MEMEX_COMPATIBILITY_RECORD_ID:
            env.MEMEX_COMPATIBILITY_RECORD_ID?.trim() ||
            `${releaseVersion}:protocol-1`,
        MEMEX_STATE_ROOT: env.MEMEX_STATE_ROOT?.trim() || stateDir,
        MEMEX_MODEL_ORIGIN:
            env.MEMEX_MODEL_ORIGIN?.trim() || 'https://huggingface.co',
        MEMEX_API_URL: apiOrigin,
        LOCAL_MEMEX_URL: apiOrigin,
        MEMEX_PUBLIC_ORIGIN: publicOrigin,
        MEMEX_PUBLIC_API_URL: publicOrigin,
        PUBLIC_FUNCTIONS_URL: `${publicOrigin}/api/v1/functions`,
        MEMEX_MCP_AUTH_URL: `${publicOrigin}/auth`,
        MEMEX_FUNCTIONS_URL:
            env.MEMEX_FUNCTIONS_URL?.trim() ||
            `${publicOrigin}/api/v1/functions`,
        AUTH_ORIGIN: authOrigin,
        REST_ORIGIN: apiOrigin,
        REALTIME_ORIGIN: apiOrigin,
        MEMEX_INTERNAL_REST_URL: apiOrigin,
        STORAGE_ORIGIN: storageOrigin,
        MEMEX_INTERNAL_STORAGE_URL: storageOrigin,
        ALWAYS_ON_FUNCTIONS_ORIGIN: alwaysOnFunctionsOrigin,
        SERVERLESS_FUNCTIONS_ORIGIN: serverlessFunctionsOrigin,
        MEMEX_STORAGE_GATEWAY_SECRET: credentials.storageGatewaySecret,
        MEMEX_ANON_KEY: credentials.anonKey,
        MEMEX_PUBLISHABLE_KEY: credentials.anonKey,
        MEMEX_PUBLISHABLE_KEYS: JSON.stringify({
            opaque: credentials.publishableKey,
        }),
        ANON_KEY: credentials.anonKey,
        LOCAL_ANON_KEY: credentials.anonKey,
        BACKGROUND_WORKERS_URL: workersOrigin,
        BACKGROUND_WORKER_SERVICE_TOKEN: backgroundWorkerServiceToken,
        PROVIDER_RUNTIME_URL: providerOrigin,
        MEMEX_TRANSCRIPTION_RUNTIME_URL:
            env.MEMEX_TRANSCRIPTION_RUNTIME_URL?.trim() || workersOrigin,
        QDRANT_URL: qdrantUrl,
        QDRANT_PRIVATE_HTTP_HOST:
            env.QDRANT_PRIVATE_HTTP_HOST?.trim() || '127.0.0.1',
        QDRANT_API_KEY: credentials.qdrantApiKey,
        QDRANT_COLLECTION: env.QDRANT_COLLECTION?.trim() || 'memex_search_v1',
        QDRANT_NAMED_ENTITIES_COLLECTION:
            env.QDRANT_NAMED_ENTITIES_COLLECTION?.trim() ||
            'memex_named_entities_v1',
        QDRANT_SYNC_ENABLED: env.QDRANT_SYNC_ENABLED?.trim() || 'true',
        ...(qdrantUseTls ? { NODE_EXTRA_CA_CERTS: qdrantCertPath } : {}),
        MEDIA_TRANSCRIPTION_SERVICE_URL: `${workersOrigin}/transcribe`,
        TWITTER_TRANSCRIPTION_SERVICE_URL: `${workersOrigin}/transcribe`,
        MEDIA_TRANSCRIPTION_WORKER_URL: workersOrigin,
        MEDIA_TRANSCRIPTION_SERVICE_TOKEN:
            env.MEDIA_TRANSCRIPTION_SERVICE_TOKEN?.trim() ||
            credentials.mediaTranscriptionServiceToken,
    }

    // Never derive installation credentials inside a Railway runtime container.
    const access =
        !credentials.jwtSecret || !credentials.serviceKey
            ? {}
            : serviceAccess(
                  {
                      ...env,
                      JWT_SECRET: credentials.jwtSecret,
                      SERVICE_ROLE_KEY: credentials.serviceKey,
                  },
                  superuserDatabaseUrl,
                  { combined: true },
              )

    return {
        access,
        mode,
        isolatedEnv,
        serviceEnvOnly: options.serviceEnvOnly === true,
        repoRoot,
        homeDir,
        envFilePath,
        cacheDir,
        dataDir,
        stateDir,
        pgDataDir: path.join(dataDir, 'postgres', 'pgdata'),
        ...stateDirs(stateDir),
        qdrantDataDir: path.join(dataDir, 'qdrant'),
        qdrantTlsDir,
        qdrantCertPath,
        qdrantKeyPath,
        qdrantUseTls,
        providerStateDir: path.join(dataDir, 'provider-auth'),
        nodeBin: resolveNodeBin(env),
        portOffset,
        ports,
        env,
        localDbConfig,
        credentials,
        backgroundWorkerServiceToken,
        pgHost,
        pgDatabase,
        pgUser,
        superuserDatabaseUrl,
        restDatabasePassword,
        apiOrigin,
        publicOrigin,
        authOrigin,
        storageOrigin,
        alwaysOnFunctionsOrigin,
        serverlessFunctionsOrigin,
        workersOrigin,
        providerOrigin,
        serverOrigin,
        qdrantUrl,
        corsOrigins,
        redirectUrls,
        oauthEnv,
        sharedRuntimeEnv,
        objectStorage,
        // storage-gateway always talks to versitygw via path-style S3.
        s3: {
            endpoint: objectStorage.endpoint,
            region: objectStorage.region,
            bucket: objectStorage.bucket,
            accessKeyId: objectStorage.accessKeyId,
            secretAccessKey: objectStorage.secretAccessKey,
            forcePathStyle: 'true',
        },
    }
}

export const defaultLocalLauncherHome = path.join(
    defaultRepoRoot,
    '.cache/native-backend',
)

export async function localDevelopmentEnvironment(options = {}) {
    const repoRoot = path.resolve(options.repoRoot ?? defaultRepoRoot)
    const homeDir = path.resolve(
        options.homeDir ??
            process.env.MEMEX_LAUNCHER_HOME?.trim() ??
            path.join(repoRoot, '.cache/native-backend'),
    )
    const dataDir = path.resolve(
        options.dataDir ??
            process.env.MEMEX_LAUNCHER_DATA_DIR?.trim() ??
            path.join(homeDir, 'data'),
    )
    const envFilePath =
        options.envFile ??
        process.env.MEMEX_ENV_FILE ??
        path.join(homeDir, '.env')
    const fileEnv = existsSync(envFilePath)
        ? parseEnvFile(await readFile(envFilePath, 'utf8'))
        : {}
    const env = { ...fileEnv, ...process.env }
    const credentials = extractCredentialsFromEnv(env)
    if (!credentials.anonKey || !credentials.serviceKey) {
        throw new Error(
            `Start the local backend (\`pnpm dev:backend\`) before launching development processes. Expected credentials in ${envFilePath}.`,
        )
    }

    const { ports } = await resolveLauncherPorts({
        repoRoot,
        env,
        portOffsetOverride:
            options.portOffset ??
            env.MEMEX_LAUNCHER_PORT_OFFSET ??
            process.env.MEMEX_LOCAL_PORT_OFFSET,
    })
    const api = `http://127.0.0.1:${ports.gateway}`
    const authOrigin = `http://127.0.0.1:${ports.auth}`
    const storageOrigin = `http://127.0.0.1:${ports.storageGateway}`
    const alwaysOnFunctionsOrigin = `http://127.0.0.1:${ports.functionsAlwaysOn}`
    const serverlessFunctionsOrigin = `http://127.0.0.1:${ports.functionsServerless}`
    const publicOrigin = `http://localhost:${ports.publicGateway}`
    const qdrantUseTls = (env.MEMEX_QDRANT_TLS ?? 'false') === 'true'
    const qdrantUrl =
        env.QDRANT_URL?.trim() ||
        `${qdrantUseTls ? 'https' : 'http'}://127.0.0.1:${ports.qdrant}`
    const qdrantCertPath = path.join(dataDir, 'qdrant-tls', 'cert.pem')

    return {
        MEMEX_API_URL: api,
        LOCAL_MEMEX_URL: api,
        VITE_MEMEX_URL: api,
        MEMEX_PUBLIC_ORIGIN: publicOrigin,
        VITE_MEMEX_PUBLIC_ORIGIN: publicOrigin,
        AUTH_ORIGIN: authOrigin,
        REST_ORIGIN: api,
        STORAGE_ORIGIN: storageOrigin,
        REALTIME_ORIGIN: api,
        ALWAYS_ON_FUNCTIONS_ORIGIN: alwaysOnFunctionsOrigin,
        SERVERLESS_FUNCTIONS_ORIGIN: serverlessFunctionsOrigin,
        MEMEX_INTERNAL_REST_URL: api,
        MEMEX_INTERNAL_STORAGE_URL: storageOrigin,
        ...(credentials.storageGatewaySecret
            ? { MEMEX_STORAGE_GATEWAY_SECRET: credentials.storageGatewaySecret }
            : {}),
        ...(credentials.authGatewaySecret
            ? { MEMEX_AUTH_GATEWAY_SECRET: credentials.authGatewaySecret }
            : {}),
        MEMEX_PUBLISHABLE_KEY: credentials.anonKey,
        MEMEX_ANON_KEY: credentials.anonKey,
        ANON_KEY: credentials.anonKey,
        LOCAL_ANON_KEY: credentials.anonKey,
        VITE_MEMEX_PUBLISHABLE_KEY: credentials.anonKey,
        MEMEX_SERVICE_ROLE_KEY: credentials.serviceKey,
        SERVICE_ROLE_KEY: credentials.serviceKey,
        LOCAL_SERVICE_ROLE_KEY: credentials.serviceKey,
        DATABASE_URL: `postgresql://postgres:${encodeURIComponent(credentials.databasePassword)}@127.0.0.1:${ports.postgres}/postgres`,
        PROVIDER_RUNTIME_URL: `http://127.0.0.1:${ports.providerRuntime}`,
        BACKGROUND_WORKERS_URL: `http://127.0.0.1:${ports.workers}`,
        MEMEX_TRANSCRIPTION_RUNTIME_URL: `http://127.0.0.1:${ports.workers}`,
        QDRANT_URL: qdrantUrl,
        QDRANT_API_KEY: credentials.qdrantApiKey,
        ...(qdrantUseTls && existsSync(qdrantCertPath)
            ? {
                  NODE_EXTRA_CA_CERTS: qdrantCertPath,
                  DENO_CERT: qdrantCertPath,
              }
            : {}),
    }
}
