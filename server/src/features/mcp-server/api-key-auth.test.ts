/**
 * Backend entry: API-key auth for the public API, the MCP endpoint and the
 * published SDK (coverage-plan/backend-only.md, function-runtime
 * authorization: api-key-auth; public API + memex-sdk).
 *
 * The key is created the way Settings > MCP creates it (`generateMcpApiKey`
 * writes a UUID into the user's own settings). Identity is proven with a tag
 * each user creates through the tag picker's storage call: a key that
 * resolves to the wrong account would list the other account's tag.
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import {
    MemexApiError,
    MemexClient,
} from '../../../../client/touchpoints/sdk/src/index'
import { createTestBackend, type TestBackend } from '../core/tests/api'
import { createTestTag, generateTestApiKey } from '../core/tests/app-paths'

async function setUpKeyedUsers(backend: TestBackend) {
    const alice = await backend.createUser()
    const bob = await backend.createUser()
    const aliceId = await createTestTag(alice, alice.id)
    const bobId = await createTestTag(bob, bob.id)
    const { rows } = await backend.db.query<{ user_id: string; name: string }>(
        'select user_id, name from public.user_tags where id = $1 or id = $2',
        [aliceId, bobId],
    )
    const aliceTag = rows.find((row) => row.user_id === alice.id)?.name
    const bobTag = rows.find((row) => row.user_id === bob.id)?.name
    if (!aliceTag || !bobTag || aliceTag === bobTag)
        throw new Error('Expected distinct persisted tags for the two accounts')
    return {
        alice,
        bob,
        aliceTag,
        bobTag,
        aliceKey: await generateTestApiKey(alice),
        bobKey: await generateTestApiKey(bob),
    }
}

function tagNamesWith(
    backend: TestBackend,
    headers: Record<string, string>,
    query?: Record<string, string>,
) {
    return backend.callFunction<{ tagNames?: string[]; error?: string }>(
        'get-available-tag-names',
        { headers, ...(query ? { query } : {}) },
    )
}

function listTools(backend: TestBackend, headers: Record<string, string>) {
    return fetch(`${backend.stack.baseUrl}/api/mcp`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            ...headers,
        },
        body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/list',
        }),
    })
}

describe('API-key auth', () => {
    it('resolves a key to its owner and refuses missing, wrong and mismatched keys', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const { bob, aliceKey, aliceTag, bobTag } =
            await setUpKeyedUsers(backend)

        const own = await tagNamesWith(backend, { 'x-api-key': aliceKey })
        expect(own.status).toBe(200)
        expect(own.body.tagNames).toContain(aliceTag)
        expect(own.body.tagNames).not.toContain(bobTag)

        const missing = await tagNamesWith(backend, {})
        expect(missing.status).toBe(401)

        const wrong = await tagNamesWith(backend, {
            'x-api-key': '00000000-0000-4000-8000-000000000000',
        })
        expect(wrong.status).toBe(401)

        // Own valid key plus another account's id must not act as that account.
        const crafted = await tagNamesWith(backend, {
            'x-api-key': aliceKey,
            'x-user-id': bob.id,
        })
        expect(crafted.status).toBe(401)
        expect(JSON.stringify(crafted.body)).not.toContain(bobTag)

        // The same check right after a successful lookup of the key (cache).
        await tagNamesWith(backend, { 'x-api-key': aliceKey })
        const craftedAfterCache = await tagNamesWith(backend, {
            'x-api-key': aliceKey,
            'x-user-id': bob.id,
        })
        expect(craftedAfterCache.status).toBe(401)

        // Query-string form of the crafted request.
        const craftedQuery = await tagNamesWith(
            backend,
            {},
            { apiKey: aliceKey, userId: bob.id },
        )
        expect(craftedQuery.status).toBe(401)

        const viaQuery = await tagNamesWith(backend, {}, { apiKey: aliceKey })
        expect(viaQuery.status).toBe(200)
        expect(viaQuery.body.tagNames).toContain(aliceTag)
        expect(viaQuery.body.tagNames).not.toContain(bobTag)
    })

    it('accepts the documented key + user id form for the key owner', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const { bob, bobKey, aliceTag, bobTag } = await setUpKeyedUsers(backend)

        // Documented form (docs/general/authentication.mdx: X-User-Id or
        // ?userId=).
        const ownWithUserId = await tagNamesWith(backend, {
            'x-api-key': bobKey,
            'x-user-id': bob.id,
        })
        expect(ownWithUserId.status).toBe(200)
        expect(ownWithUserId.body.tagNames).toContain(bobTag)
        expect(ownWithUserId.body.tagNames).not.toContain(aliceTag)

        const ownWithQuery = await tagNamesWith(
            backend,
            {},
            { apiKey: bobKey, userId: bob.id },
        )
        expect(ownWithQuery.status).toBe(200)
    })

    it('rejects a replaced key immediately on both the public API and MCP', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const user = await backend.createUser()
        const firstKey = await generateTestApiKey(user)
        const checkAccess = async (apiKey: string) => {
            const headers = { 'x-api-key': apiKey }
            const [api, mcp] = await Promise.all([
                tagNamesWith(backend, headers),
                listTools(backend, headers),
            ])
            await mcp.body?.cancel()
            return { api: api.status, mcp: mcp.status }
        }

        // Exercise both resolvers before rotation so a stale cache would be visible.
        expect(await checkAccess(firstKey)).toEqual({ api: 200, mcp: 200 })
        const secondKey = await generateTestApiKey(user)
        expect(await checkAccess(firstKey)).toEqual({ api: 401, mcp: 401 })
        expect(await checkAccess(secondKey)).toEqual({ api: 200, mcp: 200 })

        // Never put a credential in the assertion diff on a failed rotation.
        const { rows } = await backend.db.query(
            `select settings->'mcpServer'->>'apiKey' = $2 as replaced
               from public.user_profiles where id = $1`,
            [user.id, secondKey],
        )
        expect(rows).toEqual([{ replaced: true }])
    })

    it('authenticates the MCP endpoint with a key and refuses a crafted user id', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const { bob, aliceKey } = await setUpKeyedUsers(backend)

        const anonymous = await listTools(backend, {})
        await anonymous.body?.cancel()
        expect(anonymous.status).toBe(401)
        expect(anonymous.headers.get('www-authenticate')).toContain(
            'resource_metadata',
        )

        const withKey = await listTools(backend, { 'x-api-key': aliceKey })
        const text = await withKey.text()
        expect(withKey.status).toBe(200)
        expect(text).toContain('"tools"')

        const crafted = await listTools(backend, {
            'x-api-key': aliceKey,
            'x-user-id': bob.id,
        })
        await crafted.body?.cancel()
        expect(crafted.status).toBe(401)
    })

    it('memex-sdk: an API key passed to MemexClient authenticates as its owner', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const { alice, aliceKey, aliceTag } = await setUpKeyedUsers(backend)

        // Control: a session token through the SDK.
        const withSession = new MemexClient({
            baseUrl: `${backend.stack.baseUrl}/api`,
            bearerToken: alice.accessToken,
        })
        expect((await withSession.getAvailableTagNames()).tagNames).toContain(
            aliceTag,
        )

        // The documented API-key option (`new MemexClient({ apiKey })`,
        // docs/general/sdk.mdx: sent as X-Api-Key).
        const withApiKey = new MemexClient({
            baseUrl: `${backend.stack.baseUrl}/api`,
            apiKey: aliceKey,
        })
        expect((await withApiKey.getAvailableTagNames()).tagNames).toContain(
            aliceTag,
        )
    })

    it('memex-sdk: a refused call surfaces as MemexApiError with the server status', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())

        const client = new MemexClient({
            baseUrl: `${backend.stack.baseUrl}/api`,
            bearerToken: 'not-a-session-token',
        })
        const error = await client.getAvailableTagNames().then(
            () => null,
            (caught: unknown) => caught,
        )
        expect(error).toBeInstanceOf(MemexApiError)
        expect({
            status: (error as MemexApiError).status,
            message: (error as MemexApiError).message,
        }).toEqual({ status: 401, message: 'Unauthorized' })
    })
})
