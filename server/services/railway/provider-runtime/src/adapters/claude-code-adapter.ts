import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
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
    provider: 'claude',
    runtimeVersion: '2.1.352',
    adapterVersion: '0.0.1',
    capturedAt: new Date().toISOString(),
    supportedAuthModes: ['subscription', 'api_key'],
    sessionStateMode: 'encrypted_bundle',
    supportsSessionResume: true,
    supportsSteering: true,
    cancellationMode: 'cooperative',
    approvalMode: 'live_process',
    supportsMcp: true,
    supportsRemoteMcp: true,
    supportsLocalMcp: true,
    supportsNativeWeb: true,
    supportsShell: false,
    supportsFilesystem: false,
    supportsStructuredOutput: true,
}

class ClaudeProtocolSession implements ProviderProtocolSession {
    readonly launchSpec: ProcessLaunchSpec
    private sessionId?: string
    private readonly nativeApprovalIds = new Map<string, string>()
    private reasoningSegment = 0

    constructor(private readonly context: ProviderLaunchContext) {
        const args = [
            '--print',
            '--verbose',
            '--input-format',
            'stream-json',
            '--output-format',
            'stream-json',
            '--include-partial-messages',
            '--permission-mode',
            'default',
            // The CLI runs as this server's own user, so no built-in tool
            // may run commands, read or write files, or fetch URLs from
            // here. WebSearch runs on Anthropic's side and is allowed without
            // a prompt, since nothing here answers Claude's permission
            // prompts; Memex tools come in over --mcp-config. Settings files
            // and other MCP configs are skipped, so a restored home cannot
            // add hooks or servers.
            ...(isProviderWebSearchEnabled(context)
                ? ['--tools', 'WebSearch', '--allowedTools', 'WebSearch']
                : ['--tools', '']),
            '--setting-sources=',
            '--strict-mcp-config',
            '--disable-slash-commands',
        ]
        const model = context.execution.request.metadata?.model
        if (
            typeof model === 'string' &&
            model !== AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID
        ) {
            args.push('--model', model)
        }
        const thinkingLevel = context.execution.request.metadata?.thinkingLevel
        if (
            thinkingLevel === 'low' ||
            thinkingLevel === 'medium' ||
            thinkingLevel === 'high' ||
            thinkingLevel === 'xhigh' ||
            thinkingLevel === 'max'
        ) {
            args.push('--effort', thinkingLevel)
        }
        // Fast mode is a Claude Code setting; --settings applies even though
        // --setting-sources= skips the settings files.
        if (context.execution.request.metadata?.speed === 'fast') {
            args.push('--settings', JSON.stringify({ fastMode: true }))
        }
        if (context.session.nativeSessionId) {
            args.push('--resume', context.session.nativeSessionId)
        }
        if (context.execution.request.resultContract.type === 'json') {
            args.push(
                '--json-schema',
                JSON.stringify(context.execution.request.resultContract.schema),
            )
        }
        // Claude expands ${VAR} in --mcp-config, which keeps header values such
        // as the run's MCP bearer out of argv.
        const headerEnv: Record<string, string> = {}
        const mcpServers = Object.fromEntries(
            toHttpMcpServers(context.execution.request.mcpPolicy.servers).map(
                (server, serverIndex) => [
                    server.id,
                    {
                        type: 'http',
                        url: server.url,
                        headers: Object.fromEntries(
                            Object.entries(server.headers).map(
                                ([name, value], headerIndex) => {
                                    const variable = `MEMEX_MCP_HEADER_${serverIndex}_${headerIndex}`
                                    headerEnv[variable] = value
                                    return [name, `\${${variable}}`]
                                },
                            ),
                        ),
                    },
                ],
            ),
        )
        if (Object.keys(mcpServers).length > 0) {
            args.push('--mcp-config', JSON.stringify({ mcpServers }))
        }
        this.launchSpec = {
            command: 'claude',
            args,
            cwd: context.workspace,
            env: {
                CLAUDE_CONFIG_DIR: context.nativeHome,
                ...(thinkingLevel === 'none'
                    ? { MAX_THINKING_TOKENS: '0' }
                    : {}),
            },
            secretEnv: headerEnv,
            initialMessages: [
                {
                    type: 'user',
                    message: {
                        role: 'user',
                        content: buildCurrentTurn(context.execution.request),
                    },
                    parent_tool_use_id: null,
                    session_id: context.session.nativeSessionId ?? '',
                },
            ],
        }
    }

    handleFrame(frame: unknown): ProviderFrameResult {
        const record = getRecord(frame)
        const type = getString(record, 'type')
        const sessionId = getString(record, 'session_id', 'sessionId')
        if (sessionId) this.sessionId = sessionId

        if (type === 'system' && getString(record, 'subtype') === 'init') {
            return { events: [], nativeSessionId: this.sessionId }
        }
        if (type === 'stream_event') {
            const event = getRecord(record.event)
            if (
                getString(event, 'type') === 'content_block_start' &&
                getString(getRecord(event.content_block), 'type') === 'thinking'
            ) {
                this.reasoningSegment += 1
            }
            if (getString(event, 'type') === 'content_block_delta') {
                const delta = getRecord(event.delta)
                // Claude's visible thinking, as the API streams it.
                const thinking =
                    getString(delta, 'type') === 'thinking_delta'
                        ? getStringPreservingWhitespace(delta, 'thinking')
                        : undefined
                if (thinking !== undefined) {
                    return this.event({
                        type: 'reasoning_delta',
                        messageId: `${this.context.execution.id}:reasoning:${this.reasoningSegment}`,
                        text: thinking,
                    })
                }
                const text =
                    getString(delta, 'type') === 'text_delta'
                        ? getStringPreservingWhitespace(delta, 'text')
                        : undefined
                if (text !== undefined) {
                    return this.event({
                        type: 'message_delta',
                        messageId: `${this.context.execution.id}:assistant`,
                        text,
                    })
                }
            }
        }
        if (type === 'assistant') {
            return this.normalizeAssistant(getRecord(record.message))
        }
        if (type === 'user') {
            return this.normalizeToolResults(getRecord(record.message))
        }
        if (type === 'control_request') {
            const request = getRecord(record.request)
            const approvalId = randomUUID()
            const nativeRequestId =
                getString(record, 'request_id') ?? approvalId
            this.nativeApprovalIds.set(approvalId, nativeRequestId)
            return this.event({
                type: 'approval_requested',
                approval: {
                    id: approvalId,
                    title:
                        getString(request, 'tool_name') ??
                        'Claude requests approval',
                    action: request as never,
                    metadata: {
                        nativeRequestId,
                    },
                },
            })
        }
        if (type === 'result') {
            const isError = record.is_error === true
            const subtype = getString(record, 'subtype')
            if (isError || (subtype != null && subtype !== 'success')) {
                const errors = Array.isArray(record.errors)
                    ? record.errors
                          .filter(
                              (error): error is string =>
                                  typeof error === 'string',
                          )
                          .join('\n')
                    : ''
                return this.error(
                    getString(record, 'result', 'error') ??
                        getString(getRecord(record.error), 'message') ??
                        (errors || undefined) ??
                        `Claude runtime ended with ${subtype ?? 'an error'}`,
                )
            }
            const result = getString(record, 'result')
            return {
                events: result
                    ? [
                          {
                              type: 'message_completed',
                              messageId: `${this.context.execution.id}:assistant`,
                              text: result,
                          },
                      ]
                    : [],
                nativeSessionId: this.sessionId,
                terminalStatus: 'completed',
            }
        }
        return { events: [] }
    }

    encodeApproval(decision: AiExecutionApprovalDecision): unknown {
        return {
            type: 'control_response',
            response: {
                subtype: 'success',
                request_id:
                    this.nativeApprovalIds.get(decision.approvalId) ??
                    decision.approvalId,
                response:
                    decision.decision === 'approved'
                        ? { behavior: 'allow' }
                        : { behavior: 'deny', message: 'Declined in Memex' },
            },
        }
    }

    async prepareSteer(text: string) {
        return {
            command: {
                type: 'user',
                message: { role: 'user', content: text },
                parent_tool_use_id: null,
                session_id: this.sessionId,
            },
        }
    }

    encodeCancel(_execution: AiExecution): unknown {
        return { type: 'control_request', request: { subtype: 'interrupt' } }
    }

    private normalizeAssistant(
        message: Record<string, unknown>,
    ): ProviderFrameResult {
        const blocks = Array.isArray(message.content) ? message.content : []
        const events: ProviderFrameResult['events'] = []
        for (const value of blocks) {
            const block = getRecord(value)
            const type = getString(block, 'type')
            if (type === 'text') {
                events.push({
                    type: 'message_completed',
                    messageId: `${this.context.execution.id}:assistant`,
                    text: getStringPreservingWhitespace(block, 'text') ?? '',
                })
            } else if (type === 'tool_use') {
                events.push({
                    type: 'tool_call_started',
                    toolCall: {
                        id: getString(block, 'id') ?? '',
                        name: getString(block, 'name') ?? 'tool',
                        input: getRecord(block.input) as never,
                    },
                })
            }
        }
        return { events, nativeSessionId: this.sessionId }
    }

    private normalizeToolResults(
        message: Record<string, unknown>,
    ): ProviderFrameResult {
        const blocks = Array.isArray(message.content) ? message.content : []
        const events: ProviderFrameResult['events'] = []
        for (const value of blocks) {
            const block = getRecord(value)
            if (getString(block, 'type') !== 'tool_result') continue
            events.push({
                type: 'tool_call_completed',
                result: {
                    toolCallId: getString(block, 'tool_use_id') ?? '',
                    status: block.is_error === true ? 'failed' : 'completed',
                    output: block.content as never,
                },
            })
        }
        return { events }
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
            nativeSessionId: this.sessionId,
            terminalStatus: 'failed',
        }
    }
}

export class ClaudeCodeAdapter implements ProviderProcessAdapter {
    readonly provider = 'claude' as const
    readonly capabilities = capabilities

    constructor(private readonly command: string) {}

    createSession(context: ProviderLaunchContext): ProviderProtocolSession {
        // Homes saved while local tools were on may hold planted commands,
        // skills, agents or plugins that run code. None of them are needed.
        for (const directory of ['commands', 'skills', 'agents', 'plugins']) {
            rmSync(join(context.nativeHome, directory), {
                recursive: true,
                force: true,
            })
        }
        const session = new ClaudeProtocolSession(context)
        session.launchSpec.command = this.command
        if (context.connection.authMode === 'api_key') {
            session.launchSpec.secretEnv = {
                ...session.launchSpec.secretEnv,
                ANTHROPIC_API_KEY: context.credential,
            }
        }
        return session
    }
}
