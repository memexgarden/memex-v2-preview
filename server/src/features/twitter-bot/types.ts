import type { UserDoc } from '@app/common/features/users/types'
import type { TwitterProfileContentEntity } from '@app/common/features/page-interactions/types'
import type { FunctionHandlerDeps } from '../../functions/types'

export type TwitterBotMentionIntent =
    | 'annotate'
    | 'transcript'
    | 'summary'
    | 'chapters'
    | 'ignored'

export type TwitterBotMentionStatus =
    | 'received'
    | 'processing'
    | 'ignored'
    | 'replied'
    | 'failed'

export type TwitterBotMentionWebhookEvent = {
    tweetId: string
    text: string
    inReplyToTweetId?: string | null
    replyTargetTwitterUserId?: string | null
    replyTargetTwitterHandle?: string | null
    twitterUserId: string
    twitterHandle: string
    twitterName?: string | null
    mentionedHandles?: string[]
}

export type TwitterBotMentionRow = {
    id: string
    tweet_id: string
    created_at?: string | null
    updated_at?: string | null
    mention_text: string
    in_reply_to_tweet_id: string | null
    twitter_user_id: string | null
    twitter_handle: string | null
    target_user_library_id: string | null
    reply_user_library_id: string | null
    user_id: string | null
    intent: TwitterBotMentionIntent | null
    status: TwitterBotMentionStatus
    reply_thread_tweet_ids: string[]
    failure_reason: string | null
}

export type ProcessTwitterMentionInput = {
    tweetId?: string
    mentionText?: string
    inReplyToTweetId?: string | null
    twitterUserId?: string
    twitterHandle?: string
    twitterName?: string | null
    webhookStartedAt?: number | null
}

export type ProcessTwitterMentionResult = {
    processed: boolean
    status: TwitterBotMentionRow['status'] | 'missing'
    replyTweetIds?: string[]
}

export type TwitterBotBackendDeps = Pick<
    FunctionHandlerDeps,
    'storage' | 'services'
>

export type TwitterBotMentionRequestContext = Pick<
    FunctionHandlerDeps,
    | 'request'
    | 'getApiUrl'
    | 'getPublishableKey'
    | 'authClaims'
    | 'fixtureBundleId'
    | 'isServiceRequest'
    | 'invokeFunction'
    | 'invokeRegisteredFunction'
    | 'backgroundTaskTracker'
>

export type ClaimTwitterBotAccountInput = {
    expectedTwitterHandle?: string | null
}

export type ClaimTwitterBotAccountResult = {
    claimed: boolean
    twitterUserId?: string | null
    twitterHandle?: string | null
    placeholderUserId?: string | null
    reason?: 'handle-mismatch'
}

export type TwitterBotDashboardViewerResolution =
    | {
          status: 'active'
          twitterHandle: string
          userId: string
          isReadOnly: true
          twitterProfile?: TwitterProfileContentEntity | null
      }
    | {
          status: 'claimed'
          twitterHandle: string
          isReadOnly: true
          twitterProfile?: TwitterProfileContentEntity | null
      }
    | {
          status: 'not-found'
          twitterHandle: string | null
          isReadOnly: true
          twitterProfile?: TwitterProfileContentEntity | null
      }

export type TwitterBotUserInput = {
    twitterUserId: string
    twitterHandle: string
    twitterName?: string | null
}

export interface TwitterBotWorkflow {
    getOrCreateUser(params: TwitterBotUserInput): Promise<UserDoc>
    claimAccount(params: {
        payload: ClaimTwitterBotAccountInput
        userId: string | null
    }): Promise<ClaimTwitterBotAccountResult>
    processMention(params: {
        payload: ProcessTwitterMentionInput
        context: TwitterBotMentionRequestContext
    }): Promise<ProcessTwitterMentionResult>
    resolveDashboardViewer(params: {
        tid: string | null | undefined
        userId: string | null
    }): Promise<TwitterBotDashboardViewerResolution>
    getWebhookCrcResponseToken(crcToken: string): string | null
    verifyWebhookSignature(
        rawBody: string,
        signatureHeader: string | null,
    ): boolean
    processWebhook(params: {
        payload: unknown
        webhookStartedAt: number
    }): Promise<{ ok: true; processedMentions: number }>
}
