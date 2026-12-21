import { randomUUID } from 'node:crypto'
import type {
    AiExecution,
    AiExecutionApprovalDecision,
    AiRuntimeCapabilitySnapshot,
    AiRuntimeProvider,
} from '../types'
import type { ProcessLaunchSpec } from '../execution/process-executor'
import { buildCurrentTurn } from './prompt'
import { toHttpMcpServers } from './mcp'
import {
    getRecord,
    getString,
    getStringPreservingWhitespace,
    type ProviderFrameResult,
    type ProviderLaunchContext,
    type ProviderProcessAdapter,
    type ProviderProtocolSession,
} from './provider-runtime-adapter'

export interface AcpProviderLaunchConfiguration {
    args: string[]
    env: Record<string, string>
    secretEnv?: Record<string, string>
}

export interface AcpProviderAdapterConfiguration {
    provider: AiRuntimeProvider
    displayName: string
    command: string
    capabilities: AiRuntimeCapabilitySnapshot
    configureLaunch(
        context: ProviderLaunchContext,
    ): AcpProviderLaunchConfiguration
}

class AcpProtocolSession implements ProviderProtocolSession {
    readonly launchSpec: ProcessLaunchSpec
    private sessionId?: string
    private readonly nativeApprovalIds = new Map<string, string | number>()
    private reasoningSegment = 0

    constructor(
        private readonly context: ProviderLaunchContext,
        private readonly configuration: AcpProviderAdapterConfiguration,
    ) {
        const launch = configuration.configureLaunch(context)
        this.launchSpec = {
            command: configuration.command,
            args: launch.args,
            cwd: context.workspace,
            env: launch.env,
            secretEnv: launch.secretEnv,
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
        const errorMessage = getString(getRecord(record.error), 'message')
        if (errorMessage) return this.error(errorMessage)

        if (record.id === 'initialize') {
            return { events: [], outboundMessages: [this.openSessionMessage()] }
        }
        if (record.id === 'session') {
            this.sessionId = getString(result, 'sessionId', 'session_id')
            if (!this.sessionId) {
                return this.error(
                    `${this.configuration.displayName} did not return a session id`,
                )
            }
            const thinkingLevel =
                this.context.execution.request.metadata?.thinkingLevel
            if (
                this.configuration.provider === 'kimi' &&
                (thinkingLevel === 'none' || thinkingLevel === 'on')
            ) {
                const value = thinkingLevel === 'none' ? 'off' : 'on'
                const options = Array.isArray(result.configOptions)
                    ? result.configOptions.map(getRecord)
                    : []
                const thinking = options.find(
                    (option) => option.id === 'thinking',
                )
                const values = Array.isArray(thinking?.options)
                    ? thinking.options.map(getRecord)
                    : []
                if (!values.some((option) => option.value === value)) {
                    return this.error(
                        `The selected Kimi model does not support thinking mode ${value}. Choose a supported thinking level.`,
                    )
                }
                return {
                    events: [],
                    nativeSessionId: this.sessionId,
                    outboundMessages: [
                        {
                            jsonrpc: '2.0',
                            id: 'thinking',
                            method: 'session/set_config_option',
                            params: {
                                sessionId: this.sessionId,
                                configId: 'thinking',
                                value,
                            },
                        },
                    ],
                }
            }
            return {
                events: [],
                nativeSessionId: this.sessionId,
                outboundMessages: [this.promptMessage()],
            }
        }
        if (record.id === 'thinking') {
            const value =
                this.context.execution.request.metadata?.thinkingLevel ===
                'none'
                    ? 'off'
                    : 'on'
            const options = Array.isArray(result.configOptions)
                ? result.configOptions.map(getRecord)
                : []
            if (
                !options.some(
                    (option) =>
                        option.id === 'thinking' &&
                        option.currentValue === value,
                )
            ) {
                return this.error(
                    `Kimi did not apply thinking mode ${value} for this execution`,
                )
            }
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
                        ...this.error(
                            `${this.configuration.displayName} stopped with reason ${stopReason}`,
                        ),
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
                    title: `${this.configuration.displayName} requests permission`,
                    action: params as never,
                    metadata: { nativeRequestId: String(record.id ?? '') },
                },
            })
        }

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
            return {
                events: [],
                nativeSessionId:
                    getString(record, 'session_id') ?? this.sessionId,
                terminalStatus:
                    record.is_error === true ? 'failed' : 'completed',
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
            params: { cwd: this.context.workspace, mcpServers },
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
        if (kind === 'plan') {
            return this.event({ type: 'activity', title: 'Plan updated' })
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
            return this.event({
                type: 'activity',
                title: getString(update, 'title') ?? 'Tool running',
            })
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

export class AcpProviderAdapter implements ProviderProcessAdapter {
    readonly provider: AiRuntimeProvider
    readonly capabilities: AiRuntimeCapabilitySnapshot

    constructor(
        private readonly configuration: AcpProviderAdapterConfiguration,
    ) {
        this.provider = configuration.provider
        this.capabilities = configuration.capabilities
    }

    createSession(context: ProviderLaunchContext): ProviderProtocolSession {
        return new AcpProtocolSession(context, this.configuration)
    }
}
