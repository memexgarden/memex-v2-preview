import { mapRedditMediaAssetIdDeterministic } from '@app/common/features/page-interactions/id-policy'
import type {
    ImageMediaEntry,
    RedditContentEntity,
    VideoMediaEntry,
} from '@app/common/features/page-interactions/types'
import {
    getRedditTranscriptSourceUrl,
    normalizeRedditMediaEntries,
} from '@app/common/features/reddit/utils/media'
import { normalizeLocalizedTranscriptMap } from '@app/common/features/youtube/utils/localized-metadata'
import { transcriptRefHasSegments } from '@app/common/features/content-bodies/utils'
import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import type { MediaTranscriptionResponse } from '../../media-transcription/types'
import { CLIENT_ACTION_MIN_START_USAGE_MICROS } from '@app/common/features/entitlements/constants'
import {
    getRedditMediaAssetPath,
    getRedditVideoAssetPath,
    hasStoredRedditAsset,
} from '../utils/media-assets'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import type {
    EnrichContentResult,
    RecoverableEnrichContentOutput,
} from '../../../functions/utils/deferred-enrichment'
import type { RedditContentEnrichmentCollaborators } from '../content-enrichment'
import { preserveLatestVideoEnrichment } from '../../../utils/preserve-latest-video-enrichment'

type EnrichRedditContentInput = {
    entity_id?: string
    waitForEnrichment?: boolean
    skipMediaTranscription?: boolean
    skipBilling?: boolean
    processingRequestId?: string
}

function toRedditMetadata(metadata: unknown): Partial<RedditContentEntity> {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return {}
    }

    return metadata as Partial<RedditContentEntity>
}

async function ensureSubredditSaved(params: {
    deps: FunctionHandlerDeps
    metadata: Partial<RedditContentEntity>
}): Promise<boolean> {
    const subredditName = params.metadata.subreddit_name?.trim()
    if (!subredditName) {
        return false
    }

    const saveResult =
        await params.deps.pageInteractionsRuntimeWorkflow.saveContentEntity(
            {
                data: {
                    type: 'subreddit',
                    external_id: `subreddit:${subredditName.toLowerCase()}`,
                    subreddit_name: subredditName,
                    url: `https://www.reddit.com/r/${subredditName}/`,
                },
                skipUserLibrary: true,
                skipBilling: true,
            },
            params.deps,
        )

    return saveResult.isNew
}

function getSubredditAvatarAssetPath(
    metadata: Partial<RedditContentEntity>,
): string | undefined {
    const subredditId = metadata.subreddit_id?.trim()
    if (!subredditId) {
        return undefined
    }

    return `avatars/reddit/${subredditId}`
}

function buildSubredditUnavatarUrl(
    buildUnavatarUrl: FunctionHandlerDeps['socialProfileAssetsWorkflow']['buildUnavatarUrl'],
    metadata: Partial<RedditContentEntity>,
): string | undefined {
    const subredditName = metadata.subreddit_name?.trim()
    if (!subredditName) {
        return undefined
    }

    return buildUnavatarUrl({
        network: 'reddit',
        handle: subredditName,
    })
}

function removeImageUrlQueryString(
    value: string | undefined,
): string | undefined {
    const trimmed = value?.trim()
    if (!trimmed) {
        return undefined
    }

    const normalizedInput = trimmed.startsWith('//')
        ? `https:${trimmed}`
        : trimmed
    try {
        const url = new URL(normalizedInput)
        url.search = ''
        return url.toString()
    } catch {
        return normalizedInput.split('?')[0] || undefined
    }
}

function normalizeTranscriptLanguage(language?: string): string {
    const normalized = language?.trim().toLowerCase() ?? ''
    if (!normalized) {
        return 'en'
    }
    if (normalized === 'english') {
        return 'en'
    }
    return normalized
}

function mapTranscript(
    transcription: MediaTranscriptionResponse,
): Record<string, { text: string; offset: number; duration: number }[]> {
    const language = normalizeTranscriptLanguage(
        transcription.transcription_info?.language,
    )
    const segments =
        transcription.segments
            ?.map((segment) => ({
                text: segment.text,
                offset: segment.start,
                duration: Math.max(0, segment.end - segment.start),
                ...(segment.speakerId ? { speakerId: segment.speakerId } : {}),
            }))
            .filter((segment) => segment.text.trim().length > 0) ?? []

    if (segments.length > 0) {
        return { [language]: segments }
    }

    const text = transcription.text?.trim()
    if (!text) {
        return {}
    }

    return {
        [language]: [
            {
                text,
                offset: 0,
                duration: 0,
            },
        ],
    }
}

function summarizeTranscriptionResponse(
    transcription: MediaTranscriptionResponse,
): {
    language: string | null
    rawSegmentCount: number
    nonEmptySegmentCount: number
    hasText: boolean
    textLength: number
    possibleMissingAudioStream: boolean
    providerError: {
        message: string
        code: string | null
        status: number | null
    } | null
} {
    const text = transcription.text?.trim() ?? ''
    const rawSegmentCount = transcription.segments?.length ?? 0
    const nonEmptySegmentCount =
        transcription.segments?.filter(
            (segment) => segment.text.trim().length > 0,
        ).length ?? 0
    const providerErrorMessage =
        transcription.provider_error?.message?.trim() ?? ''
    const providerError =
        providerErrorMessage.length > 0
            ? {
                  message: providerErrorMessage,
                  code: transcription.provider_error?.code?.trim() || null,
                  status:
                      typeof transcription.provider_error?.status === 'number'
                          ? transcription.provider_error.status
                          : null,
              }
            : null

    return {
        language: transcription.transcription_info?.language?.trim() || null,
        rawSegmentCount,
        nonEmptySegmentCount,
        hasText: text.length > 0,
        textLength: text.length,
        possibleMissingAudioStream:
            providerError?.code === 'MISSING_AUDIO_STREAM' ||
            (text.length === 0 && rawSegmentCount === 0),
        providerError,
    }
}

function hasTranscript(
    entry: Pick<VideoMediaEntry, 'transcript' | 'transcript_ref'>,
): boolean {
    // A transcript in object storage is only referenced from metadata.
    if (transcriptRefHasSegments(entry.transcript_ref)) {
        return true
    }
    const transcript = entry.transcript
    if (!transcript) {
        return false
    }

    return Object.values(transcript).some(
        (segments) => Array.isArray(segments) && segments.length > 0,
    )
}

function hasMissingRedditImageDescriptions(
    media: NonNullable<RedditContentEntity['media']>,
): boolean {
    return media.some(
        (entry) =>
            (entry.type === 'image' &&
                !!entry.original_url &&
                !(entry.description?.trim().length ?? 0)) ||
            (entry.type === 'video' &&
                !!entry.thumbnail?.original_url &&
                !(entry.thumbnail.description?.trim().length ?? 0)),
    )
}

function hasMissingRedditVideoTranscripts(
    media: NonNullable<RedditContentEntity['media']>,
): boolean {
    return media.some(
        (entry) =>
            entry.type === 'video' &&
            !!getRedditTranscriptSourceUrl(entry) &&
            !hasTranscript(entry),
    )
}

function buildRedditOutput(params: {
    rowId: string
    metadata: Partial<RedditContentEntity>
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
                      id: params.rowId,
                      type: 'reddit',
                  } as RedditContentEntity,
              }
            : {}),
    }
}

async function analyzeRedditMedia(params: {
    deps: FunctionHandlerDeps
    contentEnrichment: RedditContentEnrichmentCollaborators
    entityId: string
    media: NonNullable<RedditContentEntity['media']>
    billingUserId?: string | null
}): Promise<{
    media: NonNullable<RedditContentEntity['media']>
    updated: boolean
    errors: string[]
}> {
    let updated = false
    const errors: string[] = []

    const nextMedia = await Promise.all(
        params.media.map(async (item, index) => {
            if (item.type === 'image') {
                if (!item.original_url?.trim()) {
                    return item
                }

                const nextItem: ImageMediaEntry = item

                if (nextItem.description?.trim().length) {
                    return nextItem
                }

                try {
                    const sourceUrl = nextItem.original_url
                    if (!sourceUrl) {
                        return nextItem
                    }
                    const description =
                        await params.deps.imageAnalysisWorkflow.analyzeRemoteImageForIndexing(
                            {
                                sourceUrl,
                            },
                        )
                    if (!description) {
                        return nextItem
                    }

                    updated = true
                    return {
                        ...nextItem,
                        description,
                    }
                } catch (error) {
                    const imageLabel =
                        nextItem.asset_id ??
                        nextItem.original_url ??
                        String(index)
                    errors.push(
                        `Failed to enrich Reddit image asset ${imageLabel}: ${
                            error instanceof Error
                                ? error.message
                                : String(error)
                        }`,
                    )
                    params.deps.services.logger.error(
                        'Failed to enrich Reddit image asset',
                        { error },
                    )
                    params.contentEnrichment.reportAsyncEnrichmentIssue({
                        backendSentry: params.deps.services.backendSentry,
                        error,
                        contentType: 'reddit',
                        stage: 'analyze-image',
                        entityId: params.entityId,
                        userId: params.billingUserId ?? params.deps.userId,
                        extras: {
                            assetId: nextItem.asset_id,
                        },
                    })
                    return nextItem
                }
            }

            let nextItem: VideoMediaEntry = item

            if (nextItem.thumbnail?.original_url?.trim()) {
                const thumbnail = nextItem.thumbnail

                if (!thumbnail.description?.trim().length) {
                    try {
                        const thumbnailSourceUrl = thumbnail.original_url
                        if (!thumbnailSourceUrl) {
                            return nextItem
                        }
                        const description =
                            await params.deps.imageAnalysisWorkflow.analyzeRemoteImageForIndexing(
                                {
                                    sourceUrl: thumbnailSourceUrl,
                                },
                            )

                        if (description) {
                            nextItem = {
                                ...nextItem,
                                thumbnail: {
                                    ...(nextItem.thumbnail ?? thumbnail),
                                    type: 'image',
                                    description,
                                },
                            }
                            updated = true
                        }
                    } catch (error) {
                        const thumbnailLabel =
                            thumbnail.asset_id ??
                            thumbnail.original_url ??
                            String(index)
                        errors.push(
                            `Failed to enrich Reddit image asset ${thumbnailLabel}: ${
                                error instanceof Error
                                    ? error.message
                                    : String(error)
                            }`,
                        )
                        params.deps.services.logger.error(
                            'Failed to enrich Reddit image asset',
                            { error },
                        )
                        params.contentEnrichment.reportAsyncEnrichmentIssue({
                            backendSentry: params.deps.services.backendSentry,
                            error,
                            contentType: 'reddit',
                            stage: 'analyze-image',
                            entityId: params.entityId,
                            userId: params.billingUserId ?? params.deps.userId,
                            extras: {
                                assetId: thumbnail.asset_id,
                            },
                        })
                    }
                }
            }

            return nextItem
        }),
    )

    return {
        media: nextMedia,
        updated,
        errors,
    }
}

async function enrichRedditTranscripts(params: {
    deps: FunctionHandlerDeps
    contentEnrichment: RedditContentEnrichmentCollaborators
    entityId: string
    media: NonNullable<RedditContentEntity['media']>
    metadata: Partial<RedditContentEntity>
    billingUserId?: string | null
    processingRequestId?: string
}): Promise<{
    media: NonNullable<RedditContentEntity['media']>
    updated: boolean
    errors: string[]
}> {
    let updated = false
    const errors: string[] = []

    const media = await Promise.all(
        params.media.map(async (item, index) => {
            if (
                item.type !== 'video' ||
                !item.original_url?.trim() ||
                hasTranscript(item)
            ) {
                return item
            }

            let nextItem: VideoMediaEntry = item

            try {
                const audioFileUrl =
                    nextItem.audio_url?.trim() ||
                    nextItem.audio_file?.original_url?.trim() ||
                    (await params.deps.services.reddit.resolveVideoAudioFileUrl(
                        nextItem.original_url,
                    ))

                if (
                    audioFileUrl &&
                    (audioFileUrl !== nextItem.audio_url ||
                        audioFileUrl !== nextItem.audio_file?.original_url)
                ) {
                    nextItem = {
                        ...nextItem,
                        audio_url: audioFileUrl,
                        audio_file: {
                            ...nextItem.audio_file,
                            original_url: audioFileUrl,
                        },
                    }
                    updated = true
                }

                const transcriptionSourceUrl =
                    getRedditTranscriptSourceUrl(nextItem) ??
                    nextItem.original_url
                if (!transcriptionSourceUrl) {
                    return nextItem
                }

                // Progress media keys follow the order of video entries in stored `media`.
                const mediaKey = String(
                    params.media
                        .slice(0, index)
                        .filter((entry) => entry.type === 'video').length,
                )
                const transcriptionResult =
                    await params.contentEnrichment.transcribeMediaUrlCandidatesWithBilling(
                        {
                            deps: params.deps,
                            transcriptionWorkflow:
                                params.deps.mediaEnrichmentWorkflow,
                            urls: [
                                transcriptionSourceUrl,
                                nextItem.original_url,
                            ],
                            speakerId: true,
                            mediaDurationMs:
                                typeof nextItem.duration === 'number'
                                    ? nextItem.duration * 1000
                                    : undefined,
                            billing: params.billingUserId
                                ? {
                                      userId: params.billingUserId,
                                      action: 'reddit_initial_transcription',
                                      details: {
                                          contentEntityId: params.entityId,
                                          videoUrl: nextItem.original_url,
                                          audioFileUrl:
                                              nextItem.audio_url ??
                                              nextItem.audio_file?.original_url,
                                      },
                                  }
                                : undefined,
                            ...(params.processingRequestId
                                ? {
                                      transcriptionProgress: {
                                          processingRequestId:
                                              params.processingRequestId,
                                          mediaKey,
                                      },
                                  }
                                : {}),
                            mapResult: (transcription) =>
                                normalizeLocalizedTranscriptMap(
                                    mapTranscript(transcription),
                                    { defaultLanguage: 'en' },
                                ),
                        },
                    )
                const transcript =
                    transcriptionResult?.status === 'success'
                        ? transcriptionResult.mappedResult
                        : {}

                if (Object.keys(transcript).length > 0) {
                    const speakerIds =
                        await params.contentEnrichment.identifyTranscriptSpeakerIds(
                            {
                                deps: params.deps,
                                context: {
                                    contentType: 'reddit',
                                    title: params.metadata.title,
                                    text: params.metadata.text,
                                    authorName: params.metadata.author_name,
                                    authorHandle: params.metadata.author_handle,
                                },
                                transcript,
                            },
                        )
                    updated = true
                    return {
                        ...nextItem,
                        transcript: speakerIds
                            ? ({
                                  ...transcript,
                                  speakerIds,
                              } as VideoMediaEntry['transcript'])
                            : transcript,
                    }
                }

                const emptyTranscription = transcriptionResult?.transcription
                const responseSummary = summarizeTranscriptionResponse(
                    emptyTranscription ?? {},
                )
                const videoLabel =
                    nextItem.asset_id ?? nextItem.original_url ?? String(index)
                const providerErrorMessage =
                    responseSummary.providerError?.message
                const providerErrorSuffix = providerErrorMessage
                    ? `: ${providerErrorMessage}`
                    : ''

                errors.push(
                    `Cloudflare returned no usable Reddit transcript for ${videoLabel}${providerErrorSuffix}`,
                )
                params.deps.services.logger.warn(
                    'Cloudflare returned no usable Reddit transcript',
                    {
                        entityId: params.entityId,
                        assetId: nextItem.asset_id,
                        videoUrl: nextItem.original_url,
                        responseSummary,
                    },
                )
                return nextItem
            } catch (error) {
                errors.push(
                    `Failed to transcribe Reddit video ${nextItem.asset_id ?? nextItem.original_url ?? index}: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                )
                params.deps.services.logger.error(
                    'Failed to transcribe Reddit video',
                    { error },
                )
                params.contentEnrichment.reportAsyncEnrichmentIssue({
                    backendSentry: params.deps.services.backendSentry,
                    error,
                    contentType: 'reddit',
                    stage: 'transcribe-video',
                    entityId: params.entityId,
                    userId: params.billingUserId ?? params.deps.userId,
                    extras: {
                        videoUrl: nextItem.original_url,
                        assetId: nextItem.asset_id,
                    },
                })
                return nextItem
            }
        }),
    )

    return { media, updated, errors }
}

async function persistRedditAssets(params: {
    deps: FunctionHandlerDeps
    contentEnrichment: RedditContentEnrichmentCollaborators
    media: NonNullable<RedditContentEntity['media']>
    entityId: string
}): Promise<{
    media: NonNullable<RedditContentEntity['media']>
    updated: boolean
    errors: string[]
}> {
    const errors: string[] = []
    let updated = false

    const persistImageAsset = async (args: {
        image: ImageMediaEntry
        type: 'image' | 'video-thumbnail'
        index: number
    }): Promise<{ image: ImageMediaEntry; updated: boolean }> => {
        if (!args.image.original_url?.trim()) {
            return { image: args.image, updated: false }
        }

        const existingAssetId = args.image.asset_id?.trim()
        const assetId =
            existingAssetId ??
            (await mapRedditMediaAssetIdDeterministic({
                contentEntityId: params.entityId,
                type: args.type,
                index: args.index,
            }))

        const assetPath = getRedditMediaAssetPath(assetId)
        const assetExists = await hasStoredRedditAsset({
            deps: params.deps,
            assetPath,
        })

        if (!assetExists) {
            try {
                await params.deps.redditMediaWorkflow.uploadRedditImageAsset({
                    media: {
                        ...args.image,
                        asset_id: assetId,
                    },
                })
            } catch (error) {
                errors.push(
                    `Failed to upload Reddit image asset ${assetId}: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                )
                params.contentEnrichment.reportAsyncEnrichmentIssue({
                    backendSentry: params.deps.services.backendSentry,
                    error,
                    contentType: 'reddit',
                    stage: 'upload-image',
                    userId: params.deps.userId,
                    extras: {
                        assetId,
                    },
                })
                return { image: args.image, updated: false }
            }
        }

        if (existingAssetId) {
            return { image: args.image, updated: false }
        }

        return {
            image: {
                ...args.image,
                asset_id: assetId,
            },
            updated: true,
        }
    }

    const media = await Promise.all(
        params.media.map(async (item, index) => {
            let nextItem = item

            if (nextItem.type === 'video' && nextItem.original_url?.trim()) {
                const existingAssetId = nextItem.asset_id?.trim()
                const assetId =
                    existingAssetId ??
                    (await mapRedditMediaAssetIdDeterministic({
                        contentEntityId: params.entityId,
                        type: 'video',
                        index,
                    }))
                const videoAssetPath = getRedditVideoAssetPath(assetId)
                const videoAssetExists = await hasStoredRedditAsset({
                    deps: params.deps,
                    assetPath: videoAssetPath,
                })

                if (!videoAssetExists) {
                    try {
                        await params.deps.redditMediaWorkflow.uploadRedditVideoAsset(
                            {
                                assetId,
                                sourceUrl: nextItem.original_url,
                            },
                        )
                    } catch (error) {
                        errors.push(
                            `Failed to upload Reddit video asset ${assetId}: ${
                                error instanceof Error
                                    ? error.message
                                    : String(error)
                            }`,
                        )
                        params.contentEnrichment.reportAsyncEnrichmentIssue({
                            backendSentry: params.deps.services.backendSentry,
                            error,
                            contentType: 'reddit',
                            stage: 'upload-video',
                            userId: params.deps.userId,
                            extras: {
                                assetId,
                            },
                        })
                        return nextItem
                    }
                }

                if (!existingAssetId) {
                    nextItem = {
                        ...nextItem,
                        asset_id: assetId,
                    }
                    updated = true
                }
            }

            if (nextItem.type === 'image') {
                const result = await persistImageAsset({
                    image: nextItem,
                    type: 'image',
                    index,
                })
                if (result.updated) {
                    updated = true
                }
                return result.image
            }

            if (nextItem.thumbnail) {
                const result = await persistImageAsset({
                    image: nextItem.thumbnail,
                    type: 'video-thumbnail',
                    index,
                })
                if (result.updated) {
                    nextItem = {
                        ...nextItem,
                        thumbnail: result.image,
                    }
                    updated = true
                }
            }

            return nextItem
        }),
    )

    return { media, updated, errors }
}

export async function enrichRedditContent(
    payload: EnrichRedditContentInput & { waitForEnrichment: true },
    deps: FunctionHandlerDeps,
    contentEnrichment: RedditContentEnrichmentCollaborators,
): Promise<EnrichContentResult>
export async function enrichRedditContent(
    payload: EnrichRedditContentInput,
    deps: FunctionHandlerDeps,
    contentEnrichment: RedditContentEnrichmentCollaborators,
): Promise<EnrichContentOutput>
export async function enrichRedditContent(
    payload: EnrichRedditContentInput,
    deps: FunctionHandlerDeps,
    contentEnrichment: RedditContentEnrichmentCollaborators,
): Promise<EnrichContentResult> {
    const entityId = payload.entity_id?.trim()
    if (!entityId) {
        return {
            success: true,
            updated: false,
            message: 'No-op: missing entity_id',
        }
    }

    const row = await deps.storage.reddit.getRedditContentEntity(entityId)

    if (!row || row.type !== 'reddit') {
        return {
            success: true,
            updated: false,
            message: 'No-op: Reddit entity not found',
        }
    }

    const metadata = toRedditMetadata(row.metadata)
    const media = normalizeRedditMediaEntries(metadata)
    const needsImageDescriptions = hasMissingRedditImageDescriptions(media)
    const needsVideoTranscripts =
        payload.skipMediaTranscription !== true &&
        hasMissingRedditVideoTranscripts(media)
    const needsBillableWork = needsImageDescriptions || needsVideoTranscripts
    const skipBilling = payload.skipBilling === true
    const billingUserId =
        !skipBilling && needsBillableWork
            ? await deps.contentBillingWorkflow.resolveBillingUserIdForEntity({
                  deps,
                  rowUserId: row.user_id,
              })
            : null

    if (
        billingUserId &&
        needsBillableWork &&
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

    const [imageAnalysis, transcriptEnrichment] = await Promise.all([
        analyzeRedditMedia({
            deps,
            contentEnrichment,
            entityId: row.id,
            media,
            billingUserId,
        }),
        payload.skipMediaTranscription
            ? Promise.resolve({ media, updated: false, errors: [] })
            : enrichRedditTranscripts({
                  deps,
                  contentEnrichment,
                  entityId: row.id,
                  media,
                  metadata,
                  billingUserId,
                  processingRequestId: payload.processingRequestId,
              }),
    ])
    let avatarUploaded = false

    const awaitedMedia = transcriptEnrichment.media.map((entry, index) => {
        const analyzedEntry = imageAnalysis.media[index] ?? entry

        if (entry.type !== 'video' || analyzedEntry.type !== 'video') {
            return {
                ...entry,
                ...analyzedEntry,
            }
        }

        return {
            ...analyzedEntry,
            ...entry,
            ...(analyzedEntry.thumbnail || entry.thumbnail
                ? {
                      thumbnail: {
                          type: 'image' as const,
                          ...(entry.thumbnail ?? {}),
                          ...(analyzedEntry.thumbnail ?? {}),
                      },
                  }
                : {}),
        }
    })

    const errors = [...imageAnalysis.errors, ...transcriptEnrichment.errors]
    const missingDescriptions = hasMissingRedditImageDescriptions(awaitedMedia)
    const missingVideoTranscripts =
        payload.skipMediaTranscription !== true &&
        hasMissingRedditVideoTranscripts(awaitedMedia)
    const hasDeferredVideoSummaryWork =
        contentEnrichment.hasMissingVideoMediaSummaries(awaitedMedia)

    if (missingDescriptions) {
        errors.push('Reddit media description enrichment is still incomplete')
    }
    if (missingVideoTranscripts) {
        errors.push('Reddit video transcript enrichment is still incomplete')
    }

    if (errors.length > 0) {
        deps.services.logger.warn(
            'Reddit enrichment completed with media errors',
            {
                entityId: row.id,
                errors,
            },
        )
    }

    const awaitedUpdated = imageAnalysis.updated || transcriptEnrichment.updated
    const awaitedMetadata: Partial<RedditContentEntity> = {
        ...metadata,
        media: awaitedMedia,
    }
    const subredditSavePromise = ensureSubredditSaved({
        deps,
        metadata: awaitedMetadata,
    })

    const requiredPromise = (async (): Promise<EnrichContentOutput> => {
        if (awaitedUpdated) {
            await deps.storage.pageInteractions.patchContentEntityMetadata({
                contentEntityId: row.id,
                patch: {
                    media: awaitedMedia,
                },
            })
        }

        const subredditSavedUpdated = await subredditSavePromise

        return buildRedditOutput({
            rowId: row.id,
            metadata: awaitedMetadata,
            updated:
                awaitedUpdated ||
                hasDeferredVideoSummaryWork ||
                subredditSavedUpdated,
            success: true,
            message:
                errors.length > 0
                    ? errors.join('; ')
                    : awaitedUpdated ||
                        hasDeferredVideoSummaryWork ||
                        subredditSavedUpdated
                      ? undefined
                      : 'No-op: reddit already enriched',
            recoverableError:
                errors.length > 0
                    ? {
                          stage: 'reddit-media-enrichment',
                          message: errors.join('; '),
                      }
                    : undefined,
            includeEntity: payload.waitForEnrichment,
        })
    })()

    const backgroundPromise = (async (): Promise<EnrichContentOutput> => {
        const requiredOutput = await requiredPromise
        const subredditSavedUpdated = await subredditSavePromise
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
                        contentType: 'reddit',
                        stage: 'generate-video-summary',
                        entityId: row.id,
                        userId: billingUserId ?? deps.userId,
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
        const assetPersistence = await persistRedditAssets({
            deps,
            contentEnrichment,
            entityId: row.id,
            media: summaryEnrichment.media,
        })
        const assetErrors = assetPersistence.errors

        const authorHandle = metadata.author_handle?.trim()
        if (authorHandle) {
            const avatarAssetPath =
                deps.socialProfileAssetsWorkflow.getSocialAvatarAssetPath({
                    network: 'reddit',
                    handle: authorHandle,
                })
            const avatarExists =
                await deps.socialProfileAssetsWorkflow.hasStoredImageAssetPath({
                    deps,
                    assetPath: avatarAssetPath,
                })

            if (!avatarExists) {
                try {
                    await deps.socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources(
                        {
                            deps,
                            sourceUrls: [
                                deps.socialProfileAssetsWorkflow.buildUnavatarUrl(
                                    {
                                        network: 'reddit',
                                        handle: authorHandle,
                                    },
                                ),
                                metadata.author_favicon_url,
                            ],
                            assetPath: avatarAssetPath,
                        },
                    )
                    avatarUploaded = true
                } catch (avatarError) {
                    deps.services.logger.error(
                        'Failed to upload Reddit author avatar',
                        { authorHandle, error: avatarError },
                    )
                }
            }
        }

        const subredditAvatarAssetPath = getSubredditAvatarAssetPath(metadata)
        const subredditAvatarUrl = removeImageUrlQueryString(
            metadata.subreddit_favicon_url,
        )
        const subredditUnavatarUrl = buildSubredditUnavatarUrl(
            deps.socialProfileAssetsWorkflow.buildUnavatarUrl,
            metadata,
        )
        if (
            subredditAvatarAssetPath &&
            (subredditAvatarUrl || subredditUnavatarUrl)
        ) {
            const subredditAvatarExists =
                await deps.socialProfileAssetsWorkflow.hasStoredImageAssetPath({
                    deps,
                    assetPath: subredditAvatarAssetPath,
                    contentType: 'image/webp',
                })

            if (!subredditAvatarExists) {
                try {
                    await deps.socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources(
                        {
                            deps,
                            sourceUrls: [
                                subredditAvatarUrl,
                                subredditUnavatarUrl,
                            ],
                            assetPath: subredditAvatarAssetPath,
                            processing: { format: 'webp' },
                        },
                    )
                    avatarUploaded = true
                } catch (avatarError) {
                    deps.services.logger.error(
                        'Failed to upload Reddit subreddit avatar',
                        {
                            subredditId: metadata.subreddit_id,
                            error: avatarError,
                        },
                    )
                }
            }
        }

        const completionErrors = [...errors, ...assetErrors]
        if (summaryEnrichment.missingSummaries) {
            completionErrors.push(
                'Reddit video summary enrichment is still incomplete',
            )
        }

        const latestRow = await deps.storage.reddit.getRedditContentEntity(
            row.id,
        )
        const completionMedia = preserveLatestVideoEnrichment({
            latestMedia: normalizeRedditMediaEntries(
                toRedditMetadata(latestRow?.metadata),
            ),
            nextMedia: assetPersistence.media,
        })
        if (
            awaitedUpdated ||
            summaryEnrichment.updated ||
            assetPersistence.updated
        ) {
            await deps.storage.pageInteractions.patchContentEntityMetadata({
                contentEntityId: row.id,
                patch: {
                    media: completionMedia,
                },
            })
        }

        return buildRedditOutput({
            rowId: row.id,
            metadata: {
                ...awaitedMetadata,
                media: completionMedia,
            },
            updated:
                awaitedUpdated ||
                subredditSavedUpdated ||
                summaryEnrichment.updated ||
                assetPersistence.updated ||
                avatarUploaded ||
                assetErrors.length > 0,
            success: true,
            message:
                completionErrors.length > 0
                    ? completionErrors.join('; ')
                    : avatarUploaded &&
                        requiredOutput.message?.startsWith('No-op:')
                      ? undefined
                      : requiredOutput.message,
            recoverableError:
                completionErrors.length > 0
                    ? {
                          stage: 'reddit-media-enrichment',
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

export const enrichRedditContentOptions: FunctionHandlerOptions = {
    requiresAuth: false,
}
