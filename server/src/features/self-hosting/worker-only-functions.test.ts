/**
 * Backend entry: the remaining worker-only pipeline functions (no
 * `requiresAuth`, background worker credential only) refuse public callers
 * (coverage-plan/backend-only.md, worker-service-auth-only-functions).
 * `enrich-content` and `auto-tag-content` are covered with real state in
 * function-runtime-authorization.test.ts; `index-content` accepts users and
 * is covered in search/index-content-authorization.test.ts.
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import { createTestBackend } from '../core/tests/api'

const WORKER_ONLY_FUNCTIONS = [
    'process-pdf-embeddings',
    'process-twitter-mention',
    'sweep-auto-tagging-backfill',
    'tiktok-enrich-content',
]

describe('worker-only functions', () => {
    it('refuse anonymous callers, user sessions, API keys and wrong worker tokens', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const user = await backend.createUser()

        const attempts: Record<string, Record<string, string>> = {
            anonymous: {},
            'user session': { authorization: `Bearer ${user.accessToken}` },
            'service role key as bearer': {
                authorization: `Bearer ${backend.stack.serviceRoleKey}`,
            },
            'wrong worker token': {
                'x-background-worker-token': 'not-the-worker-token',
                'x-background-worker-user-id': user.id,
            },
            'empty worker token': { 'x-background-worker-token': '' },
        }
        const results: string[] = []
        for (const name of WORKER_ONLY_FUNCTIONS) {
            for (const [label, headers] of Object.entries(attempts)) {
                const result = await backend.callFunction(name, {
                    body: { userId: user.id, user_id: user.id },
                    headers,
                })
                results.push(
                    `${name} / ${label}: ${result.status} ${JSON.stringify(result.body)}`,
                )
            }
        }
        expect(results).toEqual(
            WORKER_ONLY_FUNCTIONS.flatMap((name) =>
                Object.keys(attempts).map(
                    (label) =>
                        `${name} / ${label}: 401 {"error":"Unauthorized"}`,
                ),
            ),
        )
    })
})
