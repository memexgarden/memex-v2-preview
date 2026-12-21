import { describe, expect, it, onTestFinished } from 'vitest'
import {
    createTestBackend,
    type TestBackend,
    type TestUser,
} from '../core/tests/api'
import quoteCapture from '../twitter/testing/preview-seeds/oli_tools/tweet-2032333039456670202.json'

// Text and URL fields from https://cdn.syndication.twimg.com/tweet-result?id=1598014522098208769&token=1
// Save the captured post without profile enrichment (no X credentials in the
// isolated backend). The article is fetched by the real web save pipeline.
const launch = {
    external_id: '1598014522098208769',
    author_name: 'OpenAI',
    text: 'Try talking with ChatGPT, our new AI system which is optimized for dialogue. Your feedback will help us improve it. https://t.co/sHDm57g3Kr',
    links: [
        {
            kind: 'link',
            short_url: 'https://t.co/sHDm57g3Kr',
            expanded_url: 'https://openai.com/blog/chatgpt/',
        },
    ],
}

async function savePost(
    backend: TestBackend,
    user: TestUser,
    post: {
        external_id: string
        text: string
        quote_tweet?: string
    },
) {
    const saved = await backend.callFunction<{ entity: { id: string } }>(
        'save-content-entity',
        {
            as: user,
            body: {
                data: { type: 'twitter', ...post },
                skipFetchHydration: true,
                waitForIndexing: true,
            },
        },
    )
    expect(saved.status, JSON.stringify(saved.body).slice(0, 400)).toBe(200)
    expect(saved.body.entity.id).toBeTruthy()
    return saved.body.entity.id
}

async function saveExisting(
    backend: TestBackend,
    user: TestUser,
    contentEntityId: string,
) {
    const saved = await backend.callFunction<{ isNew: boolean }>(
        'save-user-library-entry',
        {
            as: user,
            body: { contentEntityId },
        },
    )
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    return saved.body.isNew
}

async function remove(backend: TestBackend, user: TestUser, pageId: string) {
    const removed = await backend.callFunction('delete-content-entity', {
        as: user,
        body: { kind: 'page', pageId },
    })
    expect(removed.status, JSON.stringify(removed.body)).toBe(200)
}

async function assertLibrary(
    backend: TestBackend,
    user: TestUser,
    targetId: string,
    posts: string[],
) {
    const { rows } = await backend.db.query(
        `select target.backlink_count,
                array_remove(array_agg(source.content_id order by source.content_id), null) as posts
           from public.user_content_entities target
           left join public.user_content_entity_references rel
             on rel.target_library_id = target.id and rel.user_id = target.user_id
             and rel.social_reference_id is not null
           left join public.user_content_entities source
             on source.id = rel.source_library_id and source.user_id = target.user_id
          where target.user_id = $1 and target.content_id = $2
          group by target.id`,
        [user.id, targetId],
    )
    expect(rows).toEqual([
        { backlink_count: posts.length, posts: [...posts].sort() },
    ])
    const points = await backend.qdrantPoints({
        must: [
            { key: 'content_id', match: { value: targetId } },
            { key: 'user_ids', match: { any: [user.id] } },
        ],
    })
    expect(points.length).toBeGreaterThan(0)
}

type ResultPage = {
    results: { id: string; references?: { id: string }[] }[]
    referencesByResultId: Record<string, { contentEntityIds: { id: string }[] }>
    referencedEntities: { id: string; text?: string }[]
    error?: string
}

async function assertSearch(
    backend: TestBackend,
    user: TestUser,
    query: string,
    targetId: string,
    posts: string[],
    searchMode: 'lexical' | 'hybrid' = 'lexical',
) {
    const response = await backend.callFunction<ResultPage>('search', {
        as: user,
        body: { query, searchMode, responseMode: 'full', includeNotes: false },
    })
    expect(response.status, JSON.stringify(response.body).slice(0, 400)).toBe(
        200,
    )
    const page = response.body
    expect(page.error).toBeFalsy()
    const hit = page.results.find((row) => row.id === targetId)
    expect(hit, JSON.stringify(page.results.map((row) => row.id))).toBeDefined()
    expect(hit).not.toHaveProperty('backlink_count')
    expect(hit?.references?.map((ref) => ref.id) ?? []).toEqual(posts)
    expect(
        page.referencesByResultId[targetId]?.contentEntityIds.map(
            (ref) => ref.id,
        ) ?? [],
    ).toEqual(posts)
    expect(
        page.referencedEntities
            .filter((entity) => posts.includes(entity.id))
            .map((entity) => entity.id),
    ).toEqual(posts)
}

async function assertStream(
    backend: TestBackend,
    user: TestUser,
    query: string,
    targetId: string,
    posts: string[],
) {
    const response = await backend.callFunction<string>('stream-search', {
        as: user,
        body: {
            query,
            searchMode: 'lexical',
            includeChunkContext: true,
            includeNotes: false,
        },
    })
    expect(response.status).toBe(200)
    const page = response.body
        .trim()
        .split('\n')
        .map((line): ResultPage & { type: string } => JSON.parse(line))
        .find((event) => event.type === 'results')
    expect(page?.results.map((result) => result.id)).toContain(targetId)
    expect(
        page?.referencesByResultId[targetId]?.contentEntityIds.map(
            (ref) => ref.id,
        ) ?? [],
    ).toEqual(posts)
    for (const id of posts)
        expect(page?.referencedEntities.map((item) => item.id)).toContain(id)
}

describe('personal backlinks on visible search hits', () => {
    it('saves the article once per library and finds only the posts each reader kept', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const first = await backend.createUser()
        const second = await backend.createUser()
        const reader = await backend.createUser()
        const tweetId = await savePost(backend, first, launch)
        const { rows } = await backend.db.query<{ id: string }>(
            `select page.id from public.content_entities_relationships link
               join public.content_entities page on page.id = link.target_id
              where link.source_id = $1 and link.relationship_type = 'reference'
                and page.type = 'web' and page.metadata->>'public_web_scope' = 'shared-public-web'`,
            [tweetId],
        )
        expect(rows).toHaveLength(1)
        const articleId = rows[0]!.id
        // "Proximal Policy Optimization" is in the Methods section, not in the tweet.
        const query = 'proximal'
        expect(launch.text.toLowerCase()).not.toContain(query)
        const matchingChunks = async () =>
            (
                await backend.db.query(
                    `select id, content_entity_id from public.content_search_chunks c
              where content_entity_id = any($1::uuid[]) and public.chunk_text(c) ilike $2 order by id`,
                    [[tweetId, articleId], '%' + query + '%'],
                )
            ).rows
        const original = await matchingChunks()
        expect(original.length).toBeGreaterThan(0)
        expect(
            original.every((row) => row.content_entity_id === articleId),
        ).toBe(true)
        await assertLibrary(backend, first, articleId, [tweetId])
        await assertSearch(backend, first, query, articleId, [tweetId])

        expect(await saveExisting(backend, reader, articleId)).toBe(true)
        await assertLibrary(backend, reader, articleId, [])
        await assertSearch(backend, reader, query, articleId, [])

        // An already-indexed shared tweet skips fetching and enrichment.
        const repeated = await backend.callFunction<{ entity: { id: string } }>(
            'save-content-entity',
            {
                as: second,
                body: {
                    data: { type: 'twitter', external_id: launch.external_id },
                    waitForIndexing: true,
                },
            },
        )
        expect(
            repeated.status,
            JSON.stringify(repeated.body).slice(0, 400),
        ).toBe(200)
        expect(repeated.body.entity.id).toBe(tweetId)
        await assertLibrary(backend, second, articleId, [tweetId])
        await assertSearch(
            backend,
            second,
            query,
            articleId,
            [tweetId],
            'hybrid',
        )
        await assertStream(backend, second, query, articleId, [tweetId])
        await assertStream(backend, reader, query, articleId, [])
        const light = await backend.callFunction<{
            results: { contentEntityId: string; backlinks?: string[] }[]
        }>('search', {
            as: second,
            body: { query, searchMode: 'lexical', responseMode: 'lightweight' },
        })
        expect(
            light.body.results.find(
                (item) => item.contentEntityId === articleId,
            )?.backlinks,
        ).toEqual([tweetId])
        expect(await saveExisting(backend, second, tweetId)).toBe(false)
        expect(await savePost(backend, first, launch)).toBe(tweetId)
        await assertLibrary(backend, second, articleId, [tweetId])
        await assertLibrary(backend, first, articleId, [tweetId])
        expect(await matchingChunks()).toEqual(original)

        await remove(backend, first, tweetId)
        await assertLibrary(backend, first, articleId, [])
        await assertSearch(backend, first, query, articleId, [])
        await assertSearch(backend, second, query, articleId, [tweetId])
        expect(await saveExisting(backend, first, tweetId)).toBe(true)
        await assertLibrary(backend, first, articleId, [tweetId])
        await assertSearch(backend, first, query, articleId, [tweetId])
        await remove(backend, first, articleId)
        expect(await saveExisting(backend, first, articleId)).toBe(true)
        await assertLibrary(backend, first, articleId, [tweetId])
        await assertLibrary(backend, reader, articleId, [])

        // Recreate the state of a tweet indexed before article processing.
        // Leave the actual tweet, article, chunks and library rows intact.
        const removed = await backend.db.query(
            `delete from public.content_entities_relationships
              where source_id = $1 and target_id = $2 and relationship_type = 'reference'`,
            [tweetId, articleId],
        )
        expect(removed.rowCount).toBe(1)
        await assertLibrary(backend, first, articleId, [])
        await assertLibrary(backend, second, articleId, [])
        const later = await backend.createUser()
        expect(await saveExisting(backend, later, tweetId)).toBe(true)
        for (const owner of [first, second, later]) {
            await assertLibrary(backend, owner, articleId, [tweetId])
        }
        await assertSearch(backend, later, query, articleId, [tweetId])
        await assertLibrary(backend, reader, articleId, [])
        expect(await matchingChunks()).toEqual(original)
    }, 240_000)

    it('resolves a saved quote through its original post for a second user', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const first = await backend.createUser()
        const second = await backend.createUser()
        const quote = quoteCapture.result.tweetResult.result
        const original = quote.quoted_status_result.result
        const targetId = await savePost(backend, first, {
            external_id: original.rest_id,
            text: original.legacy.full_text,
        })
        const postId = await savePost(backend, first, {
            external_id: quote.rest_id,
            text: quote.legacy.full_text,
            quote_tweet: targetId,
        })
        await assertLibrary(backend, first, targetId, [postId])
        expect(await saveExisting(backend, second, postId)).toBe(true)
        await assertLibrary(backend, second, targetId, [postId])
        await assertSearch(backend, second, 'legislation', targetId, [postId])
        // The article describes when training finished and the quoted post
        // describes a finished review. One page must resolve both independently.
        const launchId = await savePost(backend, second, launch)
        const both = await backend.callFunction<ResultPage>('search', {
            as: second,
            body: {
                query: 'finished',
                searchMode: 'lexical',
                responseMode: 'full',
                includeNotes: false,
            },
        })
        expect(both.status).toBe(200)
        expect(both.body.results.map((hit) => hit.id)).toContain(targetId)
        expect(
            both.body.results
                .find((hit) => hit.id === targetId)
                ?.references?.map((ref) => ref.id),
        ).toEqual([postId])
        const article = both.body.results.find((hit) => hit.id !== targetId)
        expect(article?.references?.map((ref) => ref.id)).toEqual([launchId])
        expect(
            both.body.referencedEntities.map((entity) => entity.id).sort(),
        ).toEqual([postId, launchId].sort())

        await remove(backend, second, postId)
        await assertLibrary(backend, second, targetId, [])
        await assertLibrary(backend, first, targetId, [postId])
    }, 180_000)
})
