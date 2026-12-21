/**
 * Backend entry through the published SDK (`memex-sdk`, MemexClient) against
 * the test namespace's public API (coverage-plan/backend-only.md, public
 * API + memex-sdk: sdk-save-and-search, sdk-get-available-plans; search
 * backend edges: search-library-membership-check).
 *
 * The page is a real public article; the query is the first word of its live
 * title, read in the test.
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import { MemexClient } from '../../../../client/touchpoints/sdk/src/index'
import { createTestBackend } from '../core/tests/api'

const PUBLIC_ARTICLE_URL = 'https://en.wikipedia.org/wiki/Sourdough'
const PIPELINE_TEST_TIMEOUT_MS = 240_000

async function liveTitle(url: string): Promise<string> {
    const html = await (await fetch(url)).text()
    const match = /<title>([^<]*)<\/title>/i.exec(html)
    if (!match) throw new Error(`${url} served no <title>.`)
    return match[1]!.trim()
}

describe('memex-sdk save and search', () => {
    it(
        'saves a page, adds a note and finds it; another account does not find it',
        async () => {
            const backend = await createTestBackend()
            onTestFinished(() => backend.close())
            const owner = await backend.createUser()
            const other = await backend.createUser()
            const title = await liveTitle(PUBLIC_ARTICLE_URL)
            const query = title.split(/\s+/)[0]!
            const apiBase = `${backend.stack.baseUrl}/api`
            const ownerClient = new MemexClient({
                baseUrl: apiBase,
                bearerToken: owner.accessToken,
            })
            const otherClient = new MemexClient({
                baseUrl: apiBase,
                bearerToken: other.accessToken,
            })

            const saved = await ownerClient.saveContentByUrl({
                url: PUBLIC_ARTICLE_URL,
            })
            expect(saved.entity.id).toEqual(expect.any(String))
            const { rows: library } = await backend.db.query(
                `select 1 from public.user_content_entities
                  where user_id = $1 and content_id = $2`,
                [owner.id, saved.entity.id],
            )
            expect(library).toHaveLength(1)

            const noted = await ownerClient.addNoteToContent({
                content_id: saved.entity.id,
                note: 'Feed the starter twice a day.',
            })
            expect(noted.entity.id).toEqual(expect.any(String))
            const { rows: notes } = await backend.db.query(
                `select 1 from public.content_entities_relationships r
                   join public.content_entities n on n.id = r.source_id
                  where n.type = 'annotation' and n.user_id = $1
                    and r.target_id = $2`,
                [owner.id, saved.entity.id],
            )
            expect(notes.length).toBeGreaterThan(0)

            await backend.waitFor(
                async () => {
                    const { rows } = await backend.db.query(
                        `select 1 from public.content_processing_requests
                          where user_id = $1 and content_entity_id = $2
                            and current_stage = 'completed'`,
                        [owner.id, saved.entity.id],
                    )
                    return rows.length > 0
                },
                { description: 'the save pipeline', timeoutMs: 180_000 },
            )

            const found = await backend.waitFor(
                async () => {
                    const result = await ownerClient.search({
                        query,
                        responseMode: 'lightweight',
                    })
                    const ids = (
                        result.results as { contentEntityId: string }[]
                    ).map((entry) => entry.contentEntityId)
                    return ids.includes(saved.entity.id) ? ids : null
                },
                {
                    description: "the owner's search to find the page",
                    timeoutMs: 60_000,
                    intervalMs: 2_000,
                },
            )
            expect(found).toContain(saved.entity.id)

            const othersResult = await otherClient.search({
                query,
                responseMode: 'lightweight',
            })
            expect(
                (othersResult.results as { contentEntityId: string }[]).map(
                    (entry) => entry.contentEntityId,
                ),
            ).not.toContain(saved.entity.id)
        },
        PIPELINE_TEST_TIMEOUT_MS,
    )

    it('lists the available plans without credentials', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const client = new MemexClient({
            baseUrl: `${backend.stack.baseUrl}/api`,
        })
        const plans = await client.getAvailablePlans()
        expect(plans).toMatchObject({ plans: expect.any(Array) })
        expect((plans as { plans: unknown[] }).plans.length).toBeGreaterThan(0)
    })
})
