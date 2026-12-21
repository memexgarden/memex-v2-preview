/**
 * Backend entry: a save leaves a durable processing record and the page ends
 * up in the owner's search index (coverage-plan/backend-only.md, content
 * pipeline: durable-processing-row, index-writes-chunks-and-qdrant-points).
 *
 * The page is a real public article; the expected title is read from the live
 * page in the test, never written down.
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import {
    createTestBackend,
    type TestBackend,
    type TestUser,
} from '../core/tests/api'

const PUBLIC_ARTICLE_URL = 'https://en.wikipedia.org/wiki/Sourdough'
// Fetch, enrichment and indexing run in the stack's background pipeline.
const PIPELINE_TEST_TIMEOUT_MS = 240_000

async function liveTitle(url: string): Promise<string> {
    const html = await (await fetch(url)).text()
    const match = /<title>([^<]*)<\/title>/i.exec(html)
    if (!match) throw new Error(`${url} served no <title>.`)
    return match[1]!.trim()
}

interface ProcessingRow {
    id: string
    source: string
    user_id: string
    content_entity_id: string
    original_payload: unknown
    current_stage: string
    overall_status: string
    fetch_status: string
    enrichment_status: string
    indexing_status: string
    indexing_error: string | null
    last_error_message: string | null
}

/**
 * Content entities are shared by URL. When an earlier save on this stack
 * already indexed the page, a new save takes the real
 * "existing-content-entity-indexed" branch: enrichment and indexing are
 * skipped and the new owner is added to the existing points.
 */
async function pageIndexedOnStack(backend: TestBackend): Promise<boolean> {
    const { rows } = await backend.db.query(
        `select id from public.content_entities
          where metadata->>'url' = $1
            and lifecycle_status = 'indexing-done'`,
        [PUBLIC_ARTICLE_URL],
    )
    return rows.length > 0
}

async function saveAndWaitForPipeline(
    backend: TestBackend,
    owner: TestUser,
): Promise<{ entityId: string; title: string; row: ProcessingRow }> {
    const saved = await backend.callFunction<{
        entity: { id: string; title: string; url: string }
    }>('save-content-by-url', { as: owner, body: { url: PUBLIC_ARTICLE_URL } })
    expect(saved.status).toBe(200)
    const entityId = saved.body.entity.id
    const row = await backend.waitFor(
        async () => {
            const { rows } = await backend.db.query<ProcessingRow>(
                `select id, source, user_id, content_entity_id, original_payload,
                        current_stage, overall_status, fetch_status,
                        enrichment_status, indexing_status, indexing_error,
                        last_error_message
                   from public.content_processing_requests
                  where user_id = $1 and content_entity_id = $2`,
                [owner.id, entityId],
            )
            return rows[0]?.current_stage === 'completed' ? rows[0] : null
        },
        { description: 'the save pipeline to finish', timeoutMs: 180_000 },
    )
    return { entityId, title: saved.body.entity.title, row }
}

describe('save pipeline', () => {
    it(
        'records one durable processing row with the original payload and no credentials',
        async () => {
            const backend = await createTestBackend()
            onTestFinished(() => backend.close())
            const owner = await backend.createUser()
            const expectedTitle = await liveTitle(PUBLIC_ARTICLE_URL)
            const alreadyIndexed = await pageIndexedOnStack(backend)

            const { entityId, title, row } = await saveAndWaitForPipeline(
                backend,
                owner,
            )

            expect(title).toBe(expectedTitle)
            const { rows: rowsForSave } = await backend.db.query(
                'select id from public.content_processing_requests where user_id = $1',
                [owner.id],
            )
            expect(rowsForSave).toHaveLength(1)
            expect(row).toMatchObject({
                source: 'save-content-entity',
                user_id: owner.id,
                content_entity_id: entityId,
                original_payload: { data: { url: PUBLIC_ARTICLE_URL } },
                fetch_status: 'completed',
                enrichment_status: alreadyIndexed ? 'skipped' : 'completed',
            })
            const stored = JSON.stringify(row)
            expect(stored).not.toContain(owner.accessToken)
            expect(stored.toLowerCase()).not.toContain('authorization')

            const { rows: library } = await backend.db.query(
                `select uce.user_id, ce.metadata->>'title' as title
               from public.user_content_entities uce
               join public.content_entities ce on ce.id = uce.content_id
              where uce.user_id = $1 and uce.content_id = $2`,
                [owner.id, entityId],
            )
            expect(library).toEqual([
                { user_id: owner.id, title: expectedTitle },
            ])
        },
        PIPELINE_TEST_TIMEOUT_MS,
    )

    it(
        'indexes the page: the pipeline completes and Qdrant holds its chunks for the owner',
        async () => {
            const backend = await createTestBackend()
            onTestFinished(() => backend.close())
            const owner = await backend.createUser()
            const alreadyIndexed = await pageIndexedOnStack(backend)

            const { entityId, row } = await saveAndWaitForPipeline(
                backend,
                owner,
            )

            expect({
                indexing_status: row.indexing_status,
                overall_status: row.overall_status,
                indexing_error: row.indexing_error,
            }).toEqual({
                indexing_status: alreadyIndexed ? 'skipped' : 'completed',
                overall_status: 'completed',
                indexing_error: null,
            })
            if (alreadyIndexed) {
                const { rows: payload } = await backend.db.query(
                    `select result_payload->'asyncProcessing'->>'reason' as reason
                       from public.content_processing_requests where id = $1`,
                    [row.id],
                )
                expect(payload).toEqual([
                    { reason: 'existing-content-entity-indexed' },
                ])
            }
            const { rows: entity } = await backend.db.query(
                'select lifecycle_status from public.content_entities where id = $1',
                [entityId],
            )
            expect(entity).toEqual([{ lifecycle_status: 'indexing-done' }])

            const { rows: chunks } = await backend.db.query<{ count: number }>(
                'select count(*)::int as count from public.content_search_chunks where content_entity_id = $1',
                [entityId],
            )
            expect(chunks[0]!.count).toBeGreaterThan(0)
            const points = await backend.qdrantPoints({
                must: [
                    { key: 'content_id', match: { value: entityId } },
                    { key: 'user_ids', match: { any: [owner.id] } },
                ],
            })
            expect(points.length).toBeGreaterThan(0)
        },
        PIPELINE_TEST_TIMEOUT_MS,
    )
})
