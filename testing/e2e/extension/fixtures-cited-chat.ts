import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Pool } from 'pg'
import {
    gatewayJson,
    namespaceEnvironment,
    signInExtensionTestAccountToken,
} from './fixture-gateway.ts'
import type { ExtensionTestUser } from './fixture-types.ts'
import type { ExtensionNamespace } from './namespace.ts'

interface CapturedCitedPageTurn {
    source: { agentRunId: string }
    page: { id: string; url: string; title: string; externalId: string }
    title: string
    question: string
    answer: string
    editorContent: Record<string, unknown>
    citations: Array<Record<string, unknown> & { sourceId: string }>
    citedSelectors: Array<{ id: string; index: number; position: number }>
}

/** A finished page chat whose answer cites passages of that page. */
export interface CitedPageChatThread {
    id: string
    title: string
    pageId: string
    pageUrl: string
    /** The cited passages' selector ids, in the order the answer cites them. */
    citedSelectorIds: string[]
}

/**
 * Stores, for `user`, the real chat turn captured from production in
 * `testing/e2e/captures/agent-chat-cited-page-turn.json`: a question about
 * https://en.wikipedia.org/wiki/Raymond_Benson and the answer that cites
 * passages (`text_chunk` selectors) of that page, without an AI call.
 *
 * Prerequisite only, through the app's own APIs: the page is saved by URL
 * (`save-content-by-url`, which indexes it into the passages the answer
 * cites), then the thread is written with `persist_chat_thread_state` and
 * `persist_chat_thread_messages` and linked to the page like a finished run
 * links it (the page's chat history reads that link). Passage ids are
 * deterministic per page and passage index, so the namespace's own passages
 * carry the captured ids; a captured id the namespace did not produce fails
 * the fixture (the live page changed) instead of inventing one.
 */
export async function createCitedPageChatThreadAsAccount(
    namespace: ExtensionNamespace,
    user: ExtensionTestUser,
): Promise<CitedPageChatThread> {
    const capture = JSON.parse(
        readFileSync(
            new URL(
                '../captures/agent-chat-cited-page-turn.json',
                import.meta.url,
            ),
            'utf8',
        ),
    ) as CapturedCitedPageTurn
    const env = await namespaceEnvironment(namespace)
    const accessToken = await signInExtensionTestAccountToken(
        namespace,
        env,
        user,
    )
    const headers = {
        'x-memex-key': env.MEMEX_PUBLISHABLE_KEY,
        authorization: `Bearer ${accessToken}`,
        'content-type': 'application/json',
    }

    const saved = await gatewayJson<{ entity: { id: string } }>(
        namespace,
        '/api/v1/functions/save-content-by-url',
        {
            method: 'POST',
            headers,
            body: JSON.stringify({ url: capture.page.url }),
            operation: 'Prerequisite page save',
        },
    )
    const pageId = saved.entity.id

    // Wait until indexing has produced the page's passages.
    const citedIds = capture.citedSelectors.map((selector) => selector.id)
    const pool = new Pool({ connectionString: env.DATABASE_URL, max: 1 })
    try {
        const deadline = Date.now() + 120_000
        let found: string[] = []
        while (Date.now() < deadline) {
            const { rows } = await pool.query<{ id: string }>(
                `select id from content_entities
                 where type = 'selector'
                   and metadata->>'selector_type' = 'text_chunk'
                   and external_id = $1 and id = any($2::uuid[])`,
                [capture.page.externalId, citedIds],
            )
            found = rows.map((row) => row.id)
            if (found.length === citedIds.length) break
            await new Promise((resolve) => setTimeout(resolve, 1_000))
        }
        const missing = citedIds.filter((id) => !found.includes(id))
        if (missing.length > 0) {
            throw new Error(
                `Indexing ${capture.page.url} did not produce the captured passages ${missing.join(', ')}`,
            )
        }
    } finally {
        await pool.end()
    }

    const threadId = randomUUID()
    const runId = randomUUID()
    const createdAtMs = Date.now()
    const createdAt = new Date(createdAtMs).toISOString()
    const completedAt = new Date(createdAtMs + 1).toISOString()
    const rewriteRunId = <T>(value: T): T =>
        JSON.parse(
            JSON.stringify(value).replaceAll(capture.source.agentRunId, runId),
        ) as T
    const citations = rewriteRunId(capture.citations)

    await gatewayJson(namespace, '/api/v1/rest/rpc/persist_chat_thread_state', {
        method: 'POST',
        headers,
        body: JSON.stringify({
            p_thread_id: threadId,
            // Same thread metadata a finished provider run stores.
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
            p_user_id: user.id,
            p_execution_state: null,
            p_delete_execution: false,
        }),
        operation: 'Prerequisite cited chat thread state',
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
    await gatewayJson(
        namespace,
        '/api/v1/rest/rpc/persist_chat_thread_messages',
        {
            method: 'POST',
            headers,
            body: JSON.stringify({
                p_thread_id: threadId,
                p_user_id: user.id,
                p_messages: [
                    {
                        id: `${runId}:user`,
                        role: 'user',
                        type: 'text',
                        createdAt,
                        threadId,
                        resourceId: user.id,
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
                                    reference_content_entity_ids: [pageId],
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
                        resourceId: user.id,
                        content: {
                            format: 2,
                            parts: [
                                { type: 'text', text: '' },
                                {
                                    type: 'data-agent-event',
                                    event: {
                                        id: `provider-completed:${runId}`,
                                        userId: user.id,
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
                        resourceId: user.id,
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
                                    editor_content: capture.editorContent,
                                    reference_content_entity_ids: [pageId],
                                },
                            },
                        },
                    },
                ],
            }),
            operation: 'Prerequisite cited chat thread messages',
        },
    )

    // A finished run links its chat to the page it read (page chat history).
    await gatewayJson(
        namespace,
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
                    target_id: pageId,
                    relationship_type: 'reference',
                },
            ]),
            operation: 'Prerequisite cited chat thread page link',
        },
    )

    return {
        id: threadId,
        title: capture.title,
        pageId,
        pageUrl: capture.page.url,
        citedSelectorIds: [...new Set(citedIds)],
    }
}
