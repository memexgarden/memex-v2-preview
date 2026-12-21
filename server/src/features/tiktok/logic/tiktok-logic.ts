import type { FunctionHandlerDeps } from '../../../functions/types'
import type {
    TiktokContentEntity,
    ImageMediaEntry,
} from '@app/common/features/page-interactions/types'
import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import {
    extractPrimaryTiktokVideoEntry,
    normalizeTiktokMediaEntries,
} from '@app/common/features/tiktok/utils/media'
import { mediaEntryHasTranscript } from '@app/common/features/content-bodies/utils'
import {
    getTiktokAvatarAssetPath,
    getTiktokMediaAssetPath,
} from '../utils/asset-paths'
import type {
    EnrichTiktokContentInput,
    GetTiktokVideoCoreDataOptions,
    TiktokEnrichmentWorkflow,
} from '../types'
import { normalizeSocialAccountHandle } from '@app/common/features/social/utils/profile-assets'
import { reportAsyncEnrichmentIssue } from '../../../utils/async-enrichment-error-reporting'
import {
    createDeferredEnrichContentResult,
    type EnrichContentResult,
    type RecoverableEnrichContentOutput,
} from '../../../functions/utils/deferred-enrichment'

import { analyzeTiktokMedia } from './analyze-tiktok-media'

type TiktokEnrichmentDeps = Pick<
    FunctionHandlerDeps,
    | 'storage'
    | 'services'
    | 'imageAnalysisWorkflow'
    | 'videoSummaryWorkflow'
    | 'contentSummaryWorkflow'
    | 'contentBillingWorkflow'
    | 'contentProcessingWorkflow'
    | 'socialProfileAssetsWorkflow'
>

function toTiktokMetadata(metadata: unknown): Partial<TiktokContentEntity> {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return {}
    }

    return metadata as Partial<TiktokContentEntity>
}

function needsTiktokCoreData(metadata: Partial<TiktokContentEntity>): boolean {
    const primaryVideo = extractPrimaryTiktokVideoEntry(metadata)
    const author = metadata.author

    return (
        !(metadata.description?.trim().length ?? 0) ||
        !primaryVideo?.original_url?.trim().length ||
        !primaryVideo?.audio_url?.trim().length ||
        !primaryVideo?.thumbnail?.original_url?.trim().length ||
        !author?.id?.trim().length ||
        !author?.key?.trim().length ||
        !author?.nickname?.trim().length ||
        !author?.avatarMedium?.trim().length ||
        !author?.uniqueId?.trim().length
    )
}

function needsTiktokTranscript(
    metadata: Partial<TiktokContentEntity>,
): boolean {
    const primaryVideo = extractPrimaryTiktokVideoEntry(metadata)

    return (
        !!(
            primaryVideo?.audio_url?.trim().length ||
            primaryVideo?.original_url?.trim().length
        ) && !mediaEntryHasTranscript(primaryVideo)
    )
}

function buildTiktokOutput(params: {
    rowId: string
    externalId: string | null
    metadata: Partial<TiktokContentEntity>
    updated: boolean
    success?: boolean
    message?: string
    includeEntity?: boolean
    recoverableError?: RecoverableEnrichContentOutput['recoverableError']
}): RecoverableEnrichContentOutput {
    return {
        success: params.success ?? true,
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
                      type: 'tiktok',
                  } as TiktokContentEntity,
              }
            : {}),
    }
}

async function uploadTiktokRemoteAsset(params: {
    deps: TiktokEnrichmentDeps
    sourceUrl: string
    assetPath: string
}): Promise<void> {
    const asset = await params.deps.services.tiktok.fetchRemoteAsset(
        params.sourceUrl,
    )
    await params.deps.storage.tiktok.uploadImageAsset({
        assetPath: params.assetPath,
        bytes: asset.bytes,
        contentType: asset.contentType,
    })
}

async function persistTiktokImages(params: {
    deps: TiktokEnrichmentDeps
    userId: string | null
    media: TiktokContentEntity['media']
}): Promise<string[]> {
    const errors: string[] = []

    await Promise.all(
        params.media.map(async (entry) => {
            const images: ImageMediaEntry[] =
                entry.type === 'image'
                    ? [entry]
                    : entry.thumbnail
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

                    const assetPath = getTiktokMediaAssetPath(image.asset_id)
                    const assetExists =
                        await params.deps.socialProfileAssetsWorkflow.hasStoredImageAssetPath(
                            {
                                deps: params.deps,
                                assetPath,
                            },
                        )

                    if (!assetExists) {
                        try {
                            await uploadTiktokRemoteAsset({
                                deps: params.deps,
                                sourceUrl: image.original_url,
                                assetPath,
                            })
                        } catch (error) {
                            errors.push(
                                `Failed to upload TikTok image asset ${image.asset_id}: ${
                                    error instanceof Error
                                        ? error.message
                                        : String(error)
                                }`,
                            )
                            reportAsyncEnrichmentIssue({
                                backendSentry:
                                    params.deps.services.backendSentry,
                                error,
                                contentType: 'tiktok',
                                stage: 'upload-image',
                                userId: params.userId,
                                extras: {
                                    assetId: image.asset_id,
                                },
                            })
                        }
                    }
                }),
            )
        }),
    )

    return errors
}

export class TiktokLogic implements TiktokEnrichmentWorkflow {
    constructor(
        private readonly deps: TiktokEnrichmentDeps & {
            fetchVideoCoreData: (
                videoId: string,
                options?: GetTiktokVideoCoreDataOptions,
            ) => Promise<TiktokContentEntity>
            selfHosted: boolean
        },
    ) {}

    async enrichTiktokContent(
        payload: EnrichTiktokContentInput,
        userId: string | null,
    ): Promise<EnrichContentResult> {
        const deps = this.deps
        const entityId = payload.entity_id?.trim()
        if (!entityId) {
            return {
                success: true,
                updated: false,
                message: 'No-op: missing entity_id',
            }
        }

        const row = await deps.storage.tiktok.getContentEntity(entityId)

        if (!row || row.type !== 'tiktok') {
            return {
                success: true,
                updated: false,
                message: 'No-op: TikTok entity not found',
            }
        }

        const metadata = toTiktokMetadata(row.metadata)
        const currentMedia = normalizeTiktokMediaEntries(metadata)
        const savedVideo = currentMedia.find((entry) => entry.type === 'video')
        const savedDuration =
            savedVideo?.duration ?? (savedVideo?.duration_ms ?? 0) / 1000
        const shouldFetchCoreData = needsTiktokCoreData(metadata)
        const shouldFetchTranscript = needsTiktokTranscript(metadata)

        const enrichedCoreData =
            row.external_id && (shouldFetchCoreData || shouldFetchTranscript)
                ? await deps.fetchVideoCoreData(row.external_id, {
                      existingEntity: metadata,
                      fetchTranscript:
                          shouldFetchTranscript || shouldFetchCoreData,
                      uploadCoverAsset: false,
                      billingUserId:
                          payload.skipBilling === true ||
                          (savedDuration > 0 && !deps.selfHosted)
                              ? null
                              : await deps.contentBillingWorkflow.resolveBillingUserIdForEntity(
                                    {
                                        deps: { userId },
                                        rowUserId: row.user_id,
                                    },
                                ),
                  })
                : { ...metadata, media: currentMedia }

        const refreshedMedia = normalizeTiktokMediaEntries(enrichedCoreData)
        // The transcript fetch rebuilds the video from its playback URLs.
        // Keep the source duration for subsequent saves of this shared item.
        const refreshedVideo = refreshedMedia.find(
            (entry) => entry.type === 'video',
        )
        if (refreshedVideo && savedDuration > 0) {
            refreshedVideo.duration = savedDuration
        }
        const mediaAnalysis = await analyzeTiktokMedia({
            deps,
            userId,
            media: refreshedMedia,
            entityId: row.id,
        })
        const media = mediaAnalysis.media
        const mediaUpdated =
            mediaAnalysis.updated ||
            JSON.stringify(currentMedia) !== JSON.stringify(media)

        const descriptionUpdated =
            (metadata.description ?? '') !==
            (enrichedCoreData.description ?? '')
        let nextAuthor =
            JSON.stringify(metadata.author ?? null) !==
            JSON.stringify(enrichedCoreData.author ?? null)
                ? enrichedCoreData.author
                : metadata.author
        let authorUpdated =
            JSON.stringify(metadata.author ?? null) !==
            JSON.stringify(nextAuthor ?? null)
        const currentAuthor = nextAuthor
        const authorHandle =
            normalizeSocialAccountHandle(currentAuthor?.uniqueId) ??
            normalizeSocialAccountHandle(currentAuthor?.key) ??
            normalizeSocialAccountHandle(currentAuthor?.id)
        const expectedAvatarPath =
            authorHandle != null
                ? getTiktokAvatarAssetPath(authorHandle)
                : undefined

        if (
            expectedAvatarPath &&
            currentAuthor &&
            currentAuthor.avatarImg !== expectedAvatarPath
        ) {
            nextAuthor = {
                ...currentAuthor,
                avatarImg: expectedAvatarPath,
            }
            authorUpdated = true
        }

        const awaitedMetadata: Partial<TiktokContentEntity> = {
            ...metadata,
            ...(descriptionUpdated
                ? { description: enrichedCoreData.description }
                : {}),
            ...(authorUpdated && nextAuthor ? { author: nextAuthor } : {}),
            media,
        }
        const hasDeferredVideoSummaryWork =
            deps.videoSummaryWorkflow.hasMissingVideoMediaSummaries(media)

        if (
            !mediaUpdated &&
            !authorUpdated &&
            !descriptionUpdated &&
            !hasDeferredVideoSummaryWork &&
            mediaAnalysis.errors.length === 0
        ) {
            return buildTiktokOutput({
                rowId: row.id,
                externalId: row.external_id,
                metadata: awaitedMetadata,
                updated: false,
                message: needsTiktokCoreData(metadata)
                    ? 'No-op: TikTok enrichment unavailable'
                    : 'No-op: TikTok already enriched',
                includeEntity: payload.waitForEnrichment,
            })
        }

        const requiredOutput = buildTiktokOutput({
            rowId: row.id,
            externalId: row.external_id,
            metadata: awaitedMetadata,
            updated:
                mediaUpdated ||
                authorUpdated ||
                descriptionUpdated ||
                hasDeferredVideoSummaryWork,
            message:
                mediaAnalysis.errors.length > 0
                    ? mediaAnalysis.errors.join('; ')
                    : undefined,
            recoverableError:
                mediaAnalysis.errors.length > 0
                    ? {
                          stage: 'tiktok-media-enrichment',
                          message: mediaAnalysis.errors.join('; '),
                      }
                    : undefined,
            includeEntity: payload.waitForEnrichment,
        })

        const requiredPromise = (async (): Promise<EnrichContentOutput> => {
            await deps.storage.pageInteractions.patchContentEntityMetadata({
                contentEntityId: row.id,
                patch: {
                    media,
                    ...(descriptionUpdated
                        ? { description: enrichedCoreData.description }
                        : {}),
                    ...(authorUpdated && nextAuthor
                        ? { author: nextAuthor }
                        : {}),
                },
            })

            return requiredOutput
        })()

        const backgroundPromise = (async (): Promise<EnrichContentOutput> => {
            await requiredPromise
            const summaryEnrichment =
                await deps.videoSummaryWorkflow.enrichVideoMediaSummaries({
                    contentSummaryWorkflow: deps.contentSummaryWorkflow,
                    contentBodies: deps.storage.contentBodies,
                    userId,
                    media,
                    onError: async (error, context) => {
                        reportAsyncEnrichmentIssue({
                            backendSentry: deps.services.backendSentry,
                            error,
                            contentType: 'tiktok',
                            stage: 'generate-video-summary',
                            entityId: row.id,
                            userId,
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
            const imageAssetErrors = await persistTiktokImages({
                deps,
                userId,
                media: completionMedia,
            })

            let avatarUploaded = false
            if (expectedAvatarPath && authorHandle) {
                const avatarExists =
                    await deps.socialProfileAssetsWorkflow.hasStoredImageAssetPath(
                        {
                            deps,
                            assetPath: expectedAvatarPath,
                        },
                    )

                if (!avatarExists) {
                    try {
                        await deps.socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources(
                            {
                                deps,
                                sourceUrls: [
                                    deps.socialProfileAssetsWorkflow.buildUnavatarUrl(
                                        {
                                            network: 'tiktok',
                                            handle: authorHandle,
                                        },
                                    ),
                                    currentAuthor?.avatarMedium,
                                ],
                                assetPath: expectedAvatarPath,
                            },
                        )
                        avatarUploaded = true
                    } catch (avatarError) {
                        deps.services.logger.error(
                            'Failed to upload TikTok avatar image',
                            { error: avatarError },
                        )
                    }
                }
            }

            await deps.storage.pageInteractions.patchContentEntityMetadata({
                contentEntityId: row.id,
                patch: {
                    media: completionMedia,
                    ...(descriptionUpdated
                        ? { description: enrichedCoreData.description }
                        : {}),
                    ...(authorUpdated && nextAuthor
                        ? { author: nextAuthor }
                        : {}),
                },
            })

            const completionErrors: string[] = [
                ...mediaAnalysis.errors,
                ...imageAssetErrors,
            ]
            if (summaryEnrichment.missingSummaries) {
                completionErrors.push(
                    'TikTok video summary enrichment is still incomplete',
                )
            }

            return buildTiktokOutput({
                rowId: row.id,
                externalId: row.external_id,
                metadata: {
                    ...awaitedMetadata,
                    media: completionMedia,
                },
                updated:
                    mediaUpdated ||
                    summaryEnrichment.updated ||
                    avatarUploaded ||
                    authorUpdated ||
                    descriptionUpdated ||
                    imageAssetErrors.length > 0,
                message:
                    completionErrors.length > 0
                        ? completionErrors.join('; ')
                        : undefined,
                success: true,
                recoverableError:
                    completionErrors.length > 0
                        ? {
                              stage: 'tiktok-media-enrichment',
                              message: completionErrors.join('; '),
                          }
                        : undefined,
            })
        })()

        if (!payload.waitForEnrichment) {
            return backgroundPromise
        }

        return createDeferredEnrichContentResult({
            requiredResult: requiredPromise,
            backgroundResult: backgroundPromise,
        })
    }
}
