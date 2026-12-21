import {
    HOSTED_MEMEX_PUBLIC_ORIGIN,
    resolveMemexPublicEndpoints,
} from '@app/common/features/self-hosting/endpoints'
import { parseIdleSleepMinutes } from '@app/common/utils/runtime-idle-sleep'
import { createHmac } from 'node:crypto'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const packageRequire = createRequire(import.meta.url)

type SubscriptionLoginEnv = NonNullable<ProviderRuntimeEnv['chatgptLogin']>

export interface ProviderRuntimeEnv {
    port: number
    idleSleepMinutes: number | null
    /** Browser origins allowed to call the runtime; empty allows any origin. */
    allowedOrigins: string[]
    internalServiceToken: string
    apiUrl: string
    publicOrigin?: string
    authOrigin: string
    storageKey: string
    authCallbackUrl: string
    additionalAuthCallbackUrls: string[]
    publishableKey: string
    serviceRoleKey: string
    authKey: string
    encryptionKey: string
    stateRoot: string
    authRoot: string
    workspaceRoot: string
    codexCommand: string
    claudeCommand: string
    grokCommand: string
    museCommand: string
    kimiCommand: string
    qwenCommand: string
    memexMcpUrl: string
    maxConcurrentSummariesPerUser: number
    maxConcurrentExecutionsPerUser: number
    maxConcurrentExecutions: number
    chatgptLogin: {
        origin: string
        uiUrl: string
        allowedUiUrls: string[]
        clientId: string
        clientSecret: string
    } | null
    claudeLogin: {
        origin: string
        uiUrl: string
        allowedUiUrls: string[]
        clientId: string
        clientSecret: string
    } | null
    grokLogin: {
        origin: string
        uiUrl: string
        allowedUiUrls: string[]
        clientId: string
        clientSecret: string
    } | null
}

function readEnv(name: string): string {
    return process.env[name]?.trim() ?? ''
}

function requireEnv(name: string): string {
    const value = readEnv(name)
    if (!value)
        throw new Error(`Missing required environment variable: ${name}`)
    return value
}

function readEnvList(name: string): string[] {
    return readEnv(name)
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)
}

function readPositiveIntegerEnv(name: string, defaultValue: number): number {
    const value = readEnv(name)
    const parsed = value ? Number(value) : defaultValue
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
        throw new Error(`${name} must be a positive integer`)
    }
    return parsed
}

function readAdditionalAuthCallbackUrls(): string[] {
    const values = readEnvList('PROVIDER_RUNTIME_ADDITIONAL_AUTH_CALLBACK_URLS')
    for (const value of values) {
        const url = new URL(value)
        if (
            url.protocol !== 'https:' ||
            value !== url.origin + '/api/v1/auth/callback'
        ) {
            throw new Error(
                'Invalid PROVIDER_RUNTIME_ADDITIONAL_AUTH_CALLBACK_URLS entry',
            )
        }
    }
    return values
}

function deriveSubscriptionLoginSecret(
    encryptionKey: string,
    provider: 'chatgpt' | 'claude' | 'grok',
): string {
    return createHmac('sha256', encryptionKey)
        .update(`memex-subscription-oauth:${provider}:v1`)
        .digest('base64url')
}

function readSubscriptionLoginEnv(params: {
    provider: 'chatgpt' | 'claude' | 'grok'
    publicOrigin: string
    encryptionKey: string
}): SubscriptionLoginEnv | null {
    const prefix = `PROVIDER_RUNTIME_${params.provider.toUpperCase()}_LOGIN`
    const origin = params.publicOrigin || readEnv(`${prefix}_ORIGIN`)
    if (!origin) return null

    const uiUrl = params.publicOrigin
        ? `${origin}/auth`
        : readEnv(`${prefix}_UI_URL`) || `${origin}/auth`
    const allowedUiUrls = params.publicOrigin
        ? [uiUrl]
        : readEnvList(`${prefix}_ALLOWED_UI_URLS`)
    return {
        origin,
        uiUrl,
        allowedUiUrls: allowedUiUrls.length > 0 ? allowedUiUrls : [uiUrl],
        clientId:
            readEnv(`${prefix}_CLIENT_ID`) ||
            `memex-${params.provider}-self-hosted`,
        clientSecret:
            readEnv(`${prefix}_CLIENT_SECRET`) ||
            deriveSubscriptionLoginSecret(
                params.encryptionKey,
                params.provider,
            ),
    }
}

export function loadEnv(): ProviderRuntimeEnv {
    const apiUrl = requireEnv('MEMEX_API_URL').replace(/\/+$/g, '')
    const publicOrigin = readEnv('MEMEX_PUBLIC_ORIGIN').replace(/\/+$/g, '')
    const endpoints = resolveMemexPublicEndpoints(
        publicOrigin || HOSTED_MEMEX_PUBLIC_ORIGIN,
    )
    const encryptionKey = requireEnv('PROVIDER_RUNTIME_ENCRYPTION_KEY')
    return {
        grokLogin: readSubscriptionLoginEnv({
            provider: 'grok',
            publicOrigin,
            encryptionKey,
        }),
        claudeLogin: readSubscriptionLoginEnv({
            provider: 'claude',
            publicOrigin,
            encryptionKey,
        }),
        chatgptLogin: readSubscriptionLoginEnv({
            provider: 'chatgpt',
            publicOrigin,
            encryptionKey,
        }),
        port: Number(readEnv('PORT') || 8084),
        idleSleepMinutes: parseIdleSleepMinutes(
            readEnv('MEMEX_IDLE_SLEEP_MINUTES'),
        ),
        // The public origin, plus the origins the other API routes accept, such
        // as a web app on another origin than the public gateway.
        allowedOrigins: Array.from(
            new Set(
                [
                    publicOrigin,
                    readEnv('PROVIDER_RUNTIME_ALLOWED_ORIGIN'),
                    ...readEnv('MEMEX_CORS_ALLOWED_ORIGINS').split(','),
                ]
                    .map((origin) => origin.trim().replace(/\/+$/g, ''))
                    .filter(Boolean),
            ),
        ),
        internalServiceToken: requireEnv('PROVIDER_RUNTIME_INTERNAL_TOKEN'),
        maxConcurrentSummariesPerUser: readPositiveIntegerEnv(
            'PROVIDER_RUNTIME_MAX_CONCURRENT_SUMMARIES_PER_USER',
            50,
        ),
        maxConcurrentExecutionsPerUser: readPositiveIntegerEnv(
            'PROVIDER_RUNTIME_MAX_CONCURRENT_EXECUTIONS_PER_USER',
            150,
        ),
        maxConcurrentExecutions: readPositiveIntegerEnv(
            'PROVIDER_RUNTIME_MAX_CONCURRENT_EXECUTIONS',
            200,
        ),
        apiUrl,
        publicOrigin: publicOrigin || undefined,
        authOrigin: readEnv('AUTH_ORIGIN') || publicOrigin || apiUrl,
        authCallbackUrl: publicOrigin
            ? endpoints.authCallbackUrl
            : readEnv('PROVIDER_RUNTIME_AUTH_CALLBACK_URL') ||
              `${apiUrl}/api/v1/auth/callback`,
        additionalAuthCallbackUrls: readAdditionalAuthCallbackUrls(),
        publishableKey: requireEnv('MEMEX_ANON_KEY'),
        serviceRoleKey: requireEnv('MEMEX_SERVICE_ROLE_KEY'),
        authKey: requireEnv('MEMEX_AUTH_KEY'),
        storageKey: requireEnv('MEMEX_STORAGE_KEY'),
        encryptionKey,
        authRoot: requireEnv('PROVIDER_RUNTIME_AUTH_ROOT'),
        stateRoot:
            readEnv('PROVIDER_RUNTIME_STATE_ROOT') ||
            '/tmp/memex-provider-runtime/state',
        workspaceRoot:
            readEnv('PROVIDER_RUNTIME_WORKSPACE_ROOT') ||
            '/tmp/memex-provider-runtime/workspaces',
        codexCommand:
            readEnv('PROVIDER_RUNTIME_CODEX_COMMAND') ||
            join(
                dirname(packageRequire.resolve('@openai/codex/package.json')),
                'bin/codex.js',
            ),
        claudeCommand: readEnv('PROVIDER_RUNTIME_CLAUDE_COMMAND') || 'claude',
        grokCommand: readEnv('PROVIDER_RUNTIME_GROK_COMMAND') || 'grok',
        museCommand: readEnv('PROVIDER_RUNTIME_MUSE_COMMAND') || 'muse',
        kimiCommand: readEnv('PROVIDER_RUNTIME_KIMI_COMMAND') || 'kimi',
        qwenCommand: readEnv('PROVIDER_RUNTIME_QWEN_COMMAND') || 'qwen',
        memexMcpUrl:
            readEnv('PROVIDER_RUNTIME_MEMEX_MCP_URL') || endpoints.mcpUrl,
    }
}

const INHERITED_ENVIRONMENT_KEYS = [
    'PATH',
    'LANG',
    'LC_ALL',
    'LC_CTYPE',
    'TERM',
    'SHELL',
    'TZ',
    'TMPDIR',
    'TMP',
    'TEMP',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
    'NODE_EXTRA_CA_CERTS',
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'ALL_PROXY',
    'NO_PROXY',
    'http_proxy',
    'https_proxy',
    'all_proxy',
    'no_proxy',
] as const

export function readProviderProcessEnvironment(
    env: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
    const environment: NodeJS.ProcessEnv = {}
    for (const key of INHERITED_ENVIRONMENT_KEYS) {
        const value = env[key]
        if (value !== undefined) environment[key] = value
    }
    return environment
}
