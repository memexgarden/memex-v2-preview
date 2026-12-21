import type {
    AiExecution,
    AiExecutionApprovalDecision,
    AiRuntimeCapabilitySnapshot,
} from '../types'
import type { AiRuntimeJsonValue } from '@app/common/features/ai-runtime'
import { AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID } from '../common-runtime-values'
import type { ProcessLaunchSpec } from '../execution/process-executor'
import {
    museCommandId,
    museEnvironment,
    museInitialize,
    museRequest,
} from '../execution/muse-host'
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

const capabilities: AiRuntimeCapabilitySnapshot = {
    version: 1,
    provider: 'muse',
    runtimeVersion: '1.4.2-R4684.1',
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
    supportsLocalMcp: false,
    supportsNativeWeb: true,
    supportsShell: true,
    supportsFilesystem: true,
    supportsStructuredOutput: false,
}

class MuseProtocolSession implements ProviderProtocolSession {
    readonly launchSpec: ProcessLaunchSpec
    private sessionId?: string
    private turnId?: string
    private readonly items = new Map<string, string>()
    private readonly approvals = new Map<string, Record<string, unknown>>()
    private readonly approvalStages = new Map<string, string>()

    constructor(
        private readonly context: ProviderLaunchContext,
        command: string,
    ) {
        this.launchSpec = {
            command,
            args: ['serve', '--provider', 'meta'],
            cwd: context.workspace,
            env: museEnvironment(context.nativeHome),
            secretEnv:
                context.connection.authMode === 'api_key'
                    ? { META_API_KEY: context.credential }
                    : {},
            initialMessages: [museInitialize()],
        }
    }

    handleFrame(value: unknown): ProviderFrameResult {
        const frame = getRecord(value)
        const method = getString(frame, 'method')
        const params = getRecord(frame.params)
        const result = getRecord(frame.result)
        if (frame.error)
            return this.error(
                getString(getRecord(frame.error), 'message') ??
                    'Muse rejected the session request',
            )
        if (frame.id === 'initialize') {
            const servers = toHttpMcpServers(
                this.context.execution.request.mcpPolicy.servers,
            )
            if (
                servers.length &&
                (!Array.isArray(result.grantedCapabilities) ||
                    !result.grantedCapabilities.includes('sessionMcp'))
            )
                return this.error(
                    'This Muse runtime does not support session MCP servers',
                )
            const config = {
                mcpServers: Object.fromEntries(
                    servers.map((server) => [
                        server.id,
                        {
                            transport: 'streamableHttp',
                            url: server.url,
                            headers: server.headers,
                        },
                    ]),
                ),
            }
            const nativeSessionId = this.context.session.nativeSessionId
            const model = this.context.execution.request.metadata?.model
            return {
                events: [],
                outboundMessages: [
                    { jsonrpc: '2.0', method: 'initialized' },
                    museRequest(
                        'session',
                        nativeSessionId ? 'session/resume' : 'session/start',
                        {
                            commandId: museCommandId(),
                            ...(nativeSessionId
                                ? {
                                      sessionId: nativeSessionId,
                                      excludeItems: true,
                                  }
                                : {
                                      workspaceRoot: this.context.workspace,
                                      providerId: 'meta',
                                      approvalMode: 'promptUnmatched',
                                      ...(typeof model === 'string' &&
                                      model !==
                                          AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID
                                          ? { modelId: model }
                                          : {}),
                                  }),
                            config,
                        },
                    ),
                ],
            }
        }
        if (frame.id === 'session') {
            this.sessionId = getString(getRecord(result.session), 'sessionId')
            if (!this.sessionId)
                return this.error('Muse did not return a session ID')
            const model = this.context.execution.request.metadata?.model
            if (
                this.context.session.nativeSessionId &&
                typeof model === 'string' &&
                model !== AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID
            ) {
                return {
                    events: [],
                    nativeSessionId: this.sessionId,
                    outboundMessages: [
                        museRequest('model', 'session/setModel', {
                            commandId: museCommandId(),
                            sessionId: this.sessionId,
                            model: { providerId: 'meta', modelId: model },
                        }),
                    ],
                }
            }
            return this.startTurn()
        }
        if (frame.id === 'model') return this.startTurn()
        if (frame.id === 'turn') {
            this.turnId = getString(result, 'turnId')
            return { events: [], nativeSessionId: this.sessionId }
        }
        return this.handleNotification(frame, method, params)
    }

    private startTurn(): ProviderFrameResult {
        const thinkingLevel =
            this.context.execution.request.metadata?.thinkingLevel
        const efforts = [
            'none',
            'minimal',
            'low',
            'medium',
            'high',
            'xhigh',
            'max',
            'ultra',
        ]
        return {
            events: [],
            nativeSessionId: this.sessionId,
            outboundMessages: [
                museRequest('turn', 'turn/start', {
                    commandId: museCommandId(),
                    sessionId: this.sessionId,
                    workspaceRoots: [this.context.workspace],
                    input: [
                        {
                            type: 'text',
                            text: buildCurrentTurn(
                                this.context.execution.request,
                            ),
                        },
                    ],
                    ...(typeof thinkingLevel === 'string' &&
                    efforts.includes(thinkingLevel)
                        ? { reasoningEffort: thinkingLevel }
                        : {}),
                }),
            ],
        }
    }

    private handleNotification(
        frame: Record<string, unknown>,
        method: string | undefined,
        params: Record<string, unknown>,
    ): ProviderFrameResult {
        if (
            method === 'approval/request' ||
            method === 'approval/requested' ||
            method === 'approval/updated'
        ) {
            const nativeApprovalId = getString(params, 'approvalId')
            const stage = getRecord(params.currentRequirementId).sourceIndex
            if (!nativeApprovalId || typeof stage !== 'number')
                return this.error('Muse returned an invalid approval request')
            const stageKey = `${nativeApprovalId}:${stage}`
            const previousId = this.approvalStages.get(stageKey)
            const approvalId = previousId ?? museCommandId()
            const priorRequest = Array.from(this.approvals.values()).find(
                (request) => request.approvalId === nativeApprovalId,
            )
            const request = { ...priorRequest, ...params }
            this.approvalStages.set(stageKey, approvalId)
            this.approvals.set(approvalId, request)
            return {
                events: previousId
                    ? []
                    : [
                          {
                              type: 'approval_requested',
                              approval: {
                                  id: approvalId,
                                  toolCallId: getString(request, 'itemId'),
                                  title:
                                      getString(request, 'toolName') ??
                                      'Muse requests approval',
                                  action: request as never,
                              },
                          },
                      ],
                ...(frame.id != null
                    ? {
                          outboundMessages: [
                              { jsonrpc: '2.0', id: frame.id, result: {} },
                          ],
                      }
                    : {}),
            }
        }
        if (method === 'item/started' || method === 'item/completed') {
            const item = getRecord(params.item)
            const itemId = getString(item, 'itemId')
            const kind = getString(item, 'kind')
            if (!itemId || !kind) return { events: [] }
            this.items.set(itemId, kind)
            if (kind === 'agentMessage' && method === 'item/completed') {
                return {
                    events: [
                        {
                            type: 'message_completed',
                            messageId: itemId,
                            text:
                                getStringPreservingWhitespace(item, 'text') ??
                                '',
                        },
                    ],
                }
            }
            if (kind === 'toolCall') {
                if (method === 'item/started') {
                    return {
                        events: [
                            {
                                type: 'tool_call_started',
                                toolCall: {
                                    id: itemId,
                                    name:
                                        getString(item, 'tool') ?? 'Muse tool',
                                    input: this.toolInput(item),
                                },
                            },
                        ],
                    }
                }
                return {
                    events: [
                        {
                            type: 'tool_call_completed',
                            result: {
                                toolCallId: itemId,
                                status:
                                    item.status === 'completed'
                                        ? 'completed'
                                        : item.status === 'cancelled'
                                          ? 'cancelled'
                                          : 'failed',
                                output: getStringPreservingWhitespace(
                                    item,
                                    'visibleOutput',
                                ),
                                ...(item.failureReason
                                    ? {
                                          error: {
                                              code: 'internal_error',
                                              message:
                                                  getString(
                                                      item,
                                                      'failureReason',
                                                  ) ?? 'Muse tool failed',
                                              retryable: false,
                                          },
                                      }
                                    : {}),
                            },
                        },
                    ],
                }
            }
            return { events: [] }
        }
        if (
            method === 'item/delta' &&
            this.items.get(String(params.itemId)) === 'agentMessage' &&
            (params.field == null || params.field === 'text')
        ) {
            const text = getStringPreservingWhitespace(params, 'delta')
            return {
                events:
                    text === undefined
                        ? []
                        : [
                              {
                                  type: 'message_delta',
                                  messageId: String(params.itemId),
                                  text,
                              },
                          ],
            }
        }
        if (method === 'turn/completed') {
            if (params.terminal === 'failed') {
                const error = getRecord(params.error)
                return this.error(
                    error.kind === 'authRequired'
                        ? 'Muse connection requires authentication'
                        : (getString(error, 'message') ?? 'Muse turn failed'),
                )
            }
            if (
                params.terminal !== 'completed' &&
                params.terminal !== 'cancelled'
            )
                return this.error('Muse returned an unsupported turn outcome')
            const usage = getRecord(params.usage)
            return {
                events:
                    typeof usage.inputTokens === 'number'
                        ? [
                              {
                                  type: 'usage',
                                  usage: {
                                      inputTokens: usage.inputTokens,
                                      outputTokens:
                                          typeof usage.outputTokens === 'number'
                                              ? usage.outputTokens
                                              : undefined,
                                      cachedInputTokens:
                                          typeof usage.cachedTokens === 'number'
                                              ? usage.cachedTokens
                                              : undefined,
                                  },
                              },
                          ]
                        : [],
                nativeSessionId: this.sessionId,
                terminalStatus: params.terminal,
            }
        }
        if (method && frame.id != null)
            return {
                events: [],
                outboundMessages: [
                    {
                        jsonrpc: '2.0',
                        id: frame.id,
                        error: {
                            code: -32601,
                            message: 'Unsupported Muse host request',
                        },
                    },
                ],
            }
        return { events: [] }
    }

    encodeApproval(decision: AiExecutionApprovalDecision): unknown {
        const approval = this.approvals.get(decision.approvalId)
        const choices = Array.isArray(approval?.availableChoices)
            ? approval.availableChoices
            : []
        const choice = choices
            .map(getRecord)
            .find(
                (entry) =>
                    entry.decision ===
                    (decision.decision === 'approved' ? 'approved' : 'denied'),
            )
        if (!approval || !choice)
            throw new Error('Muse approval choice is no longer available')
        return museRequest(museCommandId(), 'approval/decide', {
            commandId: museCommandId(),
            sessionId: this.sessionId,
            approvalId: approval.approvalId,
            requirementId: approval.currentRequirementId,
            choiceId: choice.choiceId,
        })
    }

    async prepareSteer(): Promise<undefined> {
        return undefined
    }

    private toolInput(
        item: Record<string, unknown>,
    ): AiRuntimeJsonValue | undefined {
        const args = getStringPreservingWhitespace(item, 'args')
        if (args === undefined) return undefined
        try {
            return JSON.parse(args) as AiRuntimeJsonValue
        } catch {
            // MSP preserves malformed model-authored arguments verbatim.
            return args
        }
    }

    encodeCancel(_execution: AiExecution): unknown | undefined {
        if (!this.sessionId) return undefined
        return museRequest(museCommandId(), 'turn/cancel', {
            commandId: museCommandId(),
            sessionId: this.sessionId,
            turnId: this.turnId,
        })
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

export class MuseSessionAdapter implements ProviderProcessAdapter {
    readonly provider = 'muse' as const
    readonly capabilities = capabilities

    constructor(private readonly command: string) {}

    createSession(context: ProviderLaunchContext): ProviderProtocolSession {
        return new MuseProtocolSession(context, this.command)
    }
}
