import type { TwitterBotBackendDeps } from '../types'
import type { TwitterBotBackgroundTaskServiceInterface } from '../services/types'

export function schedulePostReplyFinalization(
    promise: Promise<void>,
    context: {
        tweetId: string
        mentionId: string
        backendSentry: TwitterBotBackendDeps['services']['backendSentry']
        backgroundTask: TwitterBotBackgroundTaskServiceInterface
    },
): void {
    const handledPromise = promise.catch((error: unknown) => {
        context.backendSentry.captureException(error, {
            context: 'twitter-bot:post-reply-finalization',
            extras: {
                tweetId: context.tweetId,
                mentionId: context.mentionId,
            },
        })
    })

    context.backgroundTask.waitUntil(handledPromise)
}
