import { createServer } from 'node:http'
import { createHash, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { Pool } from 'pg'
import { createIdentity } from './identity.mjs'
import { checkIdentitySchema } from './migrations.mjs'
import { createOAuthTransport } from './oauth.mjs'
import { createSetupProviderVerification } from './setup-provider-verification.mjs'
import { oauthProviderConfiguration } from './oauth-providers.mjs'
import { AuthAccountStorage } from './auth-account-storage.mjs'
import { createSessionTransport } from './sessions.mjs'
import { createExtensionSessionLinkTransport } from './extension-session-link.mjs'
import { AdminAccountLogic, createAdminTransport } from './admin.mjs'
import { applyBackendNetworkDefaults } from '../../../launcher/network-defaults.mjs'

const TRANSIENT_STARTUP_ERROR_CODES = new Set([
    '57P01', // admin_shutdown
    '57P02', // crash_shutdown
    '57P03', // cannot_connect_now (starting up / recovery mode)
    '08000', // connection_exception
    '08001', // sqlclient_unable_to_establish_sqlconnection
    '08003', // connection_does_not_exist
    '08006', // connection_failure
    'ECONNREFUSED',
    'ECONNRESET',
    'ETIMEDOUT',
    'EPIPE',
    'EAI_AGAIN',
    'ENOTFOUND',
    'EHOSTUNREACH',
])

const TRANSIENT_STARTUP_MESSAGES = new Set([
    'Connection terminated unexpectedly',
    'timeout exceeded when trying to connect',
])

const HEALTH_CHECK_TIMEOUT_MS = 3000

function formatDatabaseError(error) {
    const name = error instanceof Error ? error.name : 'UnknownError'
    const code =
        error && typeof error === 'object' && typeof error.code === 'string'
            ? error.code
            : null
    return code ? `${name} (${code})` : name
}

function isTransientDatabaseStartupError(error) {
    if (!error || typeof error !== 'object') return false
    if (
        typeof error.code === 'string' &&
        TRANSIENT_STARTUP_ERROR_CODES.has(error.code)
    )
        return true
    if (
        typeof error.message === 'string' &&
        TRANSIENT_STARTUP_MESSAGES.has(error.message)
    )
        return true
    return 'cause' in error
        ? isTransientDatabaseStartupError(error.cause)
        : false
}

async function retryStartupDatabaseStep(label, operation, deadlineMs) {
    let waitMs = 1000
    for (;;) {
        try {
            return await operation()
        } catch (error) {
            const remainingMs = deadlineMs - Date.now()
            if (!isTransientDatabaseStartupError(error) || remainingMs <= 0)
                throw error
            const sleepMs = Math.min(waitMs, remainingMs)
            console.warn(
                `Memex Auth waiting for database during ${label} (${formatDatabaseError(error)}); retrying in ${sleepMs}ms`,
            )
            await delay(sleepMs)
            waitMs = Math.min(waitMs * 2, 5000)
        }
    }
}

export async function createAuthRuntime(env = process.env) {
    const required = (name) => {
        const value = env[name]?.trim()
        if (!value) throw new Error(`Missing ${name}`)
        return value
    }

    const gatewaySecret = env.MEMEX_AUTH_GATEWAY_SECRET?.trim()
    const gatewaySecretDigest =
        gatewaySecret && Buffer.byteLength(gatewaySecret) >= 32
            ? createHash('sha256').update(gatewaySecret).digest()
            : null

    function authClientAddress(incoming) {
        const address = incoming.headers['x-memex-auth-client-ip']
        const proof = incoming.headers['x-memex-auth-gateway-secret']
        if (
            gatewaySecretDigest &&
            typeof address === 'string' &&
            !address.includes('%') &&
            isIP(address) &&
            typeof proof === 'string' &&
            timingSafeEqual(
                gatewaySecretDigest,
                createHash('sha256').update(proof).digest(),
            )
        ) {
            return address
        }
        return incoming.socket.remoteAddress || '127.0.0.1'
    }

    const publicURL = new URL(required('MEMEX_PUBLIC_ORIGIN'))
    if (
        publicURL.origin !== required('MEMEX_PUBLIC_ORIGIN') ||
        (publicURL.protocol !== 'https:' &&
            !['localhost', '127.0.0.1', '[::1]'].includes(publicURL.hostname))
    ) {
        throw new Error(
            'MEMEX_PUBLIC_ORIGIN must be the public HTTPS origin or local loopback origin',
        )
    }
    const publicOrigin = publicURL.origin
    const signingKey = required('MEMEX_AUTH_SIGNING_KEY')
    const secret = required('BETTER_AUTH_SECRET')
    if (Buffer.byteLength(secret) < 32 || secret === signingKey)
        throw new Error('Configure separate strong session and signing keys')
    const trustedOrigins = (env.MEMEX_CORS_ALLOWED_ORIGINS || '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)
    const redirectURLs = (env.MEMEX_AUTH_REDIRECT_URLS || '').split(',')
    // The Chrome Web Store extension when unset, as in the self-hosted server config.
    const extensionOrigins = (
        env.MEMEX_EXTENSION_IDS?.trim() || 'jafcdndekgfbdajgmkiogbjackacckdp'
    )
        .split(',')
        .map((value) => value.trim())
        .filter((id) => /^[a-p]{32}$/.test(id))
        .map((id) => 'chrome-extension://' + id)

    const mode = env.MEMEX_AUTH_MODE || 'serve'
    if (!['prepare', 'serve'].includes(mode))
        throw new Error('Unknown MEMEX_AUTH_MODE')

    const rawIdleSleepMinutes = env.MEMEX_IDLE_SLEEP_MINUTES?.trim() ?? ''
    const idleSleepMinutes = /^\d+$/.test(rawIdleSleepMinutes)
        ? Number.parseInt(rawIdleSleepMinutes, 10)
        : 0
    const poolMax = Number(env.MEMEX_AUTH_PG_POOL_MAX?.trim() || 12)
    if (!Number.isSafeInteger(poolMax) || poolMax < 1)
        throw new Error('Invalid MEMEX_AUTH_PG_POOL_MAX')

    const options = {
        options: '-c search_path=memex_auth,pg_catalog',
        max: poolMax,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000,
        keepAlive: true,
        ...(idleSleepMinutes > 0 ? { min: 0, allowExitOnIdle: true } : {}),
        ...(env.MEMEX_DATABASE_SSL === 'true'
            ? { ssl: { rejectUnauthorized: true } }
            : {}),
    }
    const pgPort = env.PGPORT ? Number(env.PGPORT) : undefined
    const poolConfig = env.MEMEX_DATABASE_URL
        ? { ...options, connectionString: env.MEMEX_DATABASE_URL }
        : {
              ...options,
              ...(env.PGHOST ? { host: env.PGHOST } : {}),
              ...(Number.isFinite(pgPort) ? { port: pgPort } : {}),
              ...(env.PGDATABASE ? { database: env.PGDATABASE } : {}),
              ...(env.PGUSER ? { user: env.PGUSER } : {}),
              password:
                  env.PGPASSWORD?.trim() ||
                  required('MEMEX_AUTH_DATABASE_PASSWORD'),
          }
    const pool = new Pool(poolConfig)
    pool.on('error', (error) => {
        // Driver errors on idle connections can contain credentials; log only safe metadata.
        console.error(
            'Memex Auth database pool error',
            formatDatabaseError(error),
        )
    })

    try {
        const { genericProviders, socialProviders } =
            oauthProviderConfiguration({ publicOrigin, env })
        const auth = await createIdentity({
            pool,
            publicOrigin,
            secret,
            trustedOrigins: [...trustedOrigins, ...extensionOrigins],
            providers: genericProviders,
            socialProviders,
        })
        const startupDeadlineMs = Date.now() + 120000
        await retryStartupDatabaseStep(
            'identity schema check',
            () => checkIdentitySchema({ pool, auth }),
            startupDeadlineMs,
        )

        let readinessProbe
        function checkDatabaseReadiness() {
            if (readinessProbe) return readinessProbe

            const abort = new AbortController()
            let timer
            const queryPromise = (async () => {
                const client = await pool.connect()
                if (abort.signal.aborted) {
                    client.release()
                    abort.signal.throwIfAborted()
                }
                const discardClient = () => client.release(true)
                abort.signal.addEventListener('abort', discardClient, {
                    once: true,
                })
                let querySucceeded = false
                try {
                    await client.query('select 1')
                    querySucceeded = true
                } finally {
                    abort.signal.removeEventListener('abort', discardClient)
                    if (!abort.signal.aborted) client.release(!querySucceeded)
                }
            })().finally(() => {
                clearTimeout(timer)
                readinessProbe = undefined
            })
            const timeoutPromise = new Promise((_, reject) => {
                timer = setTimeout(() => {
                    const error = new Error(
                        'Database readiness check timed out',
                    )
                    error.name = 'TimeoutError'
                    error.code = 'ETIMEDOUT'
                    reject(error)
                    abort.abort(error)
                }, HEALTH_CHECK_TIMEOUT_MS)
                timer.unref?.()
            })
            // Share queued probes until checkout settles, even after the HTTP deadline.
            readinessProbe = Promise.race([queryPromise, timeoutPromise])
            return readinessProbe
        }

        const accountStorage = new AuthAccountStorage(pool)
        const sessionTransport = createSessionTransport({
            pool,
            accountStorage,
            auth,
            publicOrigin,
            signingKey,
        })
        const origins = new Set([
            publicOrigin,
            ...trustedOrigins,
            ...extensionOrigins,
        ])
        const adminAccounts = new AdminAccountLogic({ auth, accountStorage })
        const setupProviderVerification =
            env.MEMEX_RUNTIME_MODE === 'self-hosted'
                ? createSetupProviderVerification(publicOrigin)
                : null
        const routes = [
            createExtensionSessionLinkTransport({
                pool,
                auth,
                publicOrigin,
                sessionTransport,
                linkOrigins: origins,
            }),
            createAdminTransport({
                logic: adminAccounts,
                adminHashes: JSON.parse(required('MEMEX_AUTH_ADMIN_HASHES')),
                callers: JSON.parse(required('MEMEX_AUTH_CALLER_HASHES')),
                setupProviderVerification,
            }),
            ...(setupProviderVerification
                ? [{ handle: setupProviderVerification.handleCallback }]
                : []),
            createOAuthTransport({
                pool,
                auth,
                publicOrigin,
                sessionTransport,
                trustedOrigins,
                redirectURLs,
            }),
            sessionTransport,
        ]

        async function handleRequest(incoming, outgoing) {
            const finish = async (result) => {
                outgoing.statusCode = result.status
                outgoing.setHeader('Cache-Control', 'no-store')
                outgoing.setHeader('Referrer-Policy', 'no-referrer')
                outgoing.setHeader('X-Content-Type-Options', 'nosniff')
                result.headers.forEach((value, key) => {
                    if (key !== 'set-cookie' && key !== 'content-length')
                        outgoing.setHeader(key, value)
                })
                const cookies = result.headers.getSetCookie()
                if (cookies.length) outgoing.setHeader('Set-Cookie', cookies)
                outgoing.end(Buffer.from(await result.arrayBuffer()))
            }
            try {
                const url = new URL(publicOrigin)
                const incomingURL = new URL(incoming.url, publicOrigin)
                // The instance gateway strips /api/v1/auth before forwarding to the auth cluster.
                url.pathname = incomingURL.pathname.startsWith('/api/v1/auth/')
                    ? incomingURL.pathname
                    : '/api/v1/auth' + incomingURL.pathname
                url.search = incomingURL.search
                if (url.pathname === '/api/v1/auth/healthz') {
                    return await finish(
                        Response.json({
                            status: 'ok',
                            authority: 'better-auth',
                            mode,
                        }),
                    )
                }
                if (url.pathname === '/api/v1/auth/health') {
                    try {
                        await checkDatabaseReadiness()
                        return await finish(
                            Response.json({
                                status: 'ok',
                                authority: 'better-auth',
                                mode,
                            }),
                        )
                    } catch (error) {
                        console.warn(
                            'Memex Auth readiness check failed',
                            formatDatabaseError(error),
                        )
                        return await finish(
                            Response.json(
                                {
                                    status: 'degraded',
                                    authority: 'better-auth',
                                    mode,
                                },
                                { status: 503 },
                            ),
                        )
                    }
                }
                if (mode !== 'serve')
                    return await finish(
                        Response.json(
                            {
                                message:
                                    'Authentication is staged for database cutover',
                            },
                            { status: 503 },
                        ),
                    )
                const origin = incoming.headers.origin
                if (origin && origins.has(origin)) {
                    outgoing.setHeader('Access-Control-Allow-Origin', origin)
                    outgoing.setHeader('Vary', 'Origin')
                    outgoing.setHeader(
                        'Access-Control-Allow-Credentials',
                        'true',
                    )
                } else if (
                    origin &&
                    !(
                        url.pathname === '/api/v1/auth/callback' &&
                        origin === 'https://appleid.apple.com'
                    )
                ) {
                    return await finish(
                        Response.json(
                            { message: 'Unregistered application origin' },
                            { status: 403 },
                        ),
                    )
                }
                if (incoming.method === 'OPTIONS') {
                    outgoing.setHeader(
                        'Access-Control-Allow-Methods',
                        'GET, POST, PUT, DELETE, OPTIONS',
                    )
                    outgoing.setHeader(
                        'Access-Control-Allow-Headers',
                        'authorization, x-memex-key, content-type, x-client-info, x-memex-api-version',
                    )
                    return await finish(new Response(null, { status: 204 }))
                }
                const chunks = []
                let bytes = 0
                for await (const chunk of incoming) {
                    bytes += chunk.length
                    if (bytes > 65536)
                        return await finish(
                            Response.json(
                                { message: 'Request body too large' },
                                { status: 413 },
                            ),
                        )
                    chunks.push(chunk)
                }
                if (
                    bytes &&
                    (incoming.method === 'GET' || incoming.method === 'HEAD')
                ) {
                    return await finish(
                        Response.json(
                            {
                                message: 'GET and HEAD requests cannot have a body',
                            },
                            { status: 400 },
                        ),
                    )
                }
                const headers = new Headers()
                for (const name of [
                    'authorization',
                    'content-type',
                    'cookie',
                    'origin',
                    'user-agent',
                    'x-memex-api-version',
                ]) {
                    if (typeof incoming.headers[name] === 'string')
                        headers.set(name, incoming.headers[name])
                }
                // Better Auth sees a single address established by our gateway or
                // the socket. The inbound forwarding chain and proof stay private.
                headers.set('x-forwarded-for', authClientAddress(incoming))
                const request = new Request(url, {
                    method: incoming.method,
                    headers,
                    ...(bytes && { body: Buffer.concat(chunks) }),
                })
                for (const route of routes) {
                    const response = await route.handle(request)
                    if (response) return await finish(response)
                }
                return await finish(
                    Response.json(
                        { message: 'Unknown authentication endpoint' },
                        { status: 404 },
                    ),
                )
            } catch (error) {
                // Login requests and driver errors can contain credentials. Log only the error class.
                console.error(
                    'Memex Auth request failed',
                    error instanceof Error ? error.name : 'UnknownError',
                )
                await finish(
                    Response.json(
                        { message: 'Authentication service error' },
                        { status: 500 },
                    ),
                )
            }
        }

        const createHttpServer = () =>
            createServer(
                { maxHeaderSize: 16384, requestTimeout: 15000 },
                handleRequest,
            )

        return {
            mode,
            pool,
            auth,
            adminAccounts,
            handleRequest,
            createHttpServer,
            close: () => pool.end(),
        }
    } catch (error) {
        await pool.end().catch(() => {})
        throw error
    }
}

const isEntrypoint =
    process.argv[1] &&
    path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isEntrypoint) {
    applyBackendNetworkDefaults()
    const command = process.argv[2]
    if (command && command !== 'reset-password')
        throw new Error('Unknown Memex Auth command')

    const runtime = await createAuthRuntime(process.env)

    if (command === 'reset-password') {
        if (runtime.mode !== 'serve')
            throw new Error('Account changes require an active auth instance')
        const userId = process.argv[3]
        if (!userId || process.stdin.isTTY) {
            throw new Error(
                'Usage: memex-auth reset-password <user UUID> with the new password on standard input',
            )
        }
        let input = ''
        process.stdin.setEncoding('utf8')
        for await (const chunk of process.stdin) {
            input += chunk
            if (Buffer.byteLength(input) > 4096)
                throw new Error('Password input is too long')
        }
        const password = input.replace(/\r?\n$/, '')
        await runtime.adminAccounts.resetLocalPassword({
            userId,
            password,
        })
        await runtime.close()
        process.stdout.write(
            'Password changed and existing sessions revoked.\n',
        )
    } else {
        process.on('unhandledRejection', (reason) => {
            // Driver and auth errors can contain credentials or tokens; log only safe metadata.
            console.error(
                'Memex Auth unhandled promise rejection',
                formatDatabaseError(reason),
            )
        })
        process.on('uncaughtExceptionMonitor', (error, origin) => {
            console.error(
                `Memex Auth uncaught exception monitor origin=${origin}`,
                formatDatabaseError(error),
            )
        })

        const server = runtime.createHttpServer()
        server.listen(
            Number(process.env.PORT || 9999),
            process.env.HOST || '::',
            () =>
                process.stdout.write(
                    `Memex Better Auth ready (${runtime.mode})\n`,
                ),
        )
        const shutdown = () => server.close(() => void runtime.close())
        process.once('SIGTERM', shutdown)
        process.once('SIGINT', shutdown)
    }
}
