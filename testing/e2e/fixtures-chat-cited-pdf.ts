import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
    requireOk,
    serviceHeaders,
    type TestAccount,
    userHeaders,
} from './fixtures-backend.ts'

interface CapturedCitedPdfTurn {
    source: { agentRunId: string }
    pdf: { id: string; externalId: string; metadata: Record<string, unknown> }
    title: string
    question: string
    answer: string
    editorContent: Record<string, unknown>
    citations: Array<Record<string, unknown>>
    citedSelectors: Array<
        Record<string, unknown> & { id: string; externalId: string }
    >
}

/** A finished chat on a saved PDF whose answer cites passages of the PDF. */
export interface CitedPdfChatThread {
    id: string
    title: string
    /** The PDF's id, for `ViewerPageObject.open`. */
    pdfId: string
    pdfTitle: string
    /** The cited passages, in the order the answer first cites them. */
    citedPassages: Array<{
        id: string
        quote: string
        pageStart: number
        pageEnd: number
    }>
}

/**
 * Stores, for the account, the real chat captured from production in
 * `testing/e2e/captures/agent-chat-cited-pdf-turn.json`: a question about the
 * Great Founder Theory PDF and the answer that cites passages of it.
 *
 * Prerequisite only, for scenarios that open citations (not saving or
 * indexing): PDF passages come from per-page OCR, which a test stack cannot
 * reproduce, so the PDF's global row and the cited passages (global
 * `text_chunk` selectors linked to it by `chunks`) are stored as captured,
 * with their production ids, through the service role. The PDF is added to
 * the account's library, and the chat is written like `createCompletedChatThread`
 * and linked to the PDF the way a finished run links it. The reader loads the
 * PDF file from its public source URL.
 */
export async function createCitedPdfChatThread(
    account: TestAccount,
): Promise<CitedPdfChatThread> {
    const capture = JSON.parse(
        readFileSync(
            new URL(
                './captures/agent-chat-cited-pdf-turn.json',
                import.meta.url,
            ),
            'utf8',
        ),
    ) as CapturedCitedPdfTurn
    const upsert = (table: string, rows: unknown[], operation: string) =>
        requireOk(`/api/v1/rest/${table}`, {
            method: 'POST',
            headers: {
                ...serviceHeaders(),
                prefer: 'resolution=ignore-duplicates,return=minimal',
            },
            body: JSON.stringify(rows),
            operation,
        })

    await upsert(
        'content_entities?on_conflict=id',
        [
            {
                id: capture.pdf.id,
                type: 'pdf',
                user_id: null,
                external_id: capture.pdf.externalId,
                metadata: capture.pdf.metadata,
            },
            ...capture.citedSelectors.map(
                ({ id, externalId, ...metadata }) => ({
                    id,
                    type: 'selector',
                    user_id: null,
                    external_id: externalId,
                    metadata,
                }),
            ),
        ],
        'Prerequisite PDF and cited passages',
    )
    await upsert(
        'content_entities_relationships?on_conflict=source_id,target_id,relationship_type',
        capture.citedSelectors.map((selector) => ({
            source_id: selector.id,
            target_id: capture.pdf.id,
            relationship_type: 'chunks',
        })),
        'Prerequisite PDF passage links',
    )
    await upsert(
        'user_content_entities?on_conflict=user_id,content_id',
        [{ user_id: account.id, content_id: capture.pdf.id }],
        'Prerequisite PDF in library',
    )

    const headers = await userHeaders(account)
    const threadId = randomUUID()
    const runId = randomUUID()
    const createdAtMs = Date.now()
    const createdAt = new Date(createdAtMs).toISOString()
    const completedAt = new Date(createdAtMs + 1).toISOString()
    const citations = JSON.parse(
        JSON.stringify(capture.citations).replaceAll(
            capture.source.agentRunId,
            runId,
        ),
    ) as unknown[]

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
                        provider: 'openrouter',
                        connection_id: randomUUID(),
                        session_binding_id: randomUUID(),
                        state_generation: 0,
                        conversation_revision: 0,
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
        operation: 'Prerequisite cited PDF chat thread state',
    })

    const completedPayload = {
        result: {
            output: { text: capture.answer, type: 'text' },
            status: 'completed',
            version: 1,
            artifacts: [],
            citations,
            executionId: runId,
            stateChanges: {},
            committedStateGeneration: 0,
        },
        stateChanges: {},
    }
    const memex = (extra: Record<string, unknown>) => ({
        visibility: 'conversation',
        agent_run_id: runId,
        reference_content_entity_ids: [capture.pdf.id],
        ...extra,
    })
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
                            memex: memex({
                                llm_message: {
                                    role: 'user',
                                    content: capture.question,
                                },
                            }),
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
                            memex: memex({
                                llm_message: {
                                    role: 'assistant',
                                    content: capture.answer,
                                },
                                editor_content: capture.editorContent,
                            }),
                        },
                    },
                },
            ],
        }),
        operation: 'Prerequisite cited PDF chat thread messages',
    })

    // A finished run links its chat to the content it read (its chat history).
    await requireOk(
        '/api/v1/rest/content_entities_relationships?on_conflict=source_id,target_id,relationship_type',
        {
            method: 'POST',
            headers: {
                ...headers,
                prefer: 'resolution=ignore-duplicates,return=minimal',
            },
            body: JSON.stringify([
                {
                    source_id: threadId,
                    target_id: capture.pdf.id,
                    relationship_type: 'reference',
                },
            ]),
            operation: 'Prerequisite cited PDF chat link',
        },
    )

    return {
        id: threadId,
        title: capture.title,
        pdfId: capture.pdf.id,
        pdfTitle: String(capture.pdf.metadata.title),
        citedPassages: capture.citedSelectors.map((selector) => ({
            id: selector.id,
            quote: String(selector.quote),
            pageStart: Number(selector.pageStart),
            pageEnd: Number(selector.pageEnd),
        })),
    }
}
