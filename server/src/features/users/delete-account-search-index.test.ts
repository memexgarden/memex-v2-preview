/**
 * Backend entry: deleting an account removes it from the search index.
 * Pages are shared rows (one entity per URL), so their Qdrant points carry a
 * `user_ids` list; the deleted account must leave every list, and its own
 * points (notes) must go (coverage-plan/backend-only.md, users: deletion
 * breadth; content pipeline: entity delete removes points).
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import { createTestBackend } from '../core/tests/api'

const PUBLIC_ARTICLE_URL = 'https://en.wikipedia.org/wiki/Sourdough'
const PIPELINE_TEST_TIMEOUT_MS = 240_000

describe('delete-user-account search index', () => {
    it(
        "removes the account from shared pages' points and deletes its own points",
        async () => {
            const backend = await createTestBackend()
            onTestFinished(() => backend.close())
            const user = await backend.createUser()
            // A second library member keeps the shared page's points alive.
            const other = await backend.createUser()

            for (const member of [user, other]) {
                const saved = await backend.callFunction(
                    'save-content-by-url',
                    { as: member, body: { url: PUBLIC_ARTICLE_URL } },
                )
                expect(saved.status).toBe(200)
            }
            const noted = await backend.callFunction('add-note-to-content', {
                as: user,
                body: {
                    url: PUBLIC_ARTICLE_URL,
                    note: 'Feed the starter twice a day.',
                },
            })
            expect(noted.status).toBe(200)

            const { rows: pages } = await backend.db.query<{ id: string }>(
                `select ce.id from public.user_content_entities uce
                   join public.content_entities ce on ce.id = uce.content_id
                  where uce.user_id = $1 and ce.type = 'web'`,
                [user.id],
            )
            expect(pages).toHaveLength(1)
            const pageId = pages[0]!.id
            const { rows: notes } = await backend.db.query<{ id: string }>(
                `select id from public.content_entities
                  where type = 'annotation' and user_id = $1`,
                [user.id],
            )
            expect(notes).toHaveLength(1)
            const noteId = notes[0]!.id

            // Prerequisite: both members are on the page's points and the
            // note has points of its own.
            await backend.waitFor(
                async () => {
                    const forUser = await backend.qdrantPoints({
                        must: [
                            { key: 'content_id', match: { value: pageId } },
                            { key: 'user_ids', match: { any: [user.id] } },
                        ],
                    })
                    const forOther = await backend.qdrantPoints({
                        must: [
                            { key: 'content_id', match: { value: pageId } },
                            { key: 'user_ids', match: { any: [other.id] } },
                        ],
                    })
                    const notePoints = await backend.qdrantPoints({
                        must: [{ key: 'content_id', match: { value: noteId } }],
                    })
                    return (
                        forUser.length > 0 &&
                        forOther.length > 0 &&
                        notePoints.length > 0
                    )
                },
                {
                    description: 'page and note points for both members',
                    timeoutMs: 180_000,
                },
            )

            const deleted = await backend.callFunction('delete-user-account', {
                as: user,
            })
            expect({ status: deleted.status, body: deleted.body }).toEqual({
                status: 200,
                body: { success: true },
            })

            const remaining = await backend
                .waitFor(
                    async () => {
                        const withUser = await backend.qdrantPoints({
                            must: [
                                { key: 'user_ids', match: { any: [user.id] } },
                            ],
                        })
                        const notePoints = await backend.qdrantPoints({
                            must: [
                                { key: 'content_id', match: { value: noteId } },
                            ],
                        })
                        return withUser.length === 0 && notePoints.length === 0
                            ? { withUser: 0, notePoints: 0 }
                            : null
                    },
                    {
                        description:
                            'the deleted account to leave the search index',
                        timeoutMs: 60_000,
                    },
                )
                .catch(async () => ({
                    withUser: (
                        await backend.qdrantPoints({
                            must: [
                                { key: 'user_ids', match: { any: [user.id] } },
                            ],
                        })
                    ).length,
                    notePoints: (
                        await backend.qdrantPoints({
                            must: [
                                { key: 'content_id', match: { value: noteId } },
                            ],
                        })
                    ).length,
                }))
            expect(remaining).toEqual({ withUser: 0, notePoints: 0 })

            // The other member still finds the page.
            const stillThere = await backend.qdrantPoints({
                must: [
                    { key: 'content_id', match: { value: pageId } },
                    { key: 'user_ids', match: { any: [other.id] } },
                ],
            })
            expect(stillThere.length).toBeGreaterThan(0)
        },
        PIPELINE_TEST_TIMEOUT_MS,
    )
})
