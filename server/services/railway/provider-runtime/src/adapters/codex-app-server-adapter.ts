import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import type {
    ProviderFrameResult,
    ProviderLaunchContext,
    ProviderProtocolSession,
    ProviderProcessAdapter,
} from './provider-runtime-adapter'
import {
    getRecord,
    getString,
    getStringPreservingWhitespace,
    isProviderWebSearchEnabled,
} from './provider-runtime-adapter'
import type { AiExecutionApprovalDecision, AiExecution } from '../types'
import { AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID } from '../common-runtime-values'
import { buildCurrentTurn } from './prompt'
import { toHttpMcpServers } from './mcp'
import type { ProcessLaunchSpec } from '../execution/process-executor'
import { CodexSessionStateStorage } from '../storage/codex-session-state'
import { codexCapabilities } from './codex-capabilities'

const STEERING_RESPONSE_TIMEOUT_MS = 10_000

type CodexNativeApproval = {
    requestId: string | number
    responseKind: 'decision' | 'mcp_elicitation'
}

function getMcpToolFailureMessage(
    item: Record<string, unknown>,
): string | undefined {
    const directError = getRecord(item.error)
    const directMessage =
        getString(directError, 'message') ?? getString(item, 'error')
    if (directMessage) return directMessage

    const result = getRecord(item.result)
    const content = Array.isArray(result.content) ? result.content : []
    for (const entry of content) {
        const message = getString(getRecord(entry), 'text')
        if (message) return message
    }
    return undefined
}

export class CodexProtocolSession implements ProviderProtocolSession {
    readonly launchSpec: ProcessLaunchSpec
    // ChatGPT Codex labels each agent message as commentary or final answer.
    // Models behind OpenRouter send no label, so their text streams unlabelled.
    get classifiesMessagePhases(): boolean {
        return this.agentMessagePhases.size > 0
    }
    private readonly turnInput: string
    private threadId?: string
    private turnId?: string
    // Stop pressed before Codex returned the turn id: interrupt on turn start.
    private cancelRequested = false
    private readonly agentMessagePhases = new Map<
        string,
        'commentary' | 'final_answer'
    >()
    private readonly nativeApprovals = new Map<string, CodexNativeApproval>()
    private steeringReady = Promise.withResolvers<void>()
    private readonly pendingSteeringResponses = new Map<
        string,
        {
            resolve: () => void
            reject: (error: Error) => void
            timeout: ReturnType<typeof setTimeout>
        }
    >()

    constructor(private readonly context: ProviderLaunchContext) {
        this.turnInput = buildCurrentTurn(context.execution.request)
        this.launchSpec = {
            command: 'codex',
            // Memex injects MCP servers explicitly, so Codex does not need to
            // clone its plugin catalog into every disposable runtime home.
            args: [
                'app-server',
                // Provider runs must use the MCP servers injected for this
                // execution. Account-level ChatGPT apps are outside Memex's
                // source, auth, and citation lifecycle and can otherwise win
                // tool selection over the injected Memex gateway.
                '--disable',
                'apps',
                '--disable',
                'remote_plugin',
                '--disable',
                'plugins',
                // Codex runs as this server's own user, so every tool that
                // runs commands or reads files here stays off. Hosted web
                // search runs on OpenAI's side; Memex tools come over MCP.
                '--disable',
                'shell_tool',
                '--disable',
                'view_image',
                '--disable',
                'image_generation',
                '--disable',
                'multi_agent',
                '--disable',
                'hooks',
                '-c',
                'agents.enabled=false',
                '-c',
                isProviderWebSearchEnabled(context)
                    ? 'web_search="live"'
                    : 'web_search="disabled"',
            ],
            cwd: context.workspace,
            env: this.authEnv(context),
            initialMessages: [
                {
                    jsonrpc: '2.0',
                    id: 'initialize',
                    method: 'initialize',
                    params: {
                        clientInfo: {
                            name: 'memex-provider-runtime',
                            version: '0.0.1',
                        },
                    },
                },
            ],
        }
    }

    private authEnv(context: ProviderLaunchContext): Record<string, string> {
        // `none` gives Codex no local exec environment, which also removes
        // apply_patch, the one file tool that has no feature flag.
        return { CODEX_HOME: context.nativeHome, CODEX_EXEC_SERVER_URL: 'none' }
    }

    handleFrame(frame: unknown): ProviderFrameResult {
        const record = getRecord(frame)
        const method = getString(record, 'method')
        const params = getRecord(record.params)
        const result = getRecord(record.result)
        const responseError = getRecord(record.error)

        const responseId = typeof record.id === 'string' ? record.id : undefined
        const pendingSteer = responseId
            ? this.pendingSteeringResponses.get(responseId)
            : undefined
        if (responseId && pendingSteer) {
            clearTimeout(pendingSteer.timeout)
            this.pendingSteeringResponses.delete(responseId)
            if (Object.keys(responseError).length > 0) {
                pendingSteer.reject(
                    new Error(
                        getString(responseError, 'message') ??
                            'Codex rejected the steering message',
                    ),
                )
            } else {
                pendingSteer.resolve()
            }
            return { events: [] }
        }
        if (responseId && Object.keys(responseError).length > 0) {
            const message =
                getString(responseError, 'message') ??
                `Codex rejected the ${responseId} request`
            return this.error(
                message,
                /mcp/i.test(message) ? 'mcp_failed' : 'internal_error',
            )
        }
        if (record.id === 'initialize') {
            return { events: [], outboundMessages: [this.startThreadMessage()] }
        }
        if (record.id === 'thread') {
            const thread = getRecord(result.thread)
            this.threadId =
                getString(thread, 'id') ?? getString(result, 'threadId', 'id')
            if (!this.threadId) {
                return this.error('Codex did not return a thread id')
            }
            return {
                events: [],
                nativeSessionId: this.threadId,
                outboundMessages: [this.startTurnMessage(this.threadId)],
            }
        }
        if (record.id === 'turn') {
            const turn = getRecord(result.turn)
            this.turnId =
                getString(turn, 'id') ?? getString(result, 'turnId', 'id')
            if (!this.turnId) {
                return this.error('Codex did not return a turn id')
            }
            this.steeringReady.resolve()
            return {
                events: [],
                nativeExecutionId: this.turnId,
                outboundMessages: this.cancelRequested
                    ? [this.interruptMessage(this.threadId!, this.turnId)]
                    : undefined,
            }
        }

        if (method === 'item/agentMessage/delta') {
            const itemId = getString(params, 'itemId')
            if (!itemId) {
                return this.error(
                    'Codex returned an agent message delta without an item id',
                )
            }
            return this.event({
                type: 'message_delta',
                messageId: itemId,
                text:
                    getStringPreservingWhitespace(params, 'delta', 'text') ??
                    '',
                phase: this.agentMessagePhases.get(itemId),
            })
        }
        if (method === 'item/reasoning/summaryTextDelta') {
            // The reasoning summary Codex exposes for display, not raw reasoning.
            const itemId = getString(params, 'itemId') ?? 'reasoning'
            const summaryIndex = params.summaryIndex
            return this.event({
                type: 'reasoning_delta',
                messageId: `${itemId}:${typeof summaryIndex === 'number' ? summaryIndex : 0}`,
                text: getStringPreservingWhitespace(params, 'delta') ?? '',
            })
        }
        if (method === 'item/started' || method === 'item/completed') {
            const item = getRecord(params.item)
            const itemType = getString(item, 'type')
            if (itemType === 'commandExecution' || itemType === 'mcpToolCall') {
                const toolCallId = getString(item, 'id') ?? `tool:${Date.now()}`
                return method === 'item/started'
                    ? this.event({
                          type: 'tool_call_started',
                          toolCall: {
                              id: toolCallId,
                              name:
                                  getString(item, 'tool', 'name', 'command') ??
                                  itemType,
                              providerToolName: itemType,
                              input: item as never,
                          },
                      })
                    : this.event({
                          type: 'tool_call_completed',
                          result: {
                              toolCallId,
                              status: (() => {
                                  const status = getString(item, 'status')
                                  if (status === 'completed') {
                                      return 'completed' as const
                                  }
                                  if (status === 'failed') {
                                      return 'failed' as const
                                  }
                                  if (status === 'cancelled') {
                                      return 'cancelled' as const
                                  }
                                  return 'unknown' as const
                              })(),
                              output: item as never,
                              ...(getString(item, 'status') === 'completed'
                                  ? {}
                                  : {
                                        error: {
                                            code:
                                                itemType === 'mcpToolCall'
                                                    ? 'mcp_failed'
                                                    : 'tool_failed',
                                            message:
                                                getMcpToolFailureMessage(
                                                    item,
                                                ) ??
                                                `${getString(item, 'tool', 'name', 'command') ?? itemType} ended with status ${getString(item, 'status') ?? 'unknown'}`,
                                            retryable: false,
                                        },
                                    }),
                          },
                      })
            }
            if (itemType === 'agentMessage') {
                const itemId = getString(item, 'id')
                if (!itemId) {
                    return this.error(
                        'Codex returned an agent message without an item id',
                    )
                }
                const phase = getString(item, 'phase')
                if (phase === 'commentary' || phase === 'final_answer') {
                    this.agentMessagePhases.set(itemId, phase)
                }
                if (method === 'item/started') return { events: [] }
                return this.event({
                    type: 'message_completed',
                    messageId: itemId,
                    text: getStringPreservingWhitespace(item, 'text') ?? '',
                    phase: this.agentMessagePhases.get(itemId),
                })
            }
        }
        if (
            method === 'item/commandExecution/requestApproval' ||
            method === 'item/mcpToolCall/requestApproval'
        ) {
            const approvalId = randomUUID()
            if (
                typeof record.id === 'string' ||
                typeof record.id === 'number'
            ) {
                this.nativeApprovals.set(approvalId, {
                    requestId: record.id,
                    responseKind: 'decision',
                })
            }
            return this.event({
                type: 'approval_requested',
                approval: {
                    id: approvalId,
                    title: 'Codex requests approval',
                    action: params as never,
                    metadata: { nativeRequestId: String(record.id ?? '') },
                },
            })
        }
        if (method === 'mcpServer/elicitation/request') {
            const metadata = getRecord(params._meta)
            if (
                getString(metadata, 'codex_approval_kind') !== 'mcp_tool_call'
            ) {
                return this.error(
                    `Codex requested an unsupported MCP ${getString(params, 'mode') ?? 'form'} elicitation`,
                    'mcp_failed',
                )
            }
            if (
                typeof record.id !== 'string' &&
                typeof record.id !== 'number'
            ) {
                return this.error(
                    'Codex requested MCP tool approval without a request id',
                    'mcp_failed',
                )
            }
            const approvalId = randomUUID()
            this.nativeApprovals.set(approvalId, {
                requestId: record.id,
                responseKind: 'mcp_elicitation',
            })
            return this.event({
                type: 'approval_requested',
                approval: {
                    id: approvalId,
                    title:
                        getString(params, 'message') ??
                        'Codex requests MCP tool approval',
                    action: {
                        serverName: getString(params, 'serverName'),
                        toolDescription: getString(
                            metadata,
                            'tool_description',
                        ),
                        toolParams: metadata.tool_params,
                    } as never,
                    metadata: {
                        nativeRequestId: String(record.id),
                        nativeRequestKind: 'mcp_elicitation',
                    },
                },
            })
        }
        if (
            method === 'mcpServer/startupStatus/updated' &&
            getString(params, 'status') === 'failed'
        ) {
            const serverName = getString(params, 'name') ?? 'unknown'
            const detail = getString(params, 'error')
            return this.error(
                `Codex MCP server ${serverName} failed to start${
                    detail ? `: ${detail}` : ''
                }`,
                'mcp_failed',
            )
        }
        if (method === 'turn/completed') {
            const turn = getRecord(params.turn)
            const status = getString(turn, 'status')
            if (status !== 'completed') {
                const errorMessage = getString(getRecord(turn.error), 'message')
                return {
                    ...this.error(
                        errorMessage ??
                            `Codex turn ended with status ${status ?? 'unknown'}`,
                    ),
                    terminalStatus:
                        status === 'interrupted'
                            ? 'interrupted'
                            : status === 'cancelled'
                              ? 'cancelled'
                              : 'failed',
                }
            }
            return {
                events: [],
                terminalStatus: 'completed',
            }
        }
        if (method === 'error') {
            if (params.willRetry === true) {
                return { events: [] }
            }
            return this.error(
                getString(getRecord(params.error), 'message') ??
                    getString(params, 'message') ??
                    'Codex runtime error',
            )
        }
        return { events: [] }
    }

    encodeApproval(decision: AiExecutionApprovalDecision): unknown {
        const nativeApproval = this.nativeApprovals.get(decision.approvalId)
        if (nativeApproval?.responseKind === 'mcp_elicitation') {
            return {
                jsonrpc: '2.0',
                id: nativeApproval.requestId,
                result:
                    decision.decision === 'approved'
                        ? { action: 'accept', content: {} }
                        : { action: 'decline' },
            }
        }
        return {
            jsonrpc: '2.0',
            id: nativeApproval?.requestId ?? decision.approvalId,
            result: {
                decision:
                    decision.decision === 'approved' ? 'accept' : 'decline',
            },
        }
    }

    async prepareSteer(text: string) {
        await this.waitUntilSteeringReady()
        if (!this.threadId || !this.turnId) {
            throw new Error('Codex steering is not ready')
        }
        const requestId = `steer:${this.turnId}:${randomUUID()}`
        const {
            promise: accepted,
            resolve,
            reject,
        } = Promise.withResolvers<void>()
        const timeout = setTimeout(() => {
            this.pendingSteeringResponses.delete(requestId)
            reject(new Error('Codex did not acknowledge the steering message'))
        }, STEERING_RESPONSE_TIMEOUT_MS)
        timeout.unref()
        this.pendingSteeringResponses.set(requestId, {
            resolve,
            reject,
            timeout,
        })
        void accepted.catch(() => undefined)
        return {
            command: {
                jsonrpc: '2.0',
                id: requestId,
                method: 'turn/steer',
                params: {
                    threadId: this.threadId,
                    expectedTurnId: this.turnId,
                    input: [{ type: 'text', text }],
                },
            },
            accepted,
        }
    }

    private async waitUntilSteeringReady(): Promise<void> {
        if (this.turnId) return
        let timeout: ReturnType<typeof setTimeout> | undefined
        try {
            await Promise.race([
                this.steeringReady.promise,
                new Promise<void>((_resolve, reject) => {
                    timeout = setTimeout(
                        () =>
                            reject(
                                new Error(
                                    'Codex did not become ready for steering',
                                ),
                            ),
                        STEERING_RESPONSE_TIMEOUT_MS,
                    )
                    timeout.unref()
                }),
            ])
        } finally {
            if (timeout) clearTimeout(timeout)
        }
    }

    encodeCancel(_execution: AiExecution): unknown | undefined {
        if (!this.threadId || !this.turnId) {
            this.cancelRequested = true
            return undefined
        }
        return this.interruptMessage(this.threadId, this.turnId)
    }

    private interruptMessage(threadId: string, turnId: string): unknown {
        return {
            jsonrpc: '2.0',
            id: `cancel:${turnId}`,
            method: 'turn/interrupt',
            params: { threadId, turnId },
        }
    }

    private startThreadMessage(): unknown {
        const config = {
            // Model tool mode can override feature flags. Force the Memex
            // namespace to remain direct on starts and resumes. A dotted key,
            // because a `features` table would replace the --disable flags.
            'features.code_mode.direct_only_tool_namespaces': ['mcp__memex__'],
            mcp_servers: Object.fromEntries(
                toHttpMcpServers(
                    this.context.execution.request.mcpPolicy.servers,
                ).map((server) => [
                    server.id,
                    {
                        url: server.url,
                        http_headers: server.headers,
                        required: true,
                        ...(server.id === 'memex'
                            ? {
                                  enabled_tools: [
                                      'discover_actions',
                                      'read_action',
                                      'write_action',
                                  ],
                              }
                            : {}),
                        // The Memex gateway applies the action catalogue's
                        // authorization and approval policy for each resolved
                        // action, including the split read and write tools.
                        default_tools_approval_mode: 'approve',
                    },
                ]),
            ),
        }
        if (this.context.session.nativeSessionId) {
            return {
                jsonrpc: '2.0',
                id: 'thread',
                method: 'thread/resume',
                params: {
                    threadId: this.context.session.nativeSessionId,
                    cwd: this.context.workspace,
                    sandbox: 'read-only',
                    config,
                },
            }
        }
        return {
            jsonrpc: '2.0',
            id: 'thread',
            method: 'thread/start',
            params: {
                cwd: this.context.workspace,
                model:
                    this.getMetadataString('model') ===
                    AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID
                        ? undefined
                        : this.getMetadataString('model'),
                approvalPolicy: 'on-request',
                sandbox: 'read-only',
                config,
            },
        }
    }

    prepareFollowUpTurn(text: string): unknown | undefined {
        if (!this.threadId) return undefined
        this.turnId = undefined
        this.steeringReady = Promise.withResolvers<void>()
        return this.startTurnMessage(this.threadId, text)
    }

    private startTurnMessage(threadId: string, text = this.turnInput): unknown {
        const thinkingLevel = this.getMetadataString('thinkingLevel')
        const fastServiceTier =
            this.getMetadataString('speed') === 'fast'
                ? this.getMetadataString('fastServiceTier')
                : undefined
        return {
            jsonrpc: '2.0',
            id: 'turn',
            method: 'turn/start',
            params: {
                threadId,
                input: [{ type: 'text', text }],
                effort:
                    thinkingLevel === 'none' ||
                    thinkingLevel === 'minimal' ||
                    thinkingLevel === 'low' ||
                    thinkingLevel === 'medium' ||
                    thinkingLevel === 'high' ||
                    thinkingLevel === 'xhigh' ||
                    thinkingLevel === 'max'
                        ? thinkingLevel
                        : undefined,
                // The tier applies to later turns of the thread too, so a
                // standard turn clears the fast tier of a resumed thread.
                serviceTier: fastServiceTier ?? null,
                outputSchema:
                    this.context.execution.request.resultContract.type ===
                    'json'
                        ? this.context.execution.request.resultContract.schema
                        : undefined,
            },
        }
    }

    private event(
        event: ProviderFrameResult['events'][number],
    ): ProviderFrameResult {
        return { events: [event] }
    }

    private error(
        message: string,
        code: 'internal_error' | 'mcp_failed' = 'internal_error',
    ): ProviderFrameResult {
        return {
            events: [
                {
                    type: 'error',
                    error: {
                        code,
                        message,
                        retryable: false,
                    },
                },
            ],
            terminalStatus: 'failed',
        }
    }

    private getMetadataString(key: string): string | undefined {
        const value = this.context.execution.request.metadata?.[key]
        return typeof value === 'string' ? value : undefined
    }
}

export class CodexAppServerAdapter implements ProviderProcessAdapter {
    readonly provider = 'codex' as const
    readonly capabilities = codexCapabilities
    private readonly state = new CodexSessionStateStorage()

    constructor(private readonly command: string) {}

    createSession(context: ProviderLaunchContext): ProviderProtocolSession {
        if (context.session.nativeSessionId) {
            this.state.rebaseRolloutPaths(context.nativeHome)
        }
        // Homes saved while the shell was on may hold a planted config that
        // starts local MCP servers or exec environments. Memex needs neither.
        for (const file of ['config.toml', 'environments.toml']) {
            rmSync(join(context.nativeHome, file), { force: true })
        }
        const session = new CodexProtocolSession(context)
        session.launchSpec.command = this.command
        if (context.connection.authMode === 'api_key') {
            session.launchSpec.secretEnv = {
                OPENAI_API_KEY: context.credential,
            }
        }
        return session
    }
}
