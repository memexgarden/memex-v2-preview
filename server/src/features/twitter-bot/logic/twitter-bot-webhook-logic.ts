import type { TwitterBotBackgroundTaskServiceInterface } from '../services/types'
import { backgroundWorkerServiceAuth } from '../../../functions/background-worker-service-auth'
import { callInternalCloudFunction } from '../../../functions/utils/internal-call-cloud-function'
import type {
    TwitterBotBackendDeps,
    TwitterBotMentionRow,
    TwitterBotMentionWebhookEvent,
} from '../types'

type V2MentionPayload = {
    data?: unknown
    includes?: {
        users?: Array<{
            id?: unknown
            username?: unknown
            name?: unknown
        }>
    }
}

type MentionEntity = {
    username?: unknown
    screen_name?: unknown
}

type AccountActivityPayload = {
    tweet_create_events?: Array<{
        id_str?: unknown
        text?: unknown
        in_reply_to_status_id?: unknown
        in_reply_to_status_id_str?: unknown
        in_reply_to_user_id?: unknown
        in_reply_to_user_id_str?: unknown
        in_reply_to_screen_name?: unknown
        entities?: {
            user_mentions?: MentionEntity[]
        }
        user?: {
            id_str?: unknown
            screen_name?: unknown
            name?: unknown
        }
    }>
}

type ProcessTwitterMentionPayload = {
    tweetId: string
    mentionText?: string
    inReplyToTweetId?: string | null
    twitterUserId?: string
    twitterHandle?: string
    twitterName?: string | null
    webhookStartedAt?: number
}

type TwitterBotWebhookDeps = {
    storage: Pick<TwitterBotBackendDeps['storage'], 'twitterBot'>
    services: Pick<
        TwitterBotBackendDeps['services'],
        'twitter' | 'twitterBot' | 'cloudFunctions' | 'backendSentry' | 'logger'
    >
    backgroundTask: TwitterBotBackgroundTaskServiceInterface
    parseTweetPayload(
        payload: unknown,
        tweetId: string,
    ): {
        author_handle?: string | null
        author_name?: string | null
    }
    config: {
        botHandle: string
        botUserId: string | null
        workerToken: string | undefined
        debugWebhook: boolean
    }
}

function normalizeString(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : null
}

async function persistMentionWebhookReceipt(params: {
    deps: TwitterBotWebhookDeps
    event: TwitterBotMentionWebhookEvent
}): Promise<void> {
    const existingRow = await params.deps.storage.twitterBot.loadMentionReceipt(
        params.event.tweetId,
    )

    if (!existingRow?.id) {
        await params.deps.storage.twitterBot.upsertMentionReceipt(
            {
                tweet_id: params.event.tweetId,
                mention_text: params.event.text,
                in_reply_to_tweet_id: params.event.inReplyToTweetId ?? null,
                twitter_user_id: params.event.twitterUserId,
                twitter_handle: params.event.twitterHandle,
                status: 'received',
                failure_reason: null,
            },
            { ignoreDuplicates: true },
        )

        return
    }

    const receiptUpdates: {
        mention_text?: string
        in_reply_to_tweet_id?: string | null
        twitter_user_id?: string
        twitter_handle?: string
    } = {}

    if (!normalizeString(existingRow.mention_text)) {
        receiptUpdates.mention_text = params.event.text
    }
    if (
        existingRow.in_reply_to_tweet_id == null &&
        params.event.inReplyToTweetId !== undefined
    ) {
        receiptUpdates.in_reply_to_tweet_id = params.event.inReplyToTweetId
    }
    if (!normalizeString(existingRow.twitter_user_id)) {
        receiptUpdates.twitter_user_id = params.event.twitterUserId
    }
    if (!normalizeString(existingRow.twitter_handle)) {
        receiptUpdates.twitter_handle = params.event.twitterHandle
    }

    if (Object.keys(receiptUpdates).length === 0) {
        return
    }

    await params.deps.storage.twitterBot.updateMentionReceipt(
        existingRow.id,
        receiptUpdates,
    )
}

function normalizeTwitterHandle(
    value: string | null | undefined,
): string | null {
    const normalized = normalizeString(value)
    if (!normalized) {
        return null
    }

    return normalized.replace(/^@+/, '').toLowerCase()
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function hasDirectTextMention(text: string, handle: string): boolean {
    const mentionPattern = new RegExp(
        `(^|[^A-Za-z0-9_])@${escapeRegExp(handle)}(?![A-Za-z0-9_])`,
        'i',
    )

    return mentionPattern.test(text)
}

function isTwitterBotIdentity(params: {
    config: TwitterBotWebhookDeps['config']
    twitterUserId?: string | null
    twitterHandle?: string | null
}): boolean {
    const { botHandle, botUserId } = params.config
    const normalizedHandle = normalizeTwitterHandle(params.twitterHandle)

    if (normalizedHandle === botHandle) {
        return true
    }

    return (
        botUserId != null && normalizeString(params.twitterUserId) === botUserId
    )
}

function getIgnoredMentionReason(
    event: TwitterBotMentionWebhookEvent,
    config: TwitterBotWebhookDeps['config'],
): string | null {
    const { botHandle } = config
    if (!hasDirectTextMention(event.text, botHandle)) {
        return 'missing_direct_text_mention'
    }

    if (
        isTwitterBotIdentity({
            config,
            twitterUserId: event.twitterUserId,
            twitterHandle: event.twitterHandle,
        })
    ) {
        return 'self_authored_post'
    }

    if (
        isTwitterBotIdentity({
            config,
            twitterUserId: event.replyTargetTwitterUserId ?? null,
            twitterHandle: event.replyTargetTwitterHandle ?? null,
        })
    ) {
        return 'reply_under_bot_post'
    }

    return null
}

async function resolveV2MentionAuthor(params: {
    deps: TwitterBotWebhookDeps
    tweetId: string
    twitterUserId: string
    twitterHandle: string | null
    twitterName: string | null
}): Promise<{
    twitterHandle: string | null
    twitterName: string | null
}> {
    if (params.twitterHandle) {
        return {
            twitterHandle: params.twitterHandle,
            twitterName: params.twitterName,
        }
    }

    try {
        const tweetPayload = await params.deps.services.twitter.fetchTweet(
            params.tweetId,
        )
        const parsedTweet = params.deps.parseTweetPayload(
            tweetPayload,
            params.tweetId,
        )

        return {
            twitterHandle: normalizeString(parsedTweet.author_handle),
            twitterName:
                params.twitterName ?? normalizeString(parsedTweet.author_name),
        }
    } catch (error) {
        return {
            twitterHandle: params.twitterHandle,
            twitterName: params.twitterName,
        }
    }
}

async function extractV2WebhookEvents(
    payload: V2MentionPayload,
    deps: TwitterBotWebhookDeps,
): Promise<TwitterBotMentionWebhookEvent[]> {
    const usersById = new Map(
        (payload.includes?.users ?? [])
            .map((user) => {
                const id = normalizeString(user.id)
                if (!id) {
                    return null
                }
                return [
                    id,
                    {
                        handle: normalizeString(user.username),
                        name: normalizeString(user.name),
                    },
                ] as const
            })
            .filter(
                (
                    entry,
                ): entry is readonly [
                    string,
                    { handle: string | null; name: string | null },
                ] => entry != null,
            ),
    )

    const entries = Array.isArray(payload.data) ? payload.data : [payload.data]
    const events: TwitterBotMentionWebhookEvent[] = []

    for (const entry of entries) {
        if (!entry || typeof entry !== 'object') {
            continue
        }

        const tweetId = normalizeString((entry as { id?: unknown }).id)
        const text = normalizeString((entry as { text?: unknown }).text)
        const inReplyToTweetId = normalizeString(
            (entry as { in_reply_to_tweet_id?: unknown }).in_reply_to_tweet_id,
        )
        const inReplyToTwitterUserId = normalizeString(
            (entry as { in_reply_to_user_id?: unknown }).in_reply_to_user_id,
        )
        const twitterUserId = normalizeString(
            (entry as { author_id?: unknown }).author_id,
        )
        const mentionedHandles = (
            (
                entry as {
                    entities?: {
                        mentions?: MentionEntity[]
                    }
                }
            ).entities?.mentions ?? []
        )
            .map(
                (mention) =>
                    normalizeString(mention.username) ??
                    normalizeString(mention.screen_name),
            )
            .filter((handle): handle is string => !!handle)
        const author = twitterUserId ? usersById.get(twitterUserId) : null
        const replyTarget = inReplyToTwitterUserId
            ? usersById.get(inReplyToTwitterUserId)
            : null
        if (!tweetId || !text || !twitterUserId) {
            continue
        }

        const resolvedAuthor = await resolveV2MentionAuthor({
            deps,
            tweetId,
            twitterUserId,
            twitterHandle: author?.handle ?? null,
            twitterName: author?.name ?? null,
        })

        if (!resolvedAuthor.twitterHandle) {
            continue
        }

        events.push({
            tweetId,
            text,
            inReplyToTweetId,
            replyTargetTwitterUserId: inReplyToTwitterUserId,
            replyTargetTwitterHandle: replyTarget?.handle ?? null,
            twitterUserId,
            twitterHandle: resolvedAuthor.twitterHandle,
            twitterName: resolvedAuthor.twitterName,
            mentionedHandles,
        })
    }

    return events
}

function extractAccountActivityEvents(
    payload: AccountActivityPayload,
): TwitterBotMentionWebhookEvent[] {
    return (payload.tweet_create_events ?? []).flatMap((event) => {
        const tweetId = normalizeString(event.id_str)
        const text = normalizeString(event.text)
        const inReplyToTweetId =
            normalizeString(event.in_reply_to_status_id_str) ??
            normalizeString(event.in_reply_to_status_id)
        const inReplyToTwitterUserId =
            normalizeString(event.in_reply_to_user_id_str) ??
            normalizeString(event.in_reply_to_user_id)
        const inReplyToScreenName = normalizeString(
            event.in_reply_to_screen_name,
        )
        const twitterUserId = normalizeString(event.user?.id_str)
        const twitterHandle = normalizeString(event.user?.screen_name)
        const mentionedHandles = (event.entities?.user_mentions ?? [])
            .map(
                (mention) =>
                    normalizeString(mention.screen_name) ??
                    normalizeString(mention.username),
            )
            .filter((handle): handle is string => !!handle)
        if (!tweetId || !text || !twitterUserId || !twitterHandle) {
            return []
        }

        return [
            {
                tweetId,
                text,
                inReplyToTweetId,
                replyTargetTwitterUserId: inReplyToTwitterUserId,
                replyTargetTwitterHandle: inReplyToScreenName,
                twitterUserId,
                twitterHandle,
                twitterName: normalizeString(event.user?.name),
                mentionedHandles,
            },
        ]
    })
}

async function extractWebhookEvents(
    payload: unknown,
    deps: TwitterBotWebhookDeps,
): Promise<TwitterBotMentionWebhookEvent[]> {
    if (!payload || typeof payload !== 'object') {
        return []
    }

    const v2Events = await extractV2WebhookEvents(
        payload as V2MentionPayload,
        deps,
    )
    if (v2Events.length > 0) {
        return v2Events
    }

    const activityEvents = extractAccountActivityEvents(
        payload as AccountActivityPayload,
    )
    if (activityEvents.length > 0) {
        return activityEvents
    }

    return []
}

function normalizeDispatchErrorMessage(error: unknown): string {
    const message =
        error instanceof Error
            ? error.message
            : typeof error === 'string'
              ? error
              : JSON.stringify(error)

    return message && message.length > 0
        ? message.slice(0, 1_000)
        : 'Failed to dispatch process-twitter-mention'
}

async function markMentionDispatchFailed(params: {
    deps: TwitterBotWebhookDeps
    tweetId: string
    error: unknown
}): Promise<void> {
    await params.deps.storage.twitterBot.markMentionDispatchFailed(
        params.tweetId,
        normalizeDispatchErrorMessage(params.error),
    )
}

async function invokeProcessTwitterMentionFunction(params: {
    deps: TwitterBotWebhookDeps
    payload: ProcessTwitterMentionPayload
}): Promise<void> {
    const workerToken = params.deps.config.workerToken
    if (!workerToken) {
        throw new Error(`Missing ${backgroundWorkerServiceAuth.envVar}`)
    }

    // Sent without an Authorization header: the worker from before the
    // worker-token release rejects the SDK's project-key bearer, and the
    // current worker only reads the token. One request works with both, so
    // this webhook can ship before the worker.
    await callInternalCloudFunction(params.deps.services.cloudFunctions, {
        functionName: 'process-twitter-mention',
        data: params.payload,
        headers: {
            'x-relay-async': 'true',
            [backgroundWorkerServiceAuth.headerName]: workerToken,
        },
    })
}

async function scheduleProcessTwitterMention(params: {
    deps: TwitterBotWebhookDeps
    payload: ProcessTwitterMentionPayload
}): Promise<void> {
    try {
        await invokeProcessTwitterMentionFunction(params)
    } catch (error) {
        params.deps.services.backendSentry.captureException(error, {
            context: 'twitter-bot:webhook:schedule-process-twitter-mention',
            extras: {
                tweetId: params.payload.tweetId,
                deliveryMethod: 'function-invoke',
            },
        })
        await markMentionDispatchFailed({
            deps: params.deps,
            tweetId: params.payload.tweetId,
            error,
        }).catch((updateError: unknown) => {
            params.deps.services.backendSentry.captureException(updateError, {
                context:
                    'twitter-bot:webhook:schedule-process-twitter-mention-mark-failed',
                extras: {
                    tweetId: params.payload.tweetId,
                },
            })
            params.deps.services.logger.error(
                'Error marking twitter bot mention dispatch failure',
                { error: updateError },
            )
        })
        params.deps.services.logger.error(
            'Error triggering process-twitter-mention from twitter-bot-webhook',
            { error },
        )
    }
}

function scheduleProcessTwitterMentionInBackground(params: {
    deps: TwitterBotWebhookDeps
    payload: ProcessTwitterMentionPayload
}): void {
    const scheduledPromise = scheduleProcessTwitterMention(params).catch(
        (error: unknown) => {
            params.deps.services.logger.error(
                'Unexpected error dispatching process-twitter-mention in background',
                { error },
            )
        },
    )
    params.deps.backgroundTask.waitUntil(scheduledPromise)
}

async function processWebhook(
    params: { payload: unknown; webhookStartedAt: number },
    deps: TwitterBotWebhookDeps,
): Promise<{ ok: true; processedMentions: number }> {
    const { payload, webhookStartedAt } = params
    const extractedMentionEvents = await extractWebhookEvents(payload, deps)
    const mentionEvents = extractedMentionEvents.filter((event) => {
        const ignoredReason = getIgnoredMentionReason(event, deps.config)
        if (!ignoredReason) {
            return true
        }

        return false
    })
    if (deps.config.debugWebhook) {
        deps.services.logger.debug(
            'Twitter bot webhook extracted mention events',
            { mentionCount: mentionEvents.length },
        )
    }

    for (const mentionEvent of mentionEvents) {
        await persistMentionWebhookReceipt({
            deps,
            event: mentionEvent,
        })

        const processPayload = {
            tweetId: mentionEvent.tweetId,
            mentionText: mentionEvent.text,
            inReplyToTweetId: mentionEvent.inReplyToTweetId ?? null,
            twitterUserId: mentionEvent.twitterUserId,
            twitterHandle: mentionEvent.twitterHandle,
            twitterName: mentionEvent.twitterName ?? null,
            webhookStartedAt,
        }

        scheduleProcessTwitterMentionInBackground({
            deps,
            payload: processPayload,
        })
    }

    return {
        ok: true,
        processedMentions: mentionEvents.length,
    }
}

export class TwitterBotWebhookLogic {
    constructor(private readonly deps: TwitterBotWebhookDeps) {}

    getCrcResponseToken(crcToken: string): string | null {
        return this.deps.services.twitterBot.getWebhookCrcResponseToken(
            crcToken,
        )
    }

    verifySignature(rawBody: string, signatureHeader: string | null): boolean {
        return this.deps.services.twitterBot.verifyWebhookSignature(
            rawBody,
            signatureHeader,
        )
    }

    execute(params: { payload: unknown; webhookStartedAt: number }) {
        return processWebhook(params, this.deps)
    }
}
