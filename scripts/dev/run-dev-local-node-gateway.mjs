import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { localDevelopmentEnvironment } from '../../server/launcher/config.mjs'
import {
    resolveMemexWebAppOrigin,
    resolveMemexWebPort,
} from './local-web-origin.mjs'

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url))
const repositoryRoot = path.resolve(scriptDirectory, '../..')
const nodeGatewayPort = parsePort(
    process.env.MEMEX_NODE_GATEWAY_PORT ?? '3210',
    'MEMEX_NODE_GATEWAY_PORT',
)
const publicGatewayPort = parsePort(
    process.env.MEMEX_PUBLIC_GATEWAY_PORT ?? '8787',
    'MEMEX_PUBLIC_GATEWAY_PORT',
)
const webPort = resolveMemexWebPort()
const webAppOrigin = resolveMemexWebAppOrigin()
const defaultCorsAllowedOrigins = [
    webAppOrigin,
    `http://localhost:${webPort}`,
    `http://127.0.0.1:${webPort}`,
].join(',')
const packageVersion = JSON.parse(
    readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8'),
).version
const localEnvironment = await localDevelopmentEnvironment()
let isShuttingDown = false

const child = spawn(
    process.execPath,
    ['--import', 'tsx', 'server/src/runtime/self-hosted/index.ts'],
    {
        cwd: repositoryRoot,
        stdio: 'inherit',
        env: {
            ...process.env,
            ...localEnvironment,
            TSX_TSCONFIG_PATH: 'server/tsconfig.json',
            HOST: process.env.MEMEX_NODE_GATEWAY_HOST ?? '127.0.0.1',
            PORT: String(nodeGatewayPort),
            MEMEX_INSTANCE_ID:
                process.env.MEMEX_INSTANCE_ID ??
                '00000000-0000-4000-8000-000000000001',
            MEMEX_INSTANCE_NAME:
                process.env.MEMEX_INSTANCE_NAME ?? 'Local Memex',
            MEMEX_PUBLIC_ORIGIN:
                process.env.MEMEX_PUBLIC_ORIGIN ??
                `http://localhost:${publicGatewayPort}`,
            MEMEX_SERVER_VERSION:
                process.env.MEMEX_SERVER_VERSION ?? packageVersion,
            MEMEX_MIN_EXTENSION_VERSION:
                process.env.MEMEX_MIN_EXTENSION_VERSION ?? packageVersion,
            MEMEX_RECOMMENDED_EXTENSION_VERSION:
                process.env.MEMEX_RECOMMENDED_EXTENSION_VERSION ??
                packageVersion,
            MEMEX_PUBLISHABLE_KEY:
                process.env.MEMEX_PUBLISHABLE_KEY ??
                localEnvironment.MEMEX_PUBLISHABLE_KEY,
            MEMEX_SERVICE_ROLE_KEY:
                process.env.MEMEX_SERVICE_ROLE_KEY ??
                localEnvironment.MEMEX_SERVICE_ROLE_KEY,
            MEMEX_API_URL:
                process.env.MEMEX_API_URL ?? localEnvironment.MEMEX_API_URL,
            AUTH_ORIGIN:
                process.env.AUTH_ORIGIN ?? localEnvironment.AUTH_ORIGIN,
            REST_ORIGIN:
                process.env.REST_ORIGIN ?? localEnvironment.REST_ORIGIN,
            STORAGE_ORIGIN:
                process.env.STORAGE_ORIGIN ?? localEnvironment.STORAGE_ORIGIN,
            REALTIME_ORIGIN:
                process.env.REALTIME_ORIGIN ?? localEnvironment.REALTIME_ORIGIN,
            ALWAYS_ON_FUNCTIONS_ORIGIN:
                process.env.ALWAYS_ON_FUNCTIONS_ORIGIN ??
                localEnvironment.ALWAYS_ON_FUNCTIONS_ORIGIN,
            SERVERLESS_FUNCTIONS_ORIGIN:
                process.env.SERVERLESS_FUNCTIONS_ORIGIN ??
                localEnvironment.SERVERLESS_FUNCTIONS_ORIGIN,
            MEMEX_INTERNAL_REST_URL:
                process.env.MEMEX_INTERNAL_REST_URL ??
                localEnvironment.MEMEX_INTERNAL_REST_URL,
            MEMEX_INTERNAL_STORAGE_URL:
                process.env.MEMEX_INTERNAL_STORAGE_URL ??
                localEnvironment.MEMEX_INTERNAL_STORAGE_URL,
            MEMEX_STORAGE_GATEWAY_SECRET:
                process.env.MEMEX_STORAGE_GATEWAY_SECRET ??
                localEnvironment.MEMEX_STORAGE_GATEWAY_SECRET,
            MEMEX_AUTH_GATEWAY_SECRET:
                process.env.MEMEX_AUTH_GATEWAY_SECRET ??
                localEnvironment.MEMEX_AUTH_GATEWAY_SECRET,
            PROVIDER_RUNTIME_URL:
                process.env.PROVIDER_RUNTIME_URL ?? 'http://127.0.0.1:18084',
            MEMEX_TRANSCRIPTION_RUNTIME_URL:
                process.env.MEMEX_TRANSCRIPTION_RUNTIME_URL ??
                localEnvironment.MEMEX_TRANSCRIPTION_RUNTIME_URL,
            MEMEX_CORS_ALLOWED_ORIGINS:
                process.env.MEMEX_CORS_ALLOWED_ORIGINS ??
                defaultCorsAllowedOrigins,
            MEMEX_SOCIAL_PROVIDER_MODE:
                process.env.MEMEX_SOCIAL_PROVIDER_MODE ?? 'disabled',
            MEMEX_STATE_ROOT:
                process.env.MEMEX_STATE_ROOT ??
                path.join(os.tmpdir(), 'memex-local-public-gateway'),
        },
    },
)

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
        isShuttingDown = true
        child.kill(signal)
    })
}

child.on('exit', (code, signal) => {
    process.exit(isShuttingDown ? 0 : signal ? 1 : (code ?? 1))
})

function parsePort(value, name) {
    const port = Number(value)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(`${name} must be a valid TCP port, received ${value}`)
    }
    return port
}
