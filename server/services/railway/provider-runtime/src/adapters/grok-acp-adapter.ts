import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
    AiExecution,
    AiExecutionApprovalDecision,
    AiRuntimeCapabilitySnapshot,
} from '../types'
import { AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID } from '../common-runtime-values'
import { buildCurrentTurn } from './prompt'
import { toHttpMcpServers } from './mcp'
import type { ProcessLaunchSpec } from '../execution/process-executor'
import {
    getRecord,
    getString,
    getStringPreservingWhitespace,
    isProviderWebSearchEnabled,
    type ProviderFrameResult,
    type ProviderLaunchContext,
    type ProviderProtocolSession,
    type ProviderProcessAdapter,
} from './provider-runtime-adapter'

const capabilities: AiRuntimeCapabilitySnapshot = {
    version: 1,
    provider: 'grok',
    runtimeVersion: '1.0.115',
    adapterVersion: '0.0.1',
    capturedAt: new Date().toISOString(),
    supportedAuthModes: ['subscription', 'api_key'],
    sessionStateMode: 'encrypted_bundle',
    supportsSessionResume: true,
    supportsSteering: false,
    cancellationMode: 'cooperative',
    approvalMode: 'live_process',
    supportsMcp: true,
    supportsRemoteMcp: true,
    supportsLocalMcp: true,
    supportsNativeWeb: true,
    supportsShell: true,
    supportsFilesystem: true,
    supportsStructuredOutput: false,
}

class GrokProtocolSession implements ProviderProtocolSession {
    readonly launchSpec: ProcessLaunchSpec
    private sessionId?: string
    private readonly nativeApprovalIds = new Map<string, string | number>()
    private reasoningSegment = 0

    constructor(private readonly context: ProviderLaunchContext) {
        const model = context.execution.request.metadata?.model
        const args = ['agent', 'stdio']
        if (
            typeof model === 'string' &&
            model !== AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID
        ) {
            args.unshift('--model', model)
        }
        if (context.execution.request.metadata?.thinkingLevel === 'none') {
            args.unshift('--reasoning-effort', 'none')
        }
        const webSearchEnabled = isProviderWebSearchEnabled(context)
        if (!webSearchEnabled) {
            // Grok reads project config from the session cwd, the run's own
            // workspace, and a deny rule wins over every allow.
            const configDirectory = join(context.workspace, '.grok')
            mkdirSync(configDirectory, { recursive: true })
            writeFileSync(
                join(configDirectory, 'config.toml'),
                '[permission]\ndeny = ["WebSearch", "WebFetch"]\n',
                { mode: 0o600 },
            )
        }
        this.launchSpec = {
            command: 'grok',
            args,
            cwd: context.workspace,
            env: {
                GROK_HOME: context.nativeHome,
                ...(webSearchEnabled ? {} : { GROK_WEB_FETCH: '0' }),
            },
            initialMessages: [
                {
                    jsonrpc: '2.0',
                    id: 'initialize',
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
        }
    }

    handleFrame(frame: unknown): ProviderFrameResult {
        const record = getRecord(frame)
        const result = getRecord(record.result)
        const method = getString(record, 'method')
        const params = getRecord(record.params)

        if (record.error != null) {
            return this.error(
                getString(getRecord(record.error), 'message') ??
                    getString(record, 'error') ??
                    'Grok rejected the request',
            )
        }

        if (record.id === 'initialize') {
            return { events: [], outboundMessages: [this.openSessionMessage()] }
        }
        if (record.id === 'session') {
            this.sessionId = getString(result, 'sessionId', 'session_id')
            if (!this.sessionId)
                return this.error('Grok did not return a session id')
            return {
                events: [],
                nativeSessionId: this.sessionId,
                outboundMessages: [this.promptMessage()],
            }
        }
        if (record.id === 'prompt') {
            const stopReason = getString(result, 'stopReason', 'stop_reason')
            if (stopReason) {
                if (stopReason !== 'end_turn') {
                    return {
                        ...this.error(`Grok stopped with reason ${stopReason}`),
                        nativeSessionId: this.sessionId,
                        terminalStatus:
                            stopReason === 'cancelled' ? 'cancelled' : 'failed',
                    }
                }
                return {
                    events: [],
                    nativeSessionId: this.sessionId,
                    terminalStatus: 'completed',
                }
            }
        }
        if (method === 'session/update') {
            return this.normalizeUpdate(getRecord(params.update))
        }
        if (method === 'session/request_permission') {
            const approvalId = randomUUID()
            if (
                typeof record.id === 'string' ||
                typeof record.id === 'number'
            ) {
                this.nativeApprovalIds.set(approvalId, record.id)
            }
            return this.event({
                type: 'approval_requested',
                approval: {
                    id: approvalId,
                    title: 'Grok requests permission',
                    action: params as never,
                    metadata: { nativeRequestId: String(record.id ?? '') },
                },
            })
        }

        // Grok headless streaming-json frames are also accepted by this adapter.
        const headlessType = getString(record, 'type')
        if (headlessType === 'assistant' || headlessType === 'message') {
            const text = getStringPreservingWhitespace(
                record,
                'content',
                'text',
            )
            return text
                ? this.event({
                      type: 'message_delta',
                      messageId: `${this.context.execution.id}:assistant`,
                      text,
                  })
                : { events: [] }
        }
        if (headlessType === 'result') {
            if (record.is_error === true) {
                return this.error(
                    getString(record, 'result', 'error', 'message') ??
                        'Grok rejected the request',
                )
            }
            return {
                events: [],
                nativeSessionId:
                    getString(record, 'session_id') ?? this.sessionId,
                terminalStatus: 'completed',
            }
        }
        return { events: [] }
    }

    encodeApproval(decision: AiExecutionApprovalDecision): unknown {
        return {
            jsonrpc: '2.0',
            id:
                this.nativeApprovalIds.get(decision.approvalId) ??
                decision.approvalId,
            result: {
                outcome: {
                    outcome:
                        decision.decision === 'approved'
                            ? 'selected'
                            : 'cancelled',
                    optionId:
                        decision.decision === 'approved'
                            ? 'allow_once'
                            : undefined,
                },
            },
        }
    }

    async prepareSteer(_text: string): Promise<undefined> {
        return undefined
    }

    encodeCancel(_execution: AiExecution): unknown | undefined {
        if (!this.sessionId) return undefined
        return {
            jsonrpc: '2.0',
            id: `cancel:${this.context.execution.id}`,
            method: 'session/cancel',
            params: { sessionId: this.sessionId },
        }
    }

    private openSessionMessage(): unknown {
        const mcpServers = toHttpMcpServers(
            this.context.execution.request.mcpPolicy.servers,
        ).map((server) => ({
            name: server.id,
            type: 'http',
            url: server.url,
            headers: Object.entries(server.headers).map(([name, value]) => ({
                name,
                value,
            })),
        }))
        if (this.context.session.nativeSessionId) {
            return {
                jsonrpc: '2.0',
                id: 'session',
                method: 'session/load',
                params: {
                    sessionId: this.context.session.nativeSessionId,
                    cwd: this.context.workspace,
                    mcpServers,
                },
            }
        }
        return {
            jsonrpc: '2.0',
            id: 'session',
            method: 'session/new',
            params: {
                cwd: this.context.workspace,
                mcpServers,
            },
        }
    }

    private promptMessage(): unknown {
        return {
            jsonrpc: '2.0',
            id: 'prompt',
            method: 'session/prompt',
            params: {
                sessionId: this.sessionId,
                prompt: [
                    {
                        type: 'text',
                        text: buildCurrentTurn(this.context.execution.request),
                    },
                ],
            },
        }
    }

    private normalizeUpdate(
        update: Record<string, unknown>,
    ): ProviderFrameResult {
        const kind = getString(update, 'sessionUpdate', 'type')
        if (kind === 'agent_message_chunk') {
            const content = getRecord(update.content)
            return this.event({
                type: 'message_delta',
                messageId: `${this.context.execution.id}:assistant`,
                text: getStringPreservingWhitespace(content, 'text') ?? '',
            })
        }
        if (kind === 'agent_thought_chunk') {
            const content = getRecord(update.content)
            return this.event({
                type: 'reasoning_delta',
                messageId: `${this.context.execution.id}:reasoning:${this.reasoningSegment}`,
                text: getStringPreservingWhitespace(content, 'text') ?? '',
            })
        }
        if (kind === 'tool_call' || kind === 'tool_call_update') {
            const toolCallId =
                getString(update, 'toolCallId', 'tool_call_id') ?? ''
            if (kind === 'tool_call') {
                this.reasoningSegment += 1
                return this.event({
                    type: 'tool_call_started',
                    toolCall: {
                        id: toolCallId,
                        name: getString(update, 'title', 'name') ?? 'tool',
                        input: update as never,
                    },
                })
            }
            const status = getString(update, 'status')
            if (status === 'completed' || status === 'failed') {
                return this.event({
                    type: 'tool_call_completed',
                    result: {
                        toolCallId,
                        status,
                        output: update as never,
                    },
                })
            }
            return {
                events: [
                    {
                        type: 'activity',
                        title: getString(update, 'title') ?? 'Tool running',
                    },
                ],
            }
        }
        return { events: [] }
    }

    private event(
        event: ProviderFrameResult['events'][number],
    ): ProviderFrameResult {
        return { events: [event], nativeSessionId: this.sessionId }
    }

    private error(message: string): ProviderFrameResult {
        return {
            events: [
                {
                    type: 'error',
                    error: {
                        code: 'internal_error',
                        message,
                        retryable: false,
                    },
                },
            ],
            terminalStatus: 'failed',
        }
    }
}

export class GrokAcpAdapter implements ProviderProcessAdapter {
    readonly provider = 'grok' as const
    readonly capabilities = capabilities

    constructor(private readonly command: string) {}

    createSession(context: ProviderLaunchContext): ProviderProtocolSession {
        const session = new GrokProtocolSession(context)
        session.launchSpec.command = this.command
        if (context.connection.authMode === 'api_key') {
            session.launchSpec.secretEnv = { XAI_API_KEY: context.credential }
        }
        return session
    }
}
