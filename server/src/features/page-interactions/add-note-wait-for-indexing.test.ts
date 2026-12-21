/**
 * Backend entry: `add-note-to-content` with `waitForIndexing` returns only
 * once the note is searchable, and the note's processing request reports the
 * note's real enrichment and indexing stages instead of "skipped" while the
 * work still runs after the request said it was done.
 *
 * The page is a real public article; the note text is the test's own input.
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import { createTestBackend } from '../core/tests/api'

const PUBLIC_ARTICLE_URL = 'https://en.wikipedia.org/wiki/Sourdough'
const PIPELINE_TEST_TIMEOUT_MS = 240_000

describe('add note with waitForIndexing', () => {
    it(
        'returns only after the note is indexed, and its processing request reports the real stages',
        async () => {
            const backend = await createTestBackend()
            onTestFinished(() => backend.close())
            const owner = await backend.createUser()

            const saved = await backend.callFunction<{
                entity: { id: string }
            }>('save-content-by-url', {
                as: owner,
                body: { url: PUBLIC_ARTICLE_URL },
            })
            expect(saved.status).toBe(200)

            const noted = await backend.callFunction<{
                entity: { id: string }
                jobId?: string
            }>('add-note-to-content', {
                as: owner,
                body: {
                    content_id: saved.body.entity.id,
                    note: 'Keep the levain at 26 degrees for a faster rise.',
                    waitForIndexing: true,
                },
            })
            expect(noted.status).toBe(200)
            const noteId = noted.body.entity.id

            // Read the state at the moment the call reported done.
            const { rows: requests } = await backend.db.query<{
                overall_status: string
                enrichment_status: string
                indexing_status: string
            }>(
                `select overall_status, enrichment_status, indexing_status
                   from public.content_processing_requests
                  where user_id = $1 and content_entity_id = $2`,
                [owner.id, noteId],
            )
            const points = await backend.qdrantPoints({
                must: [
                    { key: 'content_id', match: { value: noteId } },
                    { key: 'user_ids', match: { any: [owner.id] } },
                ],
            })

            expect(requests).toHaveLength(1)
            expect({
                enrichment_status: requests[0]!.enrichment_status,
                indexing_status: requests[0]!.indexing_status,
                notePointsIndexed: points.length > 0,
            }).toEqual({
                enrichment_status: 'completed',
                indexing_status: 'completed',
                notePointsIndexed: true,
            })
        },
        PIPELINE_TEST_TIMEOUT_MS,
    )
})
