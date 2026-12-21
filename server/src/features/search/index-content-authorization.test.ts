/**
 * Backend entry: `index-content` accepts signed-in users (`requiresAuth`), so
 * a user can ask to reindex content. A user must not be able to trigger
 * indexing of another account's entity, nor smuggle internal payload fields
 * (coverage-plan/backend-only.md, function-runtime authorization).
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import { createTestBackend, type TestBackend } from '../core/tests/api'

const PUBLIC_ARTICLE_URL = 'https://en.wikipedia.org/wiki/Sourdough'
const PIPELINE_TEST_TIMEOUT_MS = 240_000

/** Everything an indexing run would change for one entity. */
async function indexingState(backend: TestBackend, entityId: string) {
    const { rows } = await backend.db.query(
        `select ce.lifecycle_status, ce.updated_at,
                (select count(*)::int from public.content_search_chunks c
                  where c.content_entity_id = ce.id) as chunks,
                (select coalesce(json_agg(json_build_object(
                    'id', r.id, 'indexing_status', r.indexing_status,
                    'indexing_attempts', r.indexing_attempts,
                    'updated_at', r.updated_at) order by r.id), '[]'::json)
                   from public.content_processing_requests r
                  where r.content_entity_id = ce.id) as requests
           from public.content_entities ce where ce.id = $1`,
        [entityId],
    )
    return rows[0]
}

describe('index-content authorization', () => {
    it(
        "a signed-in user cannot index another account's entity, even with internal payload fields",
        async () => {
            const backend = await createTestBackend()
            onTestFinished(() => backend.close())
            const owner = await backend.createUser()
            const other = await backend.createUser()

            // The owner's private note on a real public page.
            const noted = await backend.callFunction<{
                entity: { id: string }
            }>('add-note-to-content', {
                as: owner,
                body: {
                    url: PUBLIC_ARTICLE_URL,
                    note: 'Feed the starter twice a day.',
                },
            })
            expect(noted.status).toBe(200)
            const { rows: notes } = await backend.db.query<{
                id: string
                user_id: string
            }>(
                `select id, user_id from public.content_entities
                  where type = 'annotation' and user_id = $1`,
                [owner.id],
            )
            expect(notes).toHaveLength(1)
            const noteId = notes[0]!.id
            const { rows: requests } = await backend.db.query<{ id: string }>(
                `select id from public.content_processing_requests
                  where user_id = $1 order by created_at desc limit 1`,
                [owner.id],
            )
            // Let the owner's own pipeline index the note before the snapshot.
            await backend.waitFor(
                async () => {
                    const { rows } = await backend.db.query(
                        `select 1 from public.content_entities
                          where id = $1 and lifecycle_status = 'indexing-done'`,
                        [noteId],
                    )
                    return rows.length === 1
                },
                {
                    description: "the owner's pipeline to settle",
                    timeoutMs: 180_000,
                },
            )
            const before = await indexingState(backend, noteId)

            for (const body of [
                { content_entity_id: noteId, force: true },
                { entity_id: noteId, force: true },
                {
                    content_entity_id: noteId,
                    force: true,
                    user_id: other.id,
                    processing_request_id: requests[0]?.id,
                    cleanup_on_failure: true,
                },
            ]) {
                const result = await backend.callFunction<{
                    success?: boolean
                    message?: string
                }>('index-content', { as: other, body })
                expect({
                    body,
                    status: result.status,
                    result: result.body,
                }).toEqual({
                    body,
                    status: 200,
                    result: { success: true, message: 'Content not found' },
                })
            }

            // Give a wrongly started run time to show up.
            await new Promise((resolve) => setTimeout(resolve, 3_000))
            expect(await indexingState(backend, noteId)).toEqual(before)
        },
        PIPELINE_TEST_TIMEOUT_MS,
    )

    it('a shared page (no single owner) cannot be reindexed by a user call', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const user = await backend.createUser()
        const saved = await backend.callFunction<{ entity: { id: string } }>(
            'save-content-by-url',
            { as: user, body: { url: PUBLIC_ARTICLE_URL } },
        )
        expect(saved.status).toBe(200)
        const entityId = saved.body.entity.id
        const { rows } = await backend.db.query(
            'select user_id from public.content_entities where id = $1',
            [entityId],
        )
        expect(rows).toEqual([{ user_id: null }])

        const result = await backend.callFunction('index-content', {
            as: user,
            body: { content_entity_id: entityId, force: true },
        })
        expect({ status: result.status, body: result.body }).toEqual({
            status: 200,
            body: { success: true, message: 'Content not found' },
        })
    })
})
