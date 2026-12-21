import type {
    ChatMessageEntity,
    ChatMessagePart,
    ChatThreadEntity,
    LegacyChatMessageEntity,
} from '@app/common/features/page-interactions/types'
import {
    getChatMessageEditorContent,
    getChatMessageMemexMetadata,
    getChatMessageOpenRouterMessage,
    getChatMessageText,
    isChatMessageRecord,
    isChatMessageToolResultState,
    isChatMessageConversationVisible,
} from '@app/common/features/ai-chat/utils/chat-thread-messages'
import type {
    AgentRun,
    AgentRunEvent,
    AgentRunEventType,
    AgentRunStatus,
} from '@app/common/features/agent-runs/types'
import type { JSONContent } from '@app/common/types/tiptap-json-content'
import {
    applyAgentRunEvent,
    applyAgentRunStreamMessage,
    createInitialAgentChatState,
    type AgentChatState,
} from './agent-chat-state'
import { convertMarkdownToEditorContent } from './markdown-to-editor-content'

const AGENT_RUN_EVENT_TYPES = new Set<AgentRunEventType>([
    'status',
    'user_message',
    'message_delta',
    'tool_call_started',
    'tool_call_completed',
    'reference_resolved',
    'reference_saved',
    'artifact_created',
    'input_requested',
    'approval_requested',
    'approval_decision',
    'completed',
    'error',
])

function createTextEditorContent(text: string): JSONContent {
    return {
        type: 'doc',
        content: convertMarkdownToEditorContent(text),
    }
}

function getViewMessageId(params: {
    message: ChatMessageEntity
    usedIds: Set<number>
    nextId: number
}): number {
    const legacyId = getChatMessageMemexMetadata(
        params.message,
    )?.legacy_message_id
    if (
        typeof legacyId === 'number' &&
        Number.isInteger(legacyId) &&
        legacyId > 0 &&
        !params.usedIds.has(legacyId)
    ) {
        return legacyId
    }

    let id = params.nextId
    while (params.usedIds.has(id)) {
        id += 1
    }
    return id
}

function toViewMessage(params: {
    message: ChatMessageEntity
    usedIds: Set<number>
    nextId: number
}): LegacyChatMessageEntity | null {
    const { message } = params
    if (!isChatMessageConversationVisible(message)) {
        return null
    }

    const memexMetadata = getChatMessageMemexMetadata(message)
    const storedOpenRouterMessage = getChatMessageOpenRouterMessage(message)
    const text = getChatMessageText(message)
    const editorContent = getChatMessageEditorContent(message)
    const isDraft = memexMetadata?.draft === true
    const viewRole = message.role === 'assistant' ? 'assistant' : 'user'

    if (!isDraft && !editorContent && !storedOpenRouterMessage && !text) {
        return null
    }

    const id = getViewMessageId(params)
    params.usedIds.add(id)

    return {
        id,
        persistedMessageId: message.id,
        content: editorContent ?? createTextEditorContent(text),
        ...(!isDraft
            ? {
                  llmMessage: storedOpenRouterMessage ?? {
                      role: viewRole,
                      content: text,
                  },
              }
            : {}),
        ...(memexMetadata?.ai_run ? { aiRun: memexMetadata.ai_run } : {}),
        ...(memexMetadata?.error ? { error: memexMetadata.error } : {}),
        ...(memexMetadata?.error_code
            ? { errorCode: memexMetadata.error_code }
            : {}),
    }
}

export function createChatThreadViewMessages(
    messages: readonly ChatMessageEntity[],
): LegacyChatMessageEntity[] {
    const viewMessages: LegacyChatMessageEntity[] = []
    const usedIds = new Set<number>()

    for (const message of messages) {
        const viewMessage = toViewMessage({
            message,
            usedIds,
            nextId: viewMessages.length + 1,
        })
        if (viewMessage) {
            viewMessages.push(viewMessage)
        }
    }

    return viewMessages
}

function getString(
    record: Record<string, unknown>,
    ...keys: string[]
): string | undefined {
    for (const key of keys) {
        const value = record[key]
        if (typeof value === 'string' && value.trim().length > 0) {
            return value
        }
    }
    return undefined
}

function getSignalEvent(params: {
    thread: ChatThreadEntity
    message: ChatMessageEntity
    part: ChatMessagePart
    eventIndex: number
}): AgentRunEvent | null {
    const event = isChatMessageRecord(params.part.event)
        ? params.part.event
        : params.part
    const rawEventType = getString(event, 'eventType', 'event_type')
    if (
        !rawEventType ||
        !AGENT_RUN_EVENT_TYPES.has(rawEventType as AgentRunEventType)
    ) {
        return null
    }

    const payload = isChatMessageRecord(event.payload) ? event.payload : {}
    const currentExecution = params.thread.agent_state.current_execution

    return {
        id:
            getString(event, 'id', 'eventId', 'event_id') ??
            `session-replay-signal:${params.message.id}:${params.eventIndex}`,
        agentRunId:
            getString(event, 'agentRunId', 'agent_run_id', 'runId', 'run_id') ??
            currentExecution?.id ??
            params.thread.id,
        userId:
            getString(event, 'userId', 'user_id') ??
            (typeof params.thread.user_id === 'string'
                ? params.thread.user_id
                : ''),
        eventIndex: params.eventIndex,
        eventType: rawEventType as AgentRunEventType,
        payload,
        createdAt:
            getString(event, 'createdAt', 'created_at') ??
            params.message.createdAt,
    }
}

function getToolInvocation(
    part: ChatMessagePart,
): Record<string, unknown> | null {
    if (isChatMessageRecord(part.toolInvocation)) {
        return part.toolInvocation
    }

    if (
        part.type === 'tool-call' ||
        part.type === 'tool-result' ||
        part.type.startsWith('tool-')
    ) {
        return part
    }

    return null
}

function getToolEvent(params: {
    thread: ChatThreadEntity
    message: ChatMessageEntity
    part: ChatMessagePart
    eventIndex: number
}): AgentRunEvent | null {
    const toolInvocation = getToolInvocation(params.part)
    if (!toolInvocation) {
        return null
    }

    const toolName =
        getString(toolInvocation, 'toolName', 'tool_name') ??
        (params.part.type.startsWith('tool-')
            ? params.part.type.slice('tool-'.length)
            : undefined)
    const toolCallId = getString(toolInvocation, 'toolCallId', 'tool_call_id')
    if (!toolName && !toolCallId) {
        return null
    }

    const state = getString(toolInvocation, 'state')
    const eventType: AgentRunEventType =
        params.message.type === 'tool-result' ||
        params.part.type === 'tool-result' ||
        isChatMessageToolResultState(state)
            ? 'tool_call_completed'
            : 'tool_call_started'
    const currentExecution = params.thread.agent_state.current_execution

    return {
        id: `session-replay-tool:${params.message.id}:${params.eventIndex}`,
        agentRunId: currentExecution?.id ?? params.thread.id,
        userId:
            typeof params.thread.user_id === 'string'
                ? params.thread.user_id
                : '',
        eventIndex: params.eventIndex,
        eventType,
        payload: {
            ...(toolName ? { toolName } : {}),
            ...(toolCallId ? { toolCallId } : {}),
            ...(typeof toolInvocation.actionTitle === 'string'
                ? { actionTitle: toolInvocation.actionTitle }
                : {}),
            ...(eventType === 'tool_call_completed'
                ? {
                      ok: state !== 'output-error' && state !== 'output-denied',
                  }
                : {}),
            toolInvocation,
        },
        createdAt: params.message.createdAt,
    }
}

function createCurrentExecutionRun(thread: ChatThreadEntity): AgentRun | null {
    return thread.agent_state.current_execution ?? null
}

function getHistoricalRunStatus(events: AgentRunEvent[]): AgentRunStatus {
    if (events.some((event) => event.eventType === 'completed')) {
        return 'completed'
    }
    if (events.some((event) => event.eventType === 'error')) {
        return 'failed'
    }

    const lastStatus = events.findLast(
        (event) =>
            typeof event.payload.status === 'string' &&
            event.payload.status.trim().length > 0,
    )
    return (
        (lastStatus?.payload.status as AgentRunStatus | undefined) ??
        'completed'
    )
}

function createLatestHistoricalRun(events: AgentRunEvent[]): AgentRun | null {
    const eventsByRunId = new Map<string, AgentRunEvent[]>()
    for (const event of events) {
        const entries = eventsByRunId.get(event.agentRunId) ?? []
        entries.push(event)
        eventsByRunId.set(event.agentRunId, entries)
    }

    const latestEvents = [...eventsByRunId.values()]
        .filter((entries) => entries.length > 0)
        .sort((left, right) => {
            const leftLast = left.at(-1)?.createdAt ?? ''
            const rightLast = right.at(-1)?.createdAt ?? ''
            return rightLast.localeCompare(leftLast)
        })[0]
    if (!latestEvents?.length) {
        return null
    }

    const firstEvent = latestEvents[0]
    const lastEvent = latestEvents.at(-1) ?? firstEvent
    const userMessage = latestEvents.find(
        (event) => event.eventType === 'user_message',
    )
    const startedEvent = latestEvents.find(
        (event) =>
            event.eventType === 'status' && event.payload.status === 'running',
    )
    const completedEvent = latestEvents.findLast(
        (event) => event.eventType === 'completed',
    )

    return {
        id: firstEvent.agentRunId,
        userId: firstEvent.userId,
        status: getHistoricalRunStatus(latestEvents),
        input: {
            prompt:
                getString(userMessage?.payload ?? {}, 'text', 'prompt') ?? '',
        },
        visibleState: {},
        createdAt: firstEvent.createdAt,
        startedAt: (startedEvent ?? userMessage ?? firstEvent).createdAt,
        updatedAt: lastEvent.createdAt,
        ...(completedEvent ? { completedAt: completedEvent.createdAt } : {}),
    }
}

function sortByCreatedAt<T extends { createdAt: string }>(left: T, right: T) {
    return Date.parse(left.createdAt) - Date.parse(right.createdAt)
}

function getToolCallIdFromEvent(event: AgentRunEvent): string | undefined {
    return getString(event.payload, 'toolCallId', 'tool_call_id')
}

function getArtifactIdFromEvent(event: AgentRunEvent): string | undefined {
    const artifact = isChatMessageRecord(event.payload.artifact)
        ? event.payload.artifact
        : undefined
    return (
        getString(event.payload, 'artifactId', 'artifact_id') ??
        (artifact ? getString(artifact, 'id') : undefined)
    )
}

function getApprovalIdFromEvent(event: AgentRunEvent): string | undefined {
    const approval = isChatMessageRecord(event.payload.approval)
        ? event.payload.approval
        : undefined
    return (
        getString(event.payload, 'approvalId', 'approval_id') ??
        (approval ? getString(approval, 'id') : undefined)
    )
}

export function createAgentChatStateFromThread(
    thread: ChatThreadEntity,
): AgentChatState {
    let state = createInitialAgentChatState()

    const currentExecutionRun = createCurrentExecutionRun(thread)
    if (currentExecutionRun) {
        state = applyAgentRunStreamMessage(state, {
            run: currentExecutionRun,
        })
    }

    const storedEventIds = new Set<string>()
    const storedToolEvents = new Set<string>()
    let eventIndex = 0
    for (const message of thread.messages) {
        for (const part of message.content.parts) {
            eventIndex += 1
            const event =
                message.role === 'signal' || message.type === 'signal'
                    ? getSignalEvent({ thread, message, part, eventIndex })
                    : getToolEvent({ thread, message, part, eventIndex })
            const toolCallId = event ? getToolCallIdFromEvent(event) : undefined
            const toolEventKey =
                event && toolCallId
                    ? `${event.agentRunId}:${event.eventType}:${toolCallId}`
                    : undefined
            if (
                event &&
                !storedEventIds.has(event.id) &&
                (!toolEventKey || !storedToolEvents.has(toolEventKey))
            ) {
                state = applyAgentRunEvent(state, event)
                storedEventIds.add(event.id)
                if (toolEventKey) storedToolEvents.add(toolEventKey)
            }
        }
    }

    if (!currentExecutionRun) {
        const historicalRun = createLatestHistoricalRun(state.events)
        if (historicalRun) {
            state = applyAgentRunStreamMessage(state, { run: historicalRun })
        }
    }

    const pendingApprovalIds = new Set(
        (thread.agent_state.current_execution?.pending_approvals ?? [])
            .filter((approval) => approval.status === 'pending')
            .map((approval) => approval.id),
    )

    return {
        ...state,
        pendingApprovals: state.pendingApprovals.filter((approval) =>
            pendingApprovalIds.has(approval.id),
        ),
    }
}
