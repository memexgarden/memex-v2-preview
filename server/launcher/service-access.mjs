import {
    createECDH,
    createHash,
    createHmac,
    createPrivateKey,
    createPublicKey,
} from 'node:crypto'
import { instanceAuthKey } from '../services/railway/auth/credential.mjs'

const fingerprint = (key) => createHash('sha256').update(key).digest('hex')
const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString('base64url')

export function signProjectJwt(secret, role) {
    const payload = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
        role,
        iss: 'memex',
        iat: 1700000000,
        exp: 2000000000,
    })}`
    const sig = createHmac('sha256', secret).update(payload).digest('base64url')
    return `${payload}.${sig}`
}

// Only the installer has the instance root. Self-hosted upgrades must reproduce
// the same keys without copying the root to each runtime.
export function serviceAccess(env, databaseUrl, { combined = false } = {}) {
    const secret = env.JWT_SECRET
    const derive = (purpose) => instanceAuthKey(secret, purpose)
    const login = (role) => {
        const url = new URL(databaseUrl)
        for (const key of Array.from(url.searchParams.keys())) {
            if (!['sslmode', 'connect_timeout'].includes(key))
                url.searchParams.delete(key)
        }
        url.username = role
        url.password = derive(role + '-login')
        return url.href
    }
    const ec = createECDH('prime256v1')
    const d = derive('access-token-es256')
    ec.setPrivateKey(Buffer.from(d, 'base64url'))
    const point = ec.getPublicKey()
    const privateKey = createPrivateKey({
        format: 'jwk',
        key: {
            kty: 'EC',
            crv: 'P-256',
            d,
            x: point.subarray(1, 33).toString('base64url'),
            y: point.subarray(33).toString('base64url'),
        },
    })
    const publicKey = createPublicKey(privateKey)
    const userKey = {
        ...publicKey.export({ format: 'jwk' }),
        alg: 'ES256',
        kid: 'memex-user',
    }
    const realtimeSecret = derive('realtime-jwt')
    const realtimeAnon = signProjectJwt(realtimeSecret, 'anon')
    const tiers = combined
        ? ['memex_core']
        : ['memex_always_on', 'memex_serverless']
    const roles = [...tiers, 'memex_workers', 'memex_provider']
    const tokens = Object.fromEntries(
        roles.map((role) => [role, signProjectJwt(secret, role)]),
    )
    const adminKeys = [
        env.SERVICE_ROLE_KEY,
        env.SERVICE_ROLE_KEY_ASYMMETRIC,
    ].filter(Boolean)
    if (!adminKeys.length) throw new Error('Missing administrative API key')
    const auth = {
        MEMEX_AUTH_SIGNING_KEY: privateKey
            .export({ format: 'der', type: 'pkcs8' })
            .toString('base64'),
        BETTER_AUTH_SECRET: env.BETTER_AUTH_SECRET || derive('session-signing'),
        MEMEX_AUTH_DATABASE_PASSWORD:
            env.MEMEX_AUTH_DATABASE_PASSWORD || derive('postgres-login'),
        MEMEX_AUTH_ADMIN_HASHES: JSON.stringify(adminKeys.map(fingerprint)),
        MEMEX_AUTH_CALLER_HASHES: JSON.stringify(
            Object.fromEntries(
                [...tiers, 'memex_provider'].map((role) => [
                    fingerprint(derive(role + '-auth')),
                    role,
                ]),
            ),
        ),
    }
    const storage = {
        MEMEX_STORAGE_WORKER_TOKEN: derive('storage-worker'),
        MEMEX_STORAGE_SIGNING_KEY: derive('storage-signing'),
        MEMEX_STORAGE_CALLER_HASHES: JSON.stringify(
            Object.fromEntries([
                ...adminKeys.map((key) => [fingerprint(key), 'admin']),
                ...roles.map((role) => [
                    fingerprint(derive(role + '-storage')),
                    role,
                ]),
            ]),
        ),
    }
    const application = (role) => ({
        MEMEX_SERVICE_ROLE_KEY: tokens[role],
        MEMEX_STORAGE_KEY: derive(role + '-storage'),
    })
    const functions = (role) => ({
        ...application(role),
        MEMEX_AUTH_KEY: derive(role + '-auth'),
        MEMEX_FUNCTION_CALLER_HASHES: JSON.stringify(
            [
                ...adminKeys,
                ...tiers.map((tier) => tokens[tier]),
                tokens.memex_workers,
            ].map(fingerprint),
        ),
        MEMEX_AUTH_PUBLIC_KEY: publicKey
            .export({ format: 'der', type: 'spki' })
            .toString('base64'),
        MEMEX_DIRECT_DATABASE_URL: login(role + '_pg'),
    })
    return {
        ...(combined
            ? {
                  core: {
                      ...auth,
                      ...storage,
                      ...functions('memex_core'),
                      MEMEX_DATABASE_URL: login('memex_core_pg'),
                  },
              }
            : {
                  auth,
                  'storage-gateway': storage,
                  'functions-always-on': functions('memex_always_on'),
                  'functions-serverless': functions('memex_serverless'),
              }),
        workers: {
            ...application('memex_workers'),
            MEMEX_STORAGE_WORKER_TOKEN: derive('storage-worker'),
            BACKGROUND_WORKER_DATABASE_URL: login('memex_worker_listener'),
        },
        'provider-runtime': {
            ...application('memex_provider'),
            MEMEX_AUTH_KEY: derive('memex_provider-auth'),
        },
        gateway: {
            MEMEX_REALTIME_ANON_KEY: realtimeAnon,
            ...Object.fromEntries(
                roles.map((role) => [
                    role.toUpperCase() + '_KEY',
                    tokens[role],
                ]),
            ),
        },
        realtime: {
            DB_USER: 'memex_realtime',
            DB_PASSWORD: derive('memex_realtime-login'),
            API_JWT_SECRET: realtimeSecret,
            API_JWT_JWKS: JSON.stringify({ keys: [userKey] }),
            METRICS_JWT_SECRET: derive('realtime-metrics'),
            MEMEX_REALTIME_ANON_KEY: realtimeAnon,
        },
        rest: {
            PGRST_JWT_SECRET: JSON.stringify({
                keys: [
                    {
                        kty: 'oct',
                        alg: 'HS256',
                        k: Buffer.from(secret).toString('base64url'),
                    },
                    userKey,
                ],
            }),
            PGRST_DB_PRE_REQUEST: 'memex.authorize_runtime',
            PGRST_APP_SETTINGS_RUNTIME_KEYS: JSON.stringify(
                Object.fromEntries([
                    ...adminKeys.map((key) => [
                        fingerprint(key),
                        'service_role',
                    ]),
                    ...Object.entries(tokens).map(([role, key]) => [
                        fingerprint(key),
                        role,
                    ]),
                ]),
            ),
        },
    }
}

// Both the shell and the installer's .env are inherited by the launcher.
// Credentials below must only enter a child via its own service definition.
export function withoutInstallationAccess(env) {
    return Object.fromEntries(
        Object.entries(env).filter(
            ([key]) =>
                !/^(?:.*DATABASE_URL|.*DB_URL|.*SERVICE_ROLE_KEY.*|JWT_SECRET|AUTH_JWT_SECRET|API_JWT_SECRET|METRICS_JWT_SECRET|MEMEX_JWT_SECRET|MEMEX_SECRET_KEYS?|SECRET_KEY|BETTER_AUTH_SECRET|SECRET_KEY_BASE|DB_PASSWORD|DB_ENC_KEY|REALTIME_DB_ENC_KEY|POSTGRES_PASSWORD|PGPASSWORD|PGUSER|PGSERVICE|PGPASSFILE|PGRST_DB_URI|PGRST_JWT_SECRET|MEMEX_(?:REST|AUTH)_DATABASE_PASSWORD|MEMEX_AUTH_PGPASSWORD|MEMEX_AUTH_GATEWAY_SECRET|MEMEX_STORAGE_WORKER_TOKEN|MEMEX_ENV_FILE|PGOPTIONS|MEMEX_AUTH_SIGNING_KEY|MEMEX_STORAGE_SIGNING_KEY|MEMEX_AUTH_KEY|MEMEX_STORAGE_KEY|MEMEX_(?:ALWAYS_ON|SERVERLESS|WORKERS|CORE|PROVIDER)_KEY|MEMEX_RAILWAY_PROJECT_TOKEN|RAILWAY_TOKEN|MEMEX_BACKUP_PASSPHRASE|MEMEX_S3_.*|MEMEX_OBJECT_STORAGE_.*KEY.*)$/.test(
                    key,
                ),
        ),
    )
}

const runtimeRoles = {
    core: 'memex_core',
    'functions-always-on': 'memex_always_on',
    'functions-serverless': 'memex_serverless',
    workers: 'memex_workers',
    'provider-runtime': 'memex_provider',
}

// Fail before starting a service if a deployment still references the old
// project keys. This is a wiring check; PostgreSQL enforces the privileges.
export function assertRuntimeAccess(name, env) {
    const role = runtimeRoles[name]
    if (
        !role &&
        !['auth', 'storage-gateway', 'realtime', 'rest'].includes(name)
    )
        return
    const invalid = (key) => {
        throw new Error(
            `Invalid ${key} for ${name}; provision restricted runtime credentials`,
        )
    }
    for (const key of [
        'JWT_SECRET',
        'AUTH_JWT_SECRET',
        'MEMEX_JWT_SECRET',
        'SERVICE_ROLE_KEY',
        'LOCAL_SERVICE_ROLE_KEY',
        'SERVICE_ROLE_KEY_ASYMMETRIC',
        'MEMEX_SECRET_KEY',
        'MEMEX_SECRET_KEYS',
        'POSTGRES_PASSWORD',
        'MEMEX_REST_DATABASE_PASSWORD',
        'DATABASE_URL',
        'DIRECT_DATABASE_URL',
        'MEMEX_DB_URL',
    ]) {
        if (env[key]) invalid(key)
    }
    if (env.PGRST_DB_URI && name !== 'rest') invalid('PGRST_DB_URI')
    if (env.PGRST_JWT_SECRET && name !== 'rest') invalid('PGRST_JWT_SECRET')
    if (env.DB_PASSWORD && name !== 'realtime') invalid('DB_PASSWORD')
    if (
        env.PGPASSWORD &&
        (name !== 'auth' || env.PGUSER !== 'memex_auth_service')
    )
        invalid('PGPASSWORD')
    if (name !== 'core' && name !== 'auth') {
        for (const key of [
            'MEMEX_AUTH_DATABASE_PASSWORD',
            'MEMEX_AUTH_PGPASSWORD',
            'MEMEX_AUTH_SIGNING_KEY',
            'BETTER_AUTH_SECRET',
        ]) {
            if (env[key]) invalid(key)
        }
    }
    if (
        name !== 'core' &&
        name !== 'storage-gateway' &&
        env.MEMEX_STORAGE_SIGNING_KEY
    )
        invalid('MEMEX_STORAGE_SIGNING_KEY')
    if (role) {
        const payload = env.MEMEX_SERVICE_ROLE_KEY?.split('.')[1]
        if (
            !payload ||
            JSON.parse(Buffer.from(payload, 'base64url').toString()).role !==
                role
        )
            invalid('MEMEX_SERVICE_ROLE_KEY')
        if (!env.MEMEX_STORAGE_KEY) invalid('MEMEX_STORAGE_KEY')
    } else if (env.MEMEX_SERVICE_ROLE_KEY) invalid('MEMEX_SERVICE_ROLE_KEY')
    const expectLogin = (key, login) => {
        if (!env[key]) invalid(key)
        const url = new URL(env[key])
        if (
            url.username !== login ||
            !url.password ||
            [...url.searchParams.keys()].some(
                (param) => !['sslmode', 'connect_timeout'].includes(param),
            )
        )
            invalid(key)
    }
    if (name === 'provider-runtime' && !env.MEMEX_AUTH_KEY)
        invalid('MEMEX_AUTH_KEY')
    if (role && name !== 'workers' && name !== 'provider-runtime') {
        expectLogin('MEMEX_DIRECT_DATABASE_URL', role + '_pg')
        if (!env.MEMEX_AUTH_PUBLIC_KEY) invalid('MEMEX_AUTH_PUBLIC_KEY')
        if (!env.MEMEX_AUTH_KEY) invalid('MEMEX_AUTH_KEY')
    } else if (env.MEMEX_DIRECT_DATABASE_URL)
        invalid('MEMEX_DIRECT_DATABASE_URL')
    if (env.MEMEX_AUTH_DATABASE_URL) {
        if (name !== 'core') invalid('MEMEX_AUTH_DATABASE_URL')
        expectLogin('MEMEX_AUTH_DATABASE_URL', 'memex_auth_service')
    }
    if (name !== 'workers' && env.BACKGROUND_WORKER_DATABASE_URL)
        invalid('BACKGROUND_WORKER_DATABASE_URL')
    if (name === 'workers')
        expectLogin('BACKGROUND_WORKER_DATABASE_URL', 'memex_worker_listener')
    if (name === 'rest') {
        expectLogin('PGRST_DB_URI', 'authenticator')
        if (
            env.PGRST_DB_PRE_REQUEST !== 'memex.authorize_runtime' ||
            !env.PGRST_APP_SETTINGS_RUNTIME_KEYS
        )
            invalid('PGRST_DB_PRE_REQUEST')
    }
    for (const key of Object.keys(env)) {
        if (key.endsWith('_LISTEN_DATABASE_URL'))
            expectLogin(key, 'memex_worker_listener')
    }
    if (name === 'core') expectLogin('MEMEX_DATABASE_URL', 'memex_core_pg')
    else if (name === 'auth' && env.MEMEX_DATABASE_URL)
        expectLogin('MEMEX_DATABASE_URL', 'memex_auth_service')
    else if (env.MEMEX_DATABASE_URL) invalid('MEMEX_DATABASE_URL')
}
