/**
 * Backend entry: a prepaid model call through `ai-provider-gateway` (the
 * route the provider runtime uses) reserves model credits, charges the real
 * OpenRouter cost and releases the rest (coverage-plan/backend-only.md,
 * ai-billing: reserve-finalize-release).
 *
 * One real OpenRouter call per run, to the cheapest text model in the stack's
 * catalog, five output tokens. Needs OPENROUTER_API_KEY in the namespace's
 * provider-keys.env.
 */
import { randomUUID } from 'node:crypto'
import { AI_PROVIDER_GATEWAY_HEADERS } from '@app/common/features/entitlements/ai-billing'
import { describe, expect, it, onTestFinished } from 'vitest'
import {
    createTestBackend,
    type TestBackend,
    type TestUser,
} from '../core/tests/api'

// Cheapest priced text model in the catalog the stack loaded (input $0.029,
// output $0.03 per million tokens on 2026-12-08).
const MODEL_ID = 'mistralai/mistral-nemo'
const GRANT_MICROS = 1_000_000

function gatewayCall(
    backend: TestBackend,
    user: TestUser,
    invocationId: string,
    userActionId: string,
) {
    return backend.callFunction<{
        usage?: { cost?: number }
        error?: { code?: string; message?: string }
    }>('ai-provider-gateway/chat/completions', {
        body: {
            model: MODEL_ID,
            messages: [{ role: 'user', content: 'Reply with the word: ok' }],
            max_tokens: 5,
        },
        headers: {
            [AI_PROVIDER_GATEWAY_HEADERS.serviceToken]:
                backend.stack.backgroundWorkerToken,
            [AI_PROVIDER_GATEWAY_HEADERS.billingScope]: 'user_action',
            [AI_PROVIDER_GATEWAY_HEADERS.userId]: user.id,
            [AI_PROVIDER_GATEWAY_HEADERS.userActionId]: userActionId,
            [AI_PROVIDER_GATEWAY_HEADERS.invocationId]: invocationId,
            [AI_PROVIDER_GATEWAY_HEADERS.aiMode]: 'custom',
            [AI_PROVIDER_GATEWAY_HEADERS.modelId]: MODEL_ID,
            [AI_PROVIDER_GATEWAY_HEADERS.fundingSource]: 'prepaid',
        },
    })
}

async function account(backend: TestBackend, user: TestUser) {
    const { rows } = await backend.db.query<{
        available: string
        reserved: string
    }>(
        `select available_micros::text as available, reserved_micros::text as reserved
         from public.model_credit_accounts where user_id = $1`,
        [user.id],
    )
    return rows[0] ?? null
}

async function invocations(backend: TestBackend, user: TestUser) {
    const { rows } = await backend.db.query<{
        invocation_key: string
        status: string
        model_id: string
        funding_source: string
        reserved_micros: string | null
        provider_cost_usd: string | null
        model_credit_debit_micros: string | null
        cost_capture_error: string | null
    }>(
        `select invocation_key, status, model_id, funding_source,
                reserved_micros::text, provider_cost_usd::text,
                model_credit_debit_micros::text, cost_capture_error
         from public.model_invocations where user_id = $1`,
        [user.id],
    )
    return rows
}

describe('ai-provider-gateway prepaid billing', () => {
    it('charges the real OpenRouter cost to model credits and releases the reservation', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const { rows: model } = await backend.db.query(
            'select 1 from public.openrouter_models where id = $1 and is_available',
            [MODEL_ID],
        )
        expect(model).toHaveLength(1)
        const user = await backend.createUser()
        const grantKey = `backend-test-${randomUUID()}`
        // Trusted setup, as a paid top-up makes it (the Stripe test covers
        // the purchase itself).
        const granted = await backend.serviceClient.rpc(
            'memex_grant_model_credits',
            {
                p_user_id: user.id,
                p_provider: 'stripe',
                p_funding_key: grantKey,
                p_amount_micros: GRANT_MICROS,
                p_provider_payment_id: grantKey,
                p_metadata: {},
            },
        )
        expect(granted.error).toBeNull()
        const before = await account(backend, user)
        expect(before).toEqual({
            available: String(GRANT_MICROS),
            reserved: '0',
        })

        const invocationId = randomUUID()
        const response = await gatewayCall(
            backend,
            user,
            invocationId,
            randomUUID(),
        )
        expect(response.status).toBe(200)
        const providerCost = response.body.usage?.cost
        expect(typeof providerCost).toBe('number')
        expect(providerCost).toBeGreaterThan(0)

        const rows = await invocations(backend, user)
        expect(rows).toHaveLength(1)
        const [invocation] = rows
        expect(invocation).toMatchObject({
            invocation_key: invocationId,
            model_id: MODEL_ID,
            funding_source: 'prepaid',
            status: 'completed',
            cost_capture_error: null,
        })
        expect(Number(invocation!.provider_cost_usd)).toBeCloseTo(
            providerCost!,
            12,
        )
        const debit = Number(invocation!.model_credit_debit_micros)
        expect(debit).toBeGreaterThanOrEqual(Math.ceil(providerCost! * 1e6))
        expect(debit).toBeLessThanOrEqual(Number(invocation!.reserved_micros))

        const after = await account(backend, user)
        expect(after).toEqual({
            available: String(GRANT_MICROS - debit),
            reserved: '0',
        })
        const { rows: lots } = await backend.db.query<{ remaining: string }>(
            `select remaining_micros::text as remaining
             from public.model_credit_funding_lots where funding_key = $1`,
            [grantKey],
        )
        expect(lots).toEqual([{ remaining: String(GRANT_MICROS - debit) }])

        const activity = await backend.callFunction<unknown>(
            'get-model-credit-activity',
            { as: user, body: {} },
        )
        expect(activity.status).toBe(200)
        expect(JSON.stringify(activity.body)).toContain(MODEL_ID)
    }, 60_000)

    it('refuses a prepaid call without model credits and records no charge', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const user = await backend.createUser()
        const before = await account(backend, user)

        const response = await gatewayCall(
            backend,
            user,
            randomUUID(),
            randomUUID(),
        )
        expect(response.status).toBe(402)
        expect(response.body.error?.code).toBe('model_credits_required')
        expect(
            (await account(backend, user)) ?? { available: '0', reserved: '0' },
        ).toEqual(before ?? { available: '0', reserved: '0' })
        expect(
            (await invocations(backend, user)).filter(
                (row) => row.status === 'completed',
            ),
        ).toEqual([])
    }, 60_000)
})
