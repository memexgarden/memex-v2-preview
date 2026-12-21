import { Effect } from 'effect'
import { expect, it, onTestFinished } from 'vitest'
import { PageInteractionsStorage } from '@app/common/features/page-interactions/storage'
import { getContentIdForUrl } from '@app/common/features/page-interactions/utils'
import { normalizeUrl } from '@app/common/utils/url-utils/normalize'
import { createTestBackend, type TestUser } from '../core/tests/api'

const url = 'https://en.wikipedia.org/wiki/Sourdough'

it('returns only the caller’s save and personal note count for the same article', async () => {
    const backend = await createTestBackend()
    onTestFinished(() => backend.close())
    const owner = await backend.createUser()
    const reader = await backend.createUser()
    const status = (user: TestUser) =>
        Effect.runPromise(
            new PageInteractionsStorage({
                storage: user.client,
            }).getPersonalPageStatus({
                externalId: getContentIdForUrl(url),
                normalizedUrl: normalizeUrl(url),
                userId: user.id,
            }),
        )
    const html = await (await fetch(url)).text()
    const title = /<title>([^<]*)<\/title>/i.exec(html)?.[1]?.trim()
    if (!title) throw new Error('Article title missing')
    const save = async (user: TestUser) => {
        const response = await backend.callFunction<{ entity: { id: string } }>(
            'save-content-entity',
            {
                as: user,
                body: {
                    data: {
                        type: 'web',
                        url,
                        title,
                        html,
                        external_id: getContentIdForUrl(url),
                    },
                },
            },
        )
        expect(
            response.status,
            JSON.stringify(response.body).slice(0, 300),
        ).toBe(200)
        return response.body.entity.id
    }

    expect(await status(owner)).toBeNull()
    const pageId = await save(owner)
    const saved = await status(owner)
    expect(saved).toMatchObject({ page: { id: pageId }, noteCount: 0 })
    expect(saved?.page).not.toHaveProperty('html')
    expect(saved?.page).not.toHaveProperty('full_text')

    const note = await backend.callFunction<{ entity: { id: string } }>(
        'add-note-to-content',
        { as: owner, body: { content_id: pageId, note: title } },
    )
    expect(note.status).toBe(200)
    const { rows } = await backend.db.query(
        'select source_id from public.content_entities_relationships where source_id = $1 and target_id = $2',
        [note.body.entity.id, pageId],
    )
    expect(rows).toHaveLength(1)
    expect((await status(owner))?.noteCount).toBe(rows.length)
    expect(await status(reader)).toBeNull()
    const readerPageId = await save(reader)
    expect(await status(reader)).toMatchObject({
        page: { id: readerPageId },
        noteCount: 0,
    })
    expect((await status(owner))?.noteCount).toBe(rows.length)
}, 120_000)
