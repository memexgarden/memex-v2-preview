import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import { preserveLatestVideoEnrichment } from '../../../utils/preserve-latest-video-enrichment'
import type {
    AvatarMediaEntry,
    ImageMediaEntry,
    TweetYoutubeMediaEntry,
    TweetContentEntity,
    TwitterProfileContentEntity,
    VideoMediaEntry,
} from '@app/common/features/page-interactions/types'
import { normalizeTwitterMediaEntries } from '@app/common/features/twitter/utils/media'
import { normalizeTwitterHandle } from '@app/common/utils/twitter/normalize-twitter-handle'
import { extractMentionedTwitterHandles } from '../utils/extract-mentioned-twitter-handles'
import { saveLinkedTweetArticles } from '../logic/save-linked-tweet-articles'
import {
    hasMissingTwitterVideoTranscripts,
    type TwitterSpeakerContext,
} from '../utils/enrich-tweet-videos-with-transcripts'
import { extractTweetVideoTranscriptSourceMap } from '../utils/parse-tweet-payload'
import { isTwitterDirectVideoHlsPlaylistUrl } from '../utils/transcript-source-urls'
import { getTwitterAvatarAssetPath } from '../utils/image-assets'
import { CLIENT_ACTION_MIN_START_USAGE_MICROS } from '@app/common/features/entitlements/constants'
import { resolveUserXApiAccess } from '../utils/user-x-api-access'
import type {
    EnrichContentResult,
    RecoverableEnrichContentOutput,
} from '../../../functions/utils/deferred-enrichment'
import type { TwitterContentEnrichmentCollaborators } from '../content-enrichment'
import type { SaveContentProvider } from '@app/common/features/page-interactions/cloud-functions/types'

type EnrichTweetInput = {
    entity_id?: string
    waitForEnrichment?: boolean
    skipMediaTranscription?: boolean
    skipBilling?: boolean
    provider?: SaveContentProvider
    processingRequestId?: string
}

type TranscriptEligibleTwitterMediaEntry =
    | VideoMediaEntry
    | TweetYoutubeMediaEntry

type TranscriptEnrichmentResult = {
    videos: TranscriptEligibleTwitterMediaEntry[]
    updated: boolean
}

type MentionedTwitterProfilesResult = {
    profiles: NonNullable<TwitterSpeakerContext['mentionedProfiles']>
    updated: boolean
}

function toTwitterMetadata(metadata: unknown): Partial<TweetContentEntity> {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return {}
    }

    return metadata as Partial<TweetContentEntity>
}

function mapTwitterProfileSpeakerCandidate(params: {
    handle: string
    profile?: Partial<TwitterProfileContentEntity> | null
}): NonNullable<TwitterSpeakerContext['mentionedProfiles']>[number] {
    const handle = normalizeTwitterHandle(
        params.profile?.author_handle ?? params.handle,
    )
    return {
        ...(params.profile?.author_name?.trim()
            ? { name: params.profile.author_name.trim() }
            : {}),
        handle: handle ? `@${handle}` : `@${params.handle}`,
    }
}

async function resolveTwitterAvatarFallbackSourceUrl(params: {
    deps: FunctionHandlerDeps
    authorHandle: string
    provider?: SaveContentProvider
}): Promise<string | undefined> {
    try {
        const profile = await params.deps.twitterWorkflow.getTwitterProfileData(
            {
                username: params.authorHandle,
                userId: params.deps.userId,
                provider: params.provider,
            },
        )
        const avatar = profile.media.find(
            (entry): entry is AvatarMediaEntry => entry.type === 'avatar',
        )
        if (avatar?.original_url?.trim()) {
            return avatar.original_url
        }
    } catch (error) {
        params.deps.services.logger.error(
            'Failed to fetch Twitter profile avatar',
            { authorHandle: params.authorHandle, error },
        )
    }
    return undefined
}

async function enrichTweetAuthorAvatar(params: {
    deps: FunctionHandlerDeps
    authorHandle: string | undefined
    provider?: SaveContentProvider
}): Promise<boolean> {
    const authorHandle = params.authorHandle?.trim()
    if (!authorHandle) {
        return false
    }

    const assetPath = getTwitterAvatarAssetPath(authorHandle)
    if (
        await params.deps.socialProfileAssetsWorkflow.hasStoredImageAssetPath({
            deps: params.deps,
            assetPath,
        })
    ) {
        return false
    }

    const fallbackSourceUrl = await resolveTwitterAvatarFallbackSourceUrl({
        deps: params.deps,
        authorHandle,
        provider: params.provider,
    })

    try {
        await params.deps.socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources(
            {
                deps: params.deps,
                sourceUrls: [
                    fallbackSourceUrl,
                    params.deps.socialProfileAssetsWorkflow.buildUnavatarUrl({
                        network: 'twitter',
                        handle: authorHandle,
                    }),
                ],
                assetPath,
            },
        )
        return true
    } catch (error) {
        params.deps.services.logger.error(
            'Failed to upload Twitter author avatar',
            { authorHandle, error },
        )
        return false
    }
}

async function ensureTwitterProfileSaved(params: {
    deps: FunctionHandlerDeps
    metadata: Partial<TweetContentEntity>
    provider?: SaveContentProvider
}): Promise<boolean> {
    const authorHandle = normalizeTwitterHandle(params.metadata.author_handle)
    if (!authorHandle) {
        return false
    }

    const saveResult =
        await params.deps.pageInteractionsRuntimeWorkflow.saveContentEntity(
            {
                data: {
                    type: 'twitterProfile',
                    external_id: authorHandle,
                },
                skipUserLibrary: true,
                skipBilling: true,
                provider: params.provider,
            },
            params.deps,
        )

    return saveResult.isNew
}

async function ensureMentionedTwitterProfilesSaved(params: {
    deps: FunctionHandlerDeps
    contentEnrichment: TwitterContentEnrichmentCollaborators
    metadata: Partial<TweetContentEntity>
    entityId: string
    userId?: string | null
    provider?: SaveContentProvider
}): Promise<MentionedTwitterProfilesResult> {
    const handles = [
        ...new Set([
            normalizeTwitterHandle(params.metadata.author_handle),
            ...extractMentionedTwitterHandles(params.metadata),
        ]),
    ].filter((handle): handle is string => Boolean(handle))
    if (!handles.length) {
        return { profiles: [], updated: false }
    }

    const results = await Promise.all(
        handles.map(async (handle) => {
            try {
                const saveResult =
                    await params.deps.pageInteractionsRuntimeWorkflow.saveContentEntity(
                        {
                            data: {
                                type: 'twitterProfile',
                                external_id: handle,
                            },
                            skipUserLibrary: true,
                            skipBilling: true,
                            waitForFetch: true,
                            provider: params.provider,
                        },
                        params.deps,
                    )
                const entity =
                    saveResult.entity?.type === 'twitterProfile'
                        ? (saveResult.entity as Partial<TwitterProfileContentEntity>)
                        : null

                return {
                    profile: mapTwitterProfileSpeakerCandidate({
                        handle,
                        profile: entity,
                    }),
                    updated: saveResult.isNew,
                }
            } catch (error) {
                params.deps.services.logger.error(
                    'Failed to save mentioned Twitter profile',
                    { handle, error },
                )
                params.contentEnrichment.reportAsyncEnrichmentIssue({
                    backendSentry: params.deps.services.backendSentry,
                    error,
                    contentType: 'twitter',
                    stage: 'save-mentioned-twitter-profile',
                    userId: params.userId ?? params.deps.userId,
                    entityId: params.entityId,
                    extras: {
                        handle,
                    },
                })

                return {
                    profile: mapTwitterProfileSpeakerCandidate({ handle }),
                    updated: false,
                }
            }
        }),
    )

    return {
        profiles: results.map((result) => result.profile),
        updated: results.some((result) => result.updated),
    }
}

function hasPendingTwitterImageDescriptions(
    media: TweetContentEntity['media'],
    options?: { includeVideoThumbnails?: boolean },
): boolean {
    return media.some((entry) => {
        if (entry.type === 'image') {
            return (
                !!entry.asset_id?.trim() &&
                !!entry.original_url?.trim() &&
                !(entry.description?.trim().length ?? 0)
            )
        }

        if (
            entry.type !== 'video' ||
            options?.includeVideoThumbnails === false
        ) {
            return false
        }

        return (
            !!entry.thumbnail?.asset_id?.trim() &&
            !!entry.thumbnail.original_url?.trim() &&
            !(entry.thumbnail.description?.trim().length ?? 0)
        )
    })
}

function getStoredTwitterTranscriptSourceMap(
    videos: TranscriptEligibleTwitterMediaEntry[],
): Record<string, string> | undefined {
    const transcriptSourceMap: Record<string, string> = {}

    for (const video of videos) {
        if (video.type !== 'video') {
            continue
        }

        const key =
            video.thumbnail?.original_url?.trim() ?? video.original_url?.trim()
        const transcriptSourceUrl = video.audio_url?.trim()

        if (
            !key ||
            !transcriptSourceUrl ||
            isTwitterDirectVideoHlsPlaylistUrl(transcriptSourceUrl)
        ) {
            continue
        }

        transcriptSourceMap[key] = transcriptSourceUrl
    }

    return Object.keys(transcriptSourceMap).length
        ? transcriptSourceMap
        : undefined
}

function hasMissingStoredTwitterTranscriptSource(
    videos: TranscriptEligibleTwitterMediaEntry[],
): boolean {
    return videos.some(
        (video) =>
            video.type === 'video' &&
            (!video.audio_url?.trim().length ||
                isTwitterDirectVideoHlsPlaylistUrl(video.audio_url)),
    )
}

async function analyzeTweetImageDescriptions(params: {
    deps: FunctionHandlerDeps
    contentEnrichment: TwitterContentEnrichmentCollaborators
    media: TweetContentEntity['media']
}): Promise<{
    media: TweetContentEntity['media']
    updated: boolean
}> {
    if (!params.deps.services.openRouter) {
        return {
            media: params.media,
            updated: false,
        }
    }

    let updated = false

    const enrichImageEntry = async (entry: ImageMediaEntry) => {
        if (entry.description?.trim().length || !entry.original_url?.trim()) {
            return entry
        }

        try {
            const description =
                await params.contentEnrichment.analyzeRemoteImageForIndexing({
                    sourceUrl: entry.original_url,
                })

            if (!description) {
                return entry
            }

            updated = true
            return {
                ...entry,
                description,
            }
        } catch (error) {
            params.deps.services.logger.error(
                'Failed to enrich Twitter image asset',
                { assetId: entry.asset_id, error },
            )
            params.contentEnrichment.reportAsyncEnrichmentIssue({
                backendSentry: params.deps.services.backendSentry,
                error,
                contentType: 'twitter',
                stage: 'analyze-image',
                userId: params.deps.userId,
                extras: {
                    assetId: entry.asset_id,
                },
            })
            return entry
        }
    }

    const media = await Promise.all(
        params.media.map(async (entry) => {
            if (entry.type === 'image') {
                return enrichImageEntry(entry)
            }

            if (entry.type !== 'video' || !entry.thumbnail) {
                return entry
            }

            return {
                ...entry,
                thumbnail: await enrichImageEntry(entry.thumbnail),
            }
        }),
    )

    return { media, updated }
}

async function resolveTweetFetchOptions(params: {
    deps: FunctionHandlerDeps
    billingUserId?: string | null
    provider?: SaveContentProvider
}): Promise<{ bearerToken?: string; provider?: SaveContentProvider }> {
    const access = await resolveUserXApiAccess({
        twitterCredentials: params.deps.storage.twitterCredentials,
        xOwnKeys: params.deps.services.xOwnKeys,
        userId: params.billingUserId ?? params.deps.userId,
    })
    return access.source === 'own_keys'
        ? { bearerToken: access.keys.bearerToken }
        : { provider: params.provider }
}

async function enrichTweetTranscripts(params: {
    deps: FunctionHandlerDeps
    contentEnrichment: TwitterContentEnrichmentCollaborators
    entityId: string
    externalId: string | null
    failOnVideoTranscriptError?: boolean
    media: TweetContentEntity['media']
    metadata: Partial<TweetContentEntity>
    mentionedProfiles: Promise<MentionedTwitterProfilesResult>
    billingUserId?: string | null
    provider?: SaveContentProvider
    processingRequestId?: string
}): Promise<TranscriptEnrichmentResult> {
    const currentVideos = params.media.filter(
        (entry): entry is TranscriptEligibleTwitterMediaEntry =>
            entry.type === 'video' || entry.type === 'youtube',
    )
    const resolvedVideos = await Promise.all(
        currentVideos.map(async (video) => {
            if (video.type !== 'video') {
                return video
            }
            try {
                return await params.deps.twitterWorkflow.resolveBroadcastReplay(
                    video,
                )
            } catch (error) {
                params.contentEnrichment.reportAsyncEnrichmentIssue({
                    backendSentry: params.deps.services.backendSentry,
                    error,
                    contentType: 'twitter',
                    stage: 'resolve-broadcast-replay',
                    userId: params.billingUserId ?? params.deps.userId,
                    entityId: params.entityId,
                    extras: {
                        externalId: params.externalId,
                        videoUrl: video.original_url,
                    },
                })
                throw error
            }
        }),
    )

    let transcriptSourceUrlsByVideoKey =
        getStoredTwitterTranscriptSourceMap(resolvedVideos)

    if (
        hasMissingStoredTwitterTranscriptSource(resolvedVideos) &&
        params.externalId?.trim().length
    ) {
        try {
            transcriptSourceUrlsByVideoKey =
                extractTweetVideoTranscriptSourceMap(
                    await params.deps.services.twitter.fetchTweet(
                        params.externalId,
                        await resolveTweetFetchOptions(params),
                    ),
                )
        } catch (error) {
            params.deps.services.logger.error(
                '[enrich-content:twitter] Failed to refresh transient Twitter transcript sources',
                {
                    entityId: params.entityId,
                    externalId: params.externalId,
                    error,
                },
            )
            params.contentEnrichment.reportAsyncEnrichmentIssue({
                backendSentry: params.deps.services.backendSentry,
                error,
                contentType: 'twitter',
                stage: 'refresh-transcript-sources',
                userId: params.billingUserId ?? params.deps.userId,
                entityId: params.entityId,
                extras: {
                    externalId: params.externalId,
                },
            })
            transcriptSourceUrlsByVideoKey = undefined
        }
    }

    return params.deps.twitterWorkflow.enrichTweetVideosWithTranscripts({
        deps: params.deps,
        contentEnrichment: params.contentEnrichment,
        tweetId: params.externalId,
        videos: resolvedVideos,
        transcriptSourceUrlsByVideoKey,
        failOnVideoTranscriptError: params.failOnVideoTranscriptError,
        speakerContext: params.mentionedProfiles.then((mentionedProfiles) => ({
            title: params.metadata.title,
            text: params.metadata.text,
            authorName: params.metadata.author_name,
            authorHandle: params.metadata.author_handle,
            mentionedProfiles: mentionedProfiles.profiles,
        })),
        billing: params.billingUserId
            ? {
                  userId: params.billingUserId,
                  action: 'twitter_initial_transcription',
                  details: {
                      contentEntityId: params.entityId,
                      tweetId: params.externalId,
                  },
              }
            : undefined,
        processingRequestId: params.processingRequestId,
    })
}

function mergeTweetMedia(params: {
    baseMedia: TweetContentEntity['media']
    imageMedia: TweetContentEntity['media']
    transcriptVideos: TranscriptEligibleTwitterMediaEntry[]
}): TweetContentEntity['media'] {
    let transcriptVideoIndex = 0

    return params.baseMedia.map((entry, index) => {
        const imageEntry = params.imageMedia[index] ?? entry

        if (entry.type === 'youtube') {
            const transcriptEntry =
                params.transcriptVideos[transcriptVideoIndex] ?? entry
            transcriptVideoIndex += 1

            return {
                type: 'youtube' as const,
                asset_id:
                    transcriptEntry.asset_id ??
                    imageEntry.asset_id ??
                    entry.asset_id,
                original_url:
                    transcriptEntry.original_url ??
                    imageEntry.original_url ??
                    entry.original_url,
            }
        }

        if (entry.type !== 'video') {
            return imageEntry
        }

        const transcriptEntry =
            params.transcriptVideos[transcriptVideoIndex] ?? entry
        transcriptVideoIndex += 1

        if (imageEntry.type !== 'video' || transcriptEntry.type !== 'video') {
            return {
                ...imageEntry,
                ...transcriptEntry,
            }
        }

        return {
            ...imageEntry,
            ...transcriptEntry,
            ...(imageEntry.thumbnail || transcriptEntry.thumbnail
                ? {
                      thumbnail: {
                          type: 'image' as const,
                          ...(transcriptEntry.thumbnail ?? {}),
                          ...(imageEntry.thumbnail ?? {}),
                      },
                  }
                : {}),
        }
    })
}

async function loadLatestTweetMedia(params: {
    deps: FunctionHandlerDeps
    entityId: string
}): Promise<TweetContentEntity['media']> {
    const metadata = await params.deps.storage.twitter.getTweetMetadata(
        params.entityId,
    )

    return normalizeTwitterMediaEntries(
        metadata && typeof metadata === 'object' && !Array.isArray(metadata)
            ? metadata
            : {},
    )
}

async function persistTweetMediaAssets(params: {
    deps: FunctionHandlerDeps
    contentEnrichment: TwitterContentEnrichmentCollaborators
    media: TweetContentEntity['media']
    entityId: string
    userId?: string | null
}): Promise<string[]> {
    const errors: string[] = []

    await Promise.all(
        params.media.map(async (entry) => {
            const images: ImageMediaEntry[] =
                entry.type === 'image'
                    ? [entry]
                    : entry.type === 'video' && entry.thumbnail
                      ? [entry.thumbnail]
                      : []

            await Promise.all(
                images.map(async (image) => {
                    if (
                        !image.asset_id?.trim() ||
                        !image.original_url?.trim()
                    ) {
                        return
                    }

                    try {
                        const assetExists =
                            await params.deps.twitterWorkflow.hasTwitterImageAsset(
                                {
                                    assetId: image.asset_id,
                                },
                            )

                        if (!assetExists) {
                            await params.deps.twitterWorkflow.uploadTwitterImageAsset(
                                {
                                    media: image,
                                },
                            )
                        }
                    } catch (error) {
                        errors.push(
                            `Failed to cache Twitter image asset ${image.asset_id}: ${
                                error instanceof Error
                                    ? error.message
                                    : String(error)
                            }`,
                        )
                        params.deps.services.logger.error(
                            'Failed to cache Twitter image asset',
                            { assetId: image.asset_id, error },
                        )
                        params.contentEnrichment.reportAsyncEnrichmentIssue({
                            backendSentry: params.deps.services.backendSentry,
                            error,
                            contentType: 'twitter',
                            stage: 'cache-image',
                            userId: params.userId ?? params.deps.userId,
                            entityId: params.entityId,
                            extras: {
                                assetId: image.asset_id,
                            },
                        })
                    }
                }),
            )
        }),
    )

    return errors
}

function buildTweetOutput(params: {
    rowId: string
    externalId: string | null
    metadata: Partial<TweetContentEntity>
    updated: boolean
    success: boolean
    message?: string
    includeEntity?: boolean
    recoverableError?: RecoverableEnrichContentOutput['recoverableError']
}): RecoverableEnrichContentOutput {
    return {
        success: params.success,
        updated: params.updated,
        message: params.message,
        ...(params.recoverableError
            ? { recoverableError: params.recoverableError }
            : {}),
        ...(params.includeEntity
            ? {
                  entity: {
                      ...params.metadata,
                      ...(params.externalId
                          ? { external_id: params.externalId }
                          : {}),
                      id: params.rowId,
                      type: 'twitter',
                  } as TweetContentEntity,
              }
            : {}),
    }
}

export async function enrichTweet(
    payload: EnrichTweetInput & { waitForEnrichment: true },
    deps: FunctionHandlerDeps,
    contentEnrichment: TwitterContentEnrichmentCollaborators,
): Promise<EnrichContentResult>
export async function enrichTweet(
    payload: EnrichTweetInput,
    deps: FunctionHandlerDeps,
    contentEnrichment: TwitterContentEnrichmentCollaborators,
): Promise<EnrichContentOutput>
export async function enrichTweet(
    payload: EnrichTweetInput,
    deps: FunctionHandlerDeps,
    contentEnrichment: TwitterContentEnrichmentCollaborators,
): Promise<EnrichContentResult> {
    const entityId = payload.entity_id?.trim()
    if (!entityId) {
        return {
            success: true,
            updated: false,
            message: 'No-op: missing entity_id',
        }
    }

    const row = await deps.storage.twitter.getTweetContentEntity(entityId)

    if (!row || row.type !== 'twitter') {
        return {
            success: true,
            updated: false,
            message: 'No-op: Twitter entity not found',
        }
    }

    const metadata = toTwitterMetadata(row.metadata)
    const currentMedia = normalizeTwitterMediaEntries(metadata)
    const needsVideoTranscripts =
        payload.skipMediaTranscription !== true &&
        hasMissingTwitterVideoTranscripts(currentMedia)
    const needsImageDescriptions =
        hasPendingTwitterImageDescriptions(currentMedia)
    const skipBilling = payload.skipBilling === true

    const billingUserId =
        !skipBilling && (needsVideoTranscripts || needsImageDescriptions)
            ? await deps.contentBillingWorkflow.resolveBillingUserIdForEntity({
                  deps,
                  rowUserId: row.user_id,
              })
            : null

    if (
        billingUserId &&
        (needsVideoTranscripts || needsImageDescriptions) &&
        !(await deps.contentBillingWorkflow.hasUsageBalanceToStartStep(
            deps.storage,
            billingUserId,
            CLIENT_ACTION_MIN_START_USAGE_MICROS,
        ))
    ) {
        return {
            success: true,
            updated: false,
            message:
                deps.contentBillingWorkflow
                    .PROCESSING_INSUFFICIENT_CREDITS_MESSAGE,
        }
    }

    const mentionedTwitterProfilesPromise = ensureMentionedTwitterProfilesSaved(
        {
            deps,
            contentEnrichment,
            metadata,
            entityId: row.id,
            userId: billingUserId ?? deps.userId,
            provider: payload.provider,
        },
    )

    const [transcriptEnrichment, imageEnrichment, mentionedTwitterProfiles] =
        await Promise.all([
            needsVideoTranscripts
                ? enrichTweetTranscripts({
                      deps,
                      contentEnrichment,
                      entityId: row.id,
                      externalId: row.external_id,
                      failOnVideoTranscriptError:
                          payload.waitForEnrichment === true,
                      media: currentMedia,
                      metadata,
                      mentionedProfiles: mentionedTwitterProfilesPromise,
                      billingUserId,
                      provider: payload.provider,
                      processingRequestId: payload.processingRequestId,
                  })
                : Promise.resolve({
                      videos: currentMedia.filter(
                          (
                              entry,
                          ): entry is TranscriptEligibleTwitterMediaEntry =>
                              entry.type === 'video' ||
                              entry.type === 'youtube',
                      ),
                      updated: false,
                  }),
            needsImageDescriptions
                ? analyzeTweetImageDescriptions({
                      deps,
                      contentEnrichment,
                      media: currentMedia,
                  })
                : Promise.resolve({
                      media: currentMedia,
                      updated: false,
                  }),
            mentionedTwitterProfilesPromise,
        ])

    const awaitedMedia = mergeTweetMedia({
        baseMedia: currentMedia,
        imageMedia: imageEnrichment.media,
        transcriptVideos: transcriptEnrichment.videos,
    })
    const awaitedMediaUpdated =
        transcriptEnrichment.updated || imageEnrichment.updated
    const awaitedUpdated =
        awaitedMediaUpdated || mentionedTwitterProfiles.updated
    const missingRequiredDescriptions = hasPendingTwitterImageDescriptions(
        awaitedMedia,
        { includeVideoThumbnails: false },
    )
    const missingVideoTranscripts =
        payload.skipMediaTranscription !== true &&
        hasMissingTwitterVideoTranscripts(awaitedMedia)
    const hasDeferredVideoSummaryWork =
        contentEnrichment.hasMissingVideoMediaSummaries(awaitedMedia)
    const awaitedErrors: string[] = []

    if (missingRequiredDescriptions) {
        awaitedErrors.push(
            'Twitter media description enrichment is still incomplete',
        )
    }
    if (missingVideoTranscripts) {
        awaitedErrors.push(
            'Twitter video transcript enrichment is still incomplete',
        )
    }

    const awaitedMetadata: Partial<TweetContentEntity> = {
        ...metadata,
        media: awaitedMedia,
    }
    const requiredPersistencePromise = Promise.all([
        ensureTwitterProfileSaved({
            deps,
            metadata: awaitedMetadata,
            provider: payload.provider,
        }),
        (async () => {
            if (awaitedMediaUpdated) {
                await deps.storage.pageInteractions.patchContentEntityMetadata({
                    contentEntityId: row.id,
                    patch: {
                        media: awaitedMedia,
                    },
                })
            }
        })(),
    ])

    const linkedArticleSavePromise = saveLinkedTweetArticles({
        deps,
        tweetId: row.id,
        tweet: metadata,
    })
    const requiredPromise = (async (): Promise<EnrichContentOutput> => {
        const [[twitterProfileSavedUpdated], linkedArticles] =
            await Promise.all([
                requiredPersistencePromise,
                linkedArticleSavePromise,
            ])
        const articleError = linkedArticles.failed
            ? `Could not index ${linkedArticles.failed} linked ${linkedArticles.failed === 1 ? 'article' : 'articles'}`
            : undefined
        const enrichmentErrors = articleError
            ? [...awaitedErrors, articleError]
            : awaitedErrors

        return buildTweetOutput({
            rowId: row.id,
            externalId: row.external_id,
            metadata: awaitedMetadata,
            updated:
                awaitedUpdated ||
                hasDeferredVideoSummaryWork ||
                twitterProfileSavedUpdated ||
                linkedArticles.updated,
            success: true,
            message:
                enrichmentErrors.length > 0
                    ? enrichmentErrors.join('; ')
                    : !awaitedUpdated &&
                        !needsVideoTranscripts &&
                        !needsImageDescriptions &&
                        !hasDeferredVideoSummaryWork &&
                        !twitterProfileSavedUpdated &&
                        !linkedArticles.updated &&
                        !mentionedTwitterProfiles.updated
                      ? 'No-op: tweet already enriched'
                      : !awaitedUpdated &&
                          !hasDeferredVideoSummaryWork &&
                          !twitterProfileSavedUpdated &&
                          !linkedArticles.updated &&
                          !mentionedTwitterProfiles.updated
                        ? 'No-op: tweet enrichment unavailable'
                        : undefined,
            recoverableError:
                awaitedErrors.length > 0
                    ? {
                          stage: 'twitter-media-enrichment',
                          message: enrichmentErrors.join('; '),
                      }
                    : undefined,
            includeEntity: payload.waitForEnrichment,
        })
    })()

    const backgroundPromise = (async (): Promise<EnrichContentOutput> => {
        const requiredOutput = await requiredPromise
        const [twitterProfileSavedUpdated] = await requiredPersistencePromise
        const summaryEnrichment =
            await contentEnrichment.enrichVideoMediaSummaries({
                contentSummaryWorkflow: deps.contentSummaryWorkflow,
                contentBodies: deps.storage.contentBodies,
                userId: billingUserId ?? deps.userId,
                media: awaitedMedia,
                onError: async (error, context) => {
                    contentEnrichment.reportAsyncEnrichmentIssue({
                        backendSentry: deps.services.backendSentry,
                        error,
                        contentType: 'twitter',
                        stage: 'generate-video-summary',
                        userId: billingUserId ?? deps.userId,
                        entityId: row.id,
                        extras: {
                            mediaIndex: context.mediaIndex,
                            language: context.language,
                        },
                    })
                    await deps.contentProcessingWorkflow.recordSummaryAiConnectionUnavailable(
                        {
                            deps,
                            requestId: payload.processingRequestId,
                            contentEntityId: row.id,
                            error,
                        },
                    )
                },
            })
        const [imageAssetErrors, avatarUploaded] = await Promise.all([
            persistTweetMediaAssets({
                deps,
                contentEnrichment,
                media: summaryEnrichment.media,
                entityId: row.id,
                userId: billingUserId,
            }),
            enrichTweetAuthorAvatar({
                deps,
                authorHandle: metadata.author_handle,
                provider: payload.provider,
            }),
        ])

        const completionErrors = [...awaitedErrors, ...imageAssetErrors]
        if (summaryEnrichment.missingSummaries) {
            completionErrors.push(
                'Twitter video summary enrichment is still incomplete',
            )
        }

        const completionMedia = preserveLatestVideoEnrichment({
            latestMedia: await loadLatestTweetMedia({
                deps,
                entityId: row.id,
            }),
            nextMedia: summaryEnrichment.media,
        })

        if (awaitedMediaUpdated || summaryEnrichment.updated) {
            await deps.storage.pageInteractions.patchContentEntityMetadata({
                contentEntityId: row.id,
                patch: {
                    media: completionMedia,
                },
            })
        }

        return buildTweetOutput({
            rowId: row.id,
            externalId: row.external_id,
            metadata: {
                ...awaitedMetadata,
                media: completionMedia,
            },
            updated:
                awaitedUpdated ||
                twitterProfileSavedUpdated ||
                (await linkedArticleSavePromise).updated ||
                summaryEnrichment.updated ||
                avatarUploaded ||
                imageAssetErrors.length > 0,
            success: true,
            message:
                completionErrors.length > 0
                    ? completionErrors.join('; ')
                    : avatarUploaded
                      ? undefined
                      : requiredOutput.message,
            recoverableError:
                completionErrors.length > 0
                    ? {
                          stage: 'twitter-media-enrichment',
                          message: completionErrors.join('; '),
                      }
                    : undefined,
        })
    })()

    if (!payload.waitForEnrichment) {
        return backgroundPromise
    }

    return contentEnrichment.createDeferredEnrichContentResult({
        requiredResult: requiredPromise,
        backgroundResult: backgroundPromise,
    })
}

export const enrichTweetOptions: FunctionHandlerOptions = {
    requiresAuth: false,
}
