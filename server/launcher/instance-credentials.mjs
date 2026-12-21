import { Buffer } from 'node:buffer'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { instanceAuthKey } from '../services/railway/auth/credential.mjs'
import {
    assertRuntimeAccess,
    serviceAccess,
    signProjectJwt,
} from './service-access.mjs'

function existingValue(env, name) {
    const raw = env?.[name]
    return typeof raw === 'string' ? raw.trim() : ''
}

function deriveHex(jwtSecret, purpose) {
    return createHash('sha256')
        .update(instanceAuthKey(jwtSecret, purpose))
        .digest('hex')
}

function deriveInstanceId(jwtSecret) {
    const bytes = createHash('sha256')
        .update('memex-instance-id:v1:')
        .update(instanceAuthKey(jwtSecret, 'instance-id'))
        .digest()
        .subarray(0, 16)
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    const hex = bytes.toString('hex')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

export function deriveObjectStorageCredentials(
    jwtSecret,
    currentEnvironment = {},
) {
    if (!jwtSecret || Buffer.byteLength(jwtSecret) < 32) {
        throw new Error('Missing or too-short JWT_SECRET (minimum 32 bytes)')
    }
    const accessKeyId =
        existingValue(
            currentEnvironment,
            'MEMEX_OBJECT_STORAGE_ACCESS_KEY_ID',
        ) ||
        existingValue(currentEnvironment, 'MEMEX_S3_ACCESS_KEY_ID') ||
        `GK${createHmac('sha256', jwtSecret).update('memex-versitygw:v1:access-key').digest('hex').slice(0, 24)}`
    const secretAccessKey =
        existingValue(
            currentEnvironment,
            'MEMEX_OBJECT_STORAGE_SECRET_ACCESS_KEY',
        ) ||
        existingValue(currentEnvironment, 'MEMEX_S3_SECRET_ACCESS_KEY') ||
        createHmac('sha256', jwtSecret)
            .update('memex-versitygw:v1:secret-key')
            .digest('hex')
    return { accessKeyId, secretAccessKey }
}

function buildAuthenticatorDatabaseUrl(databaseUrl, password) {
    const url = new URL(databaseUrl)
    for (const key of Array.from(url.searchParams.keys())) {
        if (!['sslmode', 'connect_timeout'].includes(key)) {
            url.searchParams.delete(key)
        }
    }
    url.username = 'authenticator'
    url.password = password
    return url.href
}

// Single credential derivation step shared by VPS setup (configure.mjs) and
// Railway one-click setup (railway-setup.mjs). Existing values are always kept
// so re-runs never rotate live credentials; missing values derive cleanly from
// JWT_SECRET via signProjectJwt and instanceAuthKey.
export function deriveInstanceCredentials(
    currentEnvironment = {},
    { generateRoot = false, includeDatabasePassword = generateRoot } = {},
) {
    const existing = (name) => existingValue(currentEnvironment, name)
    const jwtSecret =
        existing('JWT_SECRET') ||
        (generateRoot ? randomBytes(40).toString('hex') : '')
    if (!jwtSecret || Buffer.byteLength(jwtSecret) < 32) {
        throw new Error('Missing or too-short JWT_SECRET (minimum 32 bytes)')
    }

    const postgresDb = existing('POSTGRES_DB') || 'postgres'
    const postgresPassword =
        existing('POSTGRES_PASSWORD') ||
        (includeDatabasePassword ? randomBytes(32).toString('hex') : '')

    const anonKey = existing('ANON_KEY') || signProjectJwt(jwtSecret, 'anon')
    const serviceRoleKey =
        existing('SERVICE_ROLE_KEY') ||
        signProjectJwt(jwtSecret, 'service_role')
    const anonKeyAsymmetric = existing('ANON_KEY_ASYMMETRIC') || anonKey
    const serviceRoleKeyAsymmetric =
        existing('SERVICE_ROLE_KEY_ASYMMETRIC') || serviceRoleKey

    // Keys from before the mx_ prefix are replaced: the gateway no longer
    // tells them apart from JWTs.
    const publishableKey = existing('MEMEX_PUBLISHABLE_KEY').startsWith(
        'mx_publishable_',
    )
        ? existing('MEMEX_PUBLISHABLE_KEY')
        : `mx_publishable_${instanceAuthKey(jwtSecret, 'publishable-key').slice(0, 32)}`
    const secretKey = existing('MEMEX_SECRET_KEY').startsWith('mx_secret_')
        ? existing('MEMEX_SECRET_KEY')
        : `mx_secret_${instanceAuthKey(jwtSecret, 'secret-key').slice(0, 32)}`

    const secretKeyBase =
        existing('SECRET_KEY_BASE') ||
        deriveHex(jwtSecret, 'realtime-secret-key-base')
    // Realtime requires exactly 16 characters for DB_ENC_KEY.
    const realtimeDbEncKey =
        existing('REALTIME_DB_ENC_KEY') ||
        existing('DB_ENC_KEY') ||
        deriveHex(jwtSecret, 'realtime-db-enc-key').slice(0, 16)
    const restDatabasePassword =
        existing('MEMEX_REST_DATABASE_PASSWORD') ||
        instanceAuthKey(jwtSecret, 'authenticator-login')
    const storageGatewaySecret =
        existing('MEMEX_STORAGE_GATEWAY_SECRET') ||
        instanceAuthKey(jwtSecret, 'storage-gateway')

    const betterAuthSecret =
        existing('BETTER_AUTH_SECRET') ||
        instanceAuthKey(jwtSecret, 'session-signing')
    const authDatabasePassword =
        existing('MEMEX_AUTH_DATABASE_PASSWORD') ||
        instanceAuthKey(jwtSecret, 'postgres-login')
    const authGatewaySecret =
        existing('MEMEX_AUTH_GATEWAY_SECRET') ||
        instanceAuthKey(jwtSecret, 'gateway')

    const qdrantApiKey =
        existing('QDRANT_API_KEY') ||
        instanceAuthKey(jwtSecret, 'qdrant-api-key')
    let qdrantReadApiKey =
        existing('QDRANT_READ_API_KEY') ||
        instanceAuthKey(jwtSecret, 'qdrant-read-api-key')
    if (qdrantReadApiKey === qdrantApiKey) {
        qdrantReadApiKey = instanceAuthKey(jwtSecret, 'qdrant-read-api-key-alt')
    }

    const backgroundWorkerServiceToken =
        existing('BACKGROUND_WORKER_SERVICE_TOKEN') ||
        instanceAuthKey(jwtSecret, 'background-worker-service-token')
    const mediaTranscriptionServiceToken =
        existing('MEDIA_TRANSCRIPTION_SERVICE_TOKEN') ||
        existing('MEDIA_TRANSCRIPTION_SHARED_TOKEN') ||
        instanceAuthKey(jwtSecret, 'media-transcription-service-token')
    const openrouterKeyEncryptionKey =
        existing('OPENROUTER_KEY_ENCRYPTION_KEY') ||
        instanceAuthKey(jwtSecret, 'openrouter-key-encryption')
    const agentRuntimeInternalToken =
        existing('AGENT_RUNTIME_INTERNAL_TOKEN') ||
        instanceAuthKey(jwtSecret, 'agent-runtime-internal-token')
    const providerRuntimeInternalToken =
        existing('PROVIDER_RUNTIME_INTERNAL_TOKEN') ||
        instanceAuthKey(jwtSecret, 'provider-runtime-internal-token')
    const providerRuntimeEncryptionKey =
        existing('PROVIDER_RUNTIME_ENCRYPTION_KEY') ||
        instanceAuthKey(jwtSecret, 'provider-runtime-encryption')
    const aiActionSigningKey =
        existing('AI_ACTION_SIGNING_KEY') ||
        instanceAuthKey(jwtSecret, 'ai-action-signing')
    const providerChatgptLoginClientSecret =
        existing('PROVIDER_RUNTIME_CHATGPT_LOGIN_CLIENT_SECRET') ||
        instanceAuthKey(jwtSecret, 'provider-login-chatgpt')
    const providerClaudeLoginClientSecret =
        existing('PROVIDER_RUNTIME_CLAUDE_LOGIN_CLIENT_SECRET') ||
        instanceAuthKey(jwtSecret, 'provider-login-claude')
    const providerGrokLoginClientSecret =
        existing('PROVIDER_RUNTIME_GROK_LOGIN_CLIENT_SECRET') ||
        instanceAuthKey(jwtSecret, 'provider-login-grok')
    const backupPassphrase =
        existing('MEMEX_BACKUP_PASSPHRASE') ||
        instanceAuthKey(jwtSecret, 'backup-passphrase')
    const instanceId =
        existing('MEMEX_INSTANCE_ID') || deriveInstanceId(jwtSecret)
    const objectStorage = deriveObjectStorageCredentials(
        jwtSecret,
        currentEnvironment,
    )

    const instanceSecrets = {
        ...(postgresPassword ? { POSTGRES_PASSWORD: postgresPassword } : {}),
        POSTGRES_DB: postgresDb,
        JWT_SECRET: jwtSecret,
        ANON_KEY: anonKey,
        SERVICE_ROLE_KEY: serviceRoleKey,
        ANON_KEY_ASYMMETRIC: anonKeyAsymmetric,
        SERVICE_ROLE_KEY_ASYMMETRIC: serviceRoleKeyAsymmetric,
        MEMEX_PUBLISHABLE_KEY: publishableKey,
        MEMEX_SECRET_KEY: secretKey,
        SECRET_KEY_BASE: secretKeyBase,
        REALTIME_DB_ENC_KEY: realtimeDbEncKey,
        MEMEX_REST_DATABASE_PASSWORD: restDatabasePassword,
        MEMEX_STORAGE_GATEWAY_SECRET: storageGatewaySecret,
    }

    const serviceSecrets = {
        BETTER_AUTH_SECRET: betterAuthSecret,
        MEMEX_AUTH_DATABASE_PASSWORD: authDatabasePassword,
        MEMEX_AUTH_GATEWAY_SECRET: authGatewaySecret,
        QDRANT_API_KEY: qdrantApiKey,
        QDRANT_READ_API_KEY: qdrantReadApiKey,
        BACKGROUND_WORKER_SERVICE_TOKEN: backgroundWorkerServiceToken,
        MEDIA_TRANSCRIPTION_SERVICE_TOKEN: mediaTranscriptionServiceToken,
        OPENROUTER_KEY_ENCRYPTION_KEY: openrouterKeyEncryptionKey,
        AGENT_RUNTIME_INTERNAL_TOKEN: agentRuntimeInternalToken,
        PROVIDER_RUNTIME_INTERNAL_TOKEN: providerRuntimeInternalToken,
        PROVIDER_RUNTIME_ENCRYPTION_KEY: providerRuntimeEncryptionKey,
        AI_ACTION_SIGNING_KEY: aiActionSigningKey,
        PROVIDER_RUNTIME_CHATGPT_LOGIN_CLIENT_SECRET:
            providerChatgptLoginClientSecret,
        PROVIDER_RUNTIME_CLAUDE_LOGIN_CLIENT_SECRET:
            providerClaudeLoginClientSecret,
        PROVIDER_RUNTIME_GROK_LOGIN_CLIENT_SECRET:
            providerGrokLoginClientSecret,
        MEMEX_OBJECT_STORAGE_ACCESS_KEY_ID: objectStorage.accessKeyId,
        MEMEX_OBJECT_STORAGE_SECRET_ACCESS_KEY: objectStorage.secretAccessKey,
        MEMEX_BACKUP_PASSPHRASE: backupPassphrase,
        MEMEX_INSTANCE_ID: instanceId,
    }

    return {
        instanceSecrets,
        serviceSecrets,
        all: { ...instanceSecrets, ...serviceSecrets },
        objectStorage,
        backupPassphrase,
        instanceId,
    }
}

const RUNTIME_ASSERTION_TARGETS = {
    'memex-core': 'core',
    'memex-workers': 'workers',
    'memex-provider-runtime': 'provider-runtime',
    'memex-auth': 'auth',
    'memex-storage-gateway': 'storage-gateway',
    'functions-always-on': 'functions-always-on',
    'functions-serverless': 'functions-serverless',
    realtime: 'realtime',
    rest: 'rest',
}

export function provisionServiceCredentials({
    currentEnvironment = {},
    databaseUrl,
    combined = true,
    includeMigrationService = true,
    railwayProjectToken = '',
    generateRoot = false,
} = {}) {
    if (!databaseUrl) {
        throw new Error(
            'databaseUrl is required to provision service credentials',
        )
    }
    const derived = deriveInstanceCredentials(currentEnvironment, {
        generateRoot,
    })
    const values = derived.all
    const access = serviceAccess(
        { ...currentEnvironment, ...values },
        databaseUrl,
        { combined },
    )

    const sharedAppSecrets = {
        ANON_KEY: values.ANON_KEY,
        MEMEX_ANON_KEY: values.MEMEX_PUBLISHABLE_KEY,
        MEMEX_PUBLISHABLE_KEY: values.MEMEX_PUBLISHABLE_KEY,
        MEMEX_STORAGE_GATEWAY_SECRET: values.MEMEX_STORAGE_GATEWAY_SECRET,
        QDRANT_API_KEY: values.QDRANT_API_KEY,
        QDRANT_READ_API_KEY: values.QDRANT_READ_API_KEY,
        BACKGROUND_WORKER_SERVICE_TOKEN: values.BACKGROUND_WORKER_SERVICE_TOKEN,
        MEDIA_TRANSCRIPTION_SERVICE_TOKEN:
            values.MEDIA_TRANSCRIPTION_SERVICE_TOKEN,
        OPENROUTER_KEY_ENCRYPTION_KEY: values.OPENROUTER_KEY_ENCRYPTION_KEY,
        AGENT_RUNTIME_INTERNAL_TOKEN: values.AGENT_RUNTIME_INTERNAL_TOKEN,
        PROVIDER_RUNTIME_INTERNAL_TOKEN: values.PROVIDER_RUNTIME_INTERNAL_TOKEN,
        AI_ACTION_SIGNING_KEY: values.AI_ACTION_SIGNING_KEY,
    }

    const publishableKeysJson = JSON.stringify({
        opaque: values.MEMEX_PUBLISHABLE_KEY,
    })

    const services = {
        ...(includeMigrationService
            ? {
                  migrate: {
                      JWT_SECRET: values.JWT_SECRET,
                      SERVICE_ROLE_KEY: values.SERVICE_ROLE_KEY,
                      ANON_KEY: values.ANON_KEY,
                      MEMEX_PUBLISHABLE_KEY: values.MEMEX_PUBLISHABLE_KEY,
                      MEMEX_AUTH_DATABASE_PASSWORD:
                          values.MEMEX_AUTH_DATABASE_PASSWORD,
                      MEMEX_REST_DATABASE_PASSWORD:
                          values.MEMEX_REST_DATABASE_PASSWORD,
                      SECRET_KEY_BASE: values.SECRET_KEY_BASE,
                      REALTIME_DB_ENC_KEY: values.REALTIME_DB_ENC_KEY,
                  },
              }
            : {}),
        rest: {
            PGRST_DB_URI: buildAuthenticatorDatabaseUrl(
                databaseUrl,
                values.MEMEX_REST_DATABASE_PASSWORD,
            ),
            ...access.rest,
        },
        realtime: {
            SECRET_KEY_BASE: values.SECRET_KEY_BASE,
            DB_ENC_KEY: values.REALTIME_DB_ENC_KEY,
            ANON_KEY: values.ANON_KEY,
            MEMEX_PUBLISHABLE_KEY: values.MEMEX_PUBLISHABLE_KEY,
            ...access.realtime,
        },
        qdrant: {
            QDRANT__SERVICE__API_KEY: values.QDRANT_API_KEY,
            QDRANT__SERVICE__READ_ONLY_API_KEY: values.QDRANT_READ_API_KEY,
            QDRANT_API_KEY: values.QDRANT_API_KEY,
            QDRANT_READ_API_KEY: values.QDRANT_READ_API_KEY,
        },
        'object-storage': {
            MEMEX_OBJECT_STORAGE_ACCESS_KEY_ID:
                derived.objectStorage.accessKeyId,
            MEMEX_OBJECT_STORAGE_SECRET_ACCESS_KEY:
                derived.objectStorage.secretAccessKey,
        },
        'memex-gateway': {
            ANON_KEY: values.ANON_KEY,
            SERVICE_ROLE_KEY: values.SERVICE_ROLE_KEY,
            MEMEX_PUBLISHABLE_KEY: values.MEMEX_PUBLISHABLE_KEY,
            MEMEX_SECRET_KEY: values.MEMEX_SECRET_KEY,
            ANON_KEY_ASYMMETRIC: values.ANON_KEY_ASYMMETRIC,
            SERVICE_ROLE_KEY_ASYMMETRIC: values.SERVICE_ROLE_KEY_ASYMMETRIC,
            MEMEX_STORAGE_GATEWAY_SECRET: values.MEMEX_STORAGE_GATEWAY_SECRET,
            ...access.gateway,
        },
        'memex-caddy': {
            MEMEX_AUTH_GATEWAY_SECRET: values.MEMEX_AUTH_GATEWAY_SECRET,
        },
        'memex-workers': {
            ...sharedAppSecrets,
            ...access.workers,
        },
        'memex-provider-runtime': {
            MEMEX_ANON_KEY: values.MEMEX_PUBLISHABLE_KEY,
            PROVIDER_RUNTIME_INTERNAL_TOKEN:
                values.PROVIDER_RUNTIME_INTERNAL_TOKEN,
            PROVIDER_RUNTIME_ENCRYPTION_KEY:
                values.PROVIDER_RUNTIME_ENCRYPTION_KEY,
            ...access['provider-runtime'],
        },
        ...(combined
            ? {
                  'memex-core': {
                      ...sharedAppSecrets,
                      MEMEX_PUBLISHABLE_KEYS: publishableKeysJson,
                      MEMEX_AUTH_GATEWAY_SECRET:
                          values.MEMEX_AUTH_GATEWAY_SECRET,
                      MEMEX_S3_ACCESS_KEY_ID: derived.objectStorage.accessKeyId,
                      MEMEX_S3_SECRET_ACCESS_KEY:
                          derived.objectStorage.secretAccessKey,
                      PROVIDER_RUNTIME_ENCRYPTION_KEY:
                          values.PROVIDER_RUNTIME_ENCRYPTION_KEY,
                      PROVIDER_RUNTIME_CHATGPT_LOGIN_CLIENT_SECRET:
                          values.PROVIDER_RUNTIME_CHATGPT_LOGIN_CLIENT_SECRET,
                      PROVIDER_RUNTIME_CLAUDE_LOGIN_CLIENT_SECRET:
                          values.PROVIDER_RUNTIME_CLAUDE_LOGIN_CLIENT_SECRET,
                      PROVIDER_RUNTIME_GROK_LOGIN_CLIENT_SECRET:
                          values.PROVIDER_RUNTIME_GROK_LOGIN_CLIENT_SECRET,
                      MEMEX_BACKUP_PASSPHRASE: derived.backupPassphrase,
                      MEMEX_INSTANCE_ID: derived.instanceId,
                      ...(railwayProjectToken
                          ? {
                                MEMEX_RAILWAY_PROJECT_TOKEN:
                                    railwayProjectToken,
                            }
                          : {}),
                      ...access.core,
                  },
              }
            : {
                  'memex-auth': {
                      MEMEX_AUTH_GATEWAY_SECRET:
                          values.MEMEX_AUTH_GATEWAY_SECRET,
                      PROVIDER_RUNTIME_CHATGPT_LOGIN_CLIENT_SECRET:
                          values.PROVIDER_RUNTIME_CHATGPT_LOGIN_CLIENT_SECRET,
                      PROVIDER_RUNTIME_CLAUDE_LOGIN_CLIENT_SECRET:
                          values.PROVIDER_RUNTIME_CLAUDE_LOGIN_CLIENT_SECRET,
                      PROVIDER_RUNTIME_GROK_LOGIN_CLIENT_SECRET:
                          values.PROVIDER_RUNTIME_GROK_LOGIN_CLIENT_SECRET,
                      ...access.auth,
                  },
                  'memex-storage-gateway': {
                      MEMEX_STORAGE_GATEWAY_SECRET:
                          values.MEMEX_STORAGE_GATEWAY_SECRET,
                      MEMEX_AUTH_GATEWAY_SECRET:
                          values.MEMEX_AUTH_GATEWAY_SECRET,
                      MEMEX_PUBLISHABLE_KEY: values.MEMEX_PUBLISHABLE_KEY,
                      BACKGROUND_WORKER_SERVICE_TOKEN:
                          values.BACKGROUND_WORKER_SERVICE_TOKEN,
                      MEMEX_S3_ACCESS_KEY_ID: derived.objectStorage.accessKeyId,
                      MEMEX_S3_SECRET_ACCESS_KEY:
                          derived.objectStorage.secretAccessKey,
                      ...access['storage-gateway'],
                  },
                  'functions-always-on': {
                      ...sharedAppSecrets,
                      MEMEX_PUBLISHABLE_KEYS: publishableKeysJson,
                      ...access['functions-always-on'],
                  },
                  'functions-serverless': {
                      ...sharedAppSecrets,
                      MEMEX_PUBLISHABLE_KEYS: publishableKeysJson,
                      ...access['functions-serverless'],
                  },
              }),
    }

    for (const [serviceName, runtimeName] of Object.entries(
        RUNTIME_ASSERTION_TARGETS,
    )) {
        if (services[serviceName]) {
            assertRuntimeAccess(runtimeName, services[serviceName])
        }
    }

    return { derived, access, services }
}
