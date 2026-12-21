/**
 * Backend entry: deleting an account on an instance without STRIPE_SECRET_KEY
 * succeeds instead of calling Stripe to cancel subscriptions.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { createTestBackend } from '../core/tests/api'

describe('delete-user-account without Stripe configured', () => {
    it('deletes an account when STRIPE_SECRET_KEY is not configured', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())

        const envText = readFileSync(
            path.join(backend.stack.homeDir, '.env'),
            'utf8',
        )
        const stripeSecretKey =
            envText.match(/^STRIPE_SECRET_KEY=(.*)$/m)?.[1]?.trim() ?? ''
        // Compare without printing the key: a failure must never show its value.
        expect(
            stripeSecretKey.length === 0,
            'this test needs a namespace without STRIPE_SECRET_KEY',
        ).toBe(true)

        const user = await backend.createUser()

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
                (select count(*)::int from public.user_profiles where id = $1) as profiles`,
            [user.id],
        )
        expect(rows[0]).toEqual({ auth_users: 0, profiles: 0 })
    })
})
