/* global fetch, AbortSignal, console, setInterval, clearInterval */
import { spawn } from 'child_process'
import process from 'node:process'
import { localDevelopmentEnvironment } from '../../server/launcher/config.mjs'

const MEMEX_GATEWAY_HOST = '127.0.0.1'
const MEMEX_GATEWAY_PORT = parsePort(
    process.env.MEMEX_PUBLIC_GATEWAY_PORT ?? '8787',
)
const localEnvironment = await localDevelopmentEnvironment().catch(() => ({}))

async function getExistingGatewayState() {
    try {
        const response = await fetch(
            `http://${MEMEX_GATEWAY_HOST}:${MEMEX_GATEWAY_PORT}/api/__health`,
            { signal: AbortSignal.timeout(1000) },
        )
        const body = await response.json().catch(() => null)

        if (
            response.status === 200 &&
            body?.ok === true &&
            body?.mode === 'public-gateway'
        ) {
            return 'memex-gateway'
        }

        return 'other-server'
    } catch (error) {
        if (
            error instanceof Error &&
            'cause' in error &&
            error.cause instanceof Error &&
            'code' in error.cause &&
            error.cause.code === 'ECONNREFUSED'
        ) {
            return 'not-running'
        }

        return 'other-server'
    }
}

const existingGatewayState = await getExistingGatewayState()

if (existingGatewayState === 'other-server') {
    console.error(
        `[memex-gateway] ${MEMEX_GATEWAY_HOST}:${MEMEX_GATEWAY_PORT} is already in use by another server. Stop that process or free the port before starting the gateway.`,
    )
    process.exit(1)
}

if (existingGatewayState === 'memex-gateway') {
    process.stdout.write(
        `[memex-gateway] Reusing existing server on ${MEMEX_GATEWAY_HOST}:${MEMEX_GATEWAY_PORT}\n`,
    )
    await new Promise((resolve) => {
        const keepAlive = setInterval(() => {}, 60_000)
        const shutdown = () => {
            clearInterval(keepAlive)
            resolve()
        }

        process.once('SIGINT', shutdown)
        process.once('SIGTERM', shutdown)
        process.once('SIGHUP', shutdown)
    })
    process.exit(0)
}

const originDefaults = {
    AUTH_ORIGIN: 'http://127.0.0.1:9999',
    REST_ORIGIN: 'http://127.0.0.1:54321',
    STORAGE_ORIGIN: 'http://127.0.0.1:8083',
    REALTIME_ORIGIN: 'http://127.0.0.1:54321',
    ALWAYS_ON_FUNCTIONS_ORIGIN: 'http://127.0.0.1:18081',
    SERVERLESS_FUNCTIONS_ORIGIN: 'http://127.0.0.1:8085',
}
const readEnv = (name) => process.env[name]?.trim() || ''
const optionalVars = [
    'MEMEX_PUBLISHABLE_KEY',
    'MEMEX_STORAGE_GATEWAY_SECRET',
    'MEMEX_AUTH_GATEWAY_SECRET',
].flatMap((name) => {
    const value = readEnv(name) || localEnvironment[name]
    return value ? ['--var', `${name}:${value}`] : []
})

let isShuttingDown = false

const child = spawn(
    'pnpm',
    [
        'exec',
        'wrangler',
        'dev',
        '--config',
        'server/services/cloudflare/edge-router/wrangler.local.toml',
        '--ip',
        '0.0.0.0',
        '--port',
        String(MEMEX_GATEWAY_PORT),
        ...Object.entries(originDefaults).flatMap(([name, fallback]) => [
            '--var',
            `${name}:${readEnv(name) || localEnvironment[name] || fallback}`,
        ]),
        '--var',
        `PROVIDER_RUNTIME_ORIGIN:${readEnv('PROVIDER_RUNTIME_ORIGIN') || localEnvironment.PROVIDER_RUNTIME_URL || 'http://127.0.0.1:18084'}`,
        '--var',
        `TRANSCRIPTION_ORIGIN:${readEnv('TRANSCRIPTION_ORIGIN') || localEnvironment.MEMEX_TRANSCRIPTION_RUNTIME_URL || 'http://127.0.0.1:8082'}`,
        '--var',
        `MEMEX_PUBLIC_ORIGIN:${readEnv('MEMEX_PUBLIC_ORIGIN') || readEnv('PUBLIC_ORIGIN') || localEnvironment.MEMEX_PUBLIC_ORIGIN || `http://localhost:${MEMEX_GATEWAY_PORT}`}`,
        '--var',
        `APP_ORIGIN:${readEnv('APP_ORIGIN') || 'http://localhost:3002'}`,
        '--var',
        `ALLOWED_PARENT_ORIGINS:${readEnv('ALLOWED_PARENT_ORIGINS') || 'http://localhost:3002,http://127.0.0.1:3002'}`,
        ...optionalVars,
    ],
    {
        stdio: 'inherit',
        shell: process.platform === 'win32',
        env: process.env,
    },
)

child.on('exit', (code, signal) => {
    if (isShuttingDown) {
        process.exit(0)
    }

    if (signal) {
        console.error(`[memex-gateway] exited with signal ${signal}`)
        process.exit(1)
        return
    }

    process.exit(code ?? 0)
})

function shutdown(signal) {
    isShuttingDown = true
    child.kill(signal)
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGHUP', () => shutdown('SIGHUP'))

function parsePort(value) {
    const port = Number(value)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(
            `MEMEX_PUBLIC_GATEWAY_PORT must be a valid TCP port, received ${value}`,
        )
    }
    return port
}
