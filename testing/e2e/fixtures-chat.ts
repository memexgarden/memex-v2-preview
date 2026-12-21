/** Chat prerequisites and post-action chat evidence for the E2E scenarios. */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
    probe,
    requireOk,
    serviceRows,
    type TestAccount,
    userHeaders,
} from './fixtures-backend.ts'

/** A stored AI chat (a `chatThread` content entity) as its owner reads it. */
export interface StoredChatThread {
    id: string
    type: string
    title: string
}

/** One stored chat message, in the order the chat shows it. */
export interface StoredChatMessage {
    id: string
    thread_id: string
    role: string
    sequence: number
    agent_run_id: string | null
    /** The message's plain text (its text parts joined). */
    text: string
}

/** One AI run of the account, as the provider runtime stored it. */
export interface StoredAiRun {
    id: string
    status: string
    task_kind: string
    session_id: string | null
    created_at: string
}

/** The chat with this id, as the account sees it, or null. */
export async function readChatThread(
    account: TestAccount,
    threadId: string,
): Promise<StoredChatThread | null> {
    const rows = await probe.rows<{
        id: string
        type: string
        metadata: { title?: string } | null
    }>(account, 'content_entities', {
        id: `eq.${threadId}`,
        select: 'id,type,metadata',
    })
    const row = rows[0]
    if (!row) return null
    return { id: row.id, type: row.type, title: row.metadata?.title ?? '' }
}

/** The account's chats (`chatThread` entities). */
export async function readChatThreads(
    account: TestAccount,
): Promise<StoredChatThread[]> {
    const rows = await probe.rows<{
        id: string
        type: string
        metadata: { title?: string } | null
    }>(account, 'content_entities', {
        type: 'eq.chatThread',
        select: 'id,type,metadata',
    })
    return rows.map((row) => ({
        id: row.id,
        type: row.type,
        title: row.metadata?.title ?? '',
    }))
}

/** The stored messages of a chat, ordered as the chat shows them. */
export async function readChatMessages(
    account: TestAccount,
    threadId: string,
): Promise<StoredChatMessage[]> {
    const rows = await probe.rows<{
        id: string
        thread_id: string
        role: string
        sequence: number
        agent_run_id: string | null
        content: { parts?: { type?: string; text?: string }[] } | null
    }>(account, 'chat_thread_messages', {
        thread_id: `eq.${threadId}`,
        select: 'id,thread_id,role,sequence,agent_run_id,content',
        order: 'sequence.asc',
    })
    return rows.map(({ content, ...row }) => ({
        ...row,
        text: (content?.parts ?? [])
            .filter((part) => part.type === 'text')
            .map((part) => part.text ?? '')
            .join(''),
    }))
}

/** The account's AI runs (provider runtime executions), oldest first. */
export async function readAiRuns(account: TestAccount): Promise<StoredAiRun[]> {
    return serviceRows<StoredAiRun>('ai_runtime_executions', {
        user_id: `eq.${account.id}`,
        select: 'id,status,task_kind,session_id,created_at',
        order: 'created_at.asc',
    })
}

/** A user message the provider runtime recorded for a run. */
export interface StoredAiRunUserMessage {
    sequence: number
    /** The runtime's message id; a steered message's id has `:steer:`. */
    messageId: string
    text: string
}

/**
 * The user messages the provider runtime recorded for one run of the
 * account (`ai_runtime_events` of type `user_message`), in order. A message
 * sent into the running reply (steer) is recorded here.
 */
export async function readAiRunUserMessages(
    account: TestAccount,
    runId: string,
): Promise<StoredAiRunUserMessage[]> {
    const rows = await serviceRows<{
        sequence: number
        payload: {
            messageId?: string
            input?: { type?: string; text?: string }
        } | null
    }>('ai_runtime_events', {
        user_id: `eq.${account.id}`,
        execution_id: `eq.${runId}`,
        event_type: 'eq.user_message',
        select: 'sequence,payload',
        order: 'sequence.asc',
    })
    return rows.map((row) => ({
        sequence: row.sequence,
        messageId: row.payload?.messageId ?? '',
        text: row.payload?.input?.text ?? '',
    }))
}

/** A stored chat message with its visibility (`metadata.memex.visibility`). */
export interface StoredChatMessageWithVisibility extends StoredChatMessage {
    /** `conversation` rows show in the chat; `internal` rows never do. */
    visibility: string | null
}

/**
 * The stored messages of a chat with their visibility, ordered as the chat
 * shows them. A run's error event is stored as an `internal` assistant row.
 */
export async function readChatMessagesWithVisibility(
    account: TestAccount,
    threadId: string,
): Promise<StoredChatMessageWithVisibility[]> {
    const rows = await probe.rows<{
        id: string
        thread_id: string
        role: string
        sequence: number
        agent_run_id: string | null
        content: {
            parts?: { type?: string; text?: string }[]
            metadata?: { memex?: { visibility?: string } }
        } | null
    }>(account, 'chat_thread_messages', {
        thread_id: `eq.${threadId}`,
        select: 'id,thread_id,role,sequence,agent_run_id,content',
        order: 'sequence.asc',
    })
    return rows.map(({ content, ...row }) => ({
        ...row,
        text: (content?.parts ?? [])
            .filter((part) => part.type === 'text')
            .map((part) => part.text ?? '')
            .join(''),
        visibility: content?.metadata?.memex?.visibility ?? null,
    }))
}

/** The errors the provider runtime recorded for one run, in order. */
export async function readAiRunErrors(
    account: TestAccount,
    runId: string,
): Promise<{ code: string; message: string }[]> {
    const rows = await serviceRows<{
        payload: { error?: { code?: string; message?: string } } | null
    }>('ai_runtime_events', {
        user_id: `eq.${account.id}`,
        execution_id: `eq.${runId}`,
        event_type: 'eq.error',
        select: 'payload',
        order: 'sequence.asc',
    })
    return rows.map((row) => ({
        code: row.payload?.error?.code ?? '',
        message: row.payload?.error?.message ?? '',
    }))
}

interface CapturedCompletedChatTurn {
    source: {
        provider: string
        modelId: string
        modelLabel: string
        runtimeVersion: string
        adapterVersion: string
        capturedAt: string
        question: string
    }
    title: string
    question: string
    answer: string
}

let cachedCapturedChatTurn: CapturedCompletedChatTurn | undefined

function capturedCompletedChatTurn(): CapturedCompletedChatTurn {
    if (cachedCapturedChatTurn) return cachedCapturedChatTurn
    const raw = readFileSync(
        new URL('./captures/agent-chat-completed-turn.json', import.meta.url),
        'utf8',
    )
    cachedCapturedChatTurn = JSON.parse(raw) as CapturedCompletedChatTurn
    return cachedCapturedChatTurn
}

/** A finished AI chat thread created as prerequisite setup without an AI call. */
export interface PrerequisiteChatThread {
    id: string
    title: string
    question: string
    answer: string
    runId: string
}

export interface CreateCompletedChatThreadOptions {
    /**
     * Wait until `chat_thread_indexing_queue` has indexed the thread for Qdrant
     * BM25 history search (`search-content`). Needed when the scenario searches
     * chat history by keyword immediately after seeding.
     */
    waitForIndexing?: boolean
}

/**
 * Stores a finished single-turn chat thread (thread entity + library link +
 * user message + completed signal + assistant answer) for the account without
 * calling an AI provider, using the real captured turn in
 * `testing/e2e/captures/agent-chat-completed-turn.json`.
 *
 * Writes through the app's own authenticated PostgREST RPCs
 * (`persist_chat_thread_state` and `persist_chat_thread_messages`), matching
 * the metadata and v2 message payload that `provider-runtime` stores on
 * completion so the UI treats it as a normal interactive chat thread.
 * For scenarios whose tested action is not asking the first question
 * (reopening, continuing, searching history, starting a new chat).
 */
export async function createCompletedChatThread(
    account: TestAccount,
    options: CreateCompletedChatThreadOptions = {},
): Promise<PrerequisiteChatThread> {
    const capture = capturedCompletedChatTurn()
    const headers = await userHeaders(account)
    const threadId = randomUUID()
    const runId = randomUUID()
    const sessionBindingId = randomUUID()
    const connections = await serviceRows<{ id: string; provider: string }>(
        'ai_runtime_connections',
        {
            user_id: `eq.${account.id}`,
            status: 'eq.connected',
            select: 'id,provider',
            order: 'created_at.desc',
            limit: '1',
        },
    )
    const connection = connections[0]
    const createdAtMs = Date.now()
    const createdAt = new Date(createdAtMs).toISOString()
    const completedAt = new Date(createdAtMs + 1).toISOString()

    await requireOk('/api/v1/rest/rpc/persist_chat_thread_state', {
        method: 'POST',
        headers,
        body: JSON.stringify({
            p_thread_id: threadId,
            p_metadata: {
                title: capture.title,
                agent_state: {
                    revision: 0,
                    provider_runtime: {
                        provider:
                            connection?.provider ?? capture.source.provider,
                        connection_id: connection?.id ?? randomUUID(),
                        session_binding_id: sessionBindingId,
                        state_generation: 0,
                        conversation_revision: 0,
                        runtime_version: capture.source.runtimeVersion,
                        adapter_version: capture.source.adapterVersion,
                    },
                },
            },
            p_expected_revision: 0,
            p_created_at: createdAt,
            p_idempotency_key: `provider-runtime:${runId}:final`,
            p_user_id: account.id,
            p_execution_state: null,
            p_delete_execution: false,
        }),
        operation: 'Prerequisite chat thread state persistence',
    })

    const completedPayload = {
        result: {
            output: { text: capture.answer, type: 'text' },
            status: 'completed',
            version: 1,
            artifacts: [],
            citations: [],
            executionId: runId,
            stateChanges: {},
            committedStateGeneration: 0,
        },
        stateChanges: {},
    }

    await requireOk('/api/v1/rest/rpc/persist_chat_thread_messages', {
        method: 'POST',
        headers,
        body: JSON.stringify({
            p_thread_id: threadId,
            p_user_id: account.id,
            p_messages: [
                {
                    id: `${runId}:user`,
                    role: 'user',
                    type: 'text',
                    createdAt,
                    threadId,
                    resourceId: account.id,
                    content: {
                        format: 2,
                        parts: [{ type: 'text', text: capture.question }],
                        metadata: {
                            memex: {
                                visibility: 'conversation',
                                llm_message: {
                                    role: 'user',
                                    content: capture.question,
                                },
                                agent_run_id: runId,
                                reference_content_entity_ids: [],
                            },
                        },
                    },
                },
                {
                    id: `agent-event:${runId}:provider-completed:${runId}`,
                    role: 'signal',
                    type: 'signal',
                    createdAt: completedAt,
                    threadId,
                    resourceId: account.id,
                    content: {
                        format: 2,
                        parts: [
                            { type: 'text', text: '' },
                            {
                                type: 'data-agent-event',
                                event: {
                                    id: `provider-completed:${runId}`,
                                    userId: account.id,
                                    payload: completedPayload,
                                    createdAt: completedAt,
                                    eventType: 'completed',
                                    agentRunId: runId,
                                    eventIndex: 1,
                                },
                            },
                        ],
                        metadata: {
                            memex: {
                                payload: completedPayload,
                                event_type: 'completed',
                                visibility: 'internal',
                                agent_run_id: runId,
                                agent_event_id: `provider-completed:${runId}`,
                                agent_event_index: 1,
                            },
                        },
                    },
                },
                {
                    id: `${runId}:assistant`,
                    role: 'assistant',
                    type: 'text',
                    createdAt: completedAt,
                    threadId,
                    resourceId: account.id,
                    content: {
                        format: 2,
                        parts: [{ type: 'text', text: capture.answer }],
                        metadata: {
                            memex: {
                                visibility: 'conversation',
                                llm_message: {
                                    role: 'assistant',
                                    content: capture.answer,
                                },
                                agent_run_id: runId,
                                editor_content: {
                                    type: 'doc',
                                    content: [
                                        {
                                            type: 'paragraph',
                                            content: [
                                                {
                                                    type: 'text',
                                                    text: capture.answer,
                                                },
                                            ],
                                        },
                                    ],
                                },
                                reference_content_entity_ids: [],
                            },
                        },
                    },
                },
            ],
        }),
        operation: 'Prerequisite chat thread message persistence',
    })

    if (options.waitForIndexing) {
        const deadline = Date.now() + 30_000
        while (Date.now() < deadline) {
            const [row] = await serviceRows<{
                revision: number
                indexed_revision: number
                last_error: string | null
            }>('chat_thread_indexing_queue', {
                thread_id: `eq.${threadId}`,
                select: 'revision,indexed_revision,last_error',
            })
            if (row && row.indexed_revision >= row.revision) {
                break
            }
            if (row?.last_error) {
                throw new Error(
                    `Prerequisite chat thread indexing failed: ${row.last_error}`,
                )
            }
            await new Promise((resolve) => setTimeout(resolve, 100))
        }
    }

    return {
        id: threadId,
        title: capture.title,
        question: capture.question,
        answer: capture.answer,
        runId,
    }
}
