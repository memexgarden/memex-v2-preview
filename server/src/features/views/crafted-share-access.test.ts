/**
 * Backend entry: view grants are enforced server-side for crafted requests
 * (coverage-plan/backend-only.md, sharing and views access: crafted-share-access;
 * search backend edges: search-library-membership-check for view search).
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import {
    createTestBackend,
    type TestBackend,
    type TestUser,
} from '../core/tests/api'

const WEB_PAGES_SCOPE = {
    version: 1,
    expression: { type: 'contentType', contentType: 'web' },
}

async function createOwnerView(backend: TestBackend, owner: TestUser) {
    const created = await backend.callFunction<{
        view: { id: string; title: string }
    }>('create-view', {
        as: owner,
        body: { title: 'Web pages', scope: WEB_PAGES_SCOPE },
    })
    expect(created.status).toBe(200)
    return created.body.view
}

async function viewRow(backend: TestBackend, viewId: string) {
    const { rows } = await backend.db.query(
        'select user_id, title, revision, scope from public.views where id = $1',
        [viewId],
    )
    return rows[0]
}

async function grantsFor(backend: TestBackend, userId: string) {
    const { rows } = await backend.db.query(
        `select g.role, r.access_mode
           from public.shared_resource_grants g
           join public.shared_resources r on r.id = g.shared_resource_id
          where g.grantee_user_id = $1 and g.revoked_at is null`,
        [userId],
    )
    return rows
}

function expectRefused(
    label: string,
    result: { status: number; body: unknown },
) {
    expect({ label, refused: result.status >= 400 }).toEqual({
        label,
        refused: true,
    })
    expect(JSON.stringify(result.body)).not.toContain('"view":')
}

describe('crafted share access', () => {
    it('a non-member cannot read, change, delete or search another account view', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const owner = await backend.createUser()
        const other = await backend.createUser()
        const view = await createOwnerView(backend, owner)
        const before = await viewRow(backend, view.id)

        expectRefused(
            'get-view',
            await backend.callFunction('get-view', {
                as: other,
                body: { viewId: view.id },
            }),
        )
        expectRefused(
            'update-view',
            await backend.callFunction('update-view', {
                as: other,
                body: { viewId: view.id, title: 'Taken over' },
            }),
        )
        expectRefused(
            'delete-view',
            await backend.callFunction('delete-view', {
                as: other,
                body: { viewId: view.id },
            }),
        )
        expectRefused(
            'share-view',
            await backend.callFunction('share-view', {
                as: other,
                body: { viewId: view.id, accessMode: 'public_link' },
            }),
        )
        expectRefused(
            'execute-view-search',
            await backend.callFunction('execute-view-search', {
                as: other,
                body: { viewId: view.id },
            }),
        )

        expect(await viewRow(backend, view.id)).toEqual(before)
        expect(await grantsFor(backend, other.id)).toEqual([])
        const { rows: shares } = await backend.db.query(
            'select id from public.shared_resources where resource_id::text = $1 or view_id::text = $1',
            [view.id],
        )
        expect(shares).toEqual([])
    })

    it('a read-only link cannot be joined as a writer or used to change the view, and stops working once deleted', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const owner = await backend.createUser()
        const other = await backend.createUser()
        const view = await createOwnerView(backend, owner)

        const shared = await backend.callFunction<{
            sharedResourceId: string
            publicToken?: string
        }>('share-view', {
            as: owner,
            body: { viewId: view.id, accessMode: 'public_link' },
        })
        expect(shared.status).toBe(200)
        const token = shared.body.publicToken
        expect(token).toEqual(expect.any(String))
        const before = await viewRow(backend, view.id)

        const joinedAsWriter = await backend.callFunction<{
            accessRole?: string
        }>('join-view', { as: other, body: { token, role: 'writer' } })
        if (joinedAsWriter.status === 200) {
            // Joining may succeed, but never with more than read access.
            expect(joinedAsWriter.body.accessRole).toBe('viewer')
        }
        for (const grant of await grantsFor(backend, other.id)) {
            expect(grant.role).toBe('viewer')
        }

        expectRefused(
            'update-view as link viewer',
            await backend.callFunction('update-view', {
                as: other,
                body: { viewId: view.id, title: 'Taken over' },
            }),
        )
        expectRefused(
            'delete-view as link viewer',
            await backend.callFunction('delete-view', {
                as: other,
                body: { viewId: view.id },
            }),
        )
        expect(await viewRow(backend, view.id)).toEqual(before)

        // Control: the link works for reading while it exists.
        const readable = await backend.callFunction('get-view', {
            as: other,
            body: { token },
        })
        expect(readable.status).toBe(200)

        const deleted = await backend.callFunction('delete-shared-view-link', {
            as: owner,
            body: { sharedResourceId: shared.body.sharedResourceId },
        })
        expect(deleted.status).toBe(200)
        expectRefused(
            'get-view with deleted link',
            await backend.callFunction('get-view', {
                as: other,
                body: { token },
            }),
        )
        expectRefused(
            'get-view with deleted link, anonymous',
            await backend.callFunction('get-view', { body: { token } }),
        )
    })
})
