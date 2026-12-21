/**
 * Backend entry: `add-content-to-view` writes tag relationships, so only the
 * view's owner or writers may call it, and only for content in their own
 * library (coverage-plan/backend-only.md, sharing and views access:
 * crafted-share-access).
 *
 * The view is tag-constrained, as the app builds it: the tag comes from the
 * tag picker's storage call, the view from `create-view`.
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import {
    createTestBackend,
    type TestBackend,
    type TestUser,
} from '../core/tests/api'
import { createTestTag } from '../core/tests/app-paths'

const PUBLIC_ARTICLE_URL = 'https://en.wikipedia.org/wiki/Sourdough'
const OTHER_PUBLIC_ARTICLE_URL = 'https://en.wikipedia.org/wiki/Bread'

async function saveUrl(backend: TestBackend, user: TestUser, url: string) {
    const saved = await backend.callFunction<{ entity: { id: string } }>(
        'save-content-by-url',
        { as: user, body: { url } },
    )
    expect(saved.status).toBe(200)
    return saved.body.entity.id
}

async function tagRows(backend: TestBackend, tagId: string) {
    const { rows } = await backend.db.query(
        `select user_id, content_entity_id from public.user_content_entity_tags
          where tag_id = $1 order by content_entity_id`,
        [tagId],
    )
    return rows
}

async function setUp(backend: TestBackend) {
    const owner = await backend.createUser()
    const other = await backend.createUser()
    const tagId = await createTestTag(owner, 'Baking')
    const view = await backend.callFunction<{ view: { id: string } }>(
        'create-view',
        {
            as: owner,
            body: {
                title: 'Baking',
                scope: { version: 1, expression: { type: 'tag', tagId } },
            },
        },
    )
    expect(view.status).toBe(200)
    return { owner, other, tagId, viewId: view.body.view.id }
}

describe('add-content-to-view refusal', () => {
    it('the owner adds own content (control); a non-member, a link viewer and content outside the library are refused', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const { owner, other, tagId, viewId } = await setUp(backend)
        const ownerPage = await saveUrl(backend, owner, PUBLIC_ARTICLE_URL)
        const otherPage = await saveUrl(
            backend,
            other,
            OTHER_PUBLIC_ARTICLE_URL,
        )

        // Control.
        const added = await backend.callFunction<{ addedTagIds: string[] }>(
            'add-content-to-view',
            { as: owner, body: { viewId, contentEntityId: ownerPage } },
        )
        expect({ status: added.status, body: added.body }).toEqual({
            status: 200,
            body: { addedTagIds: [tagId] },
        })
        const afterControl = await tagRows(backend, tagId)
        expect(afterControl).toEqual([
            { user_id: owner.id, content_entity_id: ownerPage },
        ])

        const refusals: Record<string, number> = {}
        refusals['non-member, own content'] = (
            await backend.callFunction('add-content-to-view', {
                as: other,
                body: { viewId, contentEntityId: otherPage },
            })
        ).status
        refusals['non-member, owner content'] = (
            await backend.callFunction('add-content-to-view', {
                as: other,
                body: { viewId, contentEntityId: ownerPage },
            })
        ).status
        refusals['owner, content outside the library'] = (
            await backend.callFunction('add-content-to-view', {
                as: owner,
                body: { viewId, contentEntityId: otherPage },
            })
        ).status
        refusals['owner, tag outside the view'] = (
            await backend.callFunction('add-content-to-view', {
                as: owner,
                body: {
                    viewId,
                    contentEntityId: ownerPage,
                    tagIds: [await createTestTag(owner, 'Gardening')],
                },
            })
        ).status

        const shared = await backend.callFunction<{ publicToken?: string }>(
            'share-view',
            { as: owner, body: { viewId, accessMode: 'public_link' } },
        )
        expect(shared.status).toBe(200)
        refusals['read-only link token'] = (
            await backend.callFunction('add-content-to-view', {
                as: other,
                body: {
                    token: shared.body.publicToken,
                    contentEntityId: otherPage,
                },
            })
        ).status
        refusals['anonymous with link token'] = (
            await backend.callFunction('add-content-to-view', {
                body: {
                    token: shared.body.publicToken,
                    contentEntityId: otherPage,
                },
            })
        ).status

        for (const [label, status] of Object.entries(refusals)) {
            expect({ label, refused: status >= 400 }).toEqual({
                label,
                refused: true,
            })
        }
        expect(await tagRows(backend, tagId)).toEqual(afterControl)
        const { rows: otherTags } = await backend.db.query(
            `select 1 from public.user_content_entity_tags
              where user_id = $1 and tag_id = $2`,
            [other.id, tagId],
        )
        expect(otherTags).toEqual([])
    })
})
