/**
 * Backend entry (crafted subscription): an account cannot join another
 * account's private Realtime topics (coverage-plan/backend-only.md, Realtime
 * change feed: topic-authorization).
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import { createTestBackend } from '../core/tests/api'

const PUBLIC_ARTICLE_URL = 'https://en.wikipedia.org/wiki/Sourdough'
const CHANGE_EVENT = 'content_entities_changed'

describe('Realtime topic authorization', () => {
    it("another account cannot join the owner's change feed or processing topics, and receives none of its events", async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const owner = await backend.createUser()
        const other = await backend.createUser()

        const ownerFeed = await backend.subscribe(
            owner,
            `user-content-changes:${owner.id}`,
            {
                event: CHANGE_EVENT,
            },
        )
        expect(ownerFeed.status).toBe('SUBSCRIBED')

        const crafted = await backend.subscribe(
            other,
            `user-content-changes:${owner.id}`,
            {
                event: CHANGE_EVENT,
            },
        )
        expect(crafted.status).toBe('CHANNEL_ERROR')

        const saved = await backend.callFunction<{ entity: { id: string } }>(
            'save-content-by-url',
            { as: owner, body: { url: PUBLIC_ARTICLE_URL } },
        )
        expect(saved.status).toBe(200)
        const entityId = saved.body.entity.id

        // Control: the owner's feed carries the saved entity's id, not its content.
        const event = await backend.waitFor(
            async () =>
                ownerFeed.messages.find((message) =>
                    JSON.stringify(message.payload).includes(entityId),
                ),
            { description: "the owner's change event", timeoutMs: 30_000 },
        )
        expect(event.event).toBe(CHANGE_EVENT)
        expect(JSON.stringify(event.payload)).not.toContain('Sourdough')

        const { rows } = await backend.db.query<{ id: string }>(
            `select id from public.content_processing_requests
              where user_id = $1 and content_entity_id = $2`,
            [owner.id, entityId],
        )
        expect(rows).toHaveLength(1)
        const processingTopic = `content-processing-request:${rows[0]!.id}`
        const ownerProcessing = await backend.subscribe(owner, processingTopic)
        expect(ownerProcessing.status).toBe('SUBSCRIBED')
        const craftedProcessing = await backend.subscribe(
            other,
            processingTopic,
        )
        expect(craftedProcessing.status).toBe('CHANNEL_ERROR')

        expect(crafted.messages).toEqual([])
        expect(craftedProcessing.messages).toEqual([])
    })
})
