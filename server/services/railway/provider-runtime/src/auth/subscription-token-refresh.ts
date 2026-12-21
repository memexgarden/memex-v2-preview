import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
    ProcessExecutor,
    RuntimeProcessHandle,
} from '../execution/process-executor'
import {
    InvalidSubscriptionCredentialError,
    captureCodexCredential,
    readClaudeOAuthCredential,
    replaceClaudeOAuthCredential,
    restoreNativeHomeBundle,
} from '../state/native-home-bundle'
import { subscriptionAuthenticationFailure } from './subscription-auth-failure'

// Production OAuth token endpoint and first-party client ID of the pinned
// official Claude Code CLI (verified against @anthropic-ai/claude-code).
const CLAUDE_OAUTH_TOKEN_URL = 'https://platform.claude.com/v1/oauth/token'
const CLAUDE_OAUTH_CLIENT_ID = '9d1c250a-e61b-44d9-88ed-5944d1962f5e'
const CLAUDE_DEFAULT_OAUTH_SCOPES = [
    'user:profile',
    'user:inference',
    'user:sessions:claude_code',
    'user:mcp_servers',
    'user:file_upload',
] as const

const CLAUDE_REFRESH_TIMEOUT_MS = 30_000
const CODEX_REFRESH_TIMEOUT_MS = 30_000

export interface SubscriptionTokenRefreshInput {
    provider: 'claude' | 'codex' | 'muse'
    credential: string
    signal?: AbortSignal
}

export interface SubscriptionTokenRefresher {
    refresh(params: SubscriptionTokenRefreshInput): Promise<string>
}

interface ClaudeTokenErrorPayload {
    error?: unknown
    error_description?: unknown
    message?: unknown
}

interface ClaudeTokenSuccessPayload {
    access_token?: unknown
    refresh_token?: unknown
    expires_in?: unknown
    refresh_token_expires_in?: unknown
    scope?: unknown
}

function parseOAuthErrorDetail(rawText: string): {
    code?: string
    description?: string
} {
    if (!rawText.trim()) return {}
    try {
        const parsed = JSON.parse(rawText) as ClaudeTokenErrorPayload
        const nestedError =
            parsed.error &&
            typeof parsed.error === 'object' &&
            !Array.isArray(parsed.error)
                ? (parsed.error as Record<string, unknown>)
                : undefined
        const code =
            typeof parsed.error === 'string' && parsed.error.trim()
                ? parsed.error.trim()
                : typeof nestedError?.type === 'string' &&
                    nestedError.type.trim()
                  ? nestedError.type.trim()
                  : undefined
        const description =
            typeof parsed.error_description === 'string' &&
            parsed.error_description.trim()
                ? parsed.error_description.trim()
                : typeof nestedError?.message === 'string' &&
                    nestedError.message.trim()
                  ? nestedError.message.trim()
                  : typeof parsed.message === 'string' && parsed.message.trim()
                    ? parsed.message.trim()
                    : undefined
        return { code, description }
    } catch {
        return { description: rawText.trim().slice(0, 300) }
    }
}

/**
 * Dedicated OAuth refresh step executed before spawning a provider CLI.
 *
 * - Claude uses Anthropic's RFC 6749 refresh_token endpoint directly (matching
 *   the pinned Claude CLI) because `claude auth status` only inspects local
 *   state and CLI-driven refresh otherwise requires running an LLM turn.
 * - Codex uses the pinned `codex app-server` JSON-RPC `account/read` with
 *   `{ refreshToken: true }` in a disposable home, which performs token
 *   refresh natively without running an LLM turn.
 */
export class SubscriptionTokenRefreshService implements SubscriptionTokenRefresher {
    constructor(
        private readonly deps: {
            processes?: ProcessExecutor
            codexCommand?: string
            fetch?: typeof globalThis.fetch
            claudeTokenUrl?: string
        } = {},
    ) {}

    async refresh(params: SubscriptionTokenRefreshInput): Promise<string> {
        if (params.provider === 'claude') {
            return this.refreshClaude(params.credential, params.signal)
        }
        if (params.provider === 'codex') {
            return this.refreshCodex(params.credential, params.signal)
        }
        throw new Error(
            `${params.provider} does not support pre-run OAuth token refresh`,
        )
    }

    private async refreshClaude(
        serialized: string,
        signal?: AbortSignal,
    ): Promise<string> {
        const current = readClaudeOAuthCredential(serialized)
        const scopes =
            current.scopes && current.scopes.length > 0
                ? current.scopes
                : [...CLAUDE_DEFAULT_OAUTH_SCOPES]
        const requestSignal = AbortSignal.any([
            AbortSignal.timeout(CLAUDE_REFRESH_TIMEOUT_MS),
            ...(signal ? [signal] : []),
        ])
        const fetchFn = this.deps.fetch ?? globalThis.fetch
        const response = await fetchFn(
            this.deps.claudeTokenUrl ?? CLAUDE_OAUTH_TOKEN_URL,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                },
                body: JSON.stringify({
                    grant_type: 'refresh_token',
                    refresh_token: current.refreshToken,
                    client_id: current.clientId ?? CLAUDE_OAUTH_CLIENT_ID,
                    scope: scopes.join(' '),
                }),
                signal: requestSignal,
                redirect: 'error',
            },
        )

        if (!response.ok) {
            const rawText = await response.text().catch(() => '')
            const { code, description } = parseOAuthErrorDetail(rawText)
            const suffix = [code, description].filter(Boolean).join(' - ')
            throw new Error(
                `Claude OAuth token refresh failed (HTTP ${response.status}${suffix ? `: ${suffix}` : ''})`,
            )
        }

        const payload = (await response.json()) as ClaudeTokenSuccessPayload
        const accessToken =
            typeof payload.access_token === 'string'
                ? payload.access_token.trim()
                : ''
        const expiresIn =
            typeof payload.expires_in === 'number' &&
            Number.isFinite(payload.expires_in) &&
            payload.expires_in > 0
                ? payload.expires_in
                : NaN
        if (!accessToken || !Number.isFinite(expiresIn)) {
            throw new InvalidSubscriptionCredentialError(
                'Claude OAuth token refresh returned an invalid credential payload',
            )
        }
        const refreshToken =
            typeof payload.refresh_token === 'string' &&
            payload.refresh_token.trim()
                ? payload.refresh_token.trim()
                : current.refreshToken
        const now = Date.now()
        const expiresAt = now + Math.floor(expiresIn * 1_000)
        const refreshTokenExpiresAt =
            typeof payload.refresh_token_expires_in === 'number' &&
            Number.isFinite(payload.refresh_token_expires_in) &&
            payload.refresh_token_expires_in > 0
                ? now + Math.floor(payload.refresh_token_expires_in * 1_000)
                : undefined
        const grantedScopes =
            typeof payload.scope === 'string' && payload.scope.trim()
                ? payload.scope.trim().split(/\s+/)
                : undefined

        return replaceClaudeOAuthCredential(serialized, {
            accessToken,
            refreshToken,
            expiresAt,
            ...(refreshTokenExpiresAt !== undefined
                ? { refreshTokenExpiresAt }
                : {}),
            ...(grantedScopes ? { scopes: grantedScopes } : {}),
        })
    }

    private async refreshCodex(
        serialized: string,
        signal?: AbortSignal,
    ): Promise<string> {
        if (!this.deps.processes || !this.deps.codexCommand) {
            throw new Error(
                'Codex pre-run OAuth refresh requires a configured Codex process executor',
            )
        }
        const nativeHome = await mkdtemp(join(tmpdir(), 'memex-codex-refresh-'))
        try {
            await restoreNativeHomeBundle(serialized, nativeHome)
            const timeout = AbortSignal.timeout(CODEX_REFRESH_TIMEOUT_MS)
            const processSignal = AbortSignal.any([
                timeout,
                ...(signal ? [signal] : []),
            ])
            const handle = await this.deps.processes.start({
                command: this.deps.codexCommand,
                args: ['app-server', '-c', 'cli_auth_credentials_store="file"'],
                cwd: nativeHome,
                env: {
                    HOME: nativeHome,
                    CODEX_HOME: nativeHome,
                },
                signal: processSignal,
                initialMessages: [
                    {
                        jsonrpc: '2.0',
                        id: 'refresh-initialize',
                        method: 'initialize',
                        params: {
                            clientInfo: {
                                name: 'memex-provider-runtime',
                                version: '0.0.1',
                            },
                        },
                    },
                ],
            })
            try {
                await this.readCodexRefresh(handle)
                processSignal.throwIfAborted()
            } finally {
                handle.cancel()
                await handle.wait().catch(() => undefined)
            }
            return await captureCodexCredential(serialized, nativeHome)
        } finally {
            await rm(nativeHome, { recursive: true, force: true })
        }
    }

    private async readCodexRefresh(
        handle: RuntimeProcessHandle,
    ): Promise<void> {
        let stderr = ''
        let expectedId = 'refresh-initialize'
        for await (const output of handle.output) {
            if (output.channel === 'stderr') {
                stderr = `${stderr}\n${output.line}`.slice(-8000)
                continue
            }
            let frame
            try {
                frame = JSON.parse(output.line)
            } catch {
                continue
            }
            if (!frame || frame.id !== expectedId) continue
            if (frame.error) {
                const message =
                    typeof frame.error.message === 'string'
                        ? frame.error.message
                        : ''
                throw new Error(
                    subscriptionAuthenticationFailure(message, stderr) ??
                        (message || 'Codex OAuth token refresh failed'),
                )
            }
            if (!frame.result || typeof frame.result !== 'object') {
                throw new Error('Codex returned an invalid refresh response')
            }
            if (expectedId === 'refresh-initialize') {
                handle.write({ jsonrpc: '2.0', method: 'initialized' })
                expectedId = 'refresh-account'
                handle.write({
                    jsonrpc: '2.0',
                    id: expectedId,
                    method: 'account/read',
                    params: { refreshToken: true },
                })
            } else {
                if (frame.result.account?.type !== 'chatgpt') {
                    throw new Error('Codex connection requires authentication')
                }
                return
            }
        }
        throw new Error(
            subscriptionAuthenticationFailure('', stderr) ??
                'Codex OAuth token refresh ended without a provider response',
        )
    }
}
