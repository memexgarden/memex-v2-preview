import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
    AiRuntimeConnection,
    AiRuntimeModel,
} from '@app/common/features/ai-runtime'
import { AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID } from '../common-runtime-values'
import type {
    ProcessExecutor,
    RuntimeProcessHandle,
} from '../execution/process-executor'
import { parseCompatibleApiKeyCredential } from '../auth/api-key-credential'
import { restoreNativeHomeBundle } from '../state/native-home-bundle'
import { MuseHost } from '../execution/muse-host'

interface ProviderCommands {
    codex: string
    claude: string
    grok: string
    muse: string
    kimi: string
    qwen: string
}

interface JsonRecord {
    [key: string]: unknown
}

function asRecord(value: unknown): JsonRecord {
    return value != null && typeof value === 'object' && !Array.isArray(value)
        ? (value as JsonRecord)
        : {}
}

function asString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

const ANSI_ESCAPE_SEQUENCE = new RegExp(
    `${String.fromCharCode(0x1b)}\\[[0-?]*[ -/]*[@-~]`,
    'g',
)

/**
 * Claude's reasons that fast mode is off for the whole account, as its
 * initialize response reports them, rather than for one model or request.
 */
const CLAUDE_ACCOUNT_FAST_MODE_BLOCKERS = new Set([
    'free',
    'extra_usage_disabled',
    'not_first_party',
    'disabled_by_env',
])

function stripAnsi(value: string): string {
    return value.replace(ANSI_ESCAPE_SEQUENCE, '')
}

function modelCatalogSignal(signal?: AbortSignal): AbortSignal {
    const timeout = AbortSignal.timeout(20_000)
    return signal ? AbortSignal.any([signal, timeout]) : timeout
}

export class ProviderModelCatalog {
    constructor(
        private readonly processes: ProcessExecutor,
        private readonly commands: ProviderCommands,
    ) {}

    async list(params: {
        connection: AiRuntimeConnection
        credential: string
        onNativeHomeUpdated?: (nativeHome: string) => Promise<void>
        nativeHome?: string
        signal?: AbortSignal
    }): Promise<AiRuntimeModel[]> {
        if (params.connection.status !== 'connected') {
            throw new Error('Runtime connection is not connected')
        }
        if (
            params.connection.authMode === 'subscription' &&
            (params.connection.provider === 'codex' ||
                params.connection.provider === 'claude' ||
                params.connection.provider === 'muse') &&
            !params.nativeHome
        ) {
            throw new Error(
                'Subscription model discovery requires the credential owner',
            )
        }

        const nativeHome =
            params.nativeHome ??
            (await mkdtemp(join(tmpdir(), 'memex-provider-models-')))
        try {
            if (
                params.connection.authMode === 'subscription' &&
                !params.nativeHome
            ) {
                await restoreNativeHomeBundle(params.credential, nativeHome)
            }

            if (params.connection.provider === 'codex') {
                return await this.listCodexModels({
                    connection: params.connection,
                    credential: params.credential,
                    nativeHome,
                    signal: params.signal,
                })
            }
            if (params.connection.provider === 'grok') {
                return await this.listGrokModels({
                    connection: params.connection,
                    credential: params.credential,
                    nativeHome,
                    signal: params.signal,
                })
            }
            if (params.connection.provider === 'muse') {
                const host = await MuseHost.open({
                    processes: this.processes,
                    command: this.commands.muse,
                    nativeHome,
                    apiKey:
                        params.connection.authMode === 'api_key'
                            ? params.credential
                            : undefined,
                    signal: params.signal,
                })
                try {
                    const catalog = await host.request('model/list')
                    if (!Array.isArray(catalog.models))
                        throw new Error(
                            'Muse returned an invalid model catalog',
                        )
                    const models = catalog.models.map(
                        (value): AiRuntimeModel => {
                            const row = asRecord(value)
                            const id = asString(row.modelId)
                            if (!id)
                                throw new Error(
                                    'Muse returned a model without an ID',
                                )
                            const efforts = Array.isArray(row.variants)
                                ? row.variants.filter(
                                      (effort): effort is string =>
                                          typeof effort === 'string',
                                  )
                                : undefined
                            return {
                                id,
                                name: asString(row.displayLabel) ?? id,
                                provider: 'muse',
                                isDefault: row.isDefault === true,
                                contextWindowTokens:
                                    typeof row.contextLimit === 'number'
                                        ? row.contextLimit
                                        : undefined,
                                supportsThinking: efforts?.some(
                                    (effort) => effort !== 'none',
                                ),
                                metadata: {
                                    catalogSource:
                                        asString(catalog.source) ?? null,
                                    supportsFastMode: false,
                                    ...(efforts
                                        ? {
                                              supportedReasoningEfforts:
                                                  efforts,
                                              supportsNoThinking:
                                                  efforts.length === 0 ||
                                                  efforts.includes('none'),
                                          }
                                        : {}),
                                    ...(typeof row.defaultReasoningEffort ===
                                    'string'
                                        ? {
                                              defaultReasoningEffort:
                                                  row.defaultReasoningEffort,
                                          }
                                        : {}),
                                },
                            }
                        },
                    )
                    if (!models.length)
                        throw new Error('Muse returned no available models')
                    return models
                } finally {
                    await host.close()
                }
            }
            if (params.connection.provider === 'kimi') {
                if (params.connection.authMode === 'api_key') {
                    return await this.listCompatibleApiModels(
                        'kimi',
                        params.credential,
                        params.signal,
                    )
                }

                return await this.listKimiSubscriptionModels(
                    nativeHome,
                    params.signal,
                )
            }
            if (params.connection.provider === 'openrouter') {
                throw new Error(
                    'OpenRouter models come from the shared openrouter_models catalog',
                )
            }
            if (params.connection.provider === 'qwen') {
                if (params.connection.authMode !== 'api_key') {
                    throw new Error('Qwen does not support subscription login')
                }
                return await this.listCompatibleApiModels(
                    'qwen',
                    params.credential,
                    params.signal,
                )
            }
            if (params.connection.authMode === 'api_key') {
                return await this.listClaudeApiModels(
                    params.credential,
                    params.signal,
                )
            }

            return await this.listClaudeSubscriptionModels(
                nativeHome,
                params.signal,
            )
        } finally {
            try {
                await params.onNativeHomeUpdated?.(nativeHome)
            } finally {
                if (!params.nativeHome)
                    await rm(nativeHome, { recursive: true, force: true })
            }
        }
    }

    private async listCodexModels(params: {
        connection: AiRuntimeConnection
        credential: string
        nativeHome: string
        signal?: AbortSignal
    }): Promise<AiRuntimeModel[]> {
        let apiModels: Set<string> | undefined
        if (params.connection.authMode === 'api_key') {
            const response = await fetch('https://api.openai.com/v1/models', {
                headers: { Authorization: `Bearer ${params.credential}` },
                signal: modelCatalogSignal(params.signal),
            })
            if (!response.ok)
                throw new Error(
                    `OpenAI model catalog returned HTTP ${response.status}`,
                )
            const choices = asRecord(await response.json()).data
            if (!Array.isArray(choices))
                throw new Error(
                    'OpenAI returned an invalid account model catalog',
                )
            apiModels = new Set(
                choices.flatMap((entry) => {
                    const id = asString(asRecord(entry).id)
                    return id ? [id] : []
                }),
            )
        }
        const handle = await this.processes.start({
            command: this.commands.codex,
            signal: params.signal,
            args: ['app-server'],
            cwd: params.nativeHome,
            env: { CODEX_HOME: params.nativeHome },
            secretEnv:
                params.connection.authMode === 'api_key'
                    ? { OPENAI_API_KEY: params.credential }
                    : undefined,
            initialMessages: [
                {
                    jsonrpc: '2.0',
                    id: 'initialize-model-catalog',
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
            const models = await this.withProcessTimeout(
                handle,
                this.readCodexModels(handle),
            )
            // Subscription availability comes from the authenticated native client.
            return apiModels
                ? models.filter((model) => apiModels.has(model.id))
                : models
        } finally {
            await this.stopProcess(handle)
        }
    }

    private async readCodexModels(
        handle: RuntimeProcessHandle,
    ): Promise<AiRuntimeModel[]> {
        let stderr = ''
        const models: AiRuntimeModel[] = []
        const cursors = new Set<string>()
        for await (const output of handle.output) {
            if (output.channel === 'stderr') {
                stderr = `${stderr}\n${stripAnsi(output.line)}`.trim()
                continue
            }

            let frame: JsonRecord
            try {
                frame = asRecord(JSON.parse(output.line))
            } catch {
                continue
            }

            if (frame.id === 'initialize-model-catalog') {
                handle.write({ jsonrpc: '2.0', method: 'initialized' })
                handle.write({
                    jsonrpc: '2.0',
                    id: 'list-models',
                    method: 'model/list',
                    params: { limit: 100, includeHidden: false },
                })
                continue
            }

            if (frame.id !== 'list-models') continue
            const error = asRecord(frame.error)
            const errorMessage = asString(error.message)
            if (errorMessage) throw new Error(errorMessage)

            const data = asRecord(frame.result).data
            if (!Array.isArray(data))
                throw new Error('Codex returned an invalid model catalog')
            models.push(
                ...data.flatMap((entry): AiRuntimeModel[] => {
                    const model = asRecord(entry)
                    const id = asString(model.model) ?? asString(model.id)
                    if (!id || model.hidden === true) return []
                    const reasoningEfforts = Array.isArray(
                        model.supportedReasoningEfforts,
                    )
                        ? model.supportedReasoningEfforts
                        : []
                    const efforts = reasoningEfforts.flatMap((value) => {
                        const effort =
                            typeof value === 'string'
                                ? value
                                : asString(asRecord(value).reasoningEffort)
                        return effort ? [effort] : []
                    })
                    const fastServiceTier = Array.isArray(model.serviceTiers)
                        ? model.serviceTiers
                              .map(asRecord)
                              .find(
                                  (tier) =>
                                      asString(tier.name)?.toLowerCase() ===
                                      'fast',
                              )?.id
                        : undefined
                    return [
                        {
                            id,
                            name:
                                asString(model.displayName) ??
                                asString(model.name) ??
                                id,
                            provider: 'codex',
                            isDefault: model.isDefault === true,
                            supportsThinking: reasoningEfforts.length > 0,
                            metadata: {
                                supportedReasoningEfforts: efforts,
                                supportsNoThinking:
                                    reasoningEfforts.length === 0 ||
                                    efforts.includes('none'),
                                // Codex lists a model's speeds as service tiers.
                                supportsFastMode:
                                    typeof fastServiceTier === 'string',
                                ...(typeof fastServiceTier === 'string'
                                    ? { fastServiceTier }
                                    : {}),
                            },
                        },
                    ]
                }),
            )
            const cursor = asString(asRecord(frame.result).nextCursor)
            if (!cursor) return models
            if (cursors.has(cursor))
                throw new Error(
                    'Codex model catalog repeated a pagination cursor',
                )
            cursors.add(cursor)
            handle.write({
                jsonrpc: '2.0',
                id: 'list-models',
                method: 'model/list',
                params: { limit: 100, includeHidden: false, cursor },
            })
        }

        throw new Error(
            stderr || 'Codex model discovery ended without a response',
        )
    }

    private async listClaudeApiModels(
        credential: string,
        signal?: AbortSignal,
    ): Promise<AiRuntimeModel[]> {
        const response = await fetch(
            'https://api.anthropic.com/v1/models?limit=1000',
            {
                headers: {
                    'x-api-key': credential,
                    'anthropic-version': '2023-06-01',
                },
                signal: modelCatalogSignal(signal),
            },
        )
        if (!response.ok) {
            throw new Error('Anthropic rejected the model catalog request')
        }
        const data = asRecord(await response.json()).data
        if (!Array.isArray(data))
            throw new Error('Anthropic returned an invalid model catalog')
        return data.flatMap((entry, index): AiRuntimeModel[] => {
            const model = asRecord(entry)
            const id = asString(model.id)
            if (!id) return []
            return [
                {
                    id,
                    name: asString(model.display_name) ?? id,
                    provider: 'claude',
                    isDefault: index === 0,
                    supportsThinking: true,
                    // The Models API does not report fast mode.
                    metadata: { supportsFastMode: false },
                },
            ]
        })
    }

    private async listClaudeSubscriptionModels(
        nativeHome: string,
        signal?: AbortSignal,
    ): Promise<AiRuntimeModel[]> {
        const handle = await this.processes.start({
            command: this.commands.claude,
            signal,
            args: [
                '--print',
                '--verbose',
                '--input-format',
                'stream-json',
                '--output-format',
                'stream-json',
                // Without this opt-in Claude reports fast mode as unavailable
                // to SDK clients, hiding whether the account can use it.
                '--settings',
                JSON.stringify({ fastMode: true }),
            ],
            cwd: nativeHome,
            env: {
                CLAUDE_CONFIG_DIR: nativeHome,
                CLAUDE_CODE_NO_AUTO_UPDATE: '1',
            },
            initialMessages: [
                {
                    type: 'control_request',
                    request_id: 'list-models',
                    request: { subtype: 'initialize' },
                },
            ],
        })

        try {
            const models = await this.withProcessTimeout(
                handle,
                this.readClaudeSubscriptionModels(handle),
            )
            return models
        } finally {
            await this.stopProcess(handle)
        }
    }

    private async readClaudeSubscriptionModels(
        handle: RuntimeProcessHandle,
    ): Promise<AiRuntimeModel[]> {
        let stderr = ''
        for await (const output of handle.output) {
            if (output.channel === 'stderr') {
                stderr = `${stderr}\n${stripAnsi(output.line)}`.trim()
                continue
            }

            let frame: JsonRecord
            try {
                frame = asRecord(JSON.parse(output.line))
            } catch {
                continue
            }
            if (frame.type !== 'control_response') continue

            const response = asRecord(frame.response)
            if (response.request_id !== 'list-models') continue
            if (response.subtype === 'error') {
                const error = asRecord(response.error)
                throw new Error(
                    asString(error.message) ??
                        asString(response.error) ??
                        'Claude model discovery failed',
                )
            }

            const initialize = asRecord(response.response)
            const models = initialize.models
            if (!Array.isArray(models))
                throw new Error('Claude returned an invalid model catalog')
            const fastModeDisabledReason = asString(
                initialize.fast_mode_disabled_reason,
            )
            const accountFastModeBlocker =
                fastModeDisabledReason &&
                CLAUDE_ACCOUNT_FAST_MODE_BLOCKERS.has(fastModeDisabledReason)
                    ? fastModeDisabledReason
                    : undefined
            return models.flatMap((entry): AiRuntimeModel[] => {
                const model = asRecord(entry)
                const value = asString(model.value)
                if (!value) return []
                const isDefault = value === 'default'
                const resolvedModel = asString(model.resolvedModel)
                return [
                    {
                        id: isDefault
                            ? AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID
                            : value,
                        name: isDefault
                            ? `Claude account default${resolvedModel ? ` (${resolvedModel})` : ''}`
                            : (asString(model.displayName) ??
                              resolvedModel ??
                              value),
                        provider: 'claude',
                        isDefault,
                        usesProviderAccountDefault: isDefault,
                        supportsThinking:
                            model.supportsEffort === true ||
                            model.supportsAdaptiveThinking === true,
                        metadata: {
                            ...(resolvedModel
                                ? { canonicalModelId: resolvedModel }
                                : {}),
                            supportsFastMode:
                                model.supportsFastMode === true &&
                                !accountFastModeBlocker,
                            ...(model.supportsFastMode === true &&
                            accountFastModeBlocker
                                ? {
                                      fastModeUnavailableReason:
                                          accountFastModeBlocker,
                                  }
                                : {}),
                        },
                    },
                ]
            })
        }

        throw new Error(
            stderr || 'Claude model discovery ended without a response',
        )
    }

    private async listCompatibleApiModels(
        provider: 'kimi' | 'qwen',
        credential: string,
        signal?: AbortSignal,
    ): Promise<AiRuntimeModel[]> {
        const { apiKey, baseUrl } = parseCompatibleApiKeyCredential(
            provider,
            credential,
        )
        const response = await fetch(`${baseUrl}/models`, {
            headers: { Authorization: `Bearer ${apiKey}` },
            signal: modelCatalogSignal(signal),
        })
        if (!response.ok) {
            throw new Error(`${provider} rejected the model catalog request`)
        }

        const payload = asRecord(await response.json())
        const candidates = Array.isArray(payload.data)
            ? payload.data
            : Array.isArray(payload.models)
              ? payload.models
              : null
        if (!candidates)
            throw new Error(`${provider} returned an invalid model catalog`)
        const models = candidates.flatMap((entry, index): AiRuntimeModel[] => {
            const model = asRecord(entry)
            const id = typeof entry === 'string' ? entry : asString(model.id)
            if (!id) return []
            return [
                {
                    id,
                    name:
                        asString(model.display_name) ??
                        asString(model.name) ??
                        id,
                    provider,
                    isDefault: index === 0,
                    supportsThinking: true,
                    metadata: { supportsFastMode: false },
                },
            ]
        })
        return models
    }

    private async listKimiSubscriptionModels(
        nativeHome: string,
        signal?: AbortSignal,
    ): Promise<AiRuntimeModel[]> {
        const handle = await this.processes.start({
            command: this.commands.kimi,
            signal,
            args: ['acp'],
            cwd: nativeHome,
            env: {
                KIMI_CODE_HOME: nativeHome,
                KIMI_DISABLE_TELEMETRY: '1',
                KIMI_CODE_NO_AUTO_UPDATE: '1',
            },
            initialMessages: [
                {
                    jsonrpc: '2.0',
                    id: 'initialize-models',
                    method: 'initialize',
                    params: {
                        protocolVersion: 1,
                        clientCapabilities: {},
                        clientInfo: {
                            name: 'memex-provider-runtime',
                            version: '0.0.1',
                        },
                    },
                },
            ],
        })
        try {
            return await this.withProcessTimeout(
                handle,
                this.readKimiModels(handle, nativeHome),
            )
        } finally {
            await this.stopProcess(handle)
        }
    }

    private async readKimiModels(
        handle: RuntimeProcessHandle,
        nativeHome: string,
    ): Promise<AiRuntimeModel[]> {
        for await (const output of handle.output) {
            if (output.channel === 'stderr') continue
            let frame: JsonRecord
            try {
                frame = asRecord(JSON.parse(output.line))
            } catch {
                continue
            }
            const error = asString(asRecord(frame.error).message)
            if (error) throw new Error(error)
            if (frame.id === 'initialize-models') {
                handle.write({
                    jsonrpc: '2.0',
                    id: 'list-models',
                    method: 'session/new',
                    params: { cwd: nativeHome, mcpServers: [] },
                })
                continue
            }
            if (frame.id !== 'list-models') continue
            const result = asRecord(frame.result)
            const config = Array.isArray(result.configOptions)
                ? result.configOptions.map(asRecord)
                : []
            const modelOption = config.find((entry) => entry.id === 'model')
            const thinking = config.find((entry) => entry.id === 'thinking')
            const thinkingOptions = Array.isArray(thinking?.options)
                ? thinking.options.map(asRecord)
                : []
            const supportsNoThinking = thinkingOptions.some(
                (entry) => entry.value === 'off',
            )
            const supportedReasoningEfforts = thinkingOptions.flatMap(
                (entry) => {
                    const value = asString(entry.value)
                    return value ? [value === 'off' ? 'none' : value] : []
                },
            )
            const options = Array.isArray(modelOption?.options)
                ? modelOption.options.map(asRecord)
                : []
            const models = options.flatMap((entry): AiRuntimeModel[] => {
                const id = asString(entry.value)
                if (!id) return []
                return [
                    {
                        id,
                        name: asString(entry.name) ?? id,
                        provider: 'kimi',
                        isDefault: id === modelOption?.currentValue,
                        supportsThinking: true,
                        // Only the currently selected model's config is verified by this session.
                        metadata:
                            id === modelOption?.currentValue
                                ? {
                                      supportsNoThinking,
                                      supportedReasoningEfforts,
                                      supportsFastMode: false,
                                  }
                                : { supportsFastMode: false },
                    },
                ]
            })
            if (!models.length)
                throw new Error('Kimi returned no selectable account models')
            return models
        }
        throw new Error('Kimi model discovery ended without a response')
    }

    private async listGrokModels(params: {
        connection: AiRuntimeConnection
        credential: string
        nativeHome: string
        signal?: AbortSignal
    }): Promise<AiRuntimeModel[]> {
        const handle = await this.processes.start({
            command: this.commands.grok,
            signal: params.signal,
            args: ['models'],
            cwd: params.nativeHome,
            env: { GROK_HOME: params.nativeHome },
            secretEnv:
                params.connection.authMode === 'api_key'
                    ? { XAI_API_KEY: params.credential }
                    : undefined,
        })
        try {
            const output = await this.withProcessTimeout(
                handle,
                this.collectProcessOutput(handle),
            )
            const models = this.parseGrokModels(output)
            if (models.length === 0) {
                throw new Error(
                    output.trim() || 'Grok returned no models for this account',
                )
            }
            return models
        } finally {
            await this.stopProcess(handle)
        }
    }

    private async collectProcessOutput(
        handle: RuntimeProcessHandle,
    ): Promise<string> {
        const lines: string[] = []
        for await (const output of handle.output) {
            lines.push(stripAnsi(output.line))
        }
        const exit = await handle.wait()
        if (exit.code !== 0) {
            throw new Error(lines.join('\n') || 'Provider command failed')
        }
        return lines.join('\n')
    }

    private parseGrokModels(output: string): AiRuntimeModel[] {
        const ids = new Set<string>()
        try {
            const parsed = JSON.parse(output) as unknown
            const candidates = Array.isArray(parsed)
                ? parsed
                : asRecord(parsed).models
            if (Array.isArray(candidates)) {
                for (const candidate of candidates) {
                    const id =
                        typeof candidate === 'string'
                            ? candidate
                            : asString(asRecord(candidate).id)
                    if (id?.startsWith('grok-')) ids.add(id)
                }
            }
        } catch {
            for (const line of output.split('\n')) {
                const match = stripAnsi(line).match(/\b(grok-[\w.-]+)\b/i)
                if (match?.[1]) ids.add(match[1])
            }
        }
        return Array.from(ids).map((id, index) => ({
            id,
            name: id,
            provider: 'grok' as const,
            isDefault: index === 0,
            supportsThinking: true,
            // `grok models` reports no speed options.
            metadata: { supportsFastMode: false },
        }))
    }

    private async withProcessTimeout<T>(
        handle: RuntimeProcessHandle,
        operation: Promise<T>,
    ): Promise<T> {
        let timeout: NodeJS.Timeout | undefined
        try {
            return await Promise.race([
                operation,
                new Promise<T>((_resolve, reject) => {
                    timeout = setTimeout(() => {
                        handle.cancel()
                        reject(new Error('Provider model discovery timed out'))
                    }, 20_000)
                }),
            ])
        } finally {
            if (timeout) clearTimeout(timeout)
        }
    }

    private async stopProcess(handle: RuntimeProcessHandle): Promise<void> {
        handle.cancel()
        await handle.wait().catch(() => undefined)
    }
}
