import type { AiRuntimeJsonObject, AiRuntimeJsonValue } from './json'
import type {
    AiRuntimeCapabilitySnapshot,
    AiRuntimeConnection,
    AiRuntimeProvider,
    AiRuntimeSessionStateMode,
} from './providers'
import type { AiRuntimeCitation, AiRuntimeSourcePacket } from './sources'

export const AI_RUNTIME_TASK_KINDS = [
    'chat',
    'voice_rewrite',
    'auto_tagging',
    'content_summary',
] as const

export type AiRuntimeTaskKind = (typeof AI_RUNTIME_TASK_KINDS)[number]

export interface AiRuntimeTaskSelection {
    connection: AiRuntimeConnection
    modelId: string | null
}

export interface AiRuntimeTaskPreference {
    taskKind: AiRuntimeTaskKind
    connectionId: string | null
    modelId?: string | null
    betaEnabled: boolean
    updatedAt: string
}

export type AiExecutionStatus =
    | 'queued'
    | 'starting'
    | 'running'
    | 'waiting_for_input'
    | 'waiting_for_approval'
    | 'waiting_for_authentication'
    | 'waiting_for_quota'
    | 'checkpointing'
    | 'completed'
    | 'failed'
    | 'cancelled'
    | 'interrupted'
    | 'outcome_unknown'

export type AiExecutionErrorCode =
    | 'authentication_required'
    | 'credentials_invalid'
    | 'quota_exhausted'
    | 'rate_limited'
    | 'provider_unavailable'
    | 'runtime_incompatible'
    | 'session_unrecoverable'
    | 'session_conflict'
    | 'restart_superseded'
    | 'connection_revoked'
    | 'invalid_result'
    | 'approval_expired'
    | 'execution_timeout'
    | 'tool_failed'
    | 'mcp_failed'
    | 'state_checkpoint_failed'
    | 'outcome_unknown'
    | 'cancelled'
    | 'internal_error'

export interface AiExecutionError {
    code: AiExecutionErrorCode
    message: string
    retryable: boolean
    providerCode?: string
    details?: AiRuntimeJsonObject
}

export interface AiExecutionSessionBinding {
    id: string
    userId: string
    connectionId: string
    memexThreadId?: string
    taskKey?: string
    provider: AiRuntimeProvider
    providerAccountId?: string
    nativeSessionId?: string
    nativeThreadId?: string
    stateMode: AiRuntimeSessionStateMode
    stateGeneration: number
    stateBundleId?: string
    stateBundleChecksum?: string
    workspaceId?: string
    conversationRevision?: number
    runtimeVersion: string
    adapterVersion: string
    capabilities: AiRuntimeCapabilitySnapshot
    createdAt: string
    updatedAt: string
}

export type AiExecutionInput =
    | {
          type: 'text'
          text: string
      }
    | {
          type: 'structured'
          value: AiRuntimeJsonValue
      }

export interface AiExecutionInstructionProfile {
    id: string
    version: string
    instructions: string
}

export type AiExecutionResultContract =
    | {
          type: 'text'
      }
    | {
          type: 'json'
          schemaName: string
          schema: AiRuntimeJsonObject
      }

export type AiRuntimeToolApprovalPolicy =
    | 'never'
    | 'provider_default'
    | 'writes_and_external'
    | 'always'

export interface AiRuntimeToolPolicy {
    approval: AiRuntimeToolApprovalPolicy
    allowedToolNames?: string[]
    deniedToolNames?: string[]
}

export interface AiRuntimeMcpServerConfig {
    id: string
    name: string
    transport: 'http' | 'stdio'
    url?: string
    command?: string
    args?: string[]
    enabled: boolean
    grantedScopes?: string[]
    metadata?: AiRuntimeJsonObject
}

export interface AiRuntimeMcpPolicy {
    memexGatewayEnabled: boolean
    servers: AiRuntimeMcpServerConfig[]
}

export interface AiRuntimeWorkspaceFile {
    path: string
    content?: string
    sourcePacketId?: string
    mimeType?: string
    digest?: string
}

export interface AiRuntimeWorkspaceManifest {
    files: AiRuntimeWorkspaceFile[]
}

export interface AiConversationRestart {
    messageId: string
    expectedRevision?: number
}

/** A saved turn of the chat, as text. */
export interface AiExecutionConversationTurn {
    role: 'user' | 'assistant'
    text: string
}

export interface AiExecutionRequest {
    version: 1
    executionId: string
    userId: string
    connectionId: string
    sessionBindingId?: string
    expectedStateGeneration?: number
    conversationRestart?: AiConversationRestart
    /**
     * Earlier turns of the chat that the provider session has not seen, for
     * example after the chat moved to another provider. Set by the runtime.
     */
    conversationHistory?: AiExecutionConversationTurn[]
    taskKind: AiRuntimeTaskKind
    input: AiExecutionInput
    instructionProfile: AiExecutionInstructionProfile
    sourcePackets: AiRuntimeSourcePacket[]
    sourceEffectsProtocolVersion?: AiExecutionSourceEffectsProtocolVersion
    workspace: AiRuntimeWorkspaceManifest
    toolPolicy: AiRuntimeToolPolicy
    mcpPolicy: AiRuntimeMcpPolicy
    resultContract: AiExecutionResultContract
    metadata?: AiRuntimeJsonObject
}

/** Feature callers may delegate provider-connection selection to the runtime. */
export type AiExecutionStartRequest = Omit<
    AiExecutionRequest,
    'connectionId'
> & {
    connectionId?: string
}

export interface AiExecution {
    id: string
    userId: string
    connectionId: string
    sessionBindingId?: string
    provider: AiRuntimeProvider
    taskKind: AiRuntimeTaskKind
    status: AiExecutionStatus
    request: AiExecutionRequest
    capabilities: AiRuntimeCapabilitySnapshot
    lastEventSequence: number
    result?: AiExecutionResult
    error?: AiExecutionError
    createdAt: string
    startedAt?: string
    finishedAt?: string
    updatedAt: string
}

export interface AiExecutionUsage {
    inputTokens?: number
    outputTokens?: number
    cachedInputTokens?: number
    providerReportedCost?: number
    currency?: string
    metadata?: AiRuntimeJsonObject
}

export interface AiExecutionArtifact {
    id: string
    executionId: string
    type: string
    title: string
    mimeType?: string
    text?: string
    payload?: AiRuntimeJsonValue
    storageObjectId?: string
    createdAt: string
    metadata?: AiRuntimeJsonObject
}

export interface AiExecutionStateChanges {
    contentEntityIds?: string[]
    contentProcessingRequestIds?: string[]
    tagEntityIds?: string[]
    metadata?: AiRuntimeJsonObject
}

export const AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION = 1 as const

export type AiExecutionSourceEffectsProtocolVersion =
    typeof AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION

export interface AiExecutionSourceEffect {
    protocolVersion: AiExecutionSourceEffectsProtocolVersion
    contentEntityIds: string[]
    contentProcessingRequestIds: string[]
}

export function parseAiExecutionSourceEffectsProtocolVersion(
    value: unknown,
): AiExecutionSourceEffectsProtocolVersion {
    if (value !== AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION) {
        throw new Error(
            `Unsupported AI execution source-effects protocol version ${String(value)}`,
        )
    }
    return AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION
}

export interface AiExecutionToolCall {
    id: string
    name: string
    title?: string
    input?: AiRuntimeJsonValue
    providerToolName?: string
    mcpServerId?: string
}

export interface AiExecutionToolResult {
    toolCallId: string
    status: 'completed' | 'failed' | 'cancelled' | 'unknown'
    output?: AiRuntimeJsonValue
    error?: AiExecutionError
    stateChanges?: AiExecutionStateChanges
}

export interface AiExecutionApprovalRequest {
    id: string
    toolCallId?: string
    title: string
    description?: string
    action: AiRuntimeJsonValue
    expiresAt?: string
    metadata?: AiRuntimeJsonObject
}

export type AiExecutionApprovalStatus =
    | 'pending'
    | 'approved'
    | 'rejected'
    | 'expired'

export interface AiExecutionApprovalDecision {
    approvalId: string
    decision: 'approved' | 'rejected'
    decidedByUserId: string
    decidedAt: string
}

export interface AiExecutionInputRequest {
    id: string
    question: string
    details?: string
    metadata?: AiRuntimeJsonObject
}

export type AiExecutionEventPayload =
    | {
          type: 'status'
          status: AiExecutionStatus
          message?: string
      }
    | {
          type: 'user_message'
          messageId: string
          input: AiExecutionInput
      }
    | {
          type: 'message_delta'
          messageId: string
          text: string
          phase?: 'commentary' | 'final_answer'
      }
    | {
          type: 'message_completed'
          messageId: string
          text: string
          phase?: 'commentary' | 'final_answer'
      }
    | {
          /**
           * The answer text streamed so far was not the final answer (for
           * example text before a tool call) and must be cleared.
           */
          type: 'message_reset'
          messageId: string
      }
    | {
          /**
           * Reasoning text the provider itself exposes for display (for
           * example a reasoning summary or visible thinking). Never derived
           * from hidden provider state.
           */
          type: 'reasoning_delta'
          messageId: string
          text: string
      }
    | {
          type: 'activity'
          title: string
          detail?: string
          attention?: boolean
      }
    | {
          type: 'tool_call_started'
          toolCall: AiExecutionToolCall
      }
    | {
          type: 'tool_call_completed'
          result: AiExecutionToolResult
      }
    | {
          type: 'source_effect'
          effect: AiExecutionSourceEffect
      }
    | {
          type: 'approval_requested'
          approval: AiExecutionApprovalRequest
      }
    | {
          type: 'approval_decided'
          decision: AiExecutionApprovalDecision
      }
    | {
          type: 'input_requested'
          request: AiExecutionInputRequest
      }
    | {
          type: 'citation'
          citation: AiRuntimeCitation
      }
    | {
          type: 'artifact_created'
          artifact: AiExecutionArtifact
      }
    | {
          type: 'usage'
          usage: AiExecutionUsage
      }
    | {
          type: 'checkpoint_created'
          stateGeneration: number
          stateBundleId?: string
          nativeSessionId?: string
          nativeThreadId?: string
      }
    | {
          type: 'completed'
          result: AiExecutionResult
      }
    | {
          type: 'error'
          error: AiExecutionError
      }

export type AiExecutionEvent = AiExecutionEventPayload & {
    version: 1
    id: string
    executionId: string
    sequence: number
    occurredAt: string
    provider: AiRuntimeProvider
}

export type AiExecutionOutput =
    | {
          type: 'text'
          text: string
      }
    | {
          type: 'structured'
          value: AiRuntimeJsonValue
      }

export interface AiExecutionResult {
    version: 1
    executionId: string
    status: 'completed'
    output: AiExecutionOutput
    citations: AiRuntimeCitation[]
    artifacts: AiExecutionArtifact[]
    stateChanges: AiExecutionStateChanges
    usage?: AiExecutionUsage
    nativeSessionId?: string
    nativeThreadId?: string
    committedStateGeneration?: number
    providerMetadata?: AiRuntimeJsonObject
}

export type AiExecutionControlCommand =
    | {
          type: 'cancel'
          requestedAt: string
      }
    | {
          type: 'steer'
          text: string
          requestedAt: string
      }
    | {
          type: 'provide_input'
          inputRequestId: string
          input: AiExecutionInput
          requestedAt: string
      }
    | {
          type: 'decide_approval'
          decision: AiExecutionApprovalDecision
      }
