import { mapSharedContentIdDeterministic } from '@app/common/features/page-interactions/id-policy'
import type {
    SpeakerIdsMap,
    StructuredVideoChapters,
    StructuredVideoSummary,
    TweetContentEntity,
    TwitterProfileContentEntity,
    YoutubeContentEntity,
} from '@app/common/features/page-interactions/types'
import {
    selectStructuredVideoChaptersData,
    selectPreferredStructuredVideoSummaryData,
    withStructuredVideoChapterData,
    withStructuredVideoSummaryData,
} from '@app/common/features/page-interactions/utils/video-summary-data'
import { extractYoutubeIdFromUrl } from '@app/common/utils/url-utils/youtube-url'
import { buildSharedReadPath } from '@app/common/features/sharing/shared-link-url'
import {
    extractTwitterVideoMediaEntries,
    extractTwitterYoutubeMediaEntries,
} from '@app/common/features/twitter/utils/media'
import { extractTwitterVideoTranscriptGroups } from '@app/common/features/twitter/utils/video-transcripts'
import {
    normalizeLocalizedTranscriptMap,
    selectPreferredLocalizedValue,
    selectPreferredLocalizedTranscriptValue,
} from '@app/common/features/youtube/utils/localized-metadata'
import {
    getYoutubeStructuredChaptersData,
    getYoutubePreferredStructuredSummaryData,
    getYoutubePrimaryTranscriptMap,
    updatePrimaryYoutubeVideoEntry,
} from '@app/common/features/youtube/utils/media'
import { hydrateContentEntityBodies } from '../../../utils/hydrate-content-entity-bodies'
import {
    appendFooterToLastReply,
    buildTranscriptBlockGroups,
    buildTranscriptRepliesFromBlockGroups,
    splitTranscriptRepliesForThread,
} from '../utils/build-transcript-replies'
import {
    detectMentionIntent,
    isBareAnnotateMention,
} from '../utils/detect-mention-intent'
import type {
    TwitterBotMentionContentWorkflows,
    TwitterBotMentionLogicDeps,
    TwitterBotMentionWorkflows,
} from './types'
import { isStaleProcessingMention } from './is-stale-processing-mention'
import { schedulePostReplyFinalization } from './schedule-post-reply-finalization'
import type {
    ProcessTwitterMentionInput,
    ProcessTwitterMentionResult,
    TwitterBotMentionIntent,
    TwitterBotMentionRow,
    TwitterBotMentionRequestContext,
} from '../types'
import type { OpenRouterBillingContext } from '~/features/open-router/types'

const LAST_REPLY_FOOTER =
    'Save, search & summarize what you read/watch online :\nmemex.garden/dashboard'
const MEMEX_WEB_ORIGIN = 'https://memex.garden'
const TRANSCRIPT_HEADER_SUFFIX =
    'with Memex, the bookmarking tool for humans and agents'
const TRANSCRIPT_HEADER = `Transcribed ${TRANSCRIPT_HEADER_SUFFIX}`
const SUMMARY_SOURCE_LABEL_PREFIX = 'Summary of the video'
const SUMMARY_HEADER =
    'Summary by Memex, the bookmarking tool for humans and agents:'
const CHAPTERS_HEADER =
    'Chapters by Memex, the bookmarking tool for humans and agents:'
const SUMMARY_SOURCE_LABEL_SUFFIX =
    'by Memex, the bookmarking tool for humans and agents'
const CHAPTERS_SOURCE_LABEL_PREFIX = 'Chapters of the video'
const SUMMARY_REPLY_CHARACTER_LIMIT = 20_000
type SavedTwitterLibraryEntry = {
    libraryId: string
    contentEntityId: string
    reusedExistingEntity?: boolean
    enrichedTweetEntity?: TweetContentEntity | null
}

type MentionReplyTiming = {
    webhookStartedAt: number
    targetTweetSaveStartedAt?: number
    transcriptAvailableAt?: number
    replyGeneratedAt?: number
    replyPostedAt?: number
}

type FirstMentionFastPathTargetTweet = {
    contentEntityId: string
    enrichedTweetEntity: TweetContentEntity
}

type TranscriptSourceBundle = {
    source: 'youtube' | 'native'
    groups: ReturnType<typeof extractTwitterVideoTranscriptGroups>
    youtubeContentEntityId?: string
    youtubeVideoId?: string
    youtubeVideoTitle?: string
    youtubeMetadata?: Partial<YoutubeContentEntity> | null
}

type MentionDeps = Omit<TwitterBotMentionLogicDeps, 'bindContentWorkflows'> & {
    contentWorkflows: TwitterBotMentionContentWorkflows
}

function createMentionReplyTiming(
    webhookStartedAt?: number | null,
): MentionReplyTiming {
    const startedAt = Date.now()
    return {
        webhookStartedAt:
            typeof webhookStartedAt === 'number' &&
            Number.isFinite(webhookStartedAt)
                ? webhookStartedAt
                : startedAt,
    }
}

function getDurationMs(
    startedAt?: number | null,
    endedAt?: number | null,
): number | null {
    if (
        typeof startedAt !== 'number' ||
        !Number.isFinite(startedAt) ||
        typeof endedAt !== 'number' ||
        !Number.isFinite(endedAt)
    ) {
        return null
    }

    return Math.max(0, endedAt - startedAt)
}

function normalizeString(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : null
}

function toFiniteOffset(value: unknown): number {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value
    }
    if (typeof value === 'string' && value.trim().length > 0) {
        const parsed = Number(value)
        if (Number.isFinite(parsed)) {
            return parsed
        }
    }
    return 0
}

function hasReadyYoutubeMediaReference(
    media: TweetContentEntity['media'],
): boolean {
    return extractTwitterYoutubeMediaEntries(media).some(
        (entry) =>
            typeof entry.asset_id === 'string' &&
            entry.asset_id.trim().length > 0,
    )
}

function hasTranscribableMediaCandidate(
    media: TweetContentEntity['media'],
): boolean {
    return (
        extractTwitterVideoMediaEntries(media).length > 0 ||
        extractTwitterYoutubeMediaEntries(media).length > 0
    )
}

function getMissingTranscriptFailureReason(
    media: TweetContentEntity['media'],
): string {
    const videoEntries = extractTwitterVideoMediaEntries(media)
    const youtubeEntries = extractTwitterYoutubeMediaEntries(media)

    const failedVideo = videoEntries.find(
        (entry) => entry.transcript_status === 'failed',
    )
    if (failedVideo) {
        return failedVideo.transcript_error
            ? `Tweet video transcription failed: ${failedVideo.transcript_error}`
            : 'Tweet video transcription failed'
    }

    if (
        videoEntries.some((entry) => entry.transcript_status === 'unavailable')
    ) {
        return 'Tweet video transcription unavailable: no audio stream found'
    }

    if (videoEntries.some((entry) => entry.transcript_status === 'empty')) {
        return 'Tweet video transcription returned no usable transcript'
    }

    if (videoEntries.length > 0 || youtubeEntries.length > 0) {
        return 'Tweet media found, but no transcript is available yet'
    }

    return 'No video or YouTube media found on target tweet'
}

function isEnrichmentDoneStatus(entity: TweetContentEntity): boolean {
    return (
        normalizeString((entity as { status?: unknown }).status) ===
        'enrichment-done'
    )
}

function buildDashboardFooter(
    twitterHandle: string | null | undefined,
): string {
    const normalizedHandle = normalizeString(twitterHandle)?.replace(/^@+/, '')
    if (!normalizedHandle) {
        return LAST_REPLY_FOOTER
    }

    return `${LAST_REPLY_FOOTER}?tid=${encodeURIComponent(normalizedHandle)}`
}

function canSaveReplyContentEntity(tweetId: string): boolean {
    return /^\d+$/.test(tweetId)
}

function getIgnoredIntentUsageReply(handle: string): string {
    const botHandle = handle.replace(/^@+/, '')
    return `Try replying with "@${botHandle} transcript" to get a transcript, "@${botHandle} summarize" to get a summary, or "@${botHandle} chapters" to get chapters.`
}

function getStandaloneAnnotateGuidanceReply(handle: string): string {
    const botHandle = handle.replace(/^@+/, '')
    return `Reply with "@${botHandle}" beneath the post you want to annotate.`
}

function truncateErrorMessage(value: string, maxLength = 500): string {
    const normalized = value.replace(/\s+/g, ' ').trim()
    if (!normalized) {
        return normalized
    }

    return normalized.length > maxLength
        ? `${normalized.slice(0, maxLength)}...`
        : normalized
}

function serializeUnknownError(error: unknown): string | null {
    if (error == null) {
        return null
    }

    if (typeof error === 'string' && error.trim().length > 0) {
        return truncateErrorMessage(error)
    }

    if (
        typeof error === 'number' ||
        typeof error === 'boolean' ||
        typeof error === 'bigint'
    ) {
        return String(error)
    }

    if (typeof error === 'object') {
        try {
            const serialized = JSON.stringify(error)
            return serialized && serialized !== '{}'
                ? truncateErrorMessage(serialized)
                : null
        } catch {
            return null
        }
    }

    return null
}

function normalizeErrorMessage(error: unknown): string {
    if (error instanceof Error && error.message.trim().length > 0) {
        const baseMessage = truncateErrorMessage(error.message)
        const causeMessage = serializeUnknownError(
            (error as Error & { cause?: unknown }).cause,
        )
        return causeMessage
            ? `${baseMessage} (cause: ${causeMessage})`
            : baseMessage
    }

    if (error && typeof error === 'object') {
        const message = (error as { message?: unknown }).message
        if (typeof message === 'string' && message.trim().length > 0) {
            return truncateErrorMessage(message)
        }

        const code = (error as { code?: unknown }).code
        const status = (error as { status?: unknown }).status
        const details = [code, status]
            .filter(
                (value): value is string | number =>
                    typeof value === 'string' || typeof value === 'number',
            )
            .map((value) => String(value))
        if (details.length > 0) {
            return `Twitter bot processing error (${details.join(', ')})`
        }

        const serialized = serializeUnknownError(error)
        if (serialized) {
            return `Twitter bot processing error (${serialized})`
        }
    }

    const serializedPrimitive = serializeUnknownError(error)
    if (serializedPrimitive) {
        return `Twitter bot processing error (${serializedPrimitive})`
    }

    return 'Unknown Twitter bot processing error'
}

async function loadMentionRow(
    tweetId: string,
    deps: MentionDeps,
): Promise<TwitterBotMentionRow | null> {
    return deps.storage.twitterBot.loadMention(tweetId)
}

function getMentionShortCircuitResult(
    mentionRow: TwitterBotMentionRow,
): ProcessTwitterMentionResult | null {
    if (
        mentionRow.status === 'replied' &&
        mentionRow.reply_thread_tweet_ids.length > 0
    ) {
        return {
            processed: true,
            status: mentionRow.status,
            replyTweetIds: mentionRow.reply_thread_tweet_ids,
        }
    }

    if (mentionRow.status === 'ignored' || mentionRow.status === 'failed') {
        return {
            processed: true,
            status: mentionRow.status,
            replyTweetIds: mentionRow.reply_thread_tweet_ids,
        }
    }

    if (mentionRow.status === 'processing') {
        return {
            processed: false,
            status: mentionRow.status,
        }
    }

    return null
}

async function updateMentionRow(
    mentionId: string,
    deps: MentionDeps,
    updates: Partial<{
        intent: TwitterBotMentionIntent
        status: TwitterBotMentionRow['status']
        target_user_library_id: string | null
        reply_user_library_id: string | null
        reply_thread_tweet_ids: string[]
        failure_reason: string | null
        user_id: string | null
        twitter_user_id: string | null
        twitter_handle: string | null
    }>,
): Promise<void> {
    await deps.storage.twitterBot.updateMention(mentionId, updates)
}

async function upsertMentionRow(params: {
    deps: MentionDeps
    tweetId: string
    mentionText: string
    inReplyToTweetId?: string | null
    userId?: string | null
    twitterUserId: string
    twitterHandle: string
}): Promise<void> {
    const upsertPayload: {
        tweet_id: string
        mention_text: string
        in_reply_to_tweet_id: string | null
        twitter_user_id: string
        twitter_handle: string
        status: 'received'
        failure_reason: null
        user_id?: string | null
    } = {
        tweet_id: params.tweetId,
        mention_text: params.mentionText,
        in_reply_to_tweet_id: params.inReplyToTweetId ?? null,
        twitter_user_id: params.twitterUserId,
        twitter_handle: params.twitterHandle,
        status: 'received',
        failure_reason: null,
    }

    if (params.userId !== undefined) {
        upsertPayload.user_id = params.userId
    }

    await params.deps.storage.twitterBot.upsertMention(upsertPayload)
}

async function upsertRecoveredMentionRow(params: {
    deps: MentionDeps
    tweetId: string
    mentionText: string
    inReplyToTweetId?: string | null
    userId?: string | null
    twitterUserId: string
    twitterHandle: string
    intent?: TwitterBotMentionIntent
    status: TwitterBotMentionRow['status']
    replyThreadTweetIds?: string[]
    failureReason?: string | null
    targetUserLibraryId?: string | null
    replyUserLibraryId?: string | null
}): Promise<TwitterBotMentionRow | null> {
    await params.deps.storage.twitterBot.upsertMention({
        tweet_id: params.tweetId,
        mention_text: params.mentionText,
        in_reply_to_tweet_id: params.inReplyToTweetId ?? null,
        twitter_user_id: params.twitterUserId,
        twitter_handle: params.twitterHandle,
        user_id: params.userId ?? null,
        intent: params.intent ?? null,
        status: params.status,
        reply_thread_tweet_ids: params.replyThreadTweetIds ?? [],
        failure_reason: params.failureReason ?? null,
        target_user_library_id: params.targetUserLibraryId ?? null,
        reply_user_library_id: params.replyUserLibraryId ?? null,
    })

    return loadMentionRow(params.tweetId, params.deps)
}

async function createMentionRowIfMissing(params: {
    deps: MentionDeps
    tweetId: string
    mentionText: string
    inReplyToTweetId?: string | null
    twitterUserId: string
    twitterHandle: string
    userId?: string | null
}): Promise<void> {
    const upsertPayload: {
        tweet_id: string
        mention_text: string
        in_reply_to_tweet_id: string | null
        twitter_user_id: string
        twitter_handle: string
        status: 'received'
        failure_reason: null
        user_id?: string | null
    } = {
        tweet_id: params.tweetId,
        mention_text: params.mentionText,
        in_reply_to_tweet_id: params.inReplyToTweetId ?? null,
        twitter_user_id: params.twitterUserId,
        twitter_handle: params.twitterHandle,
        status: 'received',
        failure_reason: null,
    }

    if (params.userId !== undefined) {
        upsertPayload.user_id = params.userId
    }

    await params.deps.storage.twitterBot.upsertMention(upsertPayload, {
        ignoreDuplicates: true,
    })
}

async function tryClaimMentionForProcessing(
    tweetId: string,
    deps: MentionDeps,
): Promise<TwitterBotMentionRow | null> {
    return deps.storage.twitterBot.claimMentionForProcessing(tweetId)
}

async function resetStaleProcessingMention(params: {
    deps: MentionDeps
    mentionRow: TwitterBotMentionRow & { updated_at: string }
}): Promise<TwitterBotMentionRow | null> {
    return params.deps.storage.twitterBot.resetMentionForProcessing({
        mentionId: params.mentionRow.id,
        updatedAt: params.mentionRow.updated_at,
    })
}

async function syncTargetTweetSearchUserIds(params: {
    deps: MentionDeps
    userId: string
    contentEntityId: string
}): Promise<void> {
    try {
        await params.deps.syncSearchContentUserIds(params.contentEntityId)
    } catch (error) {
        params.deps.services.backendSentry.captureException(error, {
            context: 'twitter-bot:attach-target-tweet:qdrant-sync',
            extras: {
                userId: params.userId,
                contentId: params.contentEntityId,
            },
        })
        throw error
    }
}

async function attachTargetTweetContentEntityToUser(params: {
    deps: MentionDeps
    userId: string
    contentEntityId: string
}): Promise<{ libraryId: string }> {
    const { libraryId } =
        await params.deps.storage.pageInteractions.saveUserLibraryEntry({
            userId: params.userId,
            contentEntityId: params.contentEntityId,
        })

    return {
        libraryId,
    }
}

async function saveTargetTweetLibraryEntryWithRetry(params: {
    deps: MentionDeps
    userId: string
    contentEntityId: string
}): Promise<{ libraryId: string }> {
    const retryUntil = Date.now() + 15_000
    let lastError: unknown = null

    while (Date.now() < retryUntil) {
        try {
            return await attachTargetTweetContentEntityToUser(params)
        } catch (error) {
            lastError = error
            const existingLibraryRow =
                await params.deps.storage.twitterBot.findUserLibraryEntry({
                    userId: params.userId,
                    contentEntityId: params.contentEntityId,
                })
            if (existingLibraryRow?.id) {
                return {
                    libraryId: existingLibraryRow.id,
                }
            }

            await new Promise((resolve) => setTimeout(resolve, 100))
        }
    }

    throw lastError instanceof Error
        ? lastError
        : new Error('Failed to attach target tweet content entity to user')
}

async function attachTargetTweetContentEntityToUserWithRetry(params: {
    deps: MentionDeps
    userId: string
    contentEntityId: string
}): Promise<{ libraryId: string }> {
    const attached = await saveTargetTweetLibraryEntryWithRetry(params)
    await syncTargetTweetSearchUserIds(params)
    return attached
}

async function resolveExistingUserLibraryId(params: {
    deps: MentionDeps
    userId: string
    contentEntityId: string
    preferredLibraryId?: string | null
}): Promise<string | null> {
    const preferredLibraryId = params.preferredLibraryId?.trim()
    if (preferredLibraryId) {
        const existingPreferredRow =
            await params.deps.storage.twitterBot.findUserLibraryEntry({
                userId: params.userId,
                libraryId: preferredLibraryId,
            })
        if (existingPreferredRow?.id) {
            return existingPreferredRow.id
        }
    }

    return (
        (await params.deps.storage.pageInteractions.findLibraryEntryId(
            params.contentEntityId,
            params.userId,
        )) ?? null
    )
}

async function ensureValidUserLibraryId(params: {
    deps: MentionDeps
    userId: string
    contentEntityId: string
    preferredLibraryId?: string | null
}): Promise<string | null> {
    const existingLibraryId = await resolveExistingUserLibraryId({
        deps: params.deps,
        userId: params.userId,
        contentEntityId: params.contentEntityId,
        preferredLibraryId: params.preferredLibraryId,
    })
    if (existingLibraryId) {
        return existingLibraryId
    }

    let attachedLibrary: { libraryId: string }
    try {
        attachedLibrary = await saveTargetTweetLibraryEntryWithRetry({
            deps: params.deps,
            userId: params.userId,
            contentEntityId: params.contentEntityId,
        })
    } catch (error) {
        params.deps.services.logger.warn(
            'Failed to ensure target user library ownership',
            {
                userId: params.userId,
                contentEntityId: params.contentEntityId,
                preferredLibraryId: params.preferredLibraryId ?? null,
                error,
            },
        )
        return null
    }

    await syncTargetTweetSearchUserIds({
        deps: params.deps,
        userId: params.userId,
        contentEntityId: params.contentEntityId,
    })
    return attachedLibrary.libraryId
}

async function startFirstMentionTargetTweetFastPath(params: {
    deps: MentionDeps
    tweetId: string
}): Promise<FirstMentionFastPathTargetTweet> {
    const deterministicTweetId = await mapSharedContentIdDeterministic({
        type: 'twitter',
        externalId: params.tweetId,
    })
    const saveResult = await params.deps.contentWorkflows.saveContentEntity(
        {
            data: {
                id: deterministicTweetId,
                type: 'twitter',
                external_id: params.tweetId,
                created_at: Date.now(),
                updated_at: Date.now(),
            },
            skipUserLibrary: true,
            skipBilling: true,
            waitForEnrichment: true,
        },
        null,
    )

    const savedEntity = saveResult.entity as {
        contentEntityId?: unknown
    }
    const contentEntityId =
        typeof savedEntity.contentEntityId === 'string' &&
        savedEntity.contentEntityId.trim().length > 0
            ? savedEntity.contentEntityId
            : null
    if (!contentEntityId) {
        throw new Error(
            `First-mention target tweet fast path did not return a content entity ID for ${params.tweetId}`,
        )
    }

    const enrichedTweetEntity =
        saveResult.entity &&
        typeof saveResult.entity === 'object' &&
        !Array.isArray(saveResult.entity)
            ? ({
                  ...(saveResult.entity as object),
                  id: contentEntityId,
                  type: 'twitter',
              } as TweetContentEntity)
            : await loadMentionTweetEntity(contentEntityId, params.deps)

    if (!enrichedTweetEntity) {
        throw new Error(
            `First-mention target tweet fast path did not load content entity ${contentEntityId}`,
        )
    }

    return {
        contentEntityId,
        enrichedTweetEntity,
    }
}

async function loadMentionTweetEntity(
    contentEntityId: string,
    deps: MentionDeps,
): Promise<TweetContentEntity | null> {
    const data =
        await deps.storage.twitterBot.loadTweetContentEntity(contentEntityId)

    if (!data) {
        return null
    }

    // Transcript replies read the stored media transcripts.
    return {
        ...(await deps.storage.contentBodies.hydrateBodies(
            (data.metadata ?? {}) as Record<string, unknown>,
            { transcripts: true },
        )),
        status: data.lifecycle_status ?? undefined,
        id: data.id,
        type: 'twitter',
    } as TweetContentEntity & { status?: string }
}

async function loadMentionTweetEntityByExternalId(
    tweetId: string,
    userId: string,
    deps: MentionDeps,
): Promise<TweetContentEntity | null> {
    const entity =
        await deps.storage.pageInteractions.getContentEntityByExternalId(
            tweetId,
            userId,
        )
    if (!entity || entity.type !== 'twitter') {
        return null
    }

    const [hydratedEntity] = await hydrateContentEntityBodies({
        contentBodies: deps.storage.contentBodies,
        entities: [entity],
        bodies: { transcripts: true },
    })
    return hydratedEntity
}

async function loadTweetContentEntityIdByExternalId(
    tweetId: string,
    deps: MentionDeps,
): Promise<string | null> {
    return deps.storage.twitterBot.findTweetContentEntityId(tweetId)
}

async function refreshMentionTweetEntity(params: {
    deps: MentionDeps
    tweetId: string
    userId: string
}): Promise<SavedTwitterLibraryEntry> {
    const now = Date.now()
    const deterministicTweetId = await mapSharedContentIdDeterministic({
        type: 'twitter',
        externalId: params.tweetId,
    })
    const saveResult = await params.deps.contentWorkflows.saveContentEntity(
        {
            data: {
                id: deterministicTweetId,
                type: 'twitter',
                external_id: params.tweetId,
                created_at: now,
                updated_at: now,
            },
            skipBilling: true,
            waitForEnrichment: true,
        },
        params.userId,
    )

    const savedEntity = saveResult.entity as {
        id?: unknown
        contentEntityId?: unknown
        userLibraryId?: unknown
    }
    const contentEntityId =
        typeof savedEntity.contentEntityId === 'string' &&
        savedEntity.contentEntityId.trim().length > 0
            ? savedEntity.contentEntityId
            : null
    const libraryId =
        typeof savedEntity.userLibraryId === 'string' &&
        savedEntity.userLibraryId.trim().length > 0
            ? savedEntity.userLibraryId
            : contentEntityId != null
              ? await params.deps.storage.pageInteractions.findLibraryEntryId(
                    contentEntityId,
                    params.userId,
                )
              : null
    const enrichedTweetEntity =
        contentEntityId &&
        saveResult.entity &&
        typeof saveResult.entity === 'object' &&
        !Array.isArray(saveResult.entity)
            ? ({
                  ...(saveResult.entity as object),
                  id: contentEntityId,
                  type: 'twitter',
              } as TweetContentEntity)
            : null

    if (!libraryId || !contentEntityId) {
        throw new Error('Twitter bot target tweet save did not return IDs')
    }

    return {
        libraryId,
        contentEntityId,
        enrichedTweetEntity,
    }
}

async function ensureMentionTweetEntity(params: {
    deps: MentionDeps
    tweetId: string
    userId: string
}): Promise<SavedTwitterLibraryEntry> {
    const existingContentEntityId = await loadTweetContentEntityIdByExternalId(
        params.tweetId,
        params.deps,
    )

    if (existingContentEntityId) {
        const existingLibraryId = await ensureValidUserLibraryId({
            deps: params.deps,
            userId: params.userId,
            contentEntityId: existingContentEntityId,
        })
        const existingTweetEntity = await loadMentionTweetEntity(
            existingContentEntityId,
            params.deps,
        )

        if (existingLibraryId && existingTweetEntity) {
            const transcriptGroups = extractTwitterVideoTranscriptGroups(
                existingTweetEntity.media,
            )
            const hasReadyYoutubeMedia = hasReadyYoutubeMediaReference(
                existingTweetEntity.media,
            )
            const hasTranscriptSourceCandidates =
                hasTranscribableMediaCandidate(existingTweetEntity.media)

            if (
                transcriptGroups.length > 0 ||
                hasReadyYoutubeMedia ||
                (!hasTranscriptSourceCandidates &&
                    isEnrichmentDoneStatus(existingTweetEntity))
            ) {
                return {
                    libraryId: existingLibraryId,
                    contentEntityId: existingContentEntityId,
                    enrichedTweetEntity: existingTweetEntity,
                    reusedExistingEntity: true,
                }
            }
        }

        const refreshed = await refreshMentionTweetEntity({
            deps: params.deps,
            tweetId: params.tweetId,
            userId: params.userId,
        })

        return {
            ...refreshed,
            reusedExistingEntity: true,
        }
    }

    return {
        ...(await refreshMentionTweetEntity({
            deps: params.deps,
            tweetId: params.tweetId,
            userId: params.userId,
        })),
        reusedExistingEntity: false,
    }
}

async function saveReplyContentEntity(params: {
    deps: MentionDeps
    tweetId: string
    text: string
    userId: string
}): Promise<{ libraryId: string } | null> {
    if (!canSaveReplyContentEntity(params.tweetId)) {
        return null
    }

    const now = Date.now()
    const deterministicTweetId = await mapSharedContentIdDeterministic({
        type: 'twitter',
        externalId: params.tweetId,
    })
    const saveResult = await params.deps.contentWorkflows.saveContentEntity(
        {
            data: {
                id: deterministicTweetId,
                type: 'twitter',
                external_id: params.tweetId,
                author_name: params.deps.mentionConfig.replyAuthorName,
                author_handle: params.deps.mentionConfig.botHandle,
                created_at: now,
                updated_at: now,
            } satisfies Partial<TweetContentEntity>,
            skipBilling: true,
        },
        params.userId,
    )

    const savedReplyEntity = saveResult.entity as {
        id?: unknown
        contentEntityId?: unknown
        userLibraryId?: unknown
    }
    const contentEntityId =
        typeof savedReplyEntity.contentEntityId === 'string' &&
        savedReplyEntity.contentEntityId.trim().length > 0
            ? savedReplyEntity.contentEntityId
            : typeof savedReplyEntity.id === 'string' &&
                savedReplyEntity.id.trim().length > 0
              ? savedReplyEntity.id
              : null
    const libraryId =
        typeof savedReplyEntity.userLibraryId === 'string' &&
        savedReplyEntity.userLibraryId.trim().length > 0
            ? savedReplyEntity.userLibraryId
            : contentEntityId != null
              ? await params.deps.storage.pageInteractions.findLibraryEntryId(
                    contentEntityId,
                    params.userId,
                )
              : null

    if (!libraryId) {
        throw new Error(
            `Twitter bot reply save did not return a library ID for reply ${params.tweetId}`,
        )
    }

    return {
        libraryId,
    }
}

async function ensureContributableTweetShareUrl(params: {
    deps: MentionDeps
    userId: string
    contentEntityId: string
}): Promise<string> {
    const requestedAccessMode = 'public_link_contribute' as const
    let link = await params.deps.contentWorkflows.ensureSharedLibraryEntryLink(
        {
            contentId: params.contentEntityId,
            accessMode: requestedAccessMode,
        },
        params.userId,
    )

    if (link.accessMode !== requestedAccessMode) {
        const updated =
            await params.deps.contentWorkflows.updateSharedLibraryEntryLinkPermission(
                {
                    sharedResourceId: link.sharedResourceId,
                    permission: 'collaborate',
                },
                params.userId,
            )
        link = {
            ...link,
            accessMode: updated.accessMode,
        }
    }

    return `${MEMEX_WEB_ORIGIN}${buildSharedReadPath({
        contentId: params.contentEntityId,
        inviteToken: link.publicToken,
    })}`
}

async function finalizeAnnotateMentionReply(params: {
    deps: MentionDeps
    mentionId: string
    replyTweetId: string
    replyText: string
    userId: string
    targetLibraryId?: string | null
}): Promise<void> {
    const replySaveResult = await saveReplyContentEntity({
        deps: params.deps,
        tweetId: params.replyTweetId,
        text: params.replyText,
        userId: params.userId,
    })

    if (replySaveResult && params.targetLibraryId) {
        await params.deps.storage.pageInteractions.saveUserLibraryReference({
            userId: params.userId,
            sourceLibraryId: replySaveResult.libraryId,
            targetLibraryId: params.targetLibraryId,
        })
    }

    await updateMentionRow(params.mentionId, params.deps, {
        user_id: params.userId,
        reply_user_library_id: replySaveResult?.libraryId ?? null,
    })
}

async function ensureMentionAuthorTwitterProfileEntity(params: {
    deps: MentionDeps
    userId: string
    twitterHandle: string
}): Promise<void> {
    const now = Date.now()
    const deterministicProfileId = await mapSharedContentIdDeterministic({
        type: 'twitterProfile',
        externalId: params.twitterHandle,
    })

    await params.deps.contentWorkflows.saveContentEntity(
        {
            data: {
                id: deterministicProfileId,
                type: 'twitterProfile',
                external_id: params.twitterHandle,
                author_handle: params.twitterHandle,
                created_at: now,
                updated_at: now,
            } satisfies Partial<TwitterProfileContentEntity>,
            skipUserLibrary: true,
        },
        params.userId,
    )
}

async function createReplyThread(params: {
    deps: MentionDeps
    mentionTweetId: string
    replies: string[]
}): Promise<string[]> {
    const replyIds: string[] = []
    let previousTweetId = params.mentionTweetId

    for (const reply of params.replies) {
        const createdPost = await params.deps.services.twitterBot.createPost({
            text: reply,
            inReplyToTweetId: previousTweetId,
        })
        replyIds.push(createdPost.id)
        previousTweetId = createdPost.id
    }

    return replyIds
}

function buildYoutubeTranscriptHeader(params: {
    titleOrVideoId: string
}): string {
    return `Transcribed "${params.titleOrVideoId}" ${TRANSCRIPT_HEADER_SUFFIX}`
}

function buildYoutubeSummaryHeader(params: { titleOrVideoId: string }): string {
    return `${SUMMARY_SOURCE_LABEL_PREFIX} "${params.titleOrVideoId}" ${SUMMARY_SOURCE_LABEL_SUFFIX}`
}

function buildYoutubeChaptersHeader(params: {
    titleOrVideoId: string
}): string {
    return `${CHAPTERS_SOURCE_LABEL_PREFIX} "${params.titleOrVideoId}" ${SUMMARY_SOURCE_LABEL_SUFFIX}`
}

// Transcript replies for a referenced YouTube video read its stored
// transcripts.
async function hydrateYoutubeReferenceTranscripts(params: {
    deps: MentionDeps
    metadata: unknown
}): Promise<Partial<YoutubeContentEntity> | null> {
    return params.metadata && typeof params.metadata === 'object'
        ? ((await params.deps.storage.contentBodies.hydrateBodies(
              params.metadata as Record<string, unknown>,
              { transcripts: true },
          )) as Partial<YoutubeContentEntity>)
        : null
}

async function loadYoutubeReferenceEntity(params: {
    deps: MentionDeps
    contentEntityId: string
}): Promise<{
    contentEntityId: string
    externalId: string | null
    metadata: Partial<YoutubeContentEntity> | null
} | null> {
    const data = await params.deps.storage.twitterBot.loadYoutubeContentEntity(
        params.contentEntityId,
    )
    if (data?.type !== 'youtube' || typeof data.id !== 'string') {
        return null
    }

    return {
        contentEntityId: params.contentEntityId,
        externalId:
            typeof data.external_id === 'string' ? data.external_id : null,
        metadata: await hydrateYoutubeReferenceTranscripts({
            deps: params.deps,
            metadata: data.metadata,
        }),
    }
}

async function loadYoutubeReferenceEntityByExternalId(params: {
    deps: MentionDeps
    youtubeVideoId: string
}): Promise<{
    contentEntityId: string
    externalId: string | null
    metadata: Partial<YoutubeContentEntity> | null
} | null> {
    const data = await params.deps.storage.twitterBot.findYoutubeContentEntity(
        params.youtubeVideoId,
    )
    if (data?.type !== 'youtube' || typeof data.id !== 'string') {
        return null
    }

    return {
        contentEntityId: data.id,
        externalId:
            typeof data.external_id === 'string' ? data.external_id : null,
        metadata: await hydrateYoutubeReferenceTranscripts({
            deps: params.deps,
            metadata: data.metadata,
        }),
    }
}

function selectYoutubeTranscriptSegments(
    metadata: Partial<YoutubeContentEntity> | null,
): {
    language: string
    segments: Array<{
        text: string
        start: number
        offset: number
        duration: number
        speakerId?: string
    }>
    speakerIds?: SpeakerIdsMap
} | null {
    const localizedTranscript = normalizeLocalizedTranscriptMap(
        getYoutubePrimaryTranscriptMap(metadata),
        {
            defaultLanguage: 'en',
        },
    )
    const selectedTranscript = selectPreferredLocalizedTranscriptValue(
        localizedTranscript,
        'en',
    )
    if (!selectedTranscript || selectedTranscript.value.length === 0) {
        return null
    }

    const transcriptSegments = selectedTranscript.value
        .map((segment) => {
            const offset = toFiniteOffset(segment.offset)
            return {
                text: segment.text,
                start: offset,
                offset,
                duration: toFiniteOffset(segment.duration),
                ...(segment.speakerId ? { speakerId: segment.speakerId } : {}),
            }
        })
        .filter((segment) => segment.text.trim().length > 0)
    if (!transcriptSegments.length) {
        return null
    }

    return {
        language: selectedTranscript.language,
        segments: transcriptSegments,
        ...(localizedTranscript.speakerIds
            ? { speakerIds: localizedTranscript.speakerIds }
            : {}),
    }
}

async function buildTranscriptSourceBundles(params: {
    deps: MentionDeps
    enrichedTweetEntity: TweetContentEntity
    transcriptGroups: ReturnType<typeof extractTwitterVideoTranscriptGroups>
}): Promise<TranscriptSourceBundle[]> {
    const youtubeBundles: TranscriptSourceBundle[] = []
    const youtubeEntries = extractTwitterYoutubeMediaEntries(
        params.enrichedTweetEntity.media,
    )

    for (const [index, youtubeEntry] of youtubeEntries.entries()) {
        const referencedYoutubeContentId = youtubeEntry.asset_id?.trim()
        const parsedYoutubeVideoId = extractYoutubeIdFromUrl(
            youtubeEntry.original_url ?? '',
        )
        let youtubeEntity: {
            contentEntityId: string
            externalId: string | null
            metadata: Partial<YoutubeContentEntity> | null
        } | null = null

        if (referencedYoutubeContentId) {
            youtubeEntity = await loadYoutubeReferenceEntity({
                deps: params.deps,
                contentEntityId: referencedYoutubeContentId,
            })
        }

        if (!youtubeEntity && parsedYoutubeVideoId) {
            youtubeEntity = await loadYoutubeReferenceEntityByExternalId({
                deps: params.deps,
                youtubeVideoId: parsedYoutubeVideoId,
            })
        }

        if (!youtubeEntity) {
            continue
        }
        const youtubeVideoId = youtubeEntity.externalId ?? parsedYoutubeVideoId
        const storedYoutubeTitle =
            typeof youtubeEntity.metadata?.title === 'string'
                ? youtubeEntity.metadata.title.trim()
                : ''
        if (!storedYoutubeTitle) {
            throw new Error(
                `Missing YouTube title metadata for referenced video ${youtubeVideoId ?? 'unknown'}`,
            )
        }
        const youtubeVideoTitle = storedYoutubeTitle
        const selectedTranscript = selectYoutubeTranscriptSegments(
            youtubeEntity.metadata,
        )

        if (!selectedTranscript) {
            continue
        }

        youtubeBundles.push({
            source: 'youtube',
            groups: [
                {
                    language: selectedTranscript.language,
                    segments: selectedTranscript.segments,
                    videoIndex: index,
                    ...(selectedTranscript.speakerIds
                        ? { speakerIds: selectedTranscript.speakerIds }
                        : {}),
                },
            ],
            youtubeContentEntityId: youtubeEntity.contentEntityId,
            youtubeVideoId,
            youtubeVideoTitle,
            youtubeMetadata: youtubeEntity.metadata,
        })
    }

    return [
        ...youtubeBundles,
        ...(params.transcriptGroups.length > 0
            ? [
                  {
                      source: 'native' as const,
                      groups: params.transcriptGroups,
                  },
              ]
            : []),
    ]
}

function selectNativeVideoEntry(params: {
    media: TweetContentEntity['media']
    videoIndex: number
}) {
    let currentVideoIndex = 0

    for (const entry of params.media) {
        if (entry.type !== 'video') {
            continue
        }

        if (currentVideoIndex === params.videoIndex) {
            return entry
        }

        currentVideoIndex += 1
    }

    return null
}

function withNativeVideoStructuredSummaryData(params: {
    media: TweetContentEntity['media']
    videoIndex: number
    language: string
    summaryData: StructuredVideoSummary
}): TweetContentEntity['media'] {
    let currentVideoIndex = 0

    return params.media.map((entry) => {
        if (entry.type !== 'video') {
            return entry
        }

        if (currentVideoIndex !== params.videoIndex) {
            currentVideoIndex += 1
            return entry
        }

        currentVideoIndex += 1
        return {
            ...entry,
            summary_data: withStructuredVideoSummaryData(
                entry.summary_data,
                params.language,
                params.summaryData,
            ),
        }
    })
}

function withNativeVideoStructuredChapterData(params: {
    media: TweetContentEntity['media']
    videoIndex: number
    language: string
    chapterData: StructuredVideoChapters
}): TweetContentEntity['media'] {
    let currentVideoIndex = 0

    return params.media.map((entry) => {
        if (entry.type !== 'video') {
            return entry
        }

        if (currentVideoIndex !== params.videoIndex) {
            currentVideoIndex += 1
            return entry
        }

        currentVideoIndex += 1
        return {
            ...entry,
            chapter_data: withStructuredVideoChapterData(
                entry.chapter_data,
                params.language,
                params.chapterData,
            ),
        }
    })
}

function selectNativeStructuredSummaryData(params: {
    entity: TweetContentEntity
    group: ReturnType<typeof extractTwitterVideoTranscriptGroups>[number]
}): StructuredVideoSummary | null {
    const video = selectNativeVideoEntry({
        media: params.entity.media,
        videoIndex: params.group.videoIndex,
    })
    const selectedSummaryData = selectPreferredStructuredVideoSummaryData(
        video?.summary_data,
        params.group.language,
    )

    return selectedSummaryData?.value ?? null
}

function selectNativeStructuredChapterData(params: {
    entity: TweetContentEntity
    group: ReturnType<typeof extractTwitterVideoTranscriptGroups>[number]
    language: string
}): StructuredVideoChapters | null {
    const video = selectNativeVideoEntry({
        media: params.entity.media,
        videoIndex: params.group.videoIndex,
    })
    const selectedChapterData = selectStructuredVideoChaptersData(
        video?.chapter_data,
        params.language,
    )

    return selectedChapterData?.value ?? null
}

async function persistNativeStructuredSummaryData(params: {
    deps: MentionDeps
    contentEntityId: string
    entity: TweetContentEntity
    group: ReturnType<typeof extractTwitterVideoTranscriptGroups>[number]
    summaryData: StructuredVideoSummary
}): Promise<TweetContentEntity> {
    const media = withNativeVideoStructuredSummaryData({
        media: params.entity.media,
        videoIndex: params.group.videoIndex,
        language: params.group.language,
        summaryData: params.summaryData,
    })

    await params.deps.storage.pageInteractions.patchContentEntityMetadata({
        contentEntityId: params.contentEntityId,
        patch: { media },
    })

    return {
        ...params.entity,
        media,
    }
}

async function persistNativeStructuredChapterData(params: {
    deps: MentionDeps
    contentEntityId: string
    entity: TweetContentEntity
    group: ReturnType<typeof extractTwitterVideoTranscriptGroups>[number]
    language: string
    chapterData: StructuredVideoChapters
}): Promise<TweetContentEntity> {
    const media = withNativeVideoStructuredChapterData({
        media: params.entity.media,
        videoIndex: params.group.videoIndex,
        language: params.language,
        chapterData: params.chapterData,
    })

    await params.deps.storage.pageInteractions.patchContentEntityMetadata({
        contentEntityId: params.contentEntityId,
        patch: { media },
    })

    return {
        ...params.entity,
        media,
    }
}

function selectYoutubeStructuredSummaryData(params: {
    metadata: Partial<YoutubeContentEntity> | null | undefined
    language: string
}): StructuredVideoSummary | null {
    return (
        getYoutubePreferredStructuredSummaryData(
            params.metadata,
            params.language,
        )?.value ?? null
    )
}

function selectYoutubeStructuredChapterData(params: {
    metadata: Partial<YoutubeContentEntity> | null | undefined
    language: string
}): StructuredVideoChapters | null {
    return (
        getYoutubeStructuredChaptersData(params.metadata, params.language)
            ?.value ?? null
    )
}

async function persistYoutubeStructuredSummaryData(params: {
    deps: MentionDeps
    contentEntityId: string
    metadata: Partial<YoutubeContentEntity> | null | undefined
    language: string
    summaryData: StructuredVideoSummary
}): Promise<Partial<YoutubeContentEntity>> {
    const media = updatePrimaryYoutubeVideoEntry(params.metadata, (video) => ({
        type: 'video',
        ...video,
        summary_data: withStructuredVideoSummaryData(
            video?.summary_data,
            params.language,
            params.summaryData,
        ),
    }))

    await params.deps.storage.pageInteractions.patchContentEntityMetadata({
        contentEntityId: params.contentEntityId,
        patch: { media },
    })

    return {
        ...(params.metadata ?? {}),
        ...(media ? { media } : {}),
    }
}

async function persistYoutubeStructuredChapterData(params: {
    deps: MentionDeps
    contentEntityId: string
    metadata: Partial<YoutubeContentEntity> | null | undefined
    language: string
    chapterData: StructuredVideoChapters
}): Promise<Partial<YoutubeContentEntity>> {
    const media = updatePrimaryYoutubeVideoEntry(params.metadata, (video) => ({
        type: 'video',
        ...video,
        chapter_data: withStructuredVideoChapterData(
            video?.chapter_data,
            params.language,
            params.chapterData,
        ),
    }))

    await params.deps.storage.pageInteractions.patchContentEntityMetadata({
        contentEntityId: params.contentEntityId,
        patch: { media },
    })

    return {
        ...(params.metadata ?? {}),
        ...(media ? { media } : {}),
    }
}

function captureSummaryDataPersistenceError(params: {
    backendSentry: MentionDeps['services']['backendSentry']
    error: unknown
    source: TranscriptSourceBundle['source']
    contentEntityId: string
    language: string
    videoIndex?: number
}) {
    params.backendSentry.captureException(params.error, {
        context: 'twitter-bot:persist-structured-video-summary',
        extras: {
            source: params.source,
            contentEntityId: params.contentEntityId,
            language: params.language,
            videoIndex: params.videoIndex,
        },
    })
}

function captureChapterDataPersistenceError(params: {
    backendSentry: MentionDeps['services']['backendSentry']
    error: unknown
    source: TranscriptSourceBundle['source']
    contentEntityId: string
    language: string
    videoIndex?: number
}) {
    params.backendSentry.captureException(params.error, {
        context: 'twitter-bot:persist-structured-video-chapters',
        extras: {
            source: params.source,
            contentEntityId: params.contentEntityId,
            language: params.language,
            videoIndex: params.videoIndex,
        },
    })
}

async function buildRepliesForTranscriptSourceBundle(params: {
    deps: MentionDeps
    bundle: TranscriptSourceBundle
    targetContentEntityId: string
    enrichedTweetEntity: TweetContentEntity
    intent: TwitterBotMentionIntent
    footer: string
    outputLanguage: string
    billingContext: OpenRouterBillingContext
    sourceTweetAuthorName?: string | null
    sourceTweetText?: string | null
}): Promise<string[]> {
    if (params.intent === 'chapters' && params.bundle.source === 'native') {
        let enrichedTweetEntity = params.enrichedTweetEntity
        const nativeChapterReplies: string[] = []
        const hasMultipleNativeVideos = params.bundle.groups.length > 1

        for (const group of params.bundle.groups) {
            const result =
                await params.deps.mentionWorkflows.buildChapterReplies({
                    groups: [group],
                    footer: hasMultipleNativeVideos ? '' : params.footer,
                    chapterHeader: CHAPTERS_HEADER,
                    outputLanguage: params.outputLanguage,
                    sourceTweetAuthorName: params.sourceTweetAuthorName,
                    sourceTweetText: params.sourceTweetText,
                    existingChapterData: selectNativeStructuredChapterData({
                        entity: enrichedTweetEntity,
                        group,
                        language: params.outputLanguage,
                    }),
                    billingContext: params.billingContext,
                })

            nativeChapterReplies.push(...result.replies)

            if (result.generatedChapterData && result.chapterData) {
                try {
                    enrichedTweetEntity =
                        await persistNativeStructuredChapterData({
                            deps: params.deps,
                            contentEntityId: params.targetContentEntityId,
                            entity: enrichedTweetEntity,
                            group,
                            language: params.outputLanguage,
                            chapterData: result.chapterData,
                        })
                } catch (error) {
                    captureChapterDataPersistenceError({
                        backendSentry: params.deps.services.backendSentry,
                        error,
                        source: 'native',
                        contentEntityId: params.targetContentEntityId,
                        language: params.outputLanguage,
                        videoIndex: group.videoIndex,
                    })
                }
            }
        }

        return hasMultipleNativeVideos
            ? appendFooterToLastReply(
                  nativeChapterReplies,
                  params.footer,
                  SUMMARY_REPLY_CHARACTER_LIMIT,
              )
            : nativeChapterReplies
    }

    if (params.intent === 'summary' && params.bundle.source === 'native') {
        let enrichedTweetEntity = params.enrichedTweetEntity
        const nativeSummaryReplies: string[] = []
        const hasMultipleNativeVideos = params.bundle.groups.length > 1

        for (const group of params.bundle.groups) {
            const result =
                await params.deps.mentionWorkflows.buildSummaryReplies({
                    groups: [group],
                    footer: hasMultipleNativeVideos ? '' : params.footer,
                    summaryHeader: SUMMARY_HEADER,
                    outputLanguage: params.outputLanguage,
                    sourceTweetAuthorName: params.sourceTweetAuthorName,
                    sourceTweetText: params.sourceTweetText,
                    existingSummaryData: selectNativeStructuredSummaryData({
                        entity: enrichedTweetEntity,
                        group,
                    }),
                    billingContext: params.billingContext,
                })

            nativeSummaryReplies.push(...result.replies)

            if (result.generatedSummaryData && result.summaryData) {
                try {
                    enrichedTweetEntity =
                        await persistNativeStructuredSummaryData({
                            deps: params.deps,
                            contentEntityId: params.targetContentEntityId,
                            entity: enrichedTweetEntity,
                            group,
                            summaryData: result.summaryData,
                        })
                } catch (error) {
                    captureSummaryDataPersistenceError({
                        backendSentry: params.deps.services.backendSentry,
                        error,
                        source: 'native',
                        contentEntityId: params.targetContentEntityId,
                        language: group.language,
                        videoIndex: group.videoIndex,
                    })
                }
            }
        }

        return hasMultipleNativeVideos
            ? appendFooterToLastReply(
                  nativeSummaryReplies,
                  params.footer,
                  SUMMARY_REPLY_CHARACTER_LIMIT,
              )
            : nativeSummaryReplies
    }

    if (params.intent === 'chapters' && params.bundle.source === 'youtube') {
        const group = params.bundle.groups[0]
        if (!group || !params.bundle.youtubeContentEntityId) {
            return []
        }

        const titleOrVideoId =
            params.bundle.youtubeVideoTitle ??
            params.bundle.youtubeVideoId ??
            'unknown'
        const result = await params.deps.mentionWorkflows.buildChapterReplies({
            groups: [group],
            footer: params.footer,
            chapterHeader: buildYoutubeChaptersHeader({
                titleOrVideoId,
            }),
            outputLanguage: params.outputLanguage,
            sourceTweetAuthorName: params.sourceTweetAuthorName,
            sourceTweetText: params.sourceTweetText,
            existingChapterData: selectYoutubeStructuredChapterData({
                metadata: params.bundle.youtubeMetadata,
                language: params.outputLanguage,
            }),
            billingContext: params.billingContext,
        })

        if (result.generatedChapterData && result.chapterData) {
            try {
                params.bundle.youtubeMetadata =
                    await persistYoutubeStructuredChapterData({
                        deps: params.deps,
                        contentEntityId: params.bundle.youtubeContentEntityId,
                        metadata: params.bundle.youtubeMetadata,
                        language: params.outputLanguage,
                        chapterData: result.chapterData,
                    })
            } catch (error) {
                captureChapterDataPersistenceError({
                    backendSentry: params.deps.services.backendSentry,
                    error,
                    source: 'youtube',
                    contentEntityId: params.bundle.youtubeContentEntityId,
                    language: params.outputLanguage,
                    videoIndex: group.videoIndex,
                })
            }
        }

        return result.replies
    }

    if (params.intent === 'summary' && params.bundle.source === 'youtube') {
        const group = params.bundle.groups[0]
        if (!group || !params.bundle.youtubeContentEntityId) {
            return []
        }

        const titleOrVideoId =
            params.bundle.youtubeVideoTitle ??
            params.bundle.youtubeVideoId ??
            'unknown'
        const result = await params.deps.mentionWorkflows.buildSummaryReplies({
            groups: [group],
            footer: params.footer,
            summaryHeader: buildYoutubeSummaryHeader({
                titleOrVideoId,
            }),
            outputLanguage: params.outputLanguage,
            sourceTweetAuthorName: params.sourceTweetAuthorName,
            sourceTweetText: params.sourceTweetText,
            existingSummaryData: selectYoutubeStructuredSummaryData({
                metadata: params.bundle.youtubeMetadata,
                language: group.language,
            }),
            billingContext: params.billingContext,
        })

        if (result.generatedSummaryData && result.summaryData) {
            try {
                params.bundle.youtubeMetadata =
                    await persistYoutubeStructuredSummaryData({
                        deps: params.deps,
                        contentEntityId: params.bundle.youtubeContentEntityId,
                        metadata: params.bundle.youtubeMetadata,
                        language: group.language,
                        summaryData: result.summaryData,
                    })
            } catch (error) {
                captureSummaryDataPersistenceError({
                    backendSentry: params.deps.services.backendSentry,
                    error,
                    source: 'youtube',
                    contentEntityId: params.bundle.youtubeContentEntityId,
                    language: group.language,
                    videoIndex: group.videoIndex,
                })
            }
        }

        return result.replies
    }

    let titleOrVideoId: string
    if (params.bundle.source === 'youtube') {
        if (!params.bundle.youtubeVideoTitle) {
            throw new Error(
                'Missing YouTube title metadata for mention replies',
            )
        }
        titleOrVideoId = params.bundle.youtubeVideoTitle
    } else {
        titleOrVideoId =
            params.bundle.youtubeVideoTitle ??
            params.bundle.youtubeVideoId ??
            'unknown'
    }
    const transcriptBlockGroups = buildTranscriptBlockGroups(
        params.bundle.groups,
    )
    const sourceLanguageByVideoIndex: Record<number, string> = {}
    for (const group of params.bundle.groups) {
        sourceLanguageByVideoIndex[group.videoIndex] = group.language
    }
    const replies = buildTranscriptRepliesFromBlockGroups({
        blockGroups:
            await params.deps.mentionWorkflows.translateTranscriptBlockGroups({
                blockGroups: transcriptBlockGroups,
                outputLanguage: params.outputLanguage,
                sourceLanguageByVideoIndex,
                billingContext: params.billingContext,
            }),
        footer: params.footer,
        transcriptHeader:
            params.bundle.source === 'youtube'
                ? buildYoutubeTranscriptHeader({ titleOrVideoId })
                : TRANSCRIPT_HEADER,
    })

    return splitTranscriptRepliesForThread(replies)
}

async function buildAndPostTranscriptSourceThreads(params: {
    deps: MentionDeps
    mentionTweetId: string
    intent: TwitterBotMentionIntent
    targetContentEntityId: string
    enrichedTweetEntity: TweetContentEntity
    transcriptGroups: ReturnType<typeof extractTwitterVideoTranscriptGroups>
    footer: string
    outputLanguage: string
    billingContext: OpenRouterBillingContext
}): Promise<{
    replyTweetIds: string[]
    firstReplyText: string
}> {
    const sourceBundles = await buildTranscriptSourceBundles({
        deps: params.deps,
        enrichedTweetEntity: params.enrichedTweetEntity,
        transcriptGroups: params.transcriptGroups,
    })

    const replyTweetIds: string[] = []
    let firstReplyText: string | null = null

    for (const bundle of sourceBundles) {
        const sourceReplies = (
            await buildRepliesForTranscriptSourceBundle({
                deps: params.deps,
                bundle,
                targetContentEntityId: params.targetContentEntityId,
                enrichedTweetEntity: params.enrichedTweetEntity,
                intent: params.intent,
                footer: params.footer,
                outputLanguage: params.outputLanguage,
                sourceTweetAuthorName: params.enrichedTweetEntity.author_name,
                sourceTweetText: params.enrichedTweetEntity.text,
                billingContext: params.billingContext,
            })
        )
            .map((reply) => reply.trim())
            .filter((reply) => reply.length > 0)

        if (!sourceReplies.length) {
            continue
        }

        if (!firstReplyText) {
            firstReplyText = sourceReplies[0]
        }

        const sourceReplyTweetIds = await createReplyThread({
            deps: params.deps,
            mentionTweetId: params.mentionTweetId,
            replies: sourceReplies,
        })
        replyTweetIds.push(...sourceReplyTweetIds)
    }

    const ensuredFirstReplyText = firstReplyText
    if (replyTweetIds.length === 0 || !ensuredFirstReplyText) {
        throw new Error(
            'No source replies were generated from transcript bundles',
        )
    }

    return {
        replyTweetIds,
        firstReplyText: ensuredFirstReplyText,
    }
}

async function createMentionRowFromPayload(
    payload: ProcessTwitterMentionInput,
    deps: MentionDeps,
    tweetId: string,
): Promise<boolean> {
    const mentionText = normalizeString(payload.mentionText)
    const twitterUserId = normalizeString(payload.twitterUserId)
    const twitterHandle = normalizeString(payload.twitterHandle)

    if (!mentionText || !twitterUserId || !twitterHandle) {
        return false
    }

    await createMentionRowIfMissing({
        deps,
        tweetId,
        mentionText,
        inReplyToTweetId: payload.inReplyToTweetId,
        twitterUserId,
        twitterHandle,
        userId: null,
    })

    return true
}

async function resolveFirstMentionRowForFinalization(params: {
    deps: MentionDeps
    tweetId: string
    fallbackMentionRow: TwitterBotMentionRow
    mentionText: string
    inReplyToTweetId: string
    mentionTwitterUserId: string | null
    mentionTwitterHandle: string | null
    updates: Parameters<typeof updateMentionRow>[2]
}): Promise<TwitterBotMentionRow> {
    const currentMentionRow = await loadMentionRow(params.tweetId, params.deps)
    if (currentMentionRow) {
        if (currentMentionRow.id !== params.fallbackMentionRow.id) {
            await updateMentionRow(
                currentMentionRow.id,
                params.deps,
                params.updates,
            )
        }
        return currentMentionRow
    }

    if (!params.mentionTwitterUserId || !params.mentionTwitterHandle) {
        return params.fallbackMentionRow
    }

    // Under heavier integration-test load the mention-row upsert can take
    // longer to become visible than the happy-path request itself.
    const retryUntil = Date.now() + 2_000
    while (Date.now() < retryUntil) {
        await upsertMentionRow({
            deps: params.deps,
            tweetId: params.tweetId,
            mentionText: params.mentionText,
            inReplyToTweetId: params.inReplyToTweetId,
            userId: null,
            twitterUserId: params.mentionTwitterUserId,
            twitterHandle: params.mentionTwitterHandle,
        })

        const recoveredMentionRow = await loadMentionRow(
            params.tweetId,
            params.deps,
        )
        if (recoveredMentionRow) {
            await updateMentionRow(
                recoveredMentionRow.id,
                params.deps,
                params.updates,
            )
            return recoveredMentionRow
        }

        await new Promise((resolve) => setTimeout(resolve, 25))
    }

    return params.fallbackMentionRow
}

async function finalizeFirstMentionReply(params: {
    deps: MentionDeps
    tweetId: string
    mentionId: string
    status: TwitterBotMentionRow['status']
    targetContentEntityId?: string | null
    replyTweetId?: string | null
    replyText?: string | null
    replyPostedAt: number
    userPromise: Promise<
        Awaited<ReturnType<TwitterBotMentionWorkflows['getOrCreateUser']>>
    >
    mentionRecovery?: {
        mentionText: string
        inReplyToTweetId: string
        twitterUserId: string
        twitterHandle: string
        intent?: TwitterBotMentionIntent
        replyThreadTweetIds?: string[]
        failureReason?: string | null
    }
}): Promise<void> {
    let userReadyAt: number | undefined
    let targetLibraryAttachedAt: number | undefined
    let replyLibraryAttachedAt: number | undefined
    let userInitSucceeded = false
    let targetLibraryAttached = false
    let replyLibraryAttached = false
    let mentionId = params.mentionId
    let replyLibraryId: string | null = null

    let mentionRow = await loadMentionRow(params.tweetId, params.deps)
    if (
        !mentionRow &&
        params.mentionRecovery?.mentionText &&
        params.mentionRecovery?.twitterUserId &&
        params.mentionRecovery?.twitterHandle
    ) {
        await upsertMentionRow({
            deps: params.deps,
            tweetId: params.tweetId,
            mentionText: params.mentionRecovery.mentionText,
            inReplyToTweetId: params.mentionRecovery.inReplyToTweetId,
            userId: null,
            twitterUserId: params.mentionRecovery.twitterUserId,
            twitterHandle: params.mentionRecovery.twitterHandle,
        })

        mentionRow = await loadMentionRow(params.tweetId, params.deps)
        if (mentionRow) {
            await updateMentionRow(mentionRow.id, params.deps, {
                intent: params.mentionRecovery.intent,
                status: params.status,
                reply_thread_tweet_ids:
                    params.mentionRecovery.replyThreadTweetIds ?? [],
                failure_reason: params.mentionRecovery.failureReason ?? null,
            })
        }
    }
    if (mentionRow) {
        mentionId = mentionRow.id
    }

    const user = await params.userPromise
    userInitSucceeded = true
    userReadyAt = Date.now()

    await updateMentionRow(mentionId, params.deps, {
        user_id: user.id,
        status: params.status,
    })

    let targetLibraryId: string | null = null
    if (params.targetContentEntityId) {
        const targetAttachResult =
            await attachTargetTweetContentEntityToUserWithRetry({
                deps: params.deps,
                userId: user.id,
                contentEntityId: params.targetContentEntityId,
            })
        targetLibraryId = targetAttachResult.libraryId
        targetLibraryAttached = true
        targetLibraryAttachedAt = Date.now()

        await updateMentionRow(mentionId, params.deps, {
            user_id: user.id,
            status: params.status,
            target_user_library_id: targetLibraryId,
        })
    }

    if (params.replyTweetId && params.replyText) {
        const replySaveResult = await saveReplyContentEntity({
            deps: params.deps,
            tweetId: params.replyTweetId,
            text: params.replyText,
            userId: user.id,
        })
        if (replySaveResult) {
            replyLibraryAttached = true
            replyLibraryAttachedAt = Date.now()
            replyLibraryId = replySaveResult.libraryId

            if (targetLibraryId) {
                await params.deps.storage.pageInteractions.saveUserLibraryReference(
                    {
                        userId: user.id,
                        sourceLibraryId: replySaveResult.libraryId,
                        targetLibraryId,
                    },
                )
            }

            await updateMentionRow(mentionId, params.deps, {
                user_id: user.id,
                status: params.status,
                target_user_library_id: targetLibraryId,
                reply_user_library_id: replySaveResult.libraryId,
            })
        } else if (!canSaveReplyContentEntity(params.replyTweetId)) {
            replyLibraryAttached = true
        }
    } else {
        replyLibraryAttached = true
    }

    if (params.mentionRecovery) {
        const recoveredMentionRow = await upsertRecoveredMentionRow({
            deps: params.deps,
            tweetId: params.tweetId,
            mentionText: params.mentionRecovery.mentionText,
            inReplyToTweetId: params.mentionRecovery.inReplyToTweetId,
            userId: user.id,
            twitterUserId: params.mentionRecovery.twitterUserId,
            twitterHandle: params.mentionRecovery.twitterHandle,
            intent: params.mentionRecovery.intent,
            status: params.status,
            replyThreadTweetIds: params.mentionRecovery.replyThreadTweetIds,
            failureReason: params.mentionRecovery.failureReason,
            targetUserLibraryId: targetLibraryId,
            replyUserLibraryId: replyLibraryId,
        })

        if (recoveredMentionRow) {
            mentionId = recoveredMentionRow.id
        }
    }
}

async function processTwitterMention(
    payload: ProcessTwitterMentionInput,
    deps: MentionDeps,
): Promise<ProcessTwitterMentionResult> {
    const tweetId = normalizeString(payload.tweetId)
    if (!tweetId) {
        throw new Error('tweetId is required')
    }
    const timing = createMentionReplyTiming(payload.webhookStartedAt)
    const instrumentedDeps = deps

    let mentionRow: TwitterBotMentionRow | null = null
    let mentionText: string | null = null
    let mentionTwitterUserId: string | null = null
    let mentionTwitterHandle: string | null = null
    let mentionTwitterName: string | null = null
    let parentTweetId: string | null = null
    let targetTweetId = tweetId
    let claimMentionPromise: Promise<TwitterBotMentionRow | null> | null = null

    try {
        mentionRow = await loadMentionRow(tweetId, instrumentedDeps)
        if (
            mentionRow &&
            isStaleProcessingMention(
                mentionRow,
                deps.mentionConfig.staleProcessingMentionThresholdMs,
            )
        ) {
            mentionRow =
                (await resetStaleProcessingMention({
                    deps: instrumentedDeps,
                    mentionRow,
                })) ?? mentionRow
        }
        if (mentionRow) {
            const shortCircuitResult = getMentionShortCircuitResult(mentionRow)
            if (shortCircuitResult) {
                return shortCircuitResult
            }
        }

        mentionText =
            mentionRow?.mention_text ?? normalizeString(payload.mentionText)
        if (!mentionText) {
            throw new Error('mentionText is required')
        }
        mentionTwitterUserId =
            mentionRow?.twitter_user_id ??
            normalizeString(payload.twitterUserId)
        mentionTwitterHandle =
            mentionRow?.twitter_handle ?? normalizeString(payload.twitterHandle)
        mentionTwitterName = normalizeString(payload.twitterName)
        parentTweetId =
            mentionRow?.in_reply_to_tweet_id ??
            normalizeString(payload.inReplyToTweetId)
        targetTweetId = parentTweetId ?? tweetId
        claimMentionPromise =
            (async (): Promise<TwitterBotMentionRow | null> => {
                if (!mentionRow) {
                    const createdMentionRow = await createMentionRowFromPayload(
                        payload,
                        instrumentedDeps,
                        tweetId,
                    )
                    if (!createdMentionRow) {
                        return null
                    }
                }

                return tryClaimMentionForProcessing(tweetId, instrumentedDeps)
            })()
    } catch (error) {
        instrumentedDeps.services.backendSentry.captureException(error, {
            context: 'twitter-bot:process-mention-pre-claim',
            extras: {
                tweetId,
                mentionId: mentionRow?.id,
                userId: mentionRow?.user_id,
            },
        })
        if (
            mentionRow &&
            (mentionRow.status === 'received' ||
                mentionRow.status === 'processing')
        ) {
            await updateMentionRow(mentionRow.id, instrumentedDeps, {
                status: 'failed',
                failure_reason: normalizeErrorMessage(error),
            })
        }
        deps.services.logger.error('Twitter bot mention processing failed', {
            tweetId,
            error,
        })
        return {
            processed: true,
            status: 'failed',
        }
    }

    try {
        const claimedMentionRow = await claimMentionPromise
        mentionRow =
            claimedMentionRow ??
            (await loadMentionRow(tweetId, instrumentedDeps))
        if (!claimedMentionRow || !mentionRow) {
            const shortCircuitResult = mentionRow
                ? getMentionShortCircuitResult(mentionRow)
                : null
            return (
                shortCircuitResult ?? {
                    processed: false,
                    status: mentionRow?.status ?? 'missing',
                }
            )
        }

        if (
            !claimedMentionRow.user_id &&
            mentionTwitterUserId &&
            mentionTwitterHandle
        ) {
            const existingMentionUser =
                await deps.mentionWorkflows.resolveExistingUser({
                    twitterUserId: mentionTwitterUserId,
                    twitterHandle: mentionTwitterHandle,
                })
            if (existingMentionUser) {
                await updateMentionRow(mentionRow.id, instrumentedDeps, {
                    user_id: existingMentionUser.id,
                })
                mentionRow = { ...mentionRow, user_id: existingMentionUser.id }
            }
        }
        const initialMentionUserId = mentionRow.user_id

        let intent: TwitterBotMentionIntent = isBareAnnotateMention(
            mentionText,
            deps.mentionConfig.botHandle,
        )
            ? 'annotate'
            : detectMentionIntent(mentionText)
        const billingContext: OpenRouterBillingContext = {
            billingScope: 'content_entity_processing',
            processingJobId: tweetId,
        }
        const commandPromise =
            intent === 'annotate'
                ? Promise.resolve({
                      intent: 'annotate' as const,
                      outputLanguage: 'English',
                      billingContext,
                  })
                : deps.mentionWorkflows
                      .detectCommand({
                          text: mentionText,
                          billingContext,
                      })
                      .then((command) => ({
                          ...command,
                          billingContext,
                      }))

        if (intent === 'annotate') {
            if (!mentionTwitterUserId || !mentionTwitterHandle) {
                throw new Error(
                    'Missing twitter user identity for annotate mention',
                )
            }

            const userIdPromise = initialMentionUserId
                ? Promise.resolve(initialMentionUserId)
                : deps.mentionWorkflows
                      .getOrCreateUser({
                          twitterUserId: mentionTwitterUserId,
                          twitterHandle: mentionTwitterHandle,
                          twitterName: mentionTwitterName,
                      })
                      .then((user) => user.id)

            if (!parentTweetId) {
                const userId = await userIdPromise
                const replyText = getStandaloneAnnotateGuidanceReply(
                    deps.mentionConfig.botHandle,
                )
                const reply =
                    await instrumentedDeps.services.twitterBot.createPost({
                        text: replyText,
                        inReplyToTweetId: mentionRow.tweet_id,
                    })
                const replyTweetIds = [reply.id]

                await updateMentionRow(mentionRow.id, instrumentedDeps, {
                    intent,
                    status: 'replied',
                    user_id: userId,
                    target_user_library_id: null,
                    reply_thread_tweet_ids: replyTweetIds,
                    failure_reason: null,
                })
                schedulePostReplyFinalization(
                    finalizeAnnotateMentionReply({
                        deps: instrumentedDeps,
                        mentionId: mentionRow.id,
                        replyTweetId: reply.id,
                        replyText,
                        userId,
                    }),
                    {
                        tweetId,
                        mentionId: mentionRow.id,
                        backendSentry: instrumentedDeps.services.backendSentry,
                        backgroundTask: deps.backgroundTask,
                    },
                )

                return {
                    processed: true,
                    status: 'replied',
                    replyTweetIds,
                }
            }

            timing.targetTweetSaveStartedAt = Date.now()
            const targetTweetPromise: Promise<{
                contentEntityId: string
                libraryId?: string
            }> = initialMentionUserId
                ? ensureMentionTweetEntity({
                      deps: instrumentedDeps,
                      tweetId: parentTweetId,
                      userId: initialMentionUserId,
                  })
                : startFirstMentionTargetTweetFastPath({
                      deps: instrumentedDeps,
                      tweetId: parentTweetId,
                  })
            const [userId, savedTargetTweet] = await Promise.all([
                userIdPromise,
                targetTweetPromise,
            ])

            const targetLibraryId = await ensureValidUserLibraryId({
                deps: instrumentedDeps,
                userId,
                contentEntityId: savedTargetTweet.contentEntityId,
                preferredLibraryId: savedTargetTweet.libraryId,
            })
            if (!targetLibraryId) {
                throw new Error(
                    'Failed to attach annotatable tweet to the mention user',
                )
            }

            await updateMentionRow(mentionRow.id, instrumentedDeps, {
                intent,
                user_id: userId,
                target_user_library_id: targetLibraryId,
            })
            const shareUrl = await ensureContributableTweetShareUrl({
                deps: instrumentedDeps,
                userId,
                contentEntityId: savedTargetTweet.contentEntityId,
            })
            const replyText = `Annotate this post with Memex: ${shareUrl}`
            const reply = await instrumentedDeps.services.twitterBot.createPost(
                {
                    text: replyText,
                    inReplyToTweetId: mentionRow.tweet_id,
                },
            )
            const replyTweetIds = [reply.id]

            await updateMentionRow(mentionRow.id, instrumentedDeps, {
                intent,
                status: 'replied',
                user_id: userId,
                target_user_library_id: targetLibraryId,
                reply_thread_tweet_ids: replyTweetIds,
                failure_reason: null,
            })
            schedulePostReplyFinalization(
                finalizeAnnotateMentionReply({
                    deps: instrumentedDeps,
                    mentionId: mentionRow.id,
                    replyTweetId: reply.id,
                    replyText,
                    userId,
                    targetLibraryId,
                }),
                {
                    tweetId,
                    mentionId: mentionRow.id,
                    backendSentry: instrumentedDeps.services.backendSentry,
                    backgroundTask: deps.backgroundTask,
                },
            )

            return {
                processed: true,
                status: 'replied',
                replyTweetIds,
            }
        }

        if (intent === 'ignored') {
            const parsedCommand = await commandPromise

            if (parsedCommand.intent !== 'ignored') {
                intent = parsedCommand.intent
            } else {
                const shouldReplyWithUsageGuidance = !initialMentionUserId
                let ignoredReplyTweetIds: string[] = []
                let ignoredMentionUserId = initialMentionUserId

                if (
                    !mentionRow.user_id &&
                    shouldReplyWithUsageGuidance &&
                    mentionTwitterUserId &&
                    mentionTwitterHandle &&
                    typeof timing.replyPostedAt === 'number'
                ) {
                    const mentionUser =
                        await deps.mentionWorkflows.getOrCreateUser({
                            twitterUserId: mentionTwitterUserId,
                            twitterHandle: mentionTwitterHandle,
                            twitterName: mentionTwitterName,
                        })
                    ignoredMentionUserId = mentionUser.id
                    const usageReplyText = getIgnoredIntentUsageReply(
                        deps.mentionConfig.botHandle,
                    )
                    const usageReply =
                        await instrumentedDeps.services.twitterBot.createPost({
                            text: usageReplyText,
                            inReplyToTweetId: mentionRow.tweet_id,
                        })
                    ignoredReplyTweetIds = [usageReply.id]
                    schedulePostReplyFinalization(
                        finalizeFirstMentionReply({
                            deps: instrumentedDeps,
                            tweetId,
                            mentionId: mentionRow.id,
                            status: 'ignored',
                            replyTweetId: ignoredReplyTweetIds[0] ?? null,
                            replyText: usageReplyText,
                            replyPostedAt: timing.replyPostedAt,
                            userPromise: Promise.resolve(mentionUser),
                            mentionRecovery: {
                                mentionText,
                                inReplyToTweetId: targetTweetId,
                                twitterUserId: mentionTwitterUserId,
                                twitterHandle: mentionTwitterHandle,
                                intent,
                                replyThreadTweetIds: ignoredReplyTweetIds,
                                failureReason: null,
                            },
                        }),
                        {
                            tweetId,
                            mentionId: mentionRow.id,
                            backendSentry:
                                instrumentedDeps.services.backendSentry,
                            backgroundTask: deps.backgroundTask,
                        },
                    )
                }

                await updateMentionRow(mentionRow.id, instrumentedDeps, {
                    intent,
                    status: 'ignored',
                    user_id: ignoredMentionUserId,
                    reply_user_library_id: null,
                    reply_thread_tweet_ids: ignoredReplyTweetIds,
                    failure_reason: null,
                })

                return {
                    processed: true,
                    status: 'ignored',
                    ...(ignoredReplyTweetIds.length > 0
                        ? {
                              replyTweetIds: ignoredReplyTweetIds,
                          }
                        : {}),
                }
            }
        }

        if (!initialMentionUserId) {
            if (!mentionTwitterUserId || !mentionTwitterHandle) {
                throw new Error(
                    'Missing twitter user identity for first-mention fast path',
                )
            }

            const userPromise = deps.mentionWorkflows.getOrCreateUser({
                twitterUserId: mentionTwitterUserId,
                twitterHandle: mentionTwitterHandle,
                twitterName: mentionTwitterName,
            })
            const replyFooter = buildDashboardFooter(mentionTwitterHandle)
            timing.targetTweetSaveStartedAt = Date.now()
            const targetTweetFastPathPromise =
                startFirstMentionTargetTweetFastPath({
                    deps: instrumentedDeps,
                    tweetId: targetTweetId,
                }).then((targetTweet) => {
                    timing.transcriptAvailableAt = Date.now()
                    return targetTweet
                })
            const [command, fastPathTargetTweet] = await Promise.all([
                commandPromise,
                targetTweetFastPathPromise,
            ])

            let enrichedTargetTweetEntity =
                fastPathTargetTweet.enrichedTweetEntity
            let transcriptGroups = extractTwitterVideoTranscriptGroups(
                enrichedTargetTweetEntity.media,
            )
            let hasReadyYoutubeMedia = hasReadyYoutubeMediaReference(
                enrichedTargetTweetEntity.media,
            )

            if (!transcriptGroups.length && !hasReadyYoutubeMedia) {
                await updateMentionRow(mentionRow.id, instrumentedDeps, {
                    intent,
                    status: 'failed',
                    reply_thread_tweet_ids: [],
                    failure_reason: getMissingTranscriptFailureReason(
                        enrichedTargetTweetEntity.media,
                    ),
                })
                return {
                    processed: true,
                    status: 'failed',
                }
            }

            const { replyTweetIds, firstReplyText } =
                await buildAndPostTranscriptSourceThreads({
                    deps: instrumentedDeps,
                    mentionTweetId: mentionRow.tweet_id,
                    intent,
                    targetContentEntityId: fastPathTargetTweet.contentEntityId,
                    enrichedTweetEntity: enrichedTargetTweetEntity,
                    transcriptGroups,
                    footer: replyFooter,
                    outputLanguage: command.outputLanguage,
                    billingContext: command.billingContext,
                })
            timing.replyGeneratedAt = Date.now()
            timing.replyPostedAt = Date.now()
            const replyText = firstReplyText

            await updateMentionRow(mentionRow.id, instrumentedDeps, {
                intent,
                status: 'replied',
                reply_thread_tweet_ids: replyTweetIds,
                failure_reason: null,
            })
            const mentionRowForFinalization =
                await resolveFirstMentionRowForFinalization({
                    deps: instrumentedDeps,
                    tweetId,
                    fallbackMentionRow: mentionRow,
                    mentionText,
                    inReplyToTweetId: targetTweetId,
                    mentionTwitterUserId,
                    mentionTwitterHandle,
                    updates: {
                        intent,
                        status: 'replied',
                        reply_thread_tweet_ids: replyTweetIds,
                        failure_reason: null,
                    },
                })
            if (typeof timing.replyPostedAt === 'number') {
                schedulePostReplyFinalization(
                    finalizeFirstMentionReply({
                        deps: instrumentedDeps,
                        tweetId,
                        mentionId: mentionRowForFinalization.id,
                        status: 'replied',
                        targetContentEntityId:
                            fastPathTargetTweet.contentEntityId,
                        replyTweetId: replyTweetIds[0] ?? null,
                        replyText,
                        replyPostedAt: timing.replyPostedAt,
                        userPromise,
                        mentionRecovery: {
                            mentionText,
                            inReplyToTweetId: targetTweetId,
                            twitterUserId: mentionTwitterUserId ?? '',
                            twitterHandle: mentionTwitterHandle ?? '',
                            intent,
                            replyThreadTweetIds: replyTweetIds,
                            failureReason: null,
                        },
                    }),
                    {
                        tweetId,
                        mentionId: mentionRowForFinalization.id,
                        backendSentry: instrumentedDeps.services.backendSentry,
                        backgroundTask: deps.backgroundTask,
                    },
                )
            }
            return {
                processed: true,
                status: 'replied',
                replyTweetIds,
            }
        }

        timing.targetTweetSaveStartedAt = Date.now()
        const savedTargetTweetPromise = ensureMentionTweetEntity({
            deps: instrumentedDeps,
            tweetId: targetTweetId,
            userId: initialMentionUserId,
        }).then((savedTargetTweet) => {
            timing.transcriptAvailableAt = Date.now()
            return savedTargetTweet
        })
        const [command, savedTargetTweet] = await Promise.all([
            commandPromise,
            savedTargetTweetPromise,
        ])

        const replyFooter = buildDashboardFooter(mentionTwitterHandle)
        const targetLibraryId = await ensureValidUserLibraryId({
            deps: instrumentedDeps,
            userId: initialMentionUserId,
            contentEntityId: savedTargetTweet.contentEntityId,
            preferredLibraryId: savedTargetTweet.libraryId,
        })

        await updateMentionRow(mentionRow.id, instrumentedDeps, {
            target_user_library_id: targetLibraryId,
        })

        let enrichedTweetEntity =
            savedTargetTweet.enrichedTweetEntity ??
            (await loadMentionTweetEntity(
                savedTargetTweet.contentEntityId,
                instrumentedDeps,
            )) ??
            (await loadMentionTweetEntityByExternalId(
                targetTweetId,
                initialMentionUserId,
                instrumentedDeps,
            ))
        if (!enrichedTweetEntity) {
            throw new Error('Target tweet content entity disappeared')
        }

        let transcriptGroups = extractTwitterVideoTranscriptGroups(
            enrichedTweetEntity.media,
        )
        let hasReadyYoutubeMedia = hasReadyYoutubeMediaReference(
            enrichedTweetEntity.media,
        )

        if (!transcriptGroups.length && !hasReadyYoutubeMedia) {
            await updateMentionRow(mentionRow.id, instrumentedDeps, {
                intent,
                status: 'failed',
                target_user_library_id: targetLibraryId,
                reply_user_library_id: null,
                reply_thread_tweet_ids: [],
                failure_reason: getMissingTranscriptFailureReason(
                    enrichedTweetEntity.media,
                ),
            })

            return {
                processed: true,
                status: 'failed',
            }
        }

        const { replyTweetIds, firstReplyText } =
            await buildAndPostTranscriptSourceThreads({
                deps: instrumentedDeps,
                mentionTweetId: mentionRow.tweet_id,
                intent,
                targetContentEntityId: savedTargetTweet.contentEntityId,
                enrichedTweetEntity,
                transcriptGroups,
                footer: replyFooter,
                outputLanguage: command.outputLanguage,
                billingContext: command.billingContext,
            })
        timing.replyGeneratedAt = Date.now()
        timing.replyPostedAt = Date.now()
        const replySaveResult = await saveReplyContentEntity({
            deps: instrumentedDeps,
            tweetId: replyTweetIds[0],
            text: firstReplyText,
            userId: initialMentionUserId,
        })
        if (replySaveResult && targetLibraryId) {
            await instrumentedDeps.storage.pageInteractions.saveUserLibraryReference(
                {
                    userId: initialMentionUserId,
                    sourceLibraryId: replySaveResult.libraryId,
                    targetLibraryId,
                },
            )
        }

        await updateMentionRow(mentionRow.id, instrumentedDeps, {
            intent,
            status: 'replied',
            target_user_library_id: targetLibraryId,
            reply_user_library_id: replySaveResult?.libraryId ?? null,
            reply_thread_tweet_ids: replyTweetIds,
            failure_reason: null,
        })

        if (mentionTwitterHandle) {
            schedulePostReplyFinalization(
                instrumentedDeps.storage.user
                    .getUser(initialMentionUserId)
                    .then((mentionUser) =>
                        ensureMentionAuthorTwitterProfileEntity({
                            deps: instrumentedDeps,
                            userId: initialMentionUserId,
                            twitterHandle:
                                mentionUser?.twitterHandle ??
                                mentionTwitterHandle,
                        }),
                    )
                    .catch((error) => {
                        deps.services.logger.warn(
                            'Failed to save twitter profile content entity for mention author',
                            {
                                tweetId,
                                twitterHandle: mentionTwitterHandle,
                                error,
                            },
                        )
                    }),
                {
                    tweetId,
                    mentionId: mentionRow.id,
                    backendSentry: instrumentedDeps.services.backendSentry,
                    backgroundTask: deps.backgroundTask,
                },
            )
        }

        return {
            processed: true,
            status: 'replied',
            replyTweetIds,
        }
    } catch (error) {
        if (!mentionRow) {
            mentionRow =
                (claimMentionPromise
                    ? await claimMentionPromise.catch(() => null)
                    : null) ?? (await loadMentionRow(tweetId, instrumentedDeps))
        }
        instrumentedDeps.services.backendSentry.captureException(error, {
            context: 'twitter-bot:process-mention',
            extras: {
                tweetId,
                mentionId: mentionRow?.id,
                userId: mentionRow?.user_id,
            },
        })
        if (
            mentionRow &&
            (mentionRow.status === 'received' ||
                mentionRow.status === 'processing')
        ) {
            await updateMentionRow(mentionRow.id, instrumentedDeps, {
                status: 'failed',
                failure_reason: normalizeErrorMessage(error),
            })
        }
        deps.services.logger.error('Twitter bot mention processing failed', {
            tweetId,
            error,
        })
        return {
            processed: true,
            status: 'failed',
        }
    }
}

export class ProcessTwitterMentionLogic {
    constructor(private readonly deps: TwitterBotMentionLogicDeps) {}

    async execute(params: {
        payload: ProcessTwitterMentionInput
        context: TwitterBotMentionRequestContext
    }): Promise<ProcessTwitterMentionResult> {
        // Require a stored mention. Processing reads its content and author from
        // the row and claims it by status. A stale claim can be reset.
        const tweetId = normalizeString(params.payload.tweetId)
        if (
            !tweetId ||
            !(await this.deps.storage.twitterBot.loadMention(tweetId))
        ) {
            return { processed: false, status: 'missing' }
        }

        return processTwitterMention(
            {
                tweetId,
                twitterName: params.payload.twitterName,
                webhookStartedAt: params.payload.webhookStartedAt,
            },
            {
                ...this.deps,
                contentWorkflows: this.deps.bindContentWorkflows(
                    params.context,
                ),
            },
        )
    }
}
