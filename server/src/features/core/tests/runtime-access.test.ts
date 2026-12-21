import { describe, expect, it, onTestFinished } from 'vitest'
import { createTestBackend } from './api'

describe('backend service access', () => {
    it('enforces installed service credentials and column restrictions through the gateway', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const owner = await backend.createUser()
        const other = await backend.createUser()
        const { runtimeClient } = backend.stack
        const provider = runtimeClient('provider-runtime')
        const workers = runtimeClient('workers')
        const core = runtimeClient('core')

        // The provider needs the owner ID, but never their private settings.
        const profile = await provider
            .from('user_profiles')
            .select('id')
            .eq('id', owner.id)
        expect(profile.error).toBeNull()
        expect(profile.data).toEqual([{ id: owner.id }])
        const privateProfile = await provider
            .from('user_profiles')
            .select('settings')
            .eq('id', owner.id)
        expect(privateProfile.error?.code).toBe('42501')
        expect(privateProfile.data).toBeNull()

        // Compare allowed and denied reads of the same freshly created profile.
        for (const client of [workers, core, owner.client]) {
            const own = await client
                .from('user_profiles')
                .select('id')
                .eq('id', owner.id)
            expect(own.error).toBeNull()
            expect(own.data).toEqual([{ id: owner.id }])
        }
        const foreign = await other.client
            .from('user_profiles')
            .select('id')
            .eq('id', owner.id)
        expect(foreign.error).toBeNull()
        expect(foreign.data).toEqual([])

        // Combined local Core hosts OAuth. Neither workers nor provider runtime do.
        const tokens = await core
            .from('mcp_oauth_refresh_tokens')
            .select('user_id')
            .eq('user_id', owner.id)
        expect(tokens.error).toBeNull()
        for (const client of [workers, provider]) {
            const denied = await client
                .from('mcp_oauth_refresh_tokens')
                .select('user_id')
                .eq('user_id', owner.id)
            expect(denied.error?.code).toBe('42501')
            expect(denied.data).toBeNull()
        }
    })

    it('limits split service roles to their designated writes and RPCs', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        // Local Core combines the function tiers. Verify the separate grants
        // installed by the same migration for hosted deployments as well.
        const { rows } = await backend.db.query(`
            select rolname, rolsuper, rolbypassrls,
                pg_has_role(oid, 'service_role', 'MEMBER') as admin,
                has_table_privilege(oid, 'public.mcp_oauth_access_tokens', 'INSERT') as oauth,
                has_table_privilege(oid, 'public.ai_runtime_connections', 'UPDATE') as connections,
                has_table_privilege(oid, 'public.content_entities', 'INSERT') as save,
                has_function_privilege(oid, 'public.memex_storage_quota(jsonb)', 'EXECUTE') as quota
            from pg_roles
            where rolname in ('memex_always_on', 'memex_serverless', 'memex_workers', 'memex_provider')
            order by rolname
        `)
        const restricted = {
            rolsuper: false,
            rolbypassrls: false,
            admin: false,
        }
        expect(rows).toEqual([
            {
                ...restricted,
                rolname: 'memex_always_on',
                oauth: true,
                connections: false,
                save: false,
                quota: false,
            },
            {
                ...restricted,
                rolname: 'memex_provider',
                oauth: false,
                connections: true,
                save: false,
                quota: false,
            },
            {
                ...restricted,
                rolname: 'memex_serverless',
                oauth: false,
                connections: false,
                save: true,
                quota: false,
            },
            {
                ...restricted,
                rolname: 'memex_workers',
                oauth: false,
                connections: false,
                save: true,
                quota: true,
            },
        ])
    })

    it('reserves object cleanup for the direct worker listener and limits inline indexing to revision reads', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const cleanup = await backend.db.query(`
            select rolname,
                has_function_privilege(oid, 'public.claim_unreferenced_content_body_objects(integer)', 'EXECUTE') as claim,
                has_function_privilege(oid, 'public.requeue_content_body_object_deletions(text[])', 'EXECUTE') as requeue
            from pg_roles
            where rolname in ('memex_worker_listener', 'memex_workers')
            order by rolname
        `)
        expect(cleanup.rows).toEqual([
            { rolname: 'memex_worker_listener', claim: true, requeue: true },
            { rolname: 'memex_workers', claim: false, requeue: false },
        ])

        const queue = await backend.db.query(`
            select array_agg(attname::text order by attname) filter (
                where has_column_privilege('memex_serverless', attrelid, attnum, 'SELECT')
            ) as readable,
            bool_or(has_column_privilege('memex_serverless', attrelid, attnum, 'INSERT, UPDATE')
                or has_table_privilege('memex_serverless', attrelid, 'DELETE')) as writable
            from pg_attribute
            where attrelid = 'public.qdrant_search_sync_queue'::regclass
                and attnum > 0 and not attisdropped
        `)
        expect(queue.rows).toEqual([
            { readable: ['content_id', 'revision'], writable: false },
        ])
    })

    it('lets a signed-in user join their private feed without granting Realtime database creation rights', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const { rows } = await backend.db.query(`
            select has_database_privilege('memex_realtime', current_database(), 'CREATE') as can_create,
                p.pubinsert, p.pubviaroot
            from pg_publication p
            join pg_publication_rel r on r.prpubid = p.oid
            where p.pubname = 'supabase_realtime_messages_publication'
                and r.prrelid = 'realtime.messages'::regclass
        `)
        expect(rows).toEqual([
            { can_create: false, pubinsert: true, pubviaroot: true },
        ])
        const user = await backend.createUser()
        const other = await backend.createUser()
        const topic = `user-content-changes:${user.id}`
        const feed = await backend.subscribe(user, topic)
        expect(feed.status, feed.error).toBe('SUBSCRIBED')
        const foreign = await backend.subscribe(other, topic)
        expect(foreign.status).toBe('CHANNEL_ERROR')
    })
})
