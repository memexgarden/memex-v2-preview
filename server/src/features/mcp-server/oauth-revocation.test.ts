import { createHash, randomBytes } from 'node:crypto'
import { expect, it, onTestFinished } from 'vitest'
import { createTestBackend, requestJson } from '../core/tests/api'

interface TokenPair {
    access_token: string
    refresh_token: string
}

// Exercise the installed OAuth routes and the PostgreSQL rotation RPC together.
// A second authorization by the same user and client is an independent family.
it('revokes the replayed MCP grant immediately and preserves the other grant', async () => {
    const backend = await createTestBackend()
    onTestFinished(() => backend.close())
    const user = await backend.createUser()
    const base = `${backend.stack.baseUrl}/api`
    const resource = `${base}/mcp`
    const redirectUri = `${backend.stack.baseUrl}/callback`
    const registered = await requestJson<{ client_id: string }>(
        `${base}/oauth/register`,
        {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ redirect_uris: [redirectUri] }),
        },
    )
    expect(registered.status).toBe(201)
    const clientId = registered.body.client_id
    const exchange = (params: Record<string, string>) =>
        requestJson<TokenPair>(`${base}/oauth/token`, {
            method: 'POST',
            body: new URLSearchParams({
                client_id: clientId,
                resource,
                ...params,
            }),
        })

    async function authorize() {
        const verifier = randomBytes(32).toString('base64url')
        const approved = await requestJson<{ redirectTo: string }>(
            `${base}/oauth/authorize/complete`,
            {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${user.accessToken}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({
                    authorizationRequest: {
                        client_id: clientId,
                        redirect_uri: redirectUri,
                        response_type: 'code',
                        code_challenge_method: 'S256',
                        code_challenge: createHash('sha256')
                            .update(verifier)
                            .digest('base64url'),
                        resource,
                    },
                }),
            },
        )
        expect(approved.status).toBe(200)
        const code = new URL(approved.body.redirectTo).searchParams.get('code')
        if (!code) throw new Error('Missing authorization code')
        const initial = await exchange({
            grant_type: 'authorization_code',
            code,
            redirect_uri: redirectUri,
            code_verifier: verifier,
        })
        expect(initial.status).toBe(200)
        return initial.body
    }

    async function mcpStatus(pair: TokenPair) {
        const result = await requestJson(resource, {
            method: 'POST',
            headers: {
                authorization: `Bearer ${pair.access_token}`,
                'content-type': 'application/json',
                accept: 'application/json, text/event-stream',
            },
            body: JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/list',
            }),
        })
        return result.status
    }

    const refresh = (pair: TokenPair) =>
        exchange({
            grant_type: 'refresh_token',
            refresh_token: pair.refresh_token,
        })
    const initial = await authorize()
    const independent = await authorize()
    expect(await mcpStatus(initial)).toBe(200)
    const rotated = await refresh(initial)
    expect(rotated.status).toBe(200)
    expect(await mcpStatus(rotated.body)).toBe(200)

    const replay = await refresh(initial)
    expect(replay.status).toBe(400)
    expect(replay.body).toMatchObject({ error: 'invalid_grant' })
    expect(await mcpStatus(initial)).toBe(401)
    expect(await mcpStatus(rotated.body)).toBe(401)
    const refused = await refresh(rotated.body)
    expect(refused.status).toBe(400)
    expect(refused.body).toMatchObject({ error: 'invalid_grant' })
    expect(await mcpStatus(independent)).toBe(200)

    const { rows } = await backend.db.query(
        `
        select count(*) filter (where revoked_at is null)::int as active,
               count(*) filter (where revoked_at is not null)::int as revoked
        from (
            select family_id, revoked_at from public.mcp_oauth_access_tokens
              where client_id = $1 and user_id = $2
            union all
            select family_id, revoked_at from public.mcp_oauth_refresh_tokens
              where client_id = $1 and user_id = $2
        ) tokens
        group by family_id order by active
    `,
        [clientId, user.id],
    )
    expect(rows).toEqual([
        { active: 0, revoked: 4 },
        { active: 2, revoked: 0 },
    ])
    expect((await refresh(independent)).status).toBe(200)
})
