/**
 * Backend entry (schema/RLS check): another account, or an anonymous caller
 * with the publishable key, cannot read, change or delete an account's rows
 * through the public REST route (coverage-plan/backend-only.md,
 * database-rls: cross-user-row-isolation).
 *
 * The owner's rows come from the app's own functions (save a real public page,
 * add a note, create a view). The test then checks every public table that
 * holds a row of the owner, so a new table is covered without a test change.
 *
 * `user_public_profiles` is readable by everyone by design (policy
 * `user_public_profiles_public_select`); only its writes are checked.
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import { createTestBackend, type TestBackend, type TestUser } from './api'

const PUBLIC_ARTICLE_URL = 'https://en.wikipedia.org/wiki/Sourdough'
const PUBLICLY_READABLE_TABLES = new Set(['user_public_profiles'])
// The seed waits for the save pipeline in the stack's background workers.
const PIPELINE_TEST_TIMEOUT_MS = 240_000

interface OwnedTable {
    table: string
    column: string
    count: number
}

async function tablesWithRowsOf(
    backend: TestBackend,
    userId: string,
): Promise<OwnedTable[]> {
    const { rows: columns } = await backend.db.query<{
        table_name: string
        column_name: string
    }>(
        `select c.table_name, c.column_name
           from information_schema.columns c
           join information_schema.tables t
             on t.table_schema = c.table_schema and t.table_name = c.table_name
          where c.table_schema = 'public'
            and t.table_type = 'BASE TABLE'
            and (c.column_name in ('user_id', 'owner_user_id', 'creator_id', 'created_by')
                 or (c.table_name = 'user_profiles' and c.column_name = 'id'))
          order by 1, 2`,
    )
    const owned: OwnedTable[] = []
    for (const { table_name, column_name } of columns) {
        const { rows } = await backend.db.query<{ count: string }>(
            `select count(*)::text as count from public."${table_name}" where "${column_name}"::text = $1`,
            [userId],
        )
        const count = Number(rows[0]!.count)
        if (count > 0)
            owned.push({ table: table_name, column: column_name, count })
    }
    return owned
}

async function restRequest(
    backend: TestBackend,
    path: string,
    init: { method: string; accessToken?: string; body?: unknown },
): Promise<{ status: number; body: unknown }> {
    const response = await fetch(`${backend.stack.restUrl}/${path}`, {
        method: init.method,
        headers: {
            'x-memex-key': backend.stack.publishableKey,
            ...(init.accessToken
                ? { authorization: `Bearer ${init.accessToken}` }
                : {}),
            'content-type': 'application/json',
            prefer: 'return=representation',
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    })
    const text = await response.text()
    let body: unknown = text
    try {
        body = text ? JSON.parse(text) : null
    } catch {
        // keep text
    }
    return { status: response.status, body }
}

/** Refused, or allowed with no row of the owner in it. */
function expectNoAccess(
    label: string,
    result: { status: number; body: unknown },
): void {
    const refused = [401, 403, 404].includes(result.status)
    const empty =
        (result.status === 200 || result.status === 206) &&
        Array.isArray(result.body) &&
        result.body.length === 0
    expect({
        label,
        status: result.status,
        refusedOrEmpty: refused || empty,
    }).toEqual({
        label,
        status: result.status,
        refusedOrEmpty: true,
    })
}

async function seedOwnerData(backend: TestBackend, owner: TestUser) {
    const saved = await backend.callFunction<{ entity: { id: string } }>(
        'save-content-by-url',
        { as: owner, body: { url: PUBLIC_ARTICLE_URL } },
    )
    expect(saved.status).toBe(200)
    const note = await backend.callFunction<{ entity: { id: string } }>(
        'add-note-to-content',
        {
            as: owner,
            body: {
                content_id: saved.body.entity.id,
                note: PUBLIC_ARTICLE_URL,
            },
        },
    )
    expect(note.status).toBe(200)
    const noteId = note.body.entity.id
    const view = await backend.callFunction<{ view: { id: string } }>(
        'create-view',
        {
            as: owner,
            body: {
                title: 'Web pages',
                scope: {
                    version: 1,
                    expression: { type: 'contentType', contentType: 'web' },
                },
            },
        },
    )
    expect(view.status).toBe(200)
    // The save and the note run the pipeline in the background, which keeps
    // adding the owner's rows (model_invocations, ...) until it finishes.
    await backend.waitFor(
        async () => {
            const { rows } = await backend.db.query<{
                open: number
                total: number
            }>(
                `select count(*) filter (where current_stage <> 'completed')::int as open,
                        count(*)::int as total
                   from public.content_processing_requests where user_id = $1`,
                [owner.id],
            )
            return rows[0]!.total > 0 && rows[0]!.open === 0
        },
        {
            description: "the owner's save pipeline to finish",
            timeoutMs: 180_000,
        },
    )
    // A note's processing request completes at save time; its enrichment
    // (summary, a model invocation) and then its indexing run afterwards
    // without that request (save-content-entity.ts, annotation branch). The
    // note's own search points are written last, after both.
    await backend.waitFor(
        async () =>
            (
                await backend.qdrantPoints({
                    must: [{ key: 'content_id', match: { value: noteId } }],
                })
            ).length > 0,
        {
            description: "the owner's note to be enriched and indexed",
            timeoutMs: 180_000,
        },
    )
}

describe('cross-user row isolation', () => {
    it(
        'another signed-in account cannot read, move or delete the owner rows',
        async () => {
            const backend = await createTestBackend()
            onTestFinished(() => backend.close())
            const owner = await backend.createUser()
            const other = await backend.createUser()
            await seedOwnerData(backend, owner)

            const before = await tablesWithRowsOf(backend, owner.id)
            const tables = before.map((entry) => entry.table)
            // The seeded data reaches these tables; the check is meaningless
            // without them.
            expect(tables).toEqual(
                expect.arrayContaining([
                    'user_profiles',
                    'user_content_entities',
                    // Notes are content entities owned by their author.
                    'content_entities',
                    'views',
                    'content_processing_requests',
                ]),
            )

            for (const { table, column } of before) {
                const filter = `${table}?${column}=eq.${owner.id}`
                if (!PUBLICLY_READABLE_TABLES.has(table)) {
                    expectNoAccess(
                        `select ${table}`,
                        await restRequest(backend, filter, {
                            method: 'GET',
                            accessToken: other.accessToken,
                        }),
                    )
                }
                expectNoAccess(
                    `update ${table}`,
                    await restRequest(backend, filter, {
                        method: 'PATCH',
                        accessToken: other.accessToken,
                        body: { [column]: other.id },
                    }),
                )
                expectNoAccess(
                    `delete ${table}`,
                    await restRequest(backend, filter, {
                        method: 'DELETE',
                        accessToken: other.accessToken,
                    }),
                )
            }

            expect(await tablesWithRowsOf(backend, owner.id)).toEqual(before)
        },
        PIPELINE_TEST_TIMEOUT_MS,
    )

    it(
        'an anonymous caller with the publishable key cannot read, move or delete the owner rows',
        async () => {
            const backend = await createTestBackend()
            onTestFinished(() => backend.close())
            const owner = await backend.createUser()
            await seedOwnerData(backend, owner)
            const before = await tablesWithRowsOf(backend, owner.id)

            for (const { table, column } of before) {
                const filter = `${table}?${column}=eq.${owner.id}`
                if (!PUBLICLY_READABLE_TABLES.has(table)) {
                    expectNoAccess(
                        `anon select ${table}`,
                        await restRequest(backend, filter, { method: 'GET' }),
                    )
                }
                expectNoAccess(
                    `anon update ${table}`,
                    await restRequest(backend, filter, {
                        method: 'PATCH',
                        body: { [column]: null },
                    }),
                )
                expectNoAccess(
                    `anon delete ${table}`,
                    await restRequest(backend, filter, { method: 'DELETE' }),
                )
            }

            expect(await tablesWithRowsOf(backend, owner.id)).toEqual(before)
        },
        PIPELINE_TEST_TIMEOUT_MS,
    )

    it(
        'the owner reads the same rows through the same route (control)',
        async () => {
            const backend = await createTestBackend()
            onTestFinished(() => backend.close())
            const owner = await backend.createUser()
            await seedOwnerData(backend, owner)

            const result = await restRequest(
                backend,
                `views?user_id=eq.${owner.id}&select=id,title`,
                { method: 'GET', accessToken: owner.accessToken },
            )
            expect(result.status).toBe(200)
            expect(result.body).toEqual([
                { id: expect.any(String), title: 'Web pages' },
            ])
        },
        PIPELINE_TEST_TIMEOUT_MS,
    )
})
