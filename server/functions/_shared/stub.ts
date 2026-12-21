/// <reference lib="deno.ns" />
import type { EdgeHandler } from './wrapper.ts'

export const notMigratedHandler: EdgeHandler = () => async () =>
    new Response(
        JSON.stringify({
            error: 'Not yet migrated to Deno',
            code: 'NOT_MIGRATED',
        }),
        {
            status: 501,
            headers: { 'Content-Type': 'application/json' },
        },
    )
