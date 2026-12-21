import type { WrapperDeps, WrapperOptions } from '@shared/wrapper.ts'

function jsonResponse(body: unknown, status: number = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            'Content-Type': 'application/json',
        },
    })
}

export async function twitterBotWebhook(
    _payload: unknown,
    { request, twitterBotWorkflow }: WrapperDeps,
): Promise<Response> {
    const webhookStartedAt = Date.now()

    if (request.method === 'GET') {
        const crcToken = new URL(request.url).searchParams.get('crc_token')
        if (!crcToken) {
            return jsonResponse({ error: 'Missing crc_token' }, 400)
        }

        const responseToken =
            twitterBotWorkflow.getWebhookCrcResponseToken(crcToken)
        if (!responseToken) {
            return jsonResponse({ error: 'Invalid crc_token' }, 400)
        }

        return jsonResponse({ response_token: responseToken })
    }

    const rawBody = await request.text()
    const signatureHeader =
        request.headers.get('x-twitter-webhooks-signature') ??
        request.headers.get('X-Twitter-Webhooks-Signature')

    if (!twitterBotWorkflow.verifyWebhookSignature(rawBody, signatureHeader)) {
        return jsonResponse({ error: 'Invalid webhook signature' }, 401)
    }

    const payload = JSON.parse(rawBody) as unknown
    return jsonResponse(
        await twitterBotWorkflow.processWebhook({ payload, webhookStartedAt }),
    )
}

export const twitterBotWebhookOptions: WrapperOptions = {
    requiresAuth: false,
    skipBodyParsing: true,
}
