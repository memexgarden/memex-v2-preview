/**
 * Backend entry (Realtime client): a client that was offline while content
 * changed replays the missed change ids when it joins again, as
 * ContentChangesRealtimeService does (coverage-plan/backend-only.md, Realtime
 * change feed: change-broadcast-ids-only, replay after reconnect).
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import {
    createRealtimeClient,
    createTestBackend,
    type TestStack,
    type TestUser,
} from '../core/tests/api'

const PUBLIC_ARTICLE_URL = 'https://en.wikipedia.org/wiki/Sourdough'
const TOPIC_PREFIX = 'user-content-changes:'
const CHANGE_EVENT = 'content_entities_changed'

type ReceivedMessage = {
    payload?: unknown
    meta?: { replayed?: boolean; id?: string }
}

/** Joins like ContentChangesRealtimeService.join with a replay window. */
async function joinWithReplay(stack: TestStack, user: TestUser, since: number) {
    const client = createRealtimeClient(stack, user.accessToken)
    await client.setAuth(user.accessToken)
    const channel = client.channel(TOPIC_PREFIX + user.id, {
        config: {
            private: true,
            broadcast: { replay: { since, limit: 25 } },
        },
    })
    const messages: ReceivedMessage[] = []
    channel.on('broadcast', { event: CHANGE_EVENT }, (message) => {
        messages.push({ payload: message.payload, meta: message.meta })
    })
    const status = await new Promise<string>((resolve) => {
        const timer = setTimeout(() => resolve('TIMED_OUT'), 15_000)
        channel.subscribe((state) => {
            if (state !== 'SUBSCRIBED' && state !== 'CHANNEL_ERROR') return
            clearTimeout(timer)
            resolve(state)
        })
    })
    return {
        status,
        messages,
        async close() {
            await client.removeAllChannels()
            client.disconnect()
        },
    }
}

describe('Realtime change feed replay', () => {
    it('replays the ids of changes made while the client was away, without content', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const owner = await backend.createUser()
        const offlineSince = Date.now() - 1_000

        // Changes while no client of the owner is connected.
        const saved = await backend.callFunction<{ entity: { id: string } }>(
            'save-content-by-url',
            { as: owner, body: { url: PUBLIC_ARTICLE_URL } },
        )
        expect(saved.status).toBe(200)
        const entityId = saved.body.entity.id
        const { rows: stored } = await backend.db.query(
            `select 1 from realtime.messages
              where topic = $1 and event = $2
                and (payload->>'sentAt')::bigint >= $3`,
            [TOPIC_PREFIX + owner.id, CHANGE_EVENT, offlineSince],
        )
        expect(stored.length).toBeGreaterThan(0)

        const rejoined = await joinWithReplay(
            backend.stack,
            owner,
            offlineSince,
        )
        onTestFinished(() => rejoined.close())
        expect(rejoined.status).toBe('SUBSCRIBED')
        const replayed = await backend.waitFor(
            async () =>
                rejoined.messages.find((message) =>
                    (
                        (message.payload as { entityIds?: string[] })
                            ?.entityIds ?? []
                    ).includes(entityId),
                ),
            { description: 'the replayed change', timeoutMs: 15_000 },
        )
        expect(replayed.meta?.replayed).toBe(true)
        // Ids only: no title, URL or body of the saved page.
        expect(Object.keys(replayed.payload as object).sort()).toEqual(
            expect.arrayContaining(['entityIds']),
        )
        const serialized = JSON.stringify(replayed.payload)
        expect(serialized).not.toContain('Sourdough')
        expect(serialized).not.toContain('wikipedia')

        // A replay window that starts after the change returns nothing of it.
        const later = await joinWithReplay(backend.stack, owner, Date.now())
        onTestFinished(() => later.close())
        expect(later.status).toBe('SUBSCRIBED')
        await new Promise((resolve) => setTimeout(resolve, 2_000))
        expect(
            later.messages.filter((message) => message.meta?.replayed),
        ).toEqual([])
    })

    it("another account cannot replay the owner's feed", async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const owner = await backend.createUser()
        const other = await backend.createUser()
        const since = Date.now() - 1_000
        const saved = await backend.callFunction('save-content-by-url', {
            as: owner,
            body: { url: PUBLIC_ARTICLE_URL },
        })
        expect(saved.status).toBe(200)

        const crafted = await joinWithReplay(
            backend.stack,
            { ...other, id: owner.id },
            since,
        )
        onTestFinished(() => crafted.close())
        expect(crafted.status).toBe('CHANNEL_ERROR')
        expect(crafted.messages).toEqual([])
    })
})
