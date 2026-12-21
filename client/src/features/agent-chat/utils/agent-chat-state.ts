import type {
    AgentRun,
    AgentRunApproval,
    AgentRunArtifact,
    AgentRunEvent,
    AgentRunStreamMessage,
    AgentRunTextArtifactPayload,
} from '@app/common/features/agent-runs/types'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { JSONContent } from '@app/common/types/tiptap-json-content'

export type AgentChatConnectionStatus =
    | 'idle'
    | 'starting'
    | 'streaming'
    | 'reconnecting'
    | 'waiting_for_input'
    | 'waiting_for_approval'
    | 'waiting_for_billing'
    | 'cost_capture_failed'
    | 'completed'
    | 'error'

export type AgentChatTimelineItem =
    | {
          id: string
          type: 'user_message'
          text: string
          content?: JSONContent
          event: AgentRunEvent
      }
    | {
          id: string
          type: 'assistant_message'
          text: string
          content: JSONContent
      }
    | {
          id: string
          type: 'progress'
          event: AgentRunEvent
      }
    | {
          id: string
          type: 'tool_call'
          event: AgentRunEvent
      }
    | {
          id: string
          type: 'reference'
          event: AgentRunEvent
      }
    | {
          id: string
          type: 'approval'
          event: AgentRunEvent
      }
    | {
          id: string
          type: 'artifact'
          event: AgentRunEvent
      }
    | {
          id: string
          type: 'status'
          event: AgentRunEvent
      }
    | {
          id: string
          type: 'error'
          event: AgentRunEvent
      }

export interface AgentChatState {
    run?: AgentRun
    /** Local send time, retained while the runtime creates the authoritative run. */
    activityStartedAt?: string
    /** Local completion time for the active view; persisted runtime time is used after reload. */
    activityCompletedAt?: string
    connectionStatus: AgentChatConnectionStatus
    events: AgentRunEvent[]
    timeline: AgentChatTimelineItem[]
    assistantText: string
    assistantTextByRunId: Record<string, string>
    seenEventIds: Record<string, boolean>
    lastEventIndexByRunId: Record<string, number>
    lastEventIndex: number
    sessionStreamCursor?: string
    pendingApprovals: AgentRunApproval[]
    artifacts: AgentRunArtifact[]
    resolvedReferencesById: Record<string, AgentChatResolvedReference>
    error?: string
}

export interface AgentChatResolvedReference {
    contentEntityId: string
    clientReferenceId?: string
    kind?: string
    status: 'resolved' | 'saved'
    contentEntity?: ContentEntity
    isNew?: boolean
    eventId: string
}

export function createInitialAgentChatState(): AgentChatState {
    return {
        connectionStatus: 'idle',
        events: [],
        timeline: [],
        assistantText: '',
        assistantTextByRunId: {},
        seenEventIds: {},
        lastEventIndexByRunId: {},
        lastEventIndex: 0,
        sessionStreamCursor: undefined,
        pendingApprovals: [],
        artifacts: [],
        resolvedReferencesById: {},
    }
}

export function isAgentChatAcceptingPrompt(
    status: AgentChatConnectionStatus,
    pendingApprovals: AgentRunApproval[],
): boolean {
    return (
        pendingApprovals.length === 0 &&
        status !== 'starting' &&
        status !== 'streaming' &&
        status !== 'reconnecting' &&
        status !== 'waiting_for_approval' &&
        status !== 'waiting_for_billing' &&
        status !== 'cost_capture_failed'
    )
}

function getLaterIsoTimestamp(
    left: string | undefined,
    right: string | undefined,
): string | undefined {
    if (!left) return right
    if (!right) return left
    return Date.parse(right) > Date.parse(left) ? right : left
}

function getRunCursor(run: AgentRun): string {
    return run.updatedAt || run.createdAt
}

function isRunAtOrAfterCurrent(
    currentRun: AgentRun | undefined,
    nextRun: AgentRun,
): boolean {
    if (!currentRun) {
        return true
    }

    return (
        Date.parse(getRunCursor(nextRun)) >=
        Date.parse(getRunCursor(currentRun))
    )
}

function isCurrentRunEvent(
    state: AgentChatState,
    event: AgentRunEvent,
): boolean {
    return !state.run || state.run.id === event.agentRunId
}

function getPayloadString(
    payload: Record<string, unknown>,
    key: string,
): string | undefined {
    const value = payload[key]
    return typeof value === 'string' ? value : undefined
}

function getPayloadBoolean(
    payload: Record<string, unknown>,
    key: string,
): boolean | undefined {
    const value = payload[key]
    return typeof value === 'boolean' ? value : undefined
}

function getPayloadRecord(
    payload: Record<string, unknown>,
    key: string,
): Record<string, unknown> | undefined {
    const value = payload[key]
    return value != null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : undefined
}

function getPayloadContent(
    payload: Record<string, unknown>,
    key: string,
): JSONContent | undefined {
    const value = payload[key]
    return value != null && typeof value === 'object' && !Array.isArray(value)
        ? (value as JSONContent)
        : undefined
}

function getResolvedReferenceFromEvent(
    event: AgentRunEvent,
): AgentChatResolvedReference | undefined {
    if (
        event.eventType !== 'reference_resolved' &&
        event.eventType !== 'reference_saved'
    ) {
        return undefined
    }

    const contentEntityId = getPayloadString(event.payload, 'contentEntityId')
    if (!contentEntityId) {
        return undefined
    }

    const contentEntity = getPayloadRecord(event.payload, 'contentEntity') as
        | ContentEntity
        | undefined

    return {
        contentEntityId,
        clientReferenceId: getPayloadString(event.payload, 'clientReferenceId'),
        kind: getPayloadString(event.payload, 'kind'),
        status: event.eventType === 'reference_saved' ? 'saved' : 'resolved',
        contentEntity,
        isNew: getPayloadBoolean(event.payload, 'isNew'),
        eventId: event.id,
    }
}

function getResolvedReferenceLookupEntries(
    reference: AgentChatResolvedReference | undefined,
): Record<string, AgentChatResolvedReference> {
    if (!reference) {
        return {}
    }

    const entries: Record<string, AgentChatResolvedReference> = {
        [reference.contentEntityId]: reference,
    }
    if (reference.clientReferenceId) {
        entries[reference.clientReferenceId] = reference
    }

    return entries
}

function getGroupedResolvedReferenceLookupEntries(
    event: AgentRunEvent,
): Record<string, AgentChatResolvedReference> {
    const grouped = event.payload.contentEntities
    if (!Array.isArray(grouped)) {
        return getResolvedReferenceLookupEntries(
            getResolvedReferenceFromEvent(event),
        )
    }

    return grouped.reduce<Record<string, AgentChatResolvedReference>>(
        (entries, contentEntity) => {
            if (
                contentEntity == null ||
                typeof contentEntity !== 'object' ||
                Array.isArray(contentEntity) ||
                !('id' in contentEntity) ||
                typeof contentEntity.id !== 'string'
            ) {
                return entries
            }
            entries[contentEntity.id] = {
                contentEntityId: contentEntity.id,
                status: 'resolved',
                contentEntity: contentEntity as ContentEntity,
                eventId: event.id,
            }
            return entries
        },
        {},
    )
}

function isJsonContent(value: unknown): value is JSONContent {
    return (
        value != null &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        typeof (value as { type?: unknown }).type === 'string'
    )
}

function getArtifactTextPayload(
    artifact: AgentRunArtifact | undefined,
): AgentRunTextArtifactPayload | undefined {
    if (!artifact) {
        return undefined
    }

    const payload = artifact.payload
    if (
        typeof payload.text !== 'string' ||
        !isJsonContent(payload.contentJson)
    ) {
        return undefined
    }

    return {
        text: payload.text,
        contentJson: payload.contentJson,
    }
}

function createTextContent(text: string): JSONContent {
    const paragraphs = text.split(/\n{2,}/).map((paragraph) => paragraph.trim())
    return {
        type: 'doc',
        content: paragraphs.filter(Boolean).map((paragraph) => ({
            type: 'paragraph',
            content: [
                {
                    type: 'text',
                    text: paragraph,
                },
            ],
        })),
    }
}

function getProgressTextForRun(state: AgentChatState, runId: string): string {
    return state.events
        .filter(
            (event) =>
                event.agentRunId === runId &&
                event.eventType === 'message_delta' &&
                event.payload.kind !== 'response' &&
                event.payload.kind !== 'response_reset',
        )
        .map((event) => getPayloadString(event.payload, 'text') ?? '')
        .join('')
}

function getFinalArtifactText(params: {
    text: string
    progressText: string
}): string {
    const finalText =
        params.progressText && params.text.startsWith(params.progressText)
            ? params.text.slice(params.progressText.length).trimStart()
            : ''

    return finalText || params.text
}

function getConnectionStatusFromRunStatus(
    status: unknown,
): AgentChatConnectionStatus | undefined {
    switch (status) {
        case 'queued':
            return 'starting'
        case 'running':
            return 'streaming'
        case 'waiting_for_input':
            return 'waiting_for_input'
        case 'waiting_for_approval':
            return 'waiting_for_approval'
        case 'waiting_for_billing':
            return 'waiting_for_billing'
        case 'cost_capture_failed':
            return 'cost_capture_failed'
        case 'completed':
            return 'completed'
        case 'failed':
        case 'cancelled':
            return 'error'
        default:
            return undefined
    }
}

function getPendingApproval(
    event: AgentRunEvent,
): AgentRunApproval | undefined {
    const approval = event.payload.approval
    if (approval && typeof approval === 'object' && !Array.isArray(approval)) {
        return approval as AgentRunApproval
    }

    const approvalId = getPayloadString(event.payload, 'approvalId')
    if (!approvalId) return undefined

    return {
        id: approvalId,
        agentRunId: event.agentRunId,
        userId: event.userId,
        status: 'pending',
        requestedActions: Array.isArray(event.payload.actions)
            ? (event.payload.actions as AgentRunApproval['requestedActions'])
            : [],
        approvedActionIds: [],
        rejectedActionIds: [],
        createdAt: event.createdAt,
    }
}

function getArtifact(event: AgentRunEvent): AgentRunArtifact | undefined {
    const artifact = event.payload.artifact
    if (artifact && typeof artifact === 'object' && !Array.isArray(artifact)) {
        return artifact as AgentRunArtifact
    }

    const artifactId = getPayloadString(event.payload, 'artifactId')
    if (!artifactId) return undefined

    return {
        id: artifactId,
        agentRunId: event.agentRunId,
        userId: event.userId,
        payload: event.payload,
        createdAt: event.createdAt,
    }
}

function appendTimelineItem(
    state: AgentChatState,
    item: AgentChatTimelineItem,
): AgentChatState {
    return {
        ...state,
        timeline: [...state.timeline, item],
    }
}

function replaceAssistantMessageForRun(
    state: AgentChatState,
    runId: string,
    text: string,
    options: {
        content?: JSONContent
    } = {},
): AgentChatState {
    const itemId = `assistant-message:${runId}`
    const existingIndex = state.timeline.findIndex((item) => item.id === itemId)
    const assistantItem: AgentChatTimelineItem = {
        id: itemId,
        type: 'assistant_message',
        text,
        content: options.content ?? createTextContent(text),
    }

    if (existingIndex < 0) {
        return {
            ...state,
            timeline: [...state.timeline, assistantItem],
        }
    }

    return {
        ...state,
        timeline: state.timeline.map((item, index) =>
            index === existingIndex ? assistantItem : item,
        ),
    }
}

function hasPendingApproval(
    state: AgentChatState,
    approval: AgentRunApproval | undefined,
): boolean {
    return (
        approval != null &&
        state.pendingApprovals.some(
            (pendingApproval) => pendingApproval.id === approval.id,
        )
    )
}

function hasArtifact(
    state: AgentChatState,
    artifact: AgentRunArtifact | undefined,
): boolean {
    return (
        artifact != null &&
        state.artifacts.some((existing) => existing.id === artifact.id)
    )
}

function isReplayOnlyEvent(event: AgentRunEvent): boolean {
    return (
        event.id.startsWith('snapshot-') ||
        event.id.startsWith('session-replay-')
    )
}

export function applyAgentRunEvent(
    state: AgentChatState,
    event: AgentRunEvent,
): AgentChatState {
    if (state.seenEventIds[event.id]) {
        return state
    }

    const shouldAdvanceEventCursor = !isReplayOnlyEvent(event)
    let next: AgentChatState = {
        ...state,
        events: [...state.events, event],
        seenEventIds: {
            ...state.seenEventIds,
            [event.id]: true,
        },
        lastEventIndex: shouldAdvanceEventCursor
            ? event.eventIndex
            : state.lastEventIndex,
        lastEventIndexByRunId: shouldAdvanceEventCursor
            ? {
                  ...state.lastEventIndexByRunId,
                  [event.agentRunId]: event.eventIndex,
              }
            : state.lastEventIndexByRunId,
        sessionStreamCursor: shouldAdvanceEventCursor
            ? getLaterIsoTimestamp(state.sessionStreamCursor, event.createdAt)
            : state.sessionStreamCursor,
    }

    switch (event.eventType) {
        case 'activity':
            return next
        case 'user_message':
            return appendTimelineItem(next, {
                id: event.id,
                type: 'user_message',
                text: getPayloadString(event.payload, 'text') ?? '',
                content: getPayloadContent(event.payload, 'editorContentJson'),
                event,
            })
        case 'message_delta':
            if (
                event.payload.kind === 'response' ||
                event.payload.kind === 'response_reset'
            ) {
                return next
            }
            return appendTimelineItem(next, {
                id: event.id,
                type: 'progress',
                event,
            })
        case 'tool_call_started':
        case 'tool_call_completed':
            return appendTimelineItem(next, {
                id: event.id,
                type: 'tool_call',
                event,
            })
        case 'reference_resolved':
        case 'reference_saved': {
            return appendTimelineItem(
                {
                    ...next,
                    resolvedReferencesById: {
                        ...next.resolvedReferencesById,
                        ...getGroupedResolvedReferenceLookupEntries(event),
                    },
                },
                {
                    id: event.id,
                    type: 'reference',
                    event,
                },
            )
        }
        case 'input_requested': {
            const question =
                getPayloadString(event.payload, 'question') ??
                'Could you clarify what you want extracted?'
            return replaceAssistantMessageForRun(
                {
                    ...next,
                    ...(isCurrentRunEvent(next, event)
                        ? { connectionStatus: 'waiting_for_input' }
                        : {}),
                },
                event.agentRunId,
                question,
            )
        }
        case 'approval_requested': {
            const approval = getPendingApproval(event)
            if (hasPendingApproval(next, approval)) {
                return next
            }
            const shouldUpdateConnectionStatus = isCurrentRunEvent(next, event)
            return appendTimelineItem(
                {
                    ...next,
                    ...(shouldUpdateConnectionStatus
                        ? { connectionStatus: 'waiting_for_approval' }
                        : {}),
                    pendingApprovals: approval
                        ? [...next.pendingApprovals, approval]
                        : next.pendingApprovals,
                },
                {
                    id: event.id,
                    type: 'approval',
                    event,
                },
            )
        }
        case 'approval_decision': {
            const pendingApprovals = next.pendingApprovals.filter(
                (approval) =>
                    approval.id !==
                    getPayloadString(event.payload, 'approvalId'),
            )
            return appendTimelineItem(
                {
                    ...next,
                    ...(isCurrentRunEvent(next, event)
                        ? {
                              connectionStatus:
                                  pendingApprovals.length > 0
                                      ? 'waiting_for_approval'
                                      : 'reconnecting',
                          }
                        : {}),
                    pendingApprovals,
                },
                {
                    id: event.id,
                    type: 'approval',
                    event,
                },
            )
        }
        case 'artifact_created': {
            const artifact = getArtifact(event)
            const artifactAlreadyStored = hasArtifact(next, artifact)
            const rawArtifactTextPayload = getArtifactTextPayload(artifact)
            const progressText = getProgressTextForRun(next, event.agentRunId)
            const artifactText = rawArtifactTextPayload
                ? getFinalArtifactText({
                      text: rawArtifactTextPayload.text,
                      progressText,
                  })
                : undefined
            const artifactTextPayload =
                rawArtifactTextPayload && artifactText != null
                    ? {
                          ...rawArtifactTextPayload,
                          text: artifactText,
                          ...(artifactText !== rawArtifactTextPayload.text
                              ? { contentJson: createTextContent(artifactText) }
                              : {}),
                      }
                    : undefined
            next = {
                ...next,
                artifacts:
                    artifact && !artifactAlreadyStored
                        ? [...next.artifacts, artifact]
                        : next.artifacts,
            }
            if (artifactTextPayload) {
                next = replaceAssistantMessageForRun(
                    next,
                    event.agentRunId,
                    artifactTextPayload.text,
                    {
                        content: artifactTextPayload.contentJson,
                    },
                )
            }
            if (artifactAlreadyStored) {
                return next
            }
            return appendTimelineItem(next, {
                id: event.id,
                type: 'artifact',
                event,
            })
        }
        case 'completed':
            return appendTimelineItem(
                {
                    ...next,
                    ...(isCurrentRunEvent(next, event)
                        ? { connectionStatus: 'completed' }
                        : {}),
                },
                {
                    id: event.id,
                    type: 'status',
                    event,
                },
            )
        case 'error':
            return appendTimelineItem(
                {
                    ...next,
                    ...(isCurrentRunEvent(next, event)
                        ? {
                              connectionStatus: 'error',
                              error:
                                  getPayloadString(event.payload, 'message') ??
                                  'Agent run failed',
                          }
                        : {}),
                },
                {
                    id: event.id,
                    type: 'error',
                    event,
                },
            )
        case 'status': {
            const connectionStatus = getConnectionStatusFromRunStatus(
                event.payload.status,
            )
            return appendTimelineItem(
                {
                    ...next,
                    ...(connectionStatus && isCurrentRunEvent(next, event)
                        ? { connectionStatus }
                        : {}),
                },
                {
                    id: event.id,
                    type: 'status',
                    event,
                },
            )
        }
        default:
            return appendTimelineItem(next, {
                id: event.id,
                type: 'status',
                event,
            })
    }
}

export function applyAgentRunStreamMessage(
    state: AgentChatState,
    message: AgentRunStreamMessage,
): AgentChatState {
    if (message.heartbeat) {
        return state
    }

    const shouldUseRun =
        message.run != null && isRunAtOrAfterCurrent(state.run, message.run)
    let next =
        shouldUseRun && message.run
            ? {
                  ...state,
                  run: message.run,
                  activityStartedAt:
                      state.activityStartedAt ??
                      message.run.startedAt ??
                      message.run.createdAt,
                  connectionStatus:
                      getConnectionStatusFromRunStatus(message.run.status) ??
                      state.connectionStatus,
                  sessionStreamCursor: getLaterIsoTimestamp(
                      getLaterIsoTimestamp(
                          state.sessionStreamCursor,
                          message.run.createdAt,
                      ),
                      message.run.updatedAt,
                  ),
              }
            : state

    if (message.event) {
        next = applyAgentRunEvent(next, message.event)
    }

    if (message.referenceContext) {
        const resolvedReferencesById = {
            ...next.resolvedReferencesById,
        }
        for (const contentEntity of message.referenceContext.contentEntities) {
            resolvedReferencesById[contentEntity.id] = {
                contentEntityId: contentEntity.id,
                status: 'resolved',
                contentEntity,
                eventId: `stream:${message.referenceContext.runId}:${contentEntity.id}`,
            }
        }
        next = { ...next, resolvedReferencesById }
    }

    return next
}
