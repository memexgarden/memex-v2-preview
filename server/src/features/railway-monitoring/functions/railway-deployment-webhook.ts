import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import type { RailwayDeploymentWebhookEvent } from '../types'

function constantTimeEquals(expected: string, actual: string): boolean {
    const encoder = new TextEncoder()
    const expectedBytes = encoder.encode(expected)
    const actualBytes = encoder.encode(actual)
    const maxLength = Math.max(expectedBytes.length, actualBytes.length)
    let diff = expectedBytes.length ^ actualBytes.length

    for (let index = 0; index < maxLength; index += 1) {
        const left = index < expectedBytes.length ? expectedBytes[index] : 0
        const right = index < actualBytes.length ? actualBytes[index] : 0
        diff |= left ^ right
    }

    return diff === 0
}

function isRailwayDeploymentEvent(
    value: unknown,
): value is RailwayDeploymentWebhookEvent {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return false
    }

    const event = value as Record<string, unknown>
    const resource = event.resource
    if (!resource || typeof resource !== 'object' || Array.isArray(resource)) {
        return false
    }

    const railwayResource = resource as Record<string, unknown>
    const environment = railwayResource.environment
    const service = railwayResource.service

    return (
        typeof event.type === 'string' &&
        Boolean(
            environment &&
            typeof environment === 'object' &&
            !Array.isArray(environment) &&
            typeof (environment as Record<string, unknown>).name === 'string',
        ) &&
        Boolean(
            service &&
            typeof service === 'object' &&
            !Array.isArray(service) &&
            typeof (service as Record<string, unknown>).name === 'string',
        )
    )
}

export async function railwayDeploymentWebhook(
    _payload: unknown,
    deps: Pick<
        FunctionHandlerDeps,
        'request' | 'railwayDeploymentWebhookWorkflow' | 'services'
    >,
): Promise<Response> {
    if (deps.request.method !== 'POST') {
        return new Response('Method not allowed', {
            status: 405,
            headers: { Allow: 'POST' },
        })
    }

    const expectedSecret = deps.railwayDeploymentWebhookWorkflow.secret
    if (!expectedSecret) {
        deps.services.logger.error('RAILWAY_WEBHOOK_SECRET not configured')
        return new Response('Webhook not configured', { status: 500 })
    }

    const providedSecret = new URL(deps.request.url).searchParams.get('secret')
    if (
        !providedSecret ||
        !constantTimeEquals(expectedSecret, providedSecret)
    ) {
        return new Response('Unauthorized', { status: 401 })
    }

    let event: unknown
    try {
        event = JSON.parse(await deps.request.text())
    } catch {
        return new Response('Invalid JSON', { status: 400 })
    }

    if (!isRailwayDeploymentEvent(event)) {
        return new Response('Invalid Railway deployment event', { status: 400 })
    }

    const result = await deps.railwayDeploymentWebhookWorkflow.handle(event)

    return Response.json({ received: true, ...result })
}

export const railwayDeploymentWebhookOptions: FunctionHandlerOptions = {
    requiresAuth: false,
    skipBodyParsing: true,
}
