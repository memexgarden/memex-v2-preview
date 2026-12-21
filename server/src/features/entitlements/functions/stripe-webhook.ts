import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import { captureBackendSentryException } from '../../../runtime/core/process-error-handler'
import { verifyStripeSignature } from './stripe-signature'
import type { StripeWebhookEvent } from '../logic/entitlements-stripe-webhook-logic'

export async function stripeWebhook(
    _payload: unknown,
    deps: FunctionHandlerDeps,
): Promise<Response> {
    const { webhookSecret, logic } = deps.stripeWebhookWorkflow
    if (!webhookSecret) {
        deps.services.logger.error('STRIPE_WEBHOOK_SECRET not configured')
        return new Response('Webhook not configured', { status: 500 })
    }

    const signatureHeader = deps.request.headers.get('Stripe-Signature')
    if (!signatureHeader) {
        deps.services.logger.error('Missing Stripe-Signature header')
        return new Response('Missing signature', { status: 401 })
    }

    const rawBody = await deps.request.text()
    const isValidSignature = await verifyStripeSignature({
        rawBody,
        signatureHeader,
        webhookSecret,
    })
    if (!isValidSignature) {
        deps.services.logger.error('Invalid Stripe webhook signature')
        return new Response('Invalid signature', { status: 401 })
    }

    try {
        const event = JSON.parse(rawBody) as StripeWebhookEvent
        const message = await logic.process(event)
        return new Response(message, { status: 200 })
    } catch (error: unknown) {
        // Stripe redelivers an event after a 5xx response. Log the error and
        // send it to Sentry. Return a generic response to Stripe.
        deps.services.logger.error('Stripe webhook processing failed', {
            error,
        })
        await captureBackendSentryException(error, {
            context: 'entitlements:stripe-webhook',
        })
        return new Response('Webhook processing failed', { status: 500 })
    }
}

export const stripeWebhookOptions: FunctionHandlerOptions = {
    requiresAuth: false,
    skipBodyParsing: true,
}
