/**
 * Backend entry: removing a page from the library (the app's
 * `delete-content-entity` cloud function as the user) takes it out of
 * the user's search and out of the user's Qdrant scope
 * (coverage-plan/backend-only.md, content pipeline: index-writes-chunks-and-
 * qdrant-points, "entity delete removes points"; search-library-membership).
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import {
    createTestBackend,
    type TestBackend,
    type TestUser,
} from '../core/tests/api'

const PUBLIC_ARTICLE_URL = 'https://en.wikipedia.org/wiki/Sourdough'
const PIPELINE_TEST_TIMEOUT_MS = 240_000

async function liveTitle(url: string): Promise<string> {
    const html = await (await fetch(url)).text()
    const match = /<title>([^<]*)<\/title>/i.exec(html)
    if (!match) throw new Error(`${url} served no <title>.`)
    return match[1]!.trim()
}

async function searchIds(backend: TestBackend, user: TestUser, query: string) {
    const result = await backend.callFunction<{
        results: { contentEntityId: string }[]
    }>('search', { as: user, body: { query, responseMode: 'lightweight' } })
    expect(result.status).toBe(200)
    return result.body.results.map((entry) => entry.contentEntityId)
}

async function saveAndFind(
    backend: TestBackend,
    user: TestUser,
    query: string,
) {
    const saved = await backend.callFunction<{ entity: { id: string } }>(
        'save-content-by-url',
        { as: user, body: { url: PUBLIC_ARTICLE_URL } },
    )
    expect(saved.status).toBe(200)
    const entityId = saved.body.entity.id
    await backend.waitFor(
        async () => (await searchIds(backend, user, query)).includes(entityId),
        {
            description: 'the saved page in search',
            timeoutMs: 180_000,
            intervalMs: 2_000,
        },
    )
    return entityId
}

async function removeFromLibrary(
    backend: TestBackend,
    user: TestUser,
    entityId: string,
) {
    const result = await backend.callFunction('delete-content-entity', {
        as: user,
        body: { kind: 'page', pageId: entityId },
    })
    expect(result.status).toBe(200)
}

describe('library removal and search', () => {
    it(
        'a removed page no longer appears in the user search',
        async () => {
            const backend = await createTestBackend()
            onTestFinished(() => backend.close())
            const user = await backend.createUser()
            const query = (await liveTitle(PUBLIC_ARTICLE_URL)).split(/\s+/)[0]!
            const entityId = await saveAndFind(backend, user, query)

            await removeFromLibrary(backend, user, entityId)
            const { rows } = await backend.db.query(
                `select 1 from public.user_content_entities
                  where user_id = $1 and content_id = $2`,
                [user.id, entityId],
            )
            expect(rows).toEqual([])
            expect(await searchIds(backend, user, query)).not.toContain(
                entityId,
            )
        },
        PIPELINE_TEST_TIMEOUT_MS,
    )

    it(
        "a removed page's points no longer list the user",
        async () => {
            const backend = await createTestBackend()
            onTestFinished(() => backend.close())
            const user = await backend.createUser()
            const query = (await liveTitle(PUBLIC_ARTICLE_URL)).split(/\s+/)[0]!
            const entityId = await saveAndFind(backend, user, query)
            const userPoints = () =>
                backend.qdrantPoints({
                    must: [
                        { key: 'content_id', match: { value: entityId } },
                        { key: 'user_ids', match: { any: [user.id] } },
                    ],
                })
            expect((await userPoints()).length).toBeGreaterThan(0)

            await removeFromLibrary(backend, user, entityId)
            const remaining = await backend
                .waitFor(
                    async () => ((await userPoints()).length === 0 ? 0 : null),
                    {
                        description: 'the user to leave the page points',
                        timeoutMs: 60_000,
                        intervalMs: 2_000,
                    },
                )
                .catch(async () => (await userPoints()).length)
            expect(remaining).toBe(0)
        },
        PIPELINE_TEST_TIMEOUT_MS,
    )

    it(
        'deleting an annotation removes its Qdrant points and blocks cross-user deletion',
        async () => {
            const backend = await createTestBackend()
            onTestFinished(() => backend.close())
            const owner = await backend.createUser()
            const other = await backend.createUser()

            const saved = await backend.callFunction('save-content-by-url', {
                as: owner,
                body: { url: PUBLIC_ARTICLE_URL },
            })
            expect(saved.status).toBe(200)

            const noted = await backend.callFunction('add-note-to-content', {
                as: owner,
                body: {
                    url: PUBLIC_ARTICLE_URL,
                    note: 'Ferment the dough overnight in the fridge.',
                },
            })
            expect(noted.status).toBe(200)

            const { rows: notes } = await backend.db.query<{ id: string }>(
                `select id from public.content_entities
                  where type = 'annotation' and user_id = $1`,
                [owner.id],
            )
            expect(notes).toHaveLength(1)
            const noteId = notes[0]!.id

            const notePoints = () =>
                backend.qdrantPoints({
                    must: [{ key: 'content_id', match: { value: noteId } }],
                })

            await backend.waitFor(
                async () => ((await notePoints()).length > 0 ? true : null),
                {
                    description: 'annotation points in Qdrant',
                    timeoutMs: 120_000,
                    intervalMs: 2_000,
                },
            )

            // Another user cannot delete the owner's annotation or its points.
            const otherDelete = await backend.callFunction(
                'delete-content-entity',
                {
                    as: other,
                    body: { kind: 'annotation', annotationId: noteId },
                },
            )
            expect(otherDelete.status).toBe(200)
            expect((await notePoints()).length).toBeGreaterThan(0)

            const ownerDelete = await backend.callFunction(
                'delete-content-entity',
                {
                    as: owner,
                    body: { kind: 'annotation', annotationId: noteId },
                },
            )
            expect(ownerDelete.status).toBe(200)
            expect(await notePoints()).toEqual([])
        },
        PIPELINE_TEST_TIMEOUT_MS,
    )

    it(
        'toggling annotation privacy and patching private metadata syncs Qdrant user_ids',
        async () => {
            const backend = await createTestBackend()
            onTestFinished(() => backend.close())
            const owner = await backend.createUser()
            const viewer = await backend.createUser()

            const saved = await backend.callFunction('save-content-by-url', {
                as: owner,
                body: { url: PUBLIC_ARTICLE_URL },
            })
            expect(saved.status).toBe(200)

            const noted = await backend.callFunction('add-note-to-content', {
                as: owner,
                body: {
                    url: PUBLIC_ARTICLE_URL,
                    note: 'Autolyse flour and water before adding salt.',
                },
            })
            expect(noted.status).toBe(200)

            const { rows: notes } = await backend.db.query<{ id: string }>(
                `select id from public.content_entities
                  where type = 'annotation' and user_id = $1`,
                [owner.id],
            )
            expect(notes).toHaveLength(1)
            const noteId = notes[0]!.id

            // Give the second user a library link to the shared annotation,
            // then wait until Qdrant indexes the annotation.
            await backend.db.query(
                `insert into public.user_content_entities (user_id, content_id)
                 values ($1, $2)
                 on conflict do nothing`,
                [viewer.id, noteId],
            )

            const pointsFor = (userId: string) =>
                backend.qdrantPoints({
                    must: [
                        { key: 'content_id', match: { value: noteId } },
                        { key: 'user_ids', match: { any: [userId] } },
                    ],
                })

            await backend.waitFor(
                async () =>
                    (await pointsFor(owner.id)).length > 0 ? true : null,
                {
                    description: 'annotation points indexed for owner',
                    timeoutMs: 120_000,
                    intervalMs: 2_000,
                },
            )

            // Non-owner cannot flip privacy or patch metadata.
            const forbiddenPrivacy = await backend.callFunction(
                'set-annotation-private',
                {
                    as: viewer,
                    body: { annotationId: noteId, isPrivate: true },
                },
            )
            expect(forbiddenPrivacy.status).toBeGreaterThanOrEqual(400)

            const forbiddenPatch = await backend.callFunction(
                'patch-content-entity-metadata',
                {
                    as: viewer,
                    body: {
                        contentEntityId: noteId,
                        patch: { private: true },
                    },
                },
            )
            expect(forbiddenPatch.status).toBeGreaterThanOrEqual(400)

            // Making the note non-private includes both owner and viewer.
            const makePublic = await backend.callFunction(
                'set-annotation-private',
                {
                    as: owner,
                    body: { annotationId: noteId, isPrivate: false },
                },
            )
            expect(makePublic.status).toBe(200)
            expect((await pointsFor(owner.id)).length).toBeGreaterThan(0)
            expect((await pointsFor(viewer.id)).length).toBeGreaterThan(0)

            // Making the note private removes the viewer from Qdrant user_ids.
            const makePrivate = await backend.callFunction(
                'set-annotation-private',
                {
                    as: owner,
                    body: { annotationId: noteId, isPrivate: true },
                },
            )
            expect(makePrivate.status).toBe(200)
            expect((await pointsFor(owner.id)).length).toBeGreaterThan(0)
            expect(await pointsFor(viewer.id)).toEqual([])

            // Patching metadata.private back to false restores viewer in Qdrant.
            const patchPublic = await backend.callFunction(
                'patch-content-entity-metadata',
                {
                    as: owner,
                    body: {
                        contentEntityId: noteId,
                        patch: { private: false },
                    },
                },
            )
            expect(patchPublic.status).toBe(200)
            expect((await pointsFor(viewer.id)).length).toBeGreaterThan(0)
        },
        PIPELINE_TEST_TIMEOUT_MS,
    )
})
