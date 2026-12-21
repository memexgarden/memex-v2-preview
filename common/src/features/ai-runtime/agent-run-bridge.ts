import type {
    AgentRun,
    AgentRunEvent,
    AgentRunStatus,
    AgentWriteActionProposal,
} from '../agent-runs/types'
import type {
    AiExecution,
    AiExecutionEvent,
    AiExecutionStatus,
} from './executions'
import { extractStoredReferenceIds } from '../ai-chat/utils/reference-tokens'

export function toAgentRunStatus(status: AiExecutionStatus): AgentRunStatus {
    switch (status) {
        case 'queued':
        case 'starting':
            return 'queued'
        case 'running':
        case 'checkpointing':
            return 'running'
        case 'waiting_for_input':
            return 'waiting_for_input'
        case 'waiting_for_approval':
            return 'waiting_for_approval'
        case 'completed':
            return 'completed'
        case 'cancelled':
            return 'cancelled'
        case 'waiting_for_authentication':
        case 'waiting_for_quota':
        case 'failed':
        case 'interrupted':
        case 'outcome_unknown':
            return 'failed'
    }
}

function getExecutionPrompt(execution: AiExecution): string {
    return execution.request.input.type === 'text'
        ? execution.request.input.text
        : JSON.stringify(execution.request.input.value)
}

function toRecord(value: unknown): Record<string, unknown> {
    return value != null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : { value }
}

export function toAgentRun(execution: AiExecution): AgentRun {
    const model = execution.request.metadata?.model
    const thinkingLevel = execution.request.metadata?.thinkingLevel
    const memexThreadId = execution.request.metadata?.memexThreadId
    const output = execution.result?.output

    return {
        id: execution.id,
        userId: execution.userId,
        status: toAgentRunStatus(execution.status),
        input: {
            prompt: getExecutionPrompt(execution),
            executionMode: 'agent',
            persistence: 'persist',
            ...(typeof memexThreadId === 'string'
                ? {
                      targetThread: {
                          id: memexThreadId,
                          type: 'chatThread',
                      } as const,
                  }
                : {}),
            options: {
                provider: execution.provider,
                connectionId: execution.connectionId,
                ...(typeof model === 'string' ? { model } : {}),
                ...(typeof thinkingLevel === 'string' ? { thinkingLevel } : {}),
            },
        },
        visibleState: {
            provider: execution.provider,
            connectionId: execution.connectionId,
            ...(typeof model === 'string' ? { modelId: model } : {}),
            ...(typeof thinkingLevel === 'string' ? { thinkingLevel } : {}),
        },
        ...(output
            ? {
                  output:
                      output.type === 'text'
                          ? { text: output.text }
                          : { value: output.value },
              }
            : {}),
        ...(execution.error ? { error: execution.error.message } : {}),
        createdAt: execution.createdAt,
        updatedAt: execution.updatedAt,
        ...(execution.startedAt ? { startedAt: execution.startedAt } : {}),
        ...(execution.finishedAt ? { completedAt: execution.finishedAt } : {}),
    }
}

function toApprovalAction(
    execution: AiExecution,
    event: Extract<AiExecutionEvent, { type: 'approval_requested' }>,
): AgentWriteActionProposal {
    const action = toRecord(event.approval.action)
    return {
        actionId: event.approval.id,
        toolName: event.approval.toolCallId ?? 'provider_runtime',
        operation: 'external_export',
        title: event.approval.title,
        payload: action,
        payloadPreview: action,
        metadata: {
            provider: execution.provider,
            ...(event.approval.description
                ? { description: event.approval.description }
                : {}),
        },
    }
}

export function toAgentRunEvent(
    execution: AiExecution,
    event: AiExecutionEvent,
): AgentRunEvent | null {
    let eventType: AgentRunEvent['eventType']
    let payload: AgentRunEvent['payload']

    switch (event.type) {
        case 'status':
            eventType = 'status'
            payload = {
                status: toAgentRunStatus(event.status),
                providerStatus: event.status,
                ...(event.message ? { message: event.message } : {}),
            }
            break
        case 'user_message':
            eventType = 'user_message'
            payload = {
                text:
                    event.input.type === 'text'
                        ? event.input.text
                        : JSON.stringify(event.input.value),
            }
            break
        case 'message_delta':
        case 'message_completed':
        case 'message_reset':
        case 'reasoning_delta':
        case 'usage':
            return null
        case 'activity':
            eventType = 'message_delta'
            payload = {
                kind: 'progress',
                text: event.detail
                    ? `${event.title}: ${event.detail}`
                    : event.title,
                activity: {
                    kind: 'action_started',
                    title: event.title,
                    ...(event.detail ? { detail: event.detail } : {}),
                    ...(event.attention != null
                        ? { attention: event.attention }
                        : {}),
                },
            }
            break
        case 'tool_call_started':
            eventType = 'tool_call_started'
            payload = {
                toolCallId: event.toolCall.id,
                toolName: event.toolCall.name,
                actionTitle: event.toolCall.title ?? event.toolCall.name,
                input: event.toolCall.input,
                toolInvocation: {
                    toolCallId: event.toolCall.id,
                    toolName: event.toolCall.name,
                    state: 'input-available',
                    input: event.toolCall.input,
                },
            }
            break
        case 'tool_call_completed':
            eventType = 'tool_call_completed'
            payload = {
                toolCallId: event.result.toolCallId,
                ok: event.result.status === 'completed',
                output: event.result.output,
                error: event.result.error?.message,
                stateChanges: event.result.stateChanges,
                toolInvocation: {
                    toolCallId: event.result.toolCallId,
                    state:
                        event.result.status === 'completed'
                            ? 'output-available'
                            : 'output-error',
                    output: event.result.output,
                },
            }
            break
        case 'source_effect': {
            const stateChanges = {
                contentEntityIds: event.effect.contentEntityIds,
                contentProcessingRequestIds:
                    event.effect.contentProcessingRequestIds,
            }
            eventType = 'activity'
            payload = {
                kind: 'source_effect',
                protocolVersion: event.effect.protocolVersion,
                stateChanges,
            }
            break
        }
        case 'approval_requested': {
            const action = toApprovalAction(execution, event)
            eventType = 'approval_requested'
            payload = {
                approvalId: event.approval.id,
                actions: [action],
                approval: {
                    id: event.approval.id,
                    agentRunId: execution.id,
                    userId: execution.userId,
                    status: 'pending',
                    requestedActions: [action],
                    approvedActionIds: [],
                    rejectedActionIds: [],
                    createdAt: event.occurredAt,
                },
            }
            break
        }
        case 'approval_decided':
            eventType = 'approval_decision'
            payload = {
                approvalId: event.decision.approvalId,
                decision: event.decision.decision,
            }
            break
        case 'input_requested':
            eventType = 'input_requested'
            payload = {
                inputRequestId: event.request.id,
                question: event.request.question,
                ...(event.request.details
                    ? { details: event.request.details }
                    : {}),
            }
            break
        case 'citation': {
            const source = execution.request.sourcePackets.find(
                (candidate) => candidate.id === event.citation.sourceId,
            )
            const metadataContentEntityId =
                event.citation.metadata?.contentEntityId
            const canonicalContentEntityId = event.citation.canonicalToken
                ? extractStoredReferenceIds(event.citation.canonicalToken)[0]
                : undefined
            const contentEntityId =
                source?.contentEntityId ??
                (typeof metadataContentEntityId === 'string'
                    ? metadataContentEntityId
                    : canonicalContentEntityId)
            if (!contentEntityId) return null
            eventType = 'reference_resolved'
            payload = {
                contentEntityId,
                clientReferenceId: event.citation.sourceId,
                kind: source?.type ?? 'memex_content',
                citation: event.citation,
            }
            break
        }
        case 'artifact_created':
            eventType = 'artifact_created'
            payload = {
                artifactId: event.artifact.id,
                artifact: {
                    id: event.artifact.id,
                    agentRunId: execution.id,
                    userId: execution.userId,
                    title: event.artifact.title,
                    payload: {
                        type: event.artifact.type,
                        ...(event.artifact.text
                            ? { text: event.artifact.text }
                            : {}),
                        ...(event.artifact.payload !== undefined
                            ? { value: event.artifact.payload }
                            : {}),
                    },
                    createdAt: event.artifact.createdAt,
                },
            }
            break
        case 'checkpoint_created':
            eventType = 'status'
            payload = {
                status: 'running',
                providerStatus: 'checkpointing',
                message: 'Saving progress',
                stateGeneration: event.stateGeneration,
            }
            break
        case 'completed':
            eventType = 'completed'
            payload = {
                result: event.result,
                stateChanges: event.result.stateChanges,
            }
            break
        case 'error':
            eventType = 'error'
            payload = {
                message: event.error.message,
                error: event.error.message,
                errorCode: event.error.code,
                retryable: event.error.retryable,
            }
            break
    }

    return {
        id: event.id,
        agentRunId: execution.id,
        userId: execution.userId,
        eventIndex: event.sequence,
        eventType,
        payload,
        createdAt: event.occurredAt,
    }
}
