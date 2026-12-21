import type { JSONContent } from '../../types/tiptap-json-content'
import type { AIModelSelection } from '../entitlements/types'
import type { SaveContentUnsavedReference } from '../page-interactions/cloud-functions/types'
import type { ContentEntity } from '../page-interactions/types'

export type AgentThreadTargetType = 'chatThread'

export type AgentRunStatus =
    | 'queued'
    | 'running'
    | 'waiting_for_input'
    | 'waiting_for_approval'
    | 'waiting_for_billing'
    | 'cost_capture_failed'
    | 'completed'
    | 'failed'
    | 'cancelled'

export const IN_PROGRESS_AGENT_RUN_STATUSES: ReadonlySet<AgentRunStatus> =
    new Set<AgentRunStatus>(['queued', 'running'])

export type AgentRunEventType =
    | 'status'
    | 'user_message'
    | 'message_delta'
    | 'activity'
    | 'tool_call_started'
    | 'tool_call_completed'
    | 'reference_resolved'
    | 'reference_saved'
    | 'artifact_created'
    | 'input_requested'
    | 'approval_requested'
    | 'approval_decision'
    | 'completed'
    | 'error'

export type AgentActivityKind =
    | 'queued'
    | 'action_started'
    | 'action_completed'
    | 'artifact_created'
    | 'approval_requested'
    | 'approval_decided'
    | 'input_requested'
    | 'run_completed'
    | 'run_failed'

export interface AgentActivityDescriptor {
    kind: AgentActivityKind
    title: string
    detail?: string
    attention?: boolean
}

export interface AgentRunStateChanges {
    contentEntityIds?: string[]
    tagEntityIds?: string[]
}

export interface AgentRunEventPayload extends Record<string, unknown> {
    activity?: AgentActivityDescriptor
    stateChanges?: AgentRunStateChanges
}

export type AgentRunApprovalStatus = 'pending' | 'approved' | 'rejected'

export type AgentWriteOperation =
    | 'save_content_by_url'
    | 'save_content_entity'
    | 'create_sharing_link'
    | 'external_send'
    | 'external_export'

export interface AgentWriteActionProposal {
    actionId: string
    toolName: string
    operation: AgentWriteOperation
    title: string
    payload: Record<string, unknown>
    payloadPreview: Record<string, unknown>
    metadata?: Record<string, unknown>
    referenceContentEntityIds?: string[]
}

export interface AgentRunInput {
    /** Defaults to user_action for historical interactive runs. */
    billingScope?: 'user_action' | 'content_entity_processing'
    /** Missing only on historical runs created before action billing. */
    userActionId?: string
    /** Missing only on historical runs created before action billing. */
    modelSelection?: AIModelSelection
    /** Stable job identifier for exempt content indexing and enrichment. */
    processingJobId?: string
    /** Optional explicit model used by the exempt content-processing job. */
    contentProcessingModelId?: string
    prompt: string
    /** Model execution backend. */
    executor?: AgentRunExecutor
    executionMode?: AgentRunExecutionMode
    purpose?: AgentRunPurpose
    persistence?: AgentRunPersistence
    editorContentJson?: JSONContent
    selectedContentIds?: string[]
    /** Zero-based visible conversation message whose branch is replaced by this run. */
    restartFromConversationMessageIndex?: number
    /** Request-scoped candidates that remain inert until the runtime selects them. */
    unsavedReferences?: SaveContentUnsavedReference[]
    respondingToInputRequest?: {
        runId: string
        question?: string
    }
    /** Trusted backend-only target for durable semantic run history. */
    targetThread?: {
        id: string
        type: AgentThreadTargetType
    }
    options?: Record<string, unknown>
}

export type AgentRunExecutionMode = 'agent' | 'direct'

export type AgentRunExecutor = {
    type: 'provider_runtime'
    connectionId: string
    modelId?: string
}

export type AgentRunPersistence = 'persist' | 'ephemeral'

export type AgentRunPurpose = 'general'

export interface AgentRunSteeringInput {
    userActionId: string
    modelSelection: AIModelSelection
    prompt: string
}

export type AgentRunSteeringResult =
    | {
          runId: string
          delivered: true
      }
    | {
          runId: string
          delivered: false
          reason: 'new_request'
      }

export interface AgentRun {
    id: string
    userId: string
    status: AgentRunStatus
    input: AgentRunInput
    visibleState: Record<string, unknown>
    output?: Record<string, unknown>
    error?: string
    createdAt: string
    updatedAt: string
    startedAt?: string
    completedAt?: string
}

export interface AgentRunEvent {
    id: string
    agentRunId: string
    userId: string
    eventIndex: number
    eventType: AgentRunEventType
    payload: AgentRunEventPayload
    createdAt: string
}

export interface AgentRunArtifact {
    id: string
    agentRunId: string
    userId: string
    title?: string
    payload: Record<string, unknown>
    createdAt: string
}

export interface AgentRunTextArtifactPayload extends Record<string, unknown> {
    text: string
    contentJson: JSONContent
}

export interface AgentRunApproval {
    id: string
    agentRunId: string
    userId: string
    status: AgentRunApprovalStatus
    requestedActions: AgentWriteActionProposal[]
    approvedActionIds: string[]
    rejectedActionIds: string[]
    decisionNote?: string
    createdAt: string
    decidedAt?: string
}

export interface StartAgentRunInput {
    input: AgentRunInput &
        (
            | {
                  billingScope?: 'user_action'
                  userActionId: string
                  modelSelection: AIModelSelection
              }
            | {
                  billingScope: 'content_entity_processing'
                  processingJobId: string
                  contentProcessingModelId?: string
              }
        )
    agentSessionId?: string
    /** Service-authenticated continuations may reuse an existing billing action. */
    reuseUserActionId?: boolean
}

export interface StartAgentRunOutput {
    run: AgentRun
}

export interface CreateAgentRunEventInput {
    agentRunId: string
    eventType: AgentRunEventType
    payload: AgentRunEventPayload
}

export interface AgentRunStreamMessage {
    /** Transport activity used to keep long preparation phases connected. */
    heartbeat?: true
    run?: AgentRun
    event?: AgentRunEvent
    /** Transport-only text; never persisted as an AgentRunEvent. */
    responseDelta?: {
        runId: string
        text?: string
        reset?: boolean
        kind?: 'response' | 'progress'
        toolActivityVersion?: number
    }
    /** Complete resolved reference cache sent before assistant text. */
    referenceContext?: {
        runId: string
        contentEntities: ContentEntity[]
    }
}

export interface AgentSessionSnapshot {
    sessionId: string
    runs: AgentRun[]
    eventsByRunId: Record<string, AgentRunEvent[]>
    artifactsByRunId?: Record<string, AgentRunArtifact[]>
    pendingApprovalsByRunId?: Record<string, AgentRunApproval[]>
}
