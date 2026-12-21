import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { Effect } from 'effect'
import {
    parseStripeErrorMessage,
    STRIPE_REQUEST_TIMEOUT_MS,
    STRIPE_SHARED_PAYMENT_TOKEN_API_VERSION,
    type StripePaymentIntentResponse,
} from './stripe-api-helpers'

export interface StripeAgenticPaymentOptions {
    userId: string
    priceId: string
    amount: number
    currency: string
    sharedPaymentToken: string
    metadata?: Record<string, string>
    idempotencyKey?: string
}

export function createStripeAgenticPayment(params: {
    authHeader: Record<string, string>
    logger: LoggerServiceInterface
    options: StripeAgenticPaymentOptions
}): Effect.Effect<{ paymentIntentId: string; status: string }, unknown> {
    return Effect.gen(function* () {
        const { authHeader, logger, options } = params
        const sharedPaymentToken = options.sharedPaymentToken.trim()
        if (!sharedPaymentToken) {
            return yield* Effect.fail(
                new Error('sharedPaymentToken must be provided'),
            )
        }

        const amount = Math.round(options.amount)
        if (!Number.isFinite(amount) || amount <= 0) {
            return yield* Effect.fail(
                new Error('amount must be a positive integer'),
            )
        }

        const currency = options.currency.trim().toLowerCase()
        if (!currency) {
            return yield* Effect.fail(new Error('currency must be provided'))
        }

        const metadata: Record<string, string> = {
            user_id: options.userId,
            price_id: options.priceId,
            source: 'agentic-commerce',
            ...(options.metadata ?? {}),
        }

        const body = new URLSearchParams()
        body.set('amount', String(amount))
        body.set('currency', currency)
        body.set(
            'payment_method_data[shared_payment_granted_token]',
            sharedPaymentToken,
        )
        body.set('confirm', 'true')
        for (const [key, value] of Object.entries(metadata)) {
            body.set(`metadata[${key}]`, value)
        }

        const headers: Record<string, string> = {
            ...authHeader,
            'Content-Type': 'application/x-www-form-urlencoded',
            'Stripe-Version': STRIPE_SHARED_PAYMENT_TOKEN_API_VERSION,
        }
        if (options.idempotencyKey?.trim()) {
            headers['Idempotency-Key'] = options.idempotencyKey.trim()
        }

        const response = yield* Effect.tryPromise({
            try: (signal) =>
                fetch('https://api.stripe.com/v1/payment_intents', {
                    method: 'POST',
                    headers,
                    body: body.toString(),
                    signal: combineSignals(
                        signal,
                        AbortSignal.timeout(STRIPE_REQUEST_TIMEOUT_MS),
                    ),
                }),
            catch: (error) => error,
        })

        if (!response.ok) {
            const responseText = yield* Effect.tryPromise({
                try: () => response.text(),
                catch: (error) => error,
            })
            const errorMessage = parseStripeErrorMessage({
                status: response.status,
                statusText: response.statusText,
                responseText,
                action: 'charge the token',
            })
            logger.error('Stripe API error', {
                status: response.status,
                statusText: response.statusText,
            })
            return yield* Effect.fail(new Error(errorMessage))
        }

        const data = yield* Effect.tryPromise({
            try: () => response.json() as Promise<StripePaymentIntentResponse>,
            catch: (error) => error,
        })
        if (!data.id || !data.status) {
            logger.error('Invalid payment intent response')
            return yield* Effect.fail(
                new Error('Invalid payment intent response from Stripe'),
            )
        }

        return {
            paymentIntentId: data.id,
            status: data.status,
        }
    })
}
