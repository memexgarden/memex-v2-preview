/**
 * Backend entry (webhook, no UI): Stripe credit purchases with real test-mode
 * data (coverage-plan/backend-only.md, entitlements: Stripe webhook).
 *
 * Every payment here is a real Stripe test-mode payment on Memex's own
 * checkout or PaymentIntent, made by the product's functions
 * (`checkout`); the test completes the Stripe page
 * the way the Stripe CLI's own `checkout.session.completed` fixture does
 * (`payment_pages/<id>/confirm` with the test card `tok_visa`). Events are the
 * real events Stripe made for those payments: delivered by `stripe listen`, or
 * read back from Stripe's events API and delivered again with the namespace's
 * webhook secret (the secret `stripe listen` signs with).
 *
 * Needs, in `.cache/e2e/<namespace>/provider-keys.env`: a test-mode
 * `STRIPE_SECRET_KEY` (sk_test_) and `STRIPE_WEBHOOK_SECRET` from
 * `stripe listen --print-secret`; and the Stripe CLI on PATH.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createHmac, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
    getBillingPlanIncludedUsageBalanceMicros,
    resolveBillingPlanCatalogEntry,
} from '@app/common/features/entitlements/plan-catalog'
import { describe, expect, it, onTestFinished } from 'vitest'
import {
    createTestBackend,
    type ExternalHttpCapture,
    type TestBackend,
    type TestUser,
} from '../core/tests/api'

const PACK_ID = 'credit-pack-1000'
const LISTEN_EVENTS = [
    'checkout.session.completed',
    'payment_intent.succeeded',
    'charge.refunded',
    'charge.dispute.created',
    'charge.dispute.closed',
]
// The billing address the Stripe CLI's checkout fixture uses for its test card.
const TEST_CARD_BILLING = {
    'billing_details[name]': 'Jenny Rosen',
    'billing_details[address][line1]': '354 Oyster Point Blvd',
    'billing_details[address][postal_code]': '94080',
    'billing_details[address][city]': 'South San Francisco',
    'billing_details[address][state]': 'CA',
    'billing_details[address][country]': 'US',
}

interface StripeKeys {
    secretKey: string
    webhookSecret: string
}

interface StripeEvent {
    id: string
    type: string
    created: number
    data: { object: Record<string, unknown> & { id: string } }
}

function readStripeKeys(backend: TestBackend): StripeKeys {
    const file = path.join(backend.stack.homeDir, 'provider-keys.env')
    const text = readFileSync(file, 'utf8')
    const read = (name: string) =>
        text.match(new RegExp(`^${name}=(.*)$`, 'm'))?.[1]?.trim() ?? ''
    const keys = {
        secretKey: read('STRIPE_SECRET_KEY'),
        webhookSecret: read('STRIPE_WEBHOOK_SECRET'),
    }
    if (!keys.secretKey.startsWith('sk_test_')) {
        throw new Error(`${file} needs a test-mode STRIPE_SECRET_KEY.`)
    }
    if (!keys.webhookSecret.startsWith('whsec_')) {
        throw new Error(
            `${file} needs STRIPE_WEBHOOK_SECRET from \`stripe listen --print-secret\`.`,
        )
    }
    return keys
}

async function stripeApi<T = Record<string, any>>(
    keys: StripeKeys,
    method: 'GET' | 'POST',
    apiPath: string,
    params: Record<string, string> = {},
): Promise<T> {
    const query = new URLSearchParams(params).toString()
    const url =
        method === 'GET' && query
            ? `https://api.stripe.com/v1/${apiPath}?${query}`
            : `https://api.stripe.com/v1/${apiPath}`
    const response = await fetch(url, {
        method,
        headers: {
            authorization: `Bearer ${keys.secretKey}`,
            'content-type': 'application/x-www-form-urlencoded',
        },
        ...(method === 'POST' ? { body: query } : {}),
    })
    const body = (await response.json()) as T & {
        error?: Record<string, unknown>
    }
    if (!response.ok) {
        throw new Error(
            `Stripe ${method} ${apiPath} failed with ${response.status}: ${JSON.stringify(body.error)}`,
        )
    }
    return body
}

/** Pays an open Checkout Session with a test card, as Stripe's CLI fixture does. */
async function payCheckoutSession(
    keys: StripeKeys,
    sessionId: string,
    user: TestUser,
    cardToken = 'tok_visa',
): Promise<void> {
    const page = await stripeApi<{ total_summary: { due: number } }>(
        keys,
        'GET',
        `payment_pages/${sessionId}`,
    )
    const paymentMethod = await stripeApi<{ id: string }>(
        keys,
        'POST',
        'payment_methods',
        {
            type: 'card',
            'card[token]': cardToken,
            'billing_details[email]': user.email,
            ...TEST_CARD_BILLING,
        },
    )
    const confirmed = await stripeApi<{ status: string }>(
        keys,
        'POST',
        `payment_pages/${sessionId}/confirm`,
        {
            payment_method: paymentMethod.id,
            expected_amount: String(page.total_summary.due),
        },
    )
    expect(confirmed.status).toBe('complete')
}

function checkoutSessionId(checkoutUrl: string): string {
    const id = checkoutUrl.match(/\/(cs_test_[A-Za-z0-9]+)/)?.[1]
    if (!id) throw new Error('Checkout URL has no test-mode session id.')
    return id
}

/** The real event Stripe made for one object, read from Stripe's events API. */
async function findStripeEvent(
    backend: TestBackend,
    keys: StripeKeys,
    type: string,
    match: (object: Record<string, unknown>) => boolean,
    since: number,
): Promise<StripeEvent> {
    return backend.waitFor(
        async () => {
            const events = await stripeApi<{ data: StripeEvent[] }>(
                keys,
                'GET',
                'events',
                {
                    type,
                    'created[gte]': String(since - 5),
                    limit: '100',
                },
            )
            return events.data.find((event) => match(event.data.object))
        },
        {
            description: `Stripe ${type} event`,
            timeoutMs: 60_000,
            intervalMs: 2_000,
        },
    )
}

function signStripePayload(
    rawBody: string,
    secret: string,
    timestamp = Math.floor(Date.now() / 1000),
): string {
    const signature = createHmac('sha256', secret)
        .update(`${timestamp}.${rawBody}`)
        .digest('hex')
    return `t=${timestamp},v1=${signature}`
}

// Set to record real events (and the webhook's real answers) as redacted
// replay captures in ./testing/captures, for offline tests.
const RECORD_CAPTURES = process.env.MEMEX_RECORD_STRIPE_CAPTURES === '1'
const CAPTURES_DIR = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    'testing/captures',
)
// The Stripe-Version the product's Stripe service sends
// (entitlements/services/index.ts, STRIPE_API_VERSION).
const PRODUCT_STRIPE_API_VERSION = '2026-06-24.dahlia'
const REDACTED = '[REDACTED]'
const PRIVATE_FIELD =
    /email|client_secret|receipt_url|^url$|^phone$|^ip_address$/

function redactJson(value: unknown, at: string, redactions: string[]): unknown {
    if (Array.isArray(value)) {
        return value.map((item, index) =>
            redactJson(item, `${at}[${index}]`, redactions),
        )
    }
    if (value && typeof value === 'object') {
        return Object.fromEntries(
            Object.entries(value).map(([key, item]) => {
                const where = at ? `${at}.${key}` : key
                if (PRIVATE_FIELD.test(key) && item != null && item !== '') {
                    redactions.push(where)
                    return [key, REDACTED]
                }
                return [key, redactJson(item, where, redactions)]
            }),
        )
    }
    return value
}

function writeCapture(name: string, capture: ExternalHttpCapture) {
    mkdirSync(CAPTURES_DIR, { recursive: true })
    writeFileSync(
        path.join(CAPTURES_DIR, `${name}.json`),
        `${JSON.stringify(capture, null, 4)}\n`,
    )
}

const STRIPE_REDELIVERY_ATTEMPTS = 4
const STRIPE_REDELIVERY_DELAY_MS = 5_000

async function deliver(
    backend: TestBackend,
    rawBody: string,
    signatureHeader: string,
    captureName?: string,
) {
    const send = () =>
        backend.callFunction<string>('stripe-webhook', {
            rawBody,
            headers: { 'Stripe-Signature': signatureHeader },
        })
    // Stripe redelivers an event whose delivery got a 5xx answer
    // (https://docs.stripe.com/webhooks#retries), for example after the
    // webhook's Stripe read met a lock_timeout while Stripe still processed
    // the object. This helper does the same, seconds apart instead of hours.
    let result = await send()
    for (
        let attempt = 1;
        result.status >= 500 && attempt < STRIPE_REDELIVERY_ATTEMPTS;
        attempt++
    ) {
        await new Promise((resolve) =>
            setTimeout(resolve, STRIPE_REDELIVERY_DELAY_MS),
        )
        result = await send()
    }
    if (RECORD_CAPTURES && captureName) {
        const redactions: string[] = ['request.headers.stripe-signature']
        const body = JSON.stringify(
            redactJson(JSON.parse(rawBody), 'request.body', redactions),
        )
        writeCapture(`webhook-${captureName}`, {
            provenance: {
                source: "Stripe test-mode event made by a real test-mode payment in server/src/features/entitlements/stripe-billing.test.ts, read from Stripe GET /v1/events (account API version), delivered to the local namespace stripe-webhook function; outcome is that function's real answer",
                provider: 'stripe',
                capturedAt: new Date().toISOString(),
                redactions,
            },
            request: {
                method: 'POST',
                url: 'http://localhost/api/v1/functions/stripe-webhook',
                headers: {
                    'content-type': 'application/json',
                    'stripe-signature': REDACTED,
                },
                body,
            },
            outcome: {
                type: 'response',
                status: result.status,
                headers: { 'content-type': 'text/plain;charset=UTF-8' },
                body:
                    typeof result.body === 'string'
                        ? result.body
                        : JSON.stringify(result.body),
            },
        })
    }
    return result
}

/** Records the Stripe API read the product makes for a refund or dispute. */
async function recordProductStripeRead(
    keys: StripeKeys,
    name: string,
    apiPath: string,
) {
    if (!RECORD_CAPTURES) return
    const url = `https://api.stripe.com/v1/${apiPath}`
    const response = await fetch(url, {
        headers: {
            authorization: `Bearer ${keys.secretKey}`,
            'Stripe-Version': PRODUCT_STRIPE_API_VERSION,
        },
    })
    const redactions: string[] = ['request.headers.authorization']
    const body = JSON.stringify(
        redactJson(await response.json(), 'outcome.body', redactions),
    )
    writeCapture(`api-${name}`, {
        provenance: {
            source: `Stripe test-mode API, GET /v1/${apiPath.replace(/\/[a-z]{2,3}_[A-Za-z0-9]+$/, '/<id>')} with the product's Stripe-Version, for a payment made in server/src/features/entitlements/stripe-billing.test.ts`,
            provider: 'stripe',
            capturedAt: new Date().toISOString(),
            redactions,
        },
        request: {
            method: 'GET',
            url,
            headers: {
                authorization: REDACTED,
                'stripe-version': PRODUCT_STRIPE_API_VERSION,
            },
            body: null,
        },
        outcome: {
            type: 'response',
            status: response.status,
            headers: { 'content-type': 'application/json' },
            body,
        },
    })
}

async function creditState(backend: TestBackend, user: TestUser) {
    const { rows: profile } = await backend.db.query<{
        payg: string | null
        plan: string | null
    }>(
        `select entitlements->>'usageBalancePaygMicros' as payg,
                entitlements->>'currentPlanId' as plan
         from public.user_profiles where id = $1`,
        [user.id],
    )
    const { rows: events } = await backend.db.query<{
        provider: string
        event_key: string
        event_type: string
        resource_id: string
        product_id: string | null
    }>(
        `select provider, event_key, event_type, resource_id, product_id
         from public.billing_webhook_events where user_id = $1
         order by processed_at`,
        [user.id.toString()],
    )
    return {
        paygMicros: Number(profile[0]?.payg ?? 0),
        planId: profile[0]?.plan ?? null,
        events,
    }
}

async function creditPackDeficitMicros(backend: TestBackend, user: TestUser) {
    const { rows } = await backend.db.query<{ deficit: string | null }>(
        `select entitlements->>'usageBalancePaygDeficitMicros' as deficit
         from public.user_profiles where id = $1`,
        [user.id],
    )
    return Number(rows[0]?.deficit ?? 0)
}

async function creditPackReversals(backend: TestBackend, chargeId: string) {
    const { rows } = await backend.db.query<{
        reversal_key: string
        reason: string
        micros: string
    }>(
        `select r.reversal_key, r.reason, r.cumulative_reversed_micros::text as micros
         from public.credit_pack_reversals r
         join public.credit_pack_reversal_charges c on c.id = r.charge_record_id
         where c.provider = 'stripe' and c.charge_id = $1
         order by r.reversal_key`,
        [chargeId],
    )
    return rows
}

interface StripeListen {
    /** Event ids the listener forwarded, with the webhook's HTTP status. */
    deliveries: Map<string, number>
    stop(): void
}

/** `stripe listen` forwarding this account's test events to the namespace. */
async function startStripeListen(
    backend: TestBackend,
    keys: StripeKeys,
): Promise<StripeListen> {
    const child: ChildProcess = spawn(
        'stripe',
        [
            'listen',
            '--skip-update',
            '--events',
            LISTEN_EVENTS.join(','),
            '--forward-to',
            `${backend.stack.functionsUrl}/stripe-webhook`,
        ],
        {
            env: {
                PATH: process.env.PATH ?? '',
                HOME: process.env.HOME ?? '',
                STRIPE_API_KEY: keys.secretKey,
            },
            stdio: ['ignore', 'pipe', 'pipe'],
        },
    )
    const deliveries = new Map<string, number>()
    let ready = false
    const onOutput = (chunk: Buffer) => {
        const text = chunk.toString()
        if (text.includes('Ready!')) ready = true
        for (const match of text.matchAll(
            /<--\s+\[(\d{3})\]\s+POST\s+\S+\s+\[(evt_[A-Za-z0-9]+)\]/g,
        )) {
            deliveries.set(match[2]!, Number(match[1]))
        }
    }
    child.stdout?.on('data', onOutput)
    child.stderr?.on('data', onOutput)
    const listen = {
        deliveries,
        stop: () => {
            child.kill('SIGTERM')
        },
    }
    try {
        await backend.waitFor(async () => ready || child.exitCode !== null, {
            description: 'stripe listen to be ready',
            timeoutMs: 30_000,
        })
    } catch (error) {
        listen.stop()
        throw error
    }
    if (!ready) throw new Error('stripe listen exited before it was ready.')
    return listen
}

async function createPackCheckout(backend: TestBackend, user: TestUser) {
    const checkout = await backend.callFunction<{ checkoutUrl: string }>(
        'checkout',
        { as: user, body: { variantId: PACK_ID } },
    )
    expect(checkout.status).toBe(200)
    return checkoutSessionId(checkout.body.checkoutUrl)
}

const pack = resolveBillingPlanCatalogEntry(PACK_ID)!
const PACK_MICROS = getBillingPlanIncludedUsageBalanceMicros(pack)

describe('Stripe credit purchases (real test-mode payments)', () => {
    it('a credit pack paid on the Stripe page adds its credits once, delivered by stripe listen', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const keys = readStripeKeys(backend)
        const listen = await startStripeListen(backend, keys)
        onTestFinished(() => listen.stop())
        const user = await backend.createUser()
        const before = await creditState(backend, user)
        const since = Math.floor(Date.now() / 1000)

        const sessionId = await createPackCheckout(backend, user)
        const { rows: customers } = await backend.db.query(
            'select stripe_customer_id from public.stripe_customers where user_id = $1',
            [user.id],
        )
        expect(customers).toHaveLength(1)
        await payCheckoutSession(keys, sessionId, user)

        const event = await findStripeEvent(
            backend,
            keys,
            'checkout.session.completed',
            (object) => object.id === sessionId,
            since,
        )
        await backend.waitFor(
            async () => listen.deliveries.get(event.id) === 200,
            {
                description: `stripe listen to deliver ${event.id}`,
                timeoutMs: 60_000,
            },
        )
        const after = await creditState(backend, user)
        expect(after.paygMicros - before.paygMicros).toBe(PACK_MICROS)
        expect(after.planId).toBe(PACK_ID)
        expect(
            after.events.filter((row) => row.resource_id === sessionId),
        ).toEqual([
            {
                provider: 'stripe',
                event_key: sessionId,
                event_type: 'checkout.session.completed',
                resource_id: sessionId,
                product_id: PACK_ID,
            },
        ])

        // Stripe delivers an event again when it did not see a 2xx in time.
        const rawBody = JSON.stringify(event)
        const again = await deliver(
            backend,
            rawBody,
            signStripePayload(rawBody, keys.webhookSecret),
        )
        expect(again.status).toBe(200)
        expect(again.body).toBe('Already processed')
        expect(await creditState(backend, user)).toEqual(after)
    }, 180_000)

    it('refuses an event with a wrong signature and writes nothing, then accepts the same event once', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const keys = readStripeKeys(backend)
        const user = await backend.createUser()
        const since = Math.floor(Date.now() / 1000)
        // No listener runs here: the event reaches the webhook only below.
        const sessionId = await createPackCheckout(backend, user)
        await payCheckoutSession(keys, sessionId, user)
        const event = await findStripeEvent(
            backend,
            keys,
            'checkout.session.completed',
            (object) => object.id === sessionId,
            since,
        )
        const before = await creditState(backend, user)
        const rawBody = JSON.stringify(event)

        const wrongSecret = await deliver(
            backend,
            rawBody,
            signStripePayload(
                rawBody,
                `whsec_${randomUUID().replaceAll('-', '')}`,
            ),
        )
        expect(wrongSecret.status).toBe(401)
        const unsigned = await backend.callFunction('stripe-webhook', {
            rawBody,
        })
        expect(unsigned.status).toBe(401)
        expect(await creditState(backend, user)).toEqual(before)
        const { rows: claimed } = await backend.db.query(
            'select 1 from public.billing_webhook_events where event_key in ($1, $2)',
            [sessionId, event.id],
        )
        expect(claimed).toHaveLength(0)

        const signature = signStripePayload(rawBody, keys.webhookSecret)
        const first = await deliver(
            backend,
            rawBody,
            signature,
            'checkout-session-completed-credit-pack',
        )
        expect(first.status).toBe(200)
        expect(first.body).toBe('OK')
        const second = await deliver(backend, rawBody, signature)
        expect(second.status).toBe(200)
        expect(second.body).toBe('Already processed')
        const after = await creditState(backend, user)
        expect(after.paygMicros - before.paygMicros).toBe(PACK_MICROS)
        expect(after.events.map((row) => row.event_key)).toEqual([sessionId])
    }, 180_000)

    it('refuses a correctly signed event whose signature timestamp is an hour old', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const keys = readStripeKeys(backend)
        const user = await backend.createUser()
        const since = Math.floor(Date.now() / 1000)
        const sessionId = await createPackCheckout(backend, user)
        await payCheckoutSession(keys, sessionId, user)
        const event = await findStripeEvent(
            backend,
            keys,
            'checkout.session.completed',
            (object) => object.id === sessionId,
            since,
        )
        const before = await creditState(backend, user)
        const rawBody = JSON.stringify(event)

        const stale = await deliver(
            backend,
            rawBody,
            signStripePayload(
                rawBody,
                keys.webhookSecret,
                Math.floor(Date.now() / 1000) - 3600,
            ),
        )
        expect(await creditState(backend, user)).toEqual(before)
        expect(stale.status).toBeGreaterThanOrEqual(400)
    }, 180_000)

    it('a webhook event that fails while processing answers a generic 500, without Stripe error details, and claims nothing', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const keys = readStripeKeys(backend)
        // A signed dispute event whose dispute does not exist in Stripe: the
        // webhook's Stripe read of the dispute fails.
        const disputeId = `dp_${randomUUID().replaceAll('-', '')}`
        const eventId = `evt_${randomUUID().replaceAll('-', '')}`
        const rawBody = JSON.stringify({
            id: eventId,
            object: 'event',
            type: 'charge.dispute.closed',
            data: { object: { id: disputeId, object: 'dispute' } },
        })

        const result = await backend.callFunction<string>('stripe-webhook', {
            rawBody,
            headers: {
                'Stripe-Signature': signStripePayload(
                    rawBody,
                    keys.webhookSecret,
                ),
            },
        })
        expect(result.status).toBe(500)
        expect(result.body).toBe('Webhook processing failed')
        const { rows: claimed } = await backend.db.query(
            'select 1 from public.billing_webhook_events where event_key = $1',
            [eventId],
        )
        expect(claimed).toHaveLength(0)
    }, 60_000)

    it('a pack bought with the saved card adds its credits once, also when payment_intent.succeeded arrives', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const keys = readStripeKeys(backend)
        const user = await backend.createUser()
        const since = Math.floor(Date.now() / 1000)

        // First purchase on the Stripe page saves the card to the customer.
        const sessionId = await createPackCheckout(backend, user)
        await payCheckoutSession(keys, sessionId, user)
        const checkoutEvent = await findStripeEvent(
            backend,
            keys,
            'checkout.session.completed',
            (object) => object.id === sessionId,
            since,
        )
        const checkoutBody = JSON.stringify(checkoutEvent)
        expect(
            (
                await deliver(
                    backend,
                    checkoutBody,
                    signStripePayload(checkoutBody, keys.webhookSecret),
                )
            ).body,
        ).toBe('OK')
        const savedCard = await backend.callFunction<{
            card: { brand: string; last4: string } | null
        }>('get-saved-card', { as: user })
        expect(savedCard.status).toBe(200)
        expect(savedCard.body.card).toEqual({ brand: 'visa', last4: '4242' })
        const before = await creditState(backend, user)

        const purchaseId = randomUUID()
        const bought = await backend.callFunction<{ status: string }>(
            'checkout',
            {
                as: user,
                body: { planId: PACK_ID, purchaseId, useSavedCard: true },
            },
        )
        expect(bought.status).toBe(200)
        expect(bought.body.status).toBe('succeeded')
        const afterBuy = await creditState(backend, user)
        expect(afterBuy.paygMicros - before.paygMicros).toBe(PACK_MICROS)
        const newEvents = afterBuy.events.slice(before.events.length)
        expect(newEvents).toHaveLength(1)
        expect(newEvents[0]).toMatchObject({
            provider: 'stripe',
            event_type: 'payment_intent.succeeded',
            product_id: PACK_ID,
        })
        const paymentIntentId = newEvents[0]!.resource_id
        expect(paymentIntentId).toMatch(/^pi_/)

        // The same purchase again (a retried request) charges nothing new.
        const retried = await backend.callFunction<{ status: string }>(
            'checkout',
            {
                as: user,
                body: { planId: PACK_ID, purchaseId, useSavedCard: true },
            },
        )
        expect(retried.status).toBe(200)
        expect(await creditState(backend, user)).toEqual(afterBuy)

        const paymentEvent = await findStripeEvent(
            backend,
            keys,
            'payment_intent.succeeded',
            (object) => object.id === paymentIntentId,
            since,
        )
        expect(
            (paymentEvent.data.object.metadata as Record<string, string>)
                .source,
        ).toBe('saved-card')
        const paymentBody = JSON.stringify(paymentEvent)
        const webhook = await deliver(
            backend,
            paymentBody,
            signStripePayload(paymentBody, keys.webhookSecret),
            'payment-intent-succeeded-saved-card-already-processed',
        )
        expect(webhook.status).toBe(200)
        expect(webhook.body).toBe('Already processed')
        expect(await creditState(backend, user)).toEqual(afterBuy)
    }, 240_000)

    it('a refunded credit pack reverses its usage credits once, and tracks spent balance as deficit settled by later packs', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const keys = readStripeKeys(backend)
        const user = await backend.createUser()
        const before = await creditState(backend, user)
        const since = Math.floor(Date.now() / 1000)

        const sessionId = await createPackCheckout(backend, user)
        await payCheckoutSession(keys, sessionId, user)
        const completed = await findStripeEvent(
            backend,
            keys,
            'checkout.session.completed',
            (object) => object.id === sessionId,
            since,
        )
        const completedBody = JSON.stringify(completed)
        expect(
            (
                await deliver(
                    backend,
                    completedBody,
                    signStripePayload(completedBody, keys.webhookSecret),
                )
            ).body,
        ).toBe('OK')
        expect((await creditState(backend, user)).paygMicros).toBe(
            before.paygMicros + PACK_MICROS,
        )

        const paymentIntentId = completed.data.object.payment_intent as string
        const paymentIntent = await stripeApi<{ latest_charge: string }>(
            keys,
            'GET',
            `payment_intents/${paymentIntentId}`,
        )
        await stripeApi(keys, 'POST', 'refunds', {
            payment_intent: paymentIntentId,
        })
        const refunded = await findStripeEvent(
            backend,
            keys,
            'charge.refunded',
            (object) => object.id === paymentIntent.latest_charge,
            since,
        )
        const refundedBody = JSON.stringify(refunded)
        const refundSignature = signStripePayload(
            refundedBody,
            keys.webhookSecret,
        )
        const firstRefund = await deliver(
            backend,
            refundedBody,
            refundSignature,
        )
        expect({ status: firstRefund.status, body: firstRefund.body }).toEqual({
            status: 200,
            body: 'OK',
        })
        const secondRefund = await deliver(
            backend,
            refundedBody,
            refundSignature,
        )
        expect({
            status: secondRefund.status,
            body: secondRefund.body,
        }).toEqual({
            status: 200,
            body: 'Already processed',
        })

        expect((await creditState(backend, user)).paygMicros).toBe(
            before.paygMicros,
        )
        expect(await creditPackDeficitMicros(backend, user)).toBe(0)
        expect(
            await creditPackReversals(backend, paymentIntent.latest_charge),
        ).toEqual([
            {
                reversal_key: `refunds:${paymentIntent.latest_charge}`,
                reason: 'refund',
                micros: String(PACK_MICROS),
            },
        ])

        // Buy a second pack with the saved card, spend most of it, refund it,
        // and verify the spent portion becomes a deficit settled by the next pack.
        const secondBuy = await backend.callFunction<{ status: string }>(
            'checkout',
            {
                as: user,
                body: {
                    planId: PACK_ID,
                    purchaseId: randomUUID(),
                    useSavedCard: true,
                },
            },
        )
        expect(secondBuy.status).toBe(200)
        expect(secondBuy.body.status).toBe('succeeded')
        const afterSecondBuy = await creditState(backend, user)
        expect(afterSecondBuy.paygMicros).toBe(before.paygMicros + PACK_MICROS)
        const savedCardPi = afterSecondBuy.events.find(
            (event) => event.event_type === 'payment_intent.succeeded',
        )!.resource_id

        const spentFromPack = 6_000_000
        const { rows: consumed } = await backend.db.query<{ success: boolean }>(
            'select success from public.memex_consume_user_usage_balance($1, $2, $3)',
            [user.id, before.paygMicros + spentFromPack, Date.now()],
        )
        expect(consumed[0]?.success).toBe(true)
        expect((await creditState(backend, user)).paygMicros).toBe(
            PACK_MICROS - spentFromPack,
        )

        const savedCardIntent = await stripeApi<{ latest_charge: string }>(
            keys,
            'GET',
            `payment_intents/${savedCardPi}`,
        )
        await stripeApi(keys, 'POST', 'refunds', {
            payment_intent: savedCardPi,
        })
        const savedCardRefunded = await findStripeEvent(
            backend,
            keys,
            'charge.refunded',
            (object) => object.id === savedCardIntent.latest_charge,
            since,
        )
        const savedCardRefundBody = JSON.stringify(savedCardRefunded)
        const savedCardRefundRes = await deliver(
            backend,
            savedCardRefundBody,
            signStripePayload(savedCardRefundBody, keys.webhookSecret),
        )
        expect({
            status: savedCardRefundRes.status,
            body: savedCardRefundRes.body,
        }).toEqual({ status: 200, body: 'OK' })
        expect((await creditState(backend, user)).paygMicros).toBe(0)
        expect(await creditPackDeficitMicros(backend, user)).toBe(spentFromPack)

        const thirdBuy = await backend.callFunction<{ status: string }>(
            'checkout',
            {
                as: user,
                body: {
                    planId: PACK_ID,
                    purchaseId: randomUUID(),
                    useSavedCard: true,
                },
            },
        )
        expect(thirdBuy.status).toBe(200)
        expect(thirdBuy.body.status).toBe('succeeded')
        expect(await creditPackDeficitMicros(backend, user)).toBe(0)
        expect((await creditState(backend, user)).paygMicros).toBe(
            PACK_MICROS - spentFromPack,
        )
    }, 300_000)

    it('a disputed credit pack reverses spent and unspent balance into deficit, and restores when the dispute is won', async () => {
        const backend = await createTestBackend()
        onTestFinished(() => backend.close())
        const keys = readStripeKeys(backend)
        const user = await backend.createUser()
        const before = await creditState(backend, user)
        const since = Math.floor(Date.now() / 1000)

        const sessionId = await createPackCheckout(backend, user)
        await payCheckoutSession(keys, sessionId, user, 'tok_createDispute')
        const completed = await findStripeEvent(
            backend,
            keys,
            'checkout.session.completed',
            (object) => object.id === sessionId,
            since,
        )
        const completedBody = JSON.stringify(completed)
        expect(
            (
                await deliver(
                    backend,
                    completedBody,
                    signStripePayload(completedBody, keys.webhookSecret),
                )
            ).body,
        ).toBe('OK')
        expect((await creditState(backend, user)).paygMicros).toBe(
            before.paygMicros + PACK_MICROS,
        )

        const spentFromPack = 6_000_000
        const remainingBeforeDispute = PACK_MICROS - spentFromPack
        const { rows: consumed } = await backend.db.query<{ success: boolean }>(
            'select success from public.memex_consume_user_usage_balance($1, $2, $3)',
            [user.id, before.paygMicros + spentFromPack, Date.now()],
        )
        expect(consumed[0]?.success).toBe(true)
        expect((await creditState(backend, user)).paygMicros).toBe(
            remainingBeforeDispute,
        )

        const paymentIntentId = completed.data.object.payment_intent as string
        const paymentIntent = await stripeApi<{ latest_charge: string }>(
            keys,
            'GET',
            `payment_intents/${paymentIntentId}`,
        )
        const created = await findStripeEvent(
            backend,
            keys,
            'charge.dispute.created',
            (object) => object.charge === paymentIntent.latest_charge,
            since,
        )
        const disputeId = created.data.object.id
        const createdBody = JSON.stringify(created)
        const createdSignature = signStripePayload(
            createdBody,
            keys.webhookSecret,
        )
        const firstDispute = await deliver(
            backend,
            createdBody,
            createdSignature,
        )
        expect({
            status: firstDispute.status,
            body: firstDispute.body,
        }).toEqual({ status: 200, body: 'OK' })
        const secondDispute = await deliver(
            backend,
            createdBody,
            createdSignature,
        )
        expect({
            status: secondDispute.status,
            body: secondDispute.body,
        }).toEqual({ status: 200, body: 'Already processed' })

        expect((await creditState(backend, user)).paygMicros).toBe(0)
        expect(await creditPackDeficitMicros(backend, user)).toBe(spentFromPack)
        expect(
            await creditPackReversals(backend, paymentIntent.latest_charge),
        ).toEqual([
            {
                reversal_key: `dispute:${disputeId}`,
                reason: 'dispute',
                micros: String(PACK_MICROS),
            },
        ])

        await stripeApi(keys, 'POST', `disputes/${disputeId}`, {
            'evidence[uncategorized_text]': 'winning_evidence',
            submit: 'true',
        })
        const closed = await findStripeEvent(
            backend,
            keys,
            'charge.dispute.closed',
            (object) => object.id === disputeId,
            since,
        )
        expect(closed.data.object.status).toBe('won')
        const closedBody = JSON.stringify(closed)
        const closedSignature = signStripePayload(
            closedBody,
            keys.webhookSecret,
        )
        const firstClosed = await deliver(backend, closedBody, closedSignature)
        expect({ status: firstClosed.status, body: firstClosed.body }).toEqual({
            status: 200,
            body: 'OK',
        })
        const secondClosed = await deliver(backend, closedBody, closedSignature)
        expect({
            status: secondClosed.status,
            body: secondClosed.body,
        }).toEqual({ status: 200, body: 'Already processed' })

        expect(await creditPackDeficitMicros(backend, user)).toBe(0)
        expect((await creditState(backend, user)).paygMicros).toBe(
            remainingBeforeDispute,
        )
        expect(
            await creditPackReversals(backend, paymentIntent.latest_charge),
        ).toEqual([
            {
                reversal_key: `dispute:${disputeId}`,
                reason: 'dispute',
                micros: '0',
            },
        ])
    }, 420_000)
})
