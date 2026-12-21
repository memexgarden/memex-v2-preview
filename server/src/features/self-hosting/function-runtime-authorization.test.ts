/**
 * Backend entry: crafted requests the UI cannot send must not run user or
 * worker functions (coverage-plan/backend-only.md, function-runtime
 * authorization: crafted-request-auth-refusal, worker-service-auth-only-functions).
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import { createTestBackend } from '../core/tests/api'

// A real public article. Only its URL is used: no refused call may fetch it.
const PUBLIC_ARTICLE_URL = 'https://en.wikipedia.org/wiki/Sourdough'
// The worker case waits for the save pipeline in the stack's background workers.
const PIPELINE_TEST_TIMEOUT_MS = 240_000

async function processingRowsForUrl(
    backend: Awaited<ReturnType<typeof createTestBackend>>,
    url: string,
    since: Date,
): Promise<number> {
    const { rows } = await backend.db.query<{ count: string }>(
        `select count(*)::text as count
           from public.content_processing_requests
          where original_payload->'data'->>'url' = $1
            and created_at >= $2`,
        [url, since],
    )
    return Number(rows[0]!.count)
}

describe('function runtime authorization', () => {
    it('refuses a user function without credentials or with a malformed bearer and writes nothing', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const startedAt = new Date()

        const anonymous = await backend.callFunction('save-content-by-url', {
            body: { url: PUBLIC_ARTICLE_URL },
        })
        expect(anonymous.status).toBe(401)
        expect(anonymous.body).toEqual({ error: 'Authentication required' })

        const malformed = await backend.callFunction('save-content-by-url', {
            body: { url: PUBLIC_ARTICLE_URL },
            headers: { authorization: 'Bearer not-a-session-token' },
        })
        expect(malformed.status).toBe(401)
        expect(malformed.body).toEqual({ error: 'Unauthorized' })

        // A token signed for another instance has the right shape but no
        // valid signature here.
        const user = await backend.createUser()
        const [header, payload] = user.accessToken.split('.')
        const forged = await backend.callFunction('save-content-by-url', {
            body: { url: PUBLIC_ARTICLE_URL },
            headers: { authorization: `Bearer ${header}.${payload}.AAAA` },
        })
        expect(forged.status).toBe(401)

        expect(
            await processingRowsForUrl(backend, PUBLIC_ARTICLE_URL, startedAt),
        ).toBe(0)
    })

    it('accepts the same function with a valid session (control)', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const user = await backend.createUser()

        const result = await backend.callFunction('get-current-user-settings', {
            as: user,
        })
        expect(result.status).toBe(200)
    })

    it('refuses a session after the user signed out everywhere', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const user = await backend.createUser()
        const startedAt = new Date()

        const logout = await fetch(`${backend.stack.authApiUrl}/logout`, {
            method: 'POST',
            headers: {
                'x-memex-key': backend.stack.publishableKey,
                authorization: `Bearer ${user.accessToken}`,
            },
        })
        expect(logout.status).toBe(204)

        const { rows: sessions } = await backend.db.query(
            'select id from memex_auth.session where "userId" = $1',
            [user.id],
        )
        expect(sessions).toEqual([])

        const afterLogout = await backend.callFunction('save-content-by-url', {
            as: user,
            body: { url: PUBLIC_ARTICLE_URL },
        })
        expect(afterLogout.status).toBe(401)
        expect(
            await processingRowsForUrl(backend, PUBLIC_ARTICLE_URL, startedAt),
        ).toBe(0)
    })

    it(
        'refuses worker-only pipeline functions to anonymous callers, users and wrong worker tokens',
        async () => {
            const backend = await createTestBackend()
            onTestFinished(() => backend.close())
            const owner = await backend.createUser()

            // Prerequisite: the owner's saved page and its processing row.
            const saved = await backend.callFunction<{
                entity: { id: string }
                jobId?: string
            }>('save-content-by-url', {
                as: owner,
                body: { url: PUBLIC_ARTICLE_URL },
            })
            expect(saved.status).toBe(200)
            const entityId = saved.body.entity.id
            const processing = await backend.waitFor(
                async () => {
                    const { rows } = await backend.db.query<{
                        id: string
                        enrichment_attempts: number
                        auto_tagging_attempts: number
                        enrichment_status: string | null
                    }>(
                        `select id, enrichment_attempts, auto_tagging_attempts, enrichment_status
                       from public.content_processing_requests
                      where user_id = $1 and content_entity_id = $2`,
                        [owner.id, entityId],
                    )
                    const row = rows[0]
                    return row &&
                        row.enrichment_status !== 'pending' &&
                        row.enrichment_status !== 'running'
                        ? row
                        : null
                },
                {
                    description: 'the save pipeline to finish enrichment',
                    timeoutMs: 120_000,
                },
            )

            const crafted: {
                label: string
                headers: Record<string, string>
            }[] = [
                { label: 'anonymous', headers: {} },
                {
                    label: 'user session',
                    headers: { authorization: `Bearer ${owner.accessToken}` },
                },
                {
                    label: 'wrong worker token',
                    headers: {
                        'x-background-worker-token': 'not-the-worker-token',
                        'x-background-worker-user-id': owner.id,
                    },
                },
            ]
            for (const functionName of ['enrich-content', 'auto-tag-content']) {
                for (const attempt of crafted) {
                    const result = await backend.callFunction(functionName, {
                        body: {
                            entity_id: entityId,
                            content_entity_id: entityId,
                            processing_request_id: processing.id,
                        },
                        headers: attempt.headers,
                    })
                    expect({
                        functionName,
                        label: attempt.label,
                        status: result.status,
                    }).toEqual({
                        functionName,
                        label: attempt.label,
                        status: 401,
                    })
                    expect(result.body).toEqual({ error: 'Unauthorized' })
                }
            }

            const { rows } = await backend.db.query<{
                enrichment_attempts: number
                auto_tagging_attempts: number
            }>(
                `select enrichment_attempts, auto_tagging_attempts
               from public.content_processing_requests where id = $1`,
                [processing.id],
            )
            expect(rows[0]).toEqual({
                enrichment_attempts: processing.enrichment_attempts,
                auto_tagging_attempts: processing.auto_tagging_attempts,
            })
        },
        PIPELINE_TEST_TIMEOUT_MS,
    )
})
