/**
 * Backend entry: an X post whose video is a finished X broadcast gets the
 * replay's transcript, and asking the agent about the post loads that
 * transcript as the post's full content (the "summarize this X video" path).
 *
 * Data: a real public NASA post that links its finished broadcast. The post
 * and its author's profile are captured X API v2 responses (test namespaces
 * have no working X fetch), saved the way X sync saves them: by the background
 * worker with `prefetchedXPost` and `prefetchedXProfile`. The replay lookup on
 * X's broadcast API, the transcription
 * and the agent context run live, so the namespace's provider-keys.env needs
 * GROQ_API_KEY, OPENROUTER_API_KEY and MEMEX_MEDIA_TRANSCRIPTION_ENABLED=true,
 * and the machine needs ffmpeg.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import {
    createExternalHttpReplay,
    createTestBackend,
    type ExternalHttpCapture,
    type TestBackend,
    type TestUser,
} from '../core/tests/api'

// "NASA Science Live: Asteroid Close Approach", a 29-minute broadcast that
// ended with its replay available.
const POST_ID = '1254848053070135297'
const POST_URL = `https://x.com/NASA/status/${POST_ID}`
const BROADCAST_URL = 'https://x.com/i/broadcasts/1BRJjQqegjZGw'
const POST_CAPTURE = resolve(
    __dirname,
    `testing/captures/x-api-post-${POST_ID}.json`,
)
const AUTHOR_CAPTURE = resolve(
    __dirname,
    'testing/captures/x-api-user-NASA.json',
)
// Fetch, replay download, transcription and indexing run in the stack's
// background pipeline.
const PIPELINE_TIMEOUT_MS = 600_000
const TEST_TIMEOUT_MS = 720_000

interface ProcessingRow {
    id: string
    enrichment_status: string
    enrichment_error: string | null
    last_error_message: string | null
}

interface StoredVideo {
    original_url?: string
    audio_url?: string
    transcript_ref?: { languages?: string[] }
}

interface ReferenceContextBody {
    sources: {
        contentEntityId: string
        url: string
        chunks: { contentEntityId: string; text: string; startTime?: number }[]
    }[]
}

async function capturedResponse<Body>(path: string): Promise<Body> {
    const capture = JSON.parse(
        readFileSync(path, 'utf8'),
    ) as ExternalHttpCapture
    const replay = createExternalHttpReplay([capture])
    const response = await replay.fetch(capture.request.url, {
        headers: { authorization: 'Bearer captured' },
    })
    replay.assertExhausted()
    return (await response.json()) as Body
}

function saveAsWorker(
    backend: TestBackend,
    owner: TestUser,
    body: Record<string, unknown>,
) {
    return backend.callFunction<{ entity: { id: string } }>(
        'save-content-entity',
        {
            headers: {
                authorization: null,
                'x-background-worker-token':
                    backend.stack.backgroundWorkerToken,
                'x-background-worker-user-id': owner.id,
            },
            body,
        },
    )
}

/**
 * Enrichment of a post also saves its author's profile, which a test
 * namespace cannot fetch. X sync saves profiles with the profile it already
 * read; this does the same with the captured one.
 */
async function saveAuthorProfile(
    backend: TestBackend,
    owner: TestUser,
): Promise<void> {
    const { data: user } = await capturedResponse<{
        data: {
            id: string
            name: string
            username: string
            description: string
            profile_image_url: string
        }
    }>(AUTHOR_CAPTURE)
    const saved = await saveAsWorker(backend, owner, {
        data: {
            type: 'twitterProfile',
            external_id: user.username.toLowerCase(),
            author_handle: user.username,
        },
        skipUserLibrary: true,
        prefetchedXProfile: {
            id: user.id,
            name: user.name,
            username: user.username,
            description: user.description,
            profileImageUrl: user.profile_image_url,
        },
    })
    expect(saved.status).toBe(200)
}

async function savePost(
    backend: TestBackend,
    owner: TestUser,
): Promise<{ entityId: string; row: ProcessingRow }> {
    await saveAuthorProfile(backend, owner)
    const saved = await saveAsWorker(backend, owner, {
        data: { type: 'twitter', external_id: POST_ID },
        prefetchedXPost: await capturedResponse(POST_CAPTURE),
    })
    expect(saved.status).toBe(200)
    const entityId = saved.body.entity.id
    const row = await backend.waitFor(
        async () => {
            const { rows } = await backend.db.query<ProcessingRow>(
                `select id, enrichment_status, enrichment_error,
                        last_error_message
                   from public.content_processing_requests
                  where user_id = $1 and content_entity_id = $2`,
                [owner.id, entityId],
            )
            // Wait for the enrichment stage only: the later auto-tagging
            // stage of a save can stay running indefinitely.
            const enriched = rows.find((row) =>
                ['completed', 'failed', 'skipped'].includes(
                    row.enrichment_status,
                ),
            )
            return enriched ?? null
        },
        {
            description: 'the enrichment of the saved post to finish',
            timeoutMs: PIPELINE_TIMEOUT_MS,
        },
    )
    return { entityId, row }
}

async function broadcastVideo(
    backend: TestBackend,
    entityId: string,
): Promise<StoredVideo | undefined> {
    const { rows } = await backend.db.query<{ media: StoredVideo[] | null }>(
        `select metadata->'media' as media
           from public.content_entities where id = $1`,
        [entityId],
    )
    return rows[0]?.media?.find((entry) => entry.original_url === BROADCAST_URL)
}

async function postAlreadyOnStack(backend: TestBackend): Promise<boolean> {
    const { rows } = await backend.db.query(
        `select id from public.content_entities
          where type = 'twitter' and external_id = $1`,
        [POST_ID],
    )
    return rows.length > 0
}

describe('X post with a finished broadcast', () => {
    it(
        'saving the post stores the broadcast replay and its transcript',
        async () => {
            const backend = await createTestBackend()
            onTestFinished(() => backend.close())
            const owner = await backend.createUser()
            const alreadyOnStack = await postAlreadyOnStack(backend)

            const { entityId, row } = await savePost(backend, owner)

            // An earlier save on this stack already enriched the shared post;
            // this save then takes the real "already indexed" branch.
            expect({
                enrichment_status: row.enrichment_status,
                enrichment_error: row.enrichment_error,
                last_error_message: row.last_error_message,
            }).toEqual({
                enrichment_status: alreadyOnStack ? 'skipped' : 'completed',
                enrichment_error: null,
                last_error_message: null,
            })
            const video = await broadcastVideo(backend, entityId)
            expect(video).toBeDefined()
            const replay = new URL(video!.audio_url ?? '')
            expect(replay.protocol).toBe('https:')
            expect(replay.pathname).toMatch(/\.m3u8$/)
            expect(video!.transcript_ref?.languages?.length).toBeGreaterThan(0)
        },
        TEST_TIMEOUT_MS,
    )

    it(
        "asking about the post loads the broadcast transcript as the post's content",
        async () => {
            const backend = await createTestBackend()
            onTestFinished(() => backend.close())
            const owner = await backend.createUser()
            // Prerequisite: the post is in the person's library. Its
            // enrichment may end either way; asking must still load the
            // transcript.
            const { entityId } = await savePost(backend, owner)

            const context = await backend.callFunction<ReferenceContextBody>(
                'get-agent-reference-context',
                { as: owner, body: { contentIds: [entityId] } },
            )

            expect(context.status).toBe(200)
            expect(context.body.sources).toHaveLength(1)
            const [source] = context.body.sources
            expect(source!.contentEntityId).toBe(entityId)
            expect(source!.url).toBe(POST_URL)
            // Transcript chunks carry the time of their segment in the replay.
            const timedChunks = source!.chunks.filter(
                (chunk) =>
                    typeof chunk.startTime === 'number' &&
                    chunk.text.trim().length > 0,
            )
            expect(timedChunks.length).toBeGreaterThan(0)
            // Persisted: the post now holds the transcript the agent read.
            const video = await broadcastVideo(backend, entityId)
            expect(video?.transcript_ref?.languages?.length).toBeGreaterThan(0)
        },
        TEST_TIMEOUT_MS,
    )
})
