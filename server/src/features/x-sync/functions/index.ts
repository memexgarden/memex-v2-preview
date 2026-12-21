import type { PrefetchedXPost } from '@app/common/features/page-interactions/cloud-functions/types'
import type {
    ManageXSyncInput,
    ManageXSyncOutput,
} from '@app/common/features/x-sync/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import type { WrapperOptions } from '@shared/wrapper.ts'

// The path segment after x-sync-webhook names the connection whose own X app
// sent the request; no segment means Memex's app.
function readWebhookKey(requestUrl: string): string | undefined {
    const [, key] =
        new URL(requestUrl).pathname.match(/\/x-sync-webhook\/([^/]+)\/?$/) ??
        []
    return key
}

export const manageXSyncOptions: FunctionHandlerOptions = {
    requiresAuth: true,
    requireServerVerifiedAuth: true,
}

export async function manageXSync(
    input: ManageXSyncInput,
    deps: FunctionHandlerDeps,
): Promise<ManageXSyncOutput> {
    switch (input?.action) {
        case 'status':
        case 'connect':
        case 'connect-own-keys':
        case 'disconnect':
        case 'activity':
        case 'interaction':
        case 'settings-changed':
        case 'get-import-estimate':
        case 'start-import':
            return deps.xSyncWorkflow
                .createLogic(deps)
                .manage(input, deps.userId)
        default:
            throw new Error('Unsupported X sync action')
    }
}

export const xSyncWebhookOptions: WrapperOptions = {
    requiresAuth: false,
    skipBodyParsing: true,
}

type RawWebhookEvent = {
    data?: {
        event_type?: string
        filter?: { user_id?: string }
        payload?: { liked_tweet_id?: string; liking_user_id?: string }
        includes?: PrefetchedXPost['includes']
    }
}

export async function xSyncWebhook(
    _payload: unknown,
    deps: FunctionHandlerDeps,
): Promise<Response> {
    const webhook = deps.xSyncWorkflow.createWebhookLogic(deps)
    const webhookKey = readWebhookKey(deps.request.url)
    let consumerSecret: string | undefined
    if (webhookKey) {
        consumerSecret = await webhook.getConsumerSecret(webhookKey)
        if (!consumerSecret) {
            return Response.json({ error: 'Unknown webhook' }, { status: 404 })
        }
    }

    if (deps.request.method === 'GET') {
        const crcToken = new URL(deps.request.url).searchParams.get('crc_token')
        return crcToken
            ? Response.json({
                  response_token: webhook.getCrcResponseToken(
                      crcToken,
                      consumerSecret,
                  ),
              })
            : Response.json({ error: 'Missing crc_token' }, { status: 400 })
    }

    const rawBody = await deps.request.text()
    if (
        !webhook.verifySignature({
            rawBody,
            signature: deps.request.headers.get('x-twitter-webhooks-signature'),
            consumerSecret,
        })
    ) {
        return Response.json({ error: 'Invalid signature' }, { status: 401 })
    }

    const event = JSON.parse(rawBody) as RawWebhookEvent
    await deps.xSyncWorkflow.createLogic(deps).handleWebhookEvent({
        webhookKey,
        eventType: event.data?.event_type,
        xUserId: event.data?.filter?.user_id,
        likingUserId: event.data?.payload?.liking_user_id,
        likedPostId: event.data?.payload?.liked_tweet_id,
        includes: event.data?.includes,
    })
    return Response.json({ ok: true })
}
