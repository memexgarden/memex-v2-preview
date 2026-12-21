/**
 * Backend entry: deleting an account that owns a view removes the account.
 *
 * Found while building the backend fixture (2026-12-08): the `views` foreign
 * key cascades from `memex_auth.user`, and the trigger
 * `prevent_direct_view_ai_lifecycle_mutation` refuses every delete of a view
 * outside the view lifecycle functions, so the cascade fails. The web UI
 * flow is in the settings plan; this case pins the server-side outcome.
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import { createTestBackend } from '../core/tests/api'

describe('delete-user-account', () => {
    it('deletes an account that owns a view', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const user = await backend.createUser()

        const view = await backend.callFunction<{ view: { id: string } }>(
            'create-view',
            {
                as: user,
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

        const deleted = await backend.callFunction('delete-user-account', {
            as: user,
        })
        expect({ status: deleted.status, body: deleted.body }).toEqual({
            status: 200,
            body: { success: true },
        })

        const { rows } = await backend.db.query(
            `select
                (select count(*)::int from memex_auth."user" where id = $1) as auth_users,
                (select count(*)::int from public.user_profiles where id = $1) as profiles,
                (select count(*)::int from public.views where user_id = $1) as views`,
            [user.id],
        )
        expect(rows[0]).toEqual({ auth_users: 0, profiles: 0, views: 0 })
    })

    it('deletes an account that owns a view with an AI filter artifact while preserving direct-delete restriction', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const user = await backend.createUser()

        const view = await backend.callFunction<{ view: { id: string } }>(
            'create-view',
            {
                as: user,
                body: {
                    title: 'AI filtered web pages',
                    scope: {
                        version: 1,
                        expression: {
                            type: 'aiFilter',
                            aiFilterId: 'sourdough-filter',
                        },
                    },
                    aiFilters: [
                        {
                            id: 'sourdough-filter',
                            prompt: 'Articles about sourdough bread',
                            applyTo: 'summary',
                        },
                    ],
                },
            },
        )
        expect(view.status).toBe(200)
        const viewId = view.body.view.id

        const { rows: artifactRows } = await backend.db.query<{
            tag_id: string
            auto_tagging_rule_id: string
        }>(
            `select tag_id, auto_tagging_rule_id
               from public.view_ai_filter_artifacts
              where view_id = $1 and user_id = $2`,
            [viewId, user.id],
        )
        expect(artifactRows).toHaveLength(1)
        const { tag_id: tagId, auto_tagging_rule_id: ruleId } =
            artifactRows[0]!

        // Direct deletion of the artifact's rule or tag while the account
        // exists must still be blocked by the RESTRICT foreign keys.
        await expect(
            backend.db.query(
                `delete from public.user_auto_tagging_rules where id = $1`,
                [ruleId],
            ),
        ).rejects.toThrow(/view_ai_filter_artifacts_auto_tagging_rule_id_fkey/)
        await expect(
            backend.db.query(`delete from public.user_tags where id = $1`, [
                tagId,
            ]),
        ).rejects.toThrow(/view_ai_filter_artifacts_tag_id_fkey/)

        const deleted = await backend.callFunction('delete-user-account', {
            as: user,
        })
        expect({ status: deleted.status, body: deleted.body }).toEqual({
            status: 200,
            body: { success: true },
        })

        const { rows } = await backend.db.query(
            `select
                (select count(*)::int from memex_auth."user" where id = $1) as auth_users,
                (select count(*)::int from public.user_profiles where id = $1) as profiles,
                (select count(*)::int from public.views where user_id = $1) as views,
                (select count(*)::int from public.view_ai_filter_artifacts where user_id = $1) as artifacts,
                (select count(*)::int from public.user_auto_tagging_rules where id = $2) as rules,
                (select count(*)::int from public.user_tags where id = $3) as tags`,
            [user.id, ruleId, tagId],
        )
        expect(rows[0]).toEqual({
            auth_users: 0,
            profiles: 0,
            views: 0,
            artifacts: 0,
            rules: 0,
            tags: 0,
        })
    })
})
