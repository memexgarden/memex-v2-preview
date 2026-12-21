import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import type { RevenueCatWebhookEvent } from '../logic/entitlements-revenue-cat-webhook-logic'

function constantTimeEquals(expected: string, actual: string): boolean {
    const encoder = new TextEncoder()
    const expectedBytes = encoder.encode(expected)
    const actualBytes = encoder.encode(actual)
    const maxLength = Math.max(expectedBytes.length, actualBytes.length)
    let diff = expectedBytes.length ^ actualBytes.length

    for (let index = 0; index < maxLength; index++) {
        const left = index < expectedBytes.length ? expectedBytes[index] : 0
        const right = index < actualBytes.length ? actualBytes[index] : 0
        diff |= left ^ right
    }

    return diff === 0
}

function normalizeHeaderValue(value: string): string {
    return value.trim()
}

function isAuthorizedWebhookRequest({
    request,
    services,
    revenueCatWebhookWorkflow: { expectedToken },
}: Pick<
    FunctionHandlerDeps,
    'request' | 'services' | 'revenueCatWebhookWorkflow'
>): boolean {
    if (!expectedToken) {
        services.logger.error('REVENUECAT_WEBHOOK_AUTH_TOKEN not configured')
        return false
    }

    const providedHeader = normalizeHeaderValue(
        request.headers.get('Authorization') ?? '',
    )
    if (!providedHeader) {
        return false
    }

    return (
        constantTimeEquals(expectedToken, providedHeader) ||
        constantTimeEquals(`Bearer ${expectedToken}`, providedHeader)
    )
}

export async function revenueCatWebhook(
    _payload: unknown,
    deps: FunctionHandlerDeps,
): Promise<Response> {
    const { logic } = deps.revenueCatWebhookWorkflow
    if (!isAuthorizedWebhookRequest(deps)) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
        })
    }

    const rawBody = await deps.request.text()
    const { event } = JSON.parse(rawBody) as {
        event?: RevenueCatWebhookEvent
    }
    if (!event?.type) {
        return Response.json(
            { error: 'Invalid RevenueCat event payload' },
            { status: 400 },
        )
    }

    await logic.process(event)
    return Response.json({ success: true })
}

export const revenueCatWebhookOptions: FunctionHandlerOptions = {
    requiresAuth: false,
    skipBodyParsing: true,
}
