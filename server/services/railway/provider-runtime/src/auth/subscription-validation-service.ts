import type { AiRuntimeProvider } from '../types'
import type {
    ProcessExecutor,
    ProcessLaunchSpec,
    RuntimeProcessHandle,
} from '../execution/process-executor'
import { subscriptionAuthenticationFailure } from './subscription-auth-failure'
import { MuseHost, museCommandId } from '../execution/muse-host'
import { getRecord, getString } from '../adapters/provider-runtime-adapter'

export interface SubscriptionValidationInput {
    provider: AiRuntimeProvider
    credential: string
    nativeHome?: string
    signal?: AbortSignal
}

export interface SubscriptionConnectionValidator {
    validate(params: SubscriptionValidationInput): Promise<void>
}

export class NativeSubscriptionValidationService {
    constructor(
        private readonly processes: ProcessExecutor,
        private readonly commands: {
            codex: string
            claude: string
            muse: string
        },
    ) {}

    async validate(params: SubscriptionValidationInput): Promise<void> {
        if (!params.nativeHome)
            throw new Error(
                'Subscription validation requires the credential owner',
            )
        if (params.provider === 'muse') {
            const host = await MuseHost.open({
                processes: this.processes,
                command: this.commands.muse,
                nativeHome: params.nativeHome,
                signal: params.signal,
                readOnly: true,
            })
            try {
                const account = await host.request('account/read')
                if (account.state !== 'accountLogin')
                    throw new Error('Muse connection requires authentication')
                // Exercise native authentication and refresh with a minimal real turn.
                const session = await host.request('session/start', {
                    commandId: museCommandId(),
                    workspaceRoot: params.nativeHome,
                    providerId: 'meta',
                    approvalMode: 'denyUnmatched',
                })
                const sessionId = getString(
                    getRecord(session.session),
                    'sessionId',
                )
                if (!sessionId)
                    throw new Error('Muse validation did not create a session')
                const completed = host.waitForNotification('turn/completed')
                void completed.catch(() => undefined)
                await host.request('turn/start', {
                    commandId: museCommandId(),
                    sessionId,
                    input: [
                        {
                            type: 'text',
                            text: 'Reply with OK. Do not use any tools.',
                        },
                    ],
                })
                const result = await Promise.race([
                    completed,
                    new Promise<never>((_resolve, reject) => {
                        const timer = setTimeout(
                            () =>
                                reject(new Error('Muse validation timed out')),
                            60_000,
                        )
                        timer.unref()
                        void completed
                            .finally(() => clearTimeout(timer))
                            .catch(() => undefined)
                    }),
                ])
                if (result.terminal !== 'completed') {
                    const error = getRecord(result.error)
                    throw new Error(
                        error.kind === 'authRequired'
                            ? 'Muse connection requires authentication'
                            : (getString(error, 'message') ??
                                  'Muse subscription validation failed'),
                    )
                }
            } finally {
                await host.close()
            }
            return
        }
        if (params.provider === 'codex') {
            await this.run(
                {
                    command: this.commands.codex,
                    args: [
                        'app-server',
                        '-c',
                        'cli_auth_credentials_store="file"',
                    ],
                    cwd: params.nativeHome,
                    env: {
                        HOME: params.nativeHome,
                        CODEX_HOME: params.nativeHome,
                    },
                    signal: params.signal,
                    initialMessages: [
                        {
                            jsonrpc: '2.0',
                            id: 'validate-initialize',
                            method: 'initialize',
                            params: {
                                clientInfo: {
                                    name: 'memex-provider-runtime',
                                    version: '0.0.1',
                                },
                            },
                        },
                    ],
                },
                (handle) => this.readCodexValidation(handle),
            )
            return
        }
        if (params.provider === 'claude') {
            // `auth status` only inspects local state. A tool-free native request
            // exercises the CLI's real authentication and refresh path.
            await this.run(
                {
                    command: this.commands.claude,
                    args: [
                        '--print',
                        '--verbose',
                        '--output-format',
                        'stream-json',
                        '--max-turns',
                        '1',
                        '--tools',
                        '',
                        '--no-session-persistence',
                        '--strict-mcp-config',
                        '--mcp-config',
                        '{"mcpServers":{}}',
                        '--disable-slash-commands',
                        '--setting-sources',
                        '',
                        '--system-prompt',
                        'Reply with OK.',
                        'Reply with OK.',
                    ],
                    cwd: params.nativeHome,
                    env: {
                        HOME: params.nativeHome,
                        CLAUDE_CONFIG_DIR: params.nativeHome,
                        CLAUDE_CODE_NO_AUTO_UPDATE: '1',
                    },
                    signal: params.signal,
                },
                (handle) => this.readClaudeValidation(handle),
            )
            return
        }
        throw new Error('Unsupported native subscription validation provider')
    }

    private async run(
        spec: ProcessLaunchSpec,
        read: (handle: RuntimeProcessHandle) => Promise<void>,
    ): Promise<void> {
        const timeout = AbortSignal.timeout(45_000)
        const signal = AbortSignal.any([
            timeout,
            ...(spec.signal ? [spec.signal] : []),
        ])
        const handle = await this.processes.start({ ...spec, signal })
        try {
            await read(handle)
            signal.throwIfAborted()
        } finally {
            handle.cancel()
            await handle.wait().catch(() => undefined)
        }
    }

    private async readCodexValidation(
        handle: RuntimeProcessHandle,
    ): Promise<void> {
        let stderr = ''
        let expectedId = 'validate-initialize'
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
                throw new Error(
                    subscriptionAuthenticationFailure(
                        typeof frame.error.message === 'string'
                            ? frame.error.message
                            : '',
                        stderr,
                    ) ??
                        'Codex could not verify the connection with the provider. Try again shortly.',
                )
            }
            if (!frame.result || typeof frame.result !== 'object')
                throw new Error('Codex returned an invalid validation response')
            if (expectedId === 'validate-initialize') {
                handle.write({ jsonrpc: '2.0', method: 'initialized' })
                expectedId = 'validate-account'
                handle.write({
                    jsonrpc: '2.0',
                    id: expectedId,
                    method: 'account/read',
                    params: { refreshToken: true },
                })
            } else if (expectedId === 'validate-account') {
                if (frame.result.account?.type !== 'chatgpt')
                    throw new Error('Codex connection requires authentication')
                expectedId = 'validate-live-account'
                // This method fetches live account usage; model/list may be cached.
                handle.write({
                    jsonrpc: '2.0',
                    id: expectedId,
                    method: 'account/rateLimits/read',
                    params: { excludeResetCreditDetails: true },
                })
            } else {
                if (
                    !frame.result.rateLimits ||
                    typeof frame.result.rateLimits !== 'object'
                )
                    throw new Error(
                        'Codex returned an invalid live account response',
                    )
                return
            }
        }
        throw new Error(
            subscriptionAuthenticationFailure('', stderr) ??
                'Codex connection validation ended without a provider response',
        )
    }

    private async readClaudeValidation(
        handle: RuntimeProcessHandle,
    ): Promise<void> {
        let stderr = ''
        let result:
            | {
                  is_error?: boolean
                  subtype?: string
                  errors?: unknown[]
                  result?: unknown
                  error?: unknown
              }
            | undefined
        for await (const output of handle.output) {
            if (output.channel === 'stderr') {
                stderr = `${stderr}\n${output.line}`.slice(-8000)
                continue
            }
            try {
                const frame = JSON.parse(output.line)
                if (frame?.type === 'result') result = frame
            } catch {
                /* Ignore non-protocol startup output. */
            }
        }
        const exit = await handle.wait()
        if (
            exit.code === 0 &&
            result?.subtype === 'success' &&
            result.is_error === false
        )
            return
        const reasonParts: string[] = []
        if (typeof result?.result === 'string' && result.result.trim()) {
            reasonParts.push(result.result)
        }
        if (typeof result?.error === 'string' && result.error.trim()) {
            reasonParts.push(result.error)
        } else if (
            result?.error &&
            typeof result.error === 'object' &&
            'message' in result.error &&
            typeof result.error.message === 'string' &&
            result.error.message.trim()
        ) {
            reasonParts.push(result.error.message)
        }
        if (Array.isArray(result?.errors)) {
            for (const entry of result.errors) {
                if (typeof entry === 'string' && entry.trim()) {
                    reasonParts.push(entry)
                }
            }
        }
        const reason = reasonParts.join('\n')
        throw new Error(
            subscriptionAuthenticationFailure(reason, stderr) ??
                'Claude could not complete the connection validation request. Check provider availability and account quota.',
        )
    }
}

/** Uses the authenticated account endpoint used by the pinned Kimi CLI. */
export class KimiSubscriptionValidationService implements SubscriptionConnectionValidator {
    async validate(params: SubscriptionValidationInput): Promise<void> {
        const bundle = JSON.parse(params.credential) as {
            files?: Array<{ path: string; content: string }>
        }
        const file = bundle.files?.find(
            (entry) => entry.path === 'credentials/kimi-code.json',
        )
        const token = file
            ? JSON.parse(Buffer.from(file.content, 'base64').toString())
                  .access_token
            : undefined
        if (typeof token !== 'string' || !token)
            throw new Error('Kimi connection requires authentication')
        const response = await fetch('https://api.kimi.com/coding/v1/me', {
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: 'application/json',
            },
            signal: AbortSignal.any([
                AbortSignal.timeout(15_000),
                ...(params.signal ? [params.signal] : []),
            ]),
            redirect: 'error',
        })
        if (response.status === 401)
            throw new Error('Kimi connection requires authentication')
        if (!response.ok)
            throw new Error(
                `Kimi connection validation failed (HTTP ${response.status})`,
            )
        const profile = (await response.json()) as { user_id?: unknown }
        if (typeof profile.user_id !== 'string' || !profile.user_id)
            throw new Error('Kimi returned an invalid account response')
    }
}
