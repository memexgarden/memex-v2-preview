import type {
    FacebookContentEntity,
    ImageMediaEntry,
    VideoMediaEntry,
} from '@app/common/features/page-interactions/types'
import { normalizeLocalizedTranscriptMap } from '@app/common/features/youtube/utils/localized-metadata'
import { isTranscriptBodyRef } from '@app/common/features/content-bodies/utils'
import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import type { FunctionHandlerDeps } from '../../../functions/types'
import type { MediaTranscriptionResponse } from '../../media-transcription/types'
import {
    getFacebookMediaAssetPath,
    getFacebookAvatarAssetPath,
    getFacebookPostData,
    resolveFacebookSourceUrl,
    getFacebookTranscriptSourceUrl,
    uploadRemoteAsset,
} from '../functions/fetch-facebook-post'
import { CLIENT_ACTION_MIN_START_USAGE_MICROS } from '@app/common/features/entitlements/constants'
import type {
    EnrichContentResult,
    RecoverableEnrichContentOutput,
} from '../../content-enrichment/types'
import { normalizeSocialAccountHandle } from '@app/common/features/social/utils/profile-assets'
import type { FacebookContentRow } from '../storage'
import type { FacebookContentEnrichmentCollaborators } from '../content-enrichment'

export type EnrichFacebookContentInput = {
    entity_id?: string
    waitForEnrichment?: boolean
    skipMediaTranscription?: boolean
    skipBilling?: boolean
    processingRequestId?: string
}

function toFacebookMetadata(metadata: unknown): Partial<FacebookContentEntity> {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return {}
    }

    return metadata as Partial<FacebookContentEntity>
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

function getFacebookTranscriptSourceCandidates(
    video: Pick<VideoMediaEntry, 'audio_url' | 'original_url'>,
): string[] {
    return [
        ...new Set(
            [
                getFacebookTranscriptSourceUrl(video),
                video.original_url?.trim(),
            ].filter((url): url is string => !!url),
        ),
    ]
}

function buildFacebookOutput(params: {
    rowId: string
    metadata: Partial<FacebookContentEntity>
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
                      type: 'facebook',
                  } as FacebookContentEntity,
              }
            : {}),
    }
}

async function analyzeFacebookMedia(params: {
    deps: FunctionHandlerDeps
    contentEnrichment: FacebookContentEnrichmentCollaborators
    entityId: string
    media: FacebookContentEntity['media']
    billingUserId?: string | null
}): Promise<{
    media: FacebookContentEntity['media']
    updated: boolean
    errors: string[]
}> {
    if (!params.deps.services.openRouter) {
        return {
            media: params.media,
            updated: false,
            errors: [],
        }
    }

    let updated = false
    const errors: string[] = []

    const media = await Promise.all(
        params.media.map(async (item) => {
            if (item.type === 'image') {
                if (
                    item.description?.trim().length ||
                    !item.original_url?.trim()
                ) {
                    return item
                }

                try {
                    const description =
                        await params.deps.imageAnalysisWorkflow.analyzeRemoteImageForIndexing(
                            {
                                sourceUrl: item.original_url,
                            },
                        )
                    if (!description) {
                        return item
                    }

                    updated = true
                    return {
                        ...item,
                        description,
                    }
                } catch (error) {
                    errors.push(
                        `Failed to analyze Facebook image asset ${item.asset_id}: ${
                            error instanceof Error
                                ? error.message
                                : String(error)
                        }`,
                    )
                    params.deps.services.logger.error(
                        'Failed to analyze Facebook media asset',
                        { error },
                    )
                    params.contentEnrichment.reportAsyncEnrichmentIssue({
                        backendSentry: params.deps.services.backendSentry,
                        error,
                        contentType: 'facebook',
                        stage: 'analyze-image',
                        entityId: params.entityId,
                        userId: params.billingUserId ?? params.deps.userId,
                        extras: {
                            assetId: item.asset_id,
                        },
                    })
                    return item
                }
            }

            if (
                item.type !== 'video' ||
                !item.thumbnail ||
                item.thumbnail.description?.trim().length ||
                !item.thumbnail.original_url?.trim()
            ) {
                return item
            }

            try {
                const description =
                    await params.deps.imageAnalysisWorkflow.analyzeRemoteImageForIndexing(
                        {
                            sourceUrl: item.thumbnail.original_url,
                        },
                    )
                if (!description) {
                    return item
                }

                updated = true
                return {
                    ...item,
                    thumbnail: {
                        ...item.thumbnail,
                        description,
                    },
                }
            } catch (error) {
                errors.push(
                    `Failed to analyze Facebook image asset ${item.thumbnail.asset_id}: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                )
                params.deps.services.logger.error(
                    'Failed to analyze Facebook media asset',
                    { error },
                )
                params.contentEnrichment.reportAsyncEnrichmentIssue({
                    backendSentry: params.deps.services.backendSentry,
                    error,
                    contentType: 'facebook',
                    stage: 'analyze-image',
                    entityId: params.entityId,
                    userId: params.billingUserId ?? params.deps.userId,
                    extras: {
                        assetId: item.thumbnail.asset_id,
                    },
                })
                return item
            }
        }),
    )

    return { media, updated, errors }
}

async function enrichFacebookTranscript(params: {
    deps: FunctionHandlerDeps
    contentEnrichment: FacebookContentEnrichmentCollaborators
    entityId: string
    media: FacebookContentEntity['media']
    metadata: Partial<FacebookContentEntity>
    billingUserId?: string | null
    processingRequestId?: string
}): Promise<{
    media: FacebookContentEntity['media']
    updated: boolean
    errors: string[]
}> {
    const errors: string[] = []
    const targetIndex = params.media.findIndex(
        (item) =>
            item.type === 'video' &&
            Object.keys(item.transcript ?? {}).length === 0 &&
            !isTranscriptBodyRef(item.transcript_ref) &&
            !!getFacebookTranscriptSourceUrl(item),
    )

    if (targetIndex === -1) {
        return {
            media: params.media,
            updated: false,
            errors,
        }
    }

    const target = params.media[targetIndex] as VideoMediaEntry
    const transcriptSourceUrl = getFacebookTranscriptSourceUrl(target)
    // Progress media keys follow the order of video entries in stored `media`.
    const mediaKey = String(
        params.media
            .slice(0, targetIndex)
            .filter((item) => item.type === 'video').length,
    )

    try {
        const transcriptionResult =
            await params.contentEnrichment.transcribeMediaUrlCandidatesWithBilling(
                {
                    deps: params.deps,
                    transcriptionWorkflow: params.deps.mediaEnrichmentWorkflow,
                    urls: getFacebookTranscriptSourceCandidates(target),
                    speakerId: true,
                    mediaDurationMs:
                        typeof target.duration === 'number'
                            ? target.duration * 1000
                            : undefined,
                    billing: params.billingUserId
                        ? {
                              userId: params.billingUserId,
                              action: 'facebook_initial_transcription',
                              details: {
                                  contentEntityId: params.entityId,
                                  videoUrl: transcriptSourceUrl,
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
                            {
                                defaultLanguage: 'en',
                            },
                        ),
                },
            )
        const transcript =
            transcriptionResult?.status === 'success'
                ? transcriptionResult.mappedResult
                : {}

        const speakerIds =
            Object.keys(transcript).length > 0
                ? await params.contentEnrichment.identifyTranscriptSpeakerIds({
                      deps: params.deps,
                      context: {
                          contentType: 'facebook',
                          text: params.metadata.text,
                          authorName: params.metadata.author_name,
                          authorHandle: params.metadata.author_handle,
                      },
                      transcript,
                  })
                : null

        if (Object.keys(transcript).length === 0) {
            return {
                media: params.media,
                updated: false,
                errors,
            }
        }

        return {
            media: params.media.map((item, index) =>
                index === targetIndex && item.type === 'video'
                    ? {
                          ...item,
                          transcript: speakerIds
                              ? ({
                                    ...transcript,
                                    speakerIds,
                                } as VideoMediaEntry['transcript'])
                              : transcript,
                      }
                    : item,
            ),
            updated: true,
            errors,
        }
    } catch (error) {
        errors.push(
            `Failed to transcribe Facebook video asset ${
                target.thumbnail?.asset_id ?? transcriptSourceUrl ?? 'unknown'
            }: ${error instanceof Error ? error.message : String(error)}`,
        )
        params.deps.services.logger.error(
            'Failed to transcribe Facebook media audio',
            { error },
        )
        params.contentEnrichment.reportAsyncEnrichmentIssue({
            backendSentry: params.deps.services.backendSentry,
            error,
            contentType: 'facebook',
            stage: 'transcribe-video',
            entityId: params.entityId,
            userId: params.billingUserId ?? params.deps.userId,
            extras: {
                videoUrl: transcriptSourceUrl,
            },
        })
        return {
            media: params.media,
            updated: false,
            errors,
        }
    }
}

function mergeFacebookMedia(params: {
    baseMedia: FacebookContentEntity['media']
    analyzedMedia: FacebookContentEntity['media']
    transcriptMedia: FacebookContentEntity['media']
}): FacebookContentEntity['media'] {
    return params.baseMedia.map((entry, index) => {
        const analyzedEntry = params.analyzedMedia[index] ?? entry
        const transcriptEntry = params.transcriptMedia[index] ?? entry

        if (
            analyzedEntry.type !== 'video' ||
            transcriptEntry.type !== 'video'
        ) {
            return {
                ...transcriptEntry,
                ...analyzedEntry,
            }
        }

        return {
            ...analyzedEntry,
            ...transcriptEntry,
            ...(analyzedEntry.thumbnail || transcriptEntry.thumbnail
                ? {
                      thumbnail: {
                          type: 'image' as const,
                          ...(transcriptEntry.thumbnail ?? {}),
                          ...(analyzedEntry.thumbnail ?? {}),
                      },
                  }
                : {}),
        }
    })
}

async function persistFacebookMediaAssets(params: {
    deps: FunctionHandlerDeps
    contentEnrichment: FacebookContentEnrichmentCollaborators
    media: FacebookContentEntity['media']
}): Promise<string[]> {
    const errors: string[] = []

    await Promise.all(
        params.media.map(async (item) => {
            const images: ImageMediaEntry[] =
                item.type === 'image'
                    ? [item]
                    : item.type === 'video' && item.thumbnail
                      ? [item.thumbnail]
                      : []

            await Promise.all(
                images.map(async (image) => {
                    if (
                        !image.asset_id?.trim() ||
                        !image.original_url?.trim()
                    ) {
                        return
                    }

                    const assetPath = getFacebookMediaAssetPath(image.asset_id)
                    const assetExists =
                        await params.deps.socialProfileAssetsWorkflow.hasStoredImageAssetPath(
                            {
                                deps: params.deps,
                                assetPath,
                            },
                        )

                    if (!assetExists) {
                        try {
                            await uploadRemoteAsset({
                                deps: params.deps,
                                sourceUrl: image.original_url,
                                assetPath,
                            })
                        } catch (error) {
                            errors.push(
                                `Failed to upload Facebook image asset ${image.asset_id}: ${
                                    error instanceof Error
                                        ? error.message
                                        : String(error)
                                }`,
                            )
                            params.contentEnrichment.reportAsyncEnrichmentIssue(
                                {
                                    backendSentry:
                                        params.deps.services.backendSentry,
                                    error,
                                    contentType: 'facebook',
                                    stage: 'upload-image',
                                    userId: params.deps.userId,
                                    extras: {
                                        assetId: image.asset_id,
                                    },
                                },
                            )
                        }
                    }
                }),
            )
        }),
    )

    return errors
}

async function getFacebookContentRowWithRetry(params: {
    deps: FunctionHandlerDeps
    entityId: string
    attempts?: number
}): Promise<FacebookContentRow | null> {
    const attempts = Math.max(1, params.attempts ?? 3)

    for (let attempt = 0; attempt < attempts; attempt += 1) {
        const row = await params.deps.storage.facebook.getContentEntity(
            params.entityId,
        )
        if (row) {
            return row
        }
        if (attempt < attempts - 1) {
            await new Promise((resolve) =>
                setTimeout(resolve, 200 * (attempt + 1)),
            )
        }
    }

    return null
}

export class FacebookLogic {
    constructor(
        private readonly deps: FunctionHandlerDeps,
        private readonly contentEnrichment: FacebookContentEnrichmentCollaborators,
    ) {}

    async enrichFacebookContent(
        payload: EnrichFacebookContentInput,
    ): Promise<EnrichContentResult> {
        const deps = this.deps
        const contentEnrichment = this.contentEnrichment
        const entityId = payload.entity_id?.trim()
        if (!entityId) {
            return {
                success: true,
                updated: false,
                message: 'No-op: missing entity_id',
            }
        }

        const row = await getFacebookContentRowWithRetry({
            deps,
            entityId,
        })
        if (!row || row.type !== 'facebook') {
            return {
                success: false,
                updated: false,
                message: 'Facebook entity not found after retry',
            }
        }

        const metadata = toFacebookMetadata(row.metadata)
        let currentMedia = Array.isArray(metadata.media) ? metadata.media : []
        let mediaHydratedFromSource = false
        const mediaHydrationErrors: string[] = []
        const skipBilling = payload.skipBilling === true

        if (currentMedia.length === 0) {
            try {
                const sourceUrl = resolveFacebookSourceUrl({
                    ...metadata,
                    id: row.id,
                    type: 'facebook',
                })
                const refreshedEntity = await getFacebookPostData({
                    deps,
                    sourceUrl,
                })
                if (refreshedEntity.media.length > 0) {
                    currentMedia = refreshedEntity.media
                    mediaHydratedFromSource = true
                }
            } catch (error) {
                mediaHydrationErrors.push(
                    `Failed to hydrate missing Facebook media from source: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                )
                contentEnrichment.reportAsyncEnrichmentIssue({
                    backendSentry: deps.services.backendSentry,
                    error,
                    contentType: 'facebook',
                    stage: 'hydrate-media',
                    entityId: row.id,
                    userId: deps.userId,
                })
            }
        }

        const billingUserId =
            !skipBilling && currentMedia.length > 0
                ? await deps.contentBillingWorkflow.resolveBillingUserIdForEntity(
                      {
                          deps,
                          rowUserId: row.user_id,
                      },
                  )
                : null

        if (
            billingUserId &&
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
            analyzeFacebookMedia({
                deps,
                contentEnrichment,
                entityId,
                media: currentMedia as FacebookContentEntity['media'],
                billingUserId,
            }),
            payload.skipMediaTranscription
                ? Promise.resolve({
                      media: currentMedia as FacebookContentEntity['media'],
                      updated: false,
                      errors: [],
                  })
                : enrichFacebookTranscript({
                      deps,
                      contentEnrichment,
                      entityId,
                      media: currentMedia as FacebookContentEntity['media'],
                      metadata,
                      billingUserId,
                      processingRequestId: payload.processingRequestId,
                  }),
        ])

        const awaitedMedia = mergeFacebookMedia({
            baseMedia: currentMedia as FacebookContentEntity['media'],
            analyzedMedia: imageAnalysis.media,
            transcriptMedia: transcriptEnrichment.media,
        })

        const missingDescriptions = awaitedMedia.some(
            (item) =>
                (item.type === 'image' &&
                    !(item.description?.trim().length ?? 0)) ||
                (item.type === 'video' &&
                    !!item.thumbnail &&
                    !(item.thumbnail.description?.trim().length ?? 0)),
        )
        const missingVideoTranscript = awaitedMedia.some(
            (item) =>
                payload.skipMediaTranscription !== true &&
                item.type === 'video' &&
                !!getFacebookTranscriptSourceUrl(item) &&
                Object.keys(item.transcript ?? {}).length === 0 &&
                !isTranscriptBodyRef(item.transcript_ref),
        )
        const hasDeferredVideoSummaryWork =
            contentEnrichment.hasMissingVideoMediaSummaries(awaitedMedia)
        const awaitedErrors = [
            ...mediaHydrationErrors,
            ...imageAnalysis.errors,
            ...transcriptEnrichment.errors,
        ]

        if (missingDescriptions) {
            awaitedErrors.push(
                'Facebook media description enrichment is still incomplete',
            )
        }
        if (missingVideoTranscript) {
            awaitedErrors.push(
                'Facebook video transcript enrichment is still incomplete',
            )
        }

        const awaitedUpdated =
            mediaHydratedFromSource ||
            imageAnalysis.updated ||
            transcriptEnrichment.updated
        const awaitedMetadata: Partial<FacebookContentEntity> = {
            ...metadata,
            media: awaitedMedia,
        }
        const requiredOutput = buildFacebookOutput({
            rowId: row.id,
            metadata: awaitedMetadata,
            updated: awaitedUpdated || hasDeferredVideoSummaryWork,
            success: true,
            message:
                awaitedErrors.length > 0
                    ? awaitedErrors.join('; ')
                    : awaitedUpdated || hasDeferredVideoSummaryWork
                      ? undefined
                      : 'No-op: facebook media already enriched',
            recoverableError:
                awaitedErrors.length > 0
                    ? {
                          stage: 'facebook-media-enrichment',
                          message: awaitedErrors.join('; '),
                      }
                    : undefined,
            includeEntity: payload.waitForEnrichment,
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

            return requiredOutput
        })()

        const backgroundPromise = (async (): Promise<EnrichContentOutput> => {
            await requiredPromise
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
                            contentType: 'facebook',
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
            const completionMedia = summaryEnrichment.media
            const avatarSourceUrl = metadata.author_profile_picture_url?.trim()
            const avatarAssetPath = metadata.author_id
                ? getFacebookAvatarAssetPath(metadata.author_id)
                : undefined
            const authorHandle = normalizeSocialAccountHandle(
                metadata.author_handle,
            )

            const [mediaAssetErrors, avatar] = await Promise.all([
                persistFacebookMediaAssets({
                    deps,
                    contentEnrichment,
                    media: completionMedia,
                }),
                (async () => {
                    if (
                        (!authorHandle && !avatarSourceUrl) ||
                        !avatarAssetPath
                    ) {
                        return { uploaded: false }
                    }

                    const avatarExists =
                        await deps.socialProfileAssetsWorkflow.hasStoredImageAssetPath(
                            {
                                deps,
                                assetPath: avatarAssetPath,
                            },
                        )

                    if (avatarExists) {
                        return { uploaded: false }
                    }

                    try {
                        await deps.socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources(
                            {
                                deps,
                                sourceUrls: [
                                    authorHandle
                                        ? deps.socialProfileAssetsWorkflow.buildUnavatarUrl(
                                              {
                                                  network: 'facebook',
                                                  handle: authorHandle,
                                              },
                                          )
                                        : undefined,
                                    avatarSourceUrl,
                                ],
                                assetPath: avatarAssetPath,
                            },
                        )
                        return { uploaded: true }
                    } catch (error) {
                        contentEnrichment.reportAsyncEnrichmentIssue({
                            backendSentry: deps.services.backendSentry,
                            error,
                            contentType: 'facebook',
                            stage: 'upload-avatar',
                            entityId: row.id,
                            userId: billingUserId ?? deps.userId,
                        })
                        return {
                            uploaded: false,
                            error: 'Failed to upload Facebook author avatar',
                        }
                    }
                })(),
            ])

            const completionErrors = [...awaitedErrors, ...mediaAssetErrors]
            if (avatar.error) completionErrors.push(avatar.error)
            if (summaryEnrichment.missingSummaries) {
                completionErrors.push(
                    'Facebook video summary enrichment is still incomplete',
                )
            }

            if (awaitedUpdated || summaryEnrichment.updated) {
                await deps.storage.pageInteractions.patchContentEntityMetadata({
                    contentEntityId: row.id,
                    patch: {
                        media: completionMedia,
                    },
                })
            }

            return buildFacebookOutput({
                rowId: row.id,
                metadata: {
                    ...awaitedMetadata,
                    media: completionMedia,
                },
                updated:
                    awaitedUpdated ||
                    summaryEnrichment.updated ||
                    avatar.uploaded ||
                    mediaAssetErrors.length > 0,
                success: true,
                message:
                    completionErrors.length > 0
                        ? completionErrors.join('; ')
                        : avatar.uploaded &&
                            requiredOutput.message?.startsWith('No-op:')
                          ? undefined
                          : requiredOutput.message,
                recoverableError:
                    completionErrors.length > 0
                        ? {
                              stage: 'facebook-media-enrichment',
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
}
