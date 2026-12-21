import path from 'node:path'
import { fileURLToPath } from 'node:url'

import dotenv from 'dotenv'
import { resolveFunctionsEndpoint } from '@app/common/features/cloud-functions/services/function-endpoint'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '../../..')
const DEFAULT_LOCAL_PORT = 18084
const DEFAULT_LOCAL_API_URL = 'http://127.0.0.1:54321'
const DEFAULT_LOCAL_PROVIDER_RUNTIME_INTERNAL_TOKEN =
    'memex-local-provider-runtime-token-v1'
const DEFAULT_LOCAL_PROVIDER_RUNTIME_ENCRYPTION_KEY =
    'memex-local-provider-runtime-encryption-key-v1'

dotenv.config({
    path: path.join(repoRoot, 'server/services/local/.env'),
    override: false,
})
dotenv.config({
    path: path.join(repoRoot, 'server/.env.local'),
    override: false,
})

function setDefaultEnv(key, value) {
    if (!process.env[key]?.trim()) {
        process.env[key] = value
    }
}

function isLikelyLocalApiUrl(url) {
    return (
        typeof url === 'string' &&
        (url.includes('127.0.0.1') || url.includes('localhost'))
    )
}

setDefaultEnv('PORT', String(DEFAULT_LOCAL_PORT))
setDefaultEnv(
    'PROVIDER_RUNTIME_AUTH_ROOT',
    path.join(repoRoot, '.cache/provider-runtime/auth'),
)
setDefaultEnv('MEMEX_API_URL', DEFAULT_LOCAL_API_URL)
if (isLikelyLocalApiUrl(process.env.MEMEX_API_URL)) {
    setDefaultEnv(
        'PROVIDER_RUNTIME_MEMEX_MCP_URL',
        `${resolveFunctionsEndpoint(process.env.MEMEX_API_URL, process.env.MEMEX_FUNCTIONS_URL)}/mcp-server`,
    )
}
setDefaultEnv(
    'PROVIDER_RUNTIME_INTERNAL_TOKEN',
    DEFAULT_LOCAL_PROVIDER_RUNTIME_INTERNAL_TOKEN,
)
setDefaultEnv(
    'PROVIDER_RUNTIME_ENCRYPTION_KEY',
    DEFAULT_LOCAL_PROVIDER_RUNTIME_ENCRYPTION_KEY,
)

await import('../../services/railway/provider-runtime/src/server.ts')
