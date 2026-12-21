import { Logic } from '@app/common/features/core/logic/logic'
import type {
    LinkedInContentEntity,
    SocialPostMediaEntry,
    VideoMediaEntry,
} from '@app/common/features/page-interactions/types'
import { mapLinkedInMediaAssetIdDeterministic } from '@app/common/features/page-interactions/id-policy'
import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import type {
    SaveContentInput,
    SaveContentOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import type {
    FunctionHandlerDeps,
    LinkedInTranscribeMedia,
    LinkedInUploadRemoteImage,
} from '../../../functions/types'
import { reportAsyncEnrichmentIssue } from '../../../utils/async-enrichment-error-reporting'
import {
    createDeferredEnrichContentResult,
    type EnrichContentResult,
} from '../../../functions/utils/deferred-enrichment'
import {
    getLinkedInAuthorAvatarAssetPath,
    getLinkedInMediaAssetPath,
} from '../utils/image-assets'
import { getErrorMessage } from '../../../functions/utils/error-message'
import {
    buildLinkedInContentOutput,
    buildLinkedInProfileSaveEntity,
    getLinkedInTranscriptSourceCandidates,
    hasResolvedVideoTranscript,
    isMissingAudioProviderError,
    mapEmptyTranscriptSegments,
    mapTranscriptSegments,
    stripStoragePath,
    toLinkedInMetadata,
} from '../utils/linkedin-post-enrichment-metadata'

export type EnrichLinkedInContentInput = {
    entity_id?: string
    waitForEnrichment?: boolean
    skipMediaTranscription?: boolean
    processingRequestId?: string
}

type LinkedInPostImageMediaEntry = Extract<
    SocialPostMediaEntry,
    { type: 'image' }
>

type LinkedInPostMediaEnrichmentIssue = {
    stage:
        | 'download-linkedin-post-image'
        | 'analyze-linkedin-post-image'
        | 'download-linkedin-video-thumbnail'
        | 'transcribe-linkedin-video'
    message: string
}

type SaveContent = (input: SaveContentInput) => Promise<SaveContentOutput>

type EnrichmentRequest = {
    userId: string | null
    saveContent: SaveContent
    uploadRemoteImage: LinkedInUploadRemoteImage
    transcribeMedia: LinkedInTranscribeMedia
}

type LinkedInPostEnrichmentLogicDeps = {
    storage: Pick<
        FunctionHandlerDeps['storage'],
        'linkedIn' | 'pageInteractions'
    >
    services: Pick<FunctionHandlerDeps['services'], 'backendSentry'>
    hasStoredImageAssetPath: (assetPath: string) => Promise<boolean>
    uploadRemoteProfileImageAssetFromSources: (params: {
        sourceUrls: string[]
        assetPath: string
    }) => Promise<unknown>
    analyzeStoredImage: (path: string) => Promise<string | undefined>
}

export class LinkedInPostEnrichmentLogic extends Logic<
    LinkedInPostEnrichmentLogicDeps,
    Record<string, never>
> {
    constructor(deps: LinkedInPostEnrichmentLogicDeps) {
        super({ deps, initialState: {} })
    }

    /** Stores a post video's thumbnail in our image storage, keyed by `thumbnail.asset_id`. */
    private async storeLinkedInVideoThumbnail(params: {
        request: EnrichmentRequest
        entityId: string
        entry: Extract<SocialPostMediaEntry, { type: 'video' }>
        mediaIndex: number
    }): Promise<{
        entry: SocialPostMediaEntry
        updated: boolean
        issues: LinkedInPostMediaEnrichmentIssue[]
    }> {
        const thumbnail = params.entry.thumbnail
        const thumbnailUrl = thumbnail?.original_url?.trim()
        if (!thumbnail || !thumbnailUrl) {
            return { entry: params.entry, updated: false, issues: [] }
        }

        const assetId =
            thumbnail.asset_id?.trim() ||
            (await mapLinkedInMediaAssetIdDeterministic({
                contentEntityId: params.entityId,
                index: params.mediaIndex,
                type: 'video-thumbnail',
            }))
        const assetPath = getLinkedInMediaAssetPath(assetId)
        const nextEntry: SocialPostMediaEntry = {
            ...params.entry,
            thumbnail: { ...thumbnail, asset_id: assetId },
        }

        if (await this.deps.hasStoredImageAssetPath(assetPath)) {
            return {
                entry: nextEntry,
                updated: thumbnail.asset_id !== assetId,
                issues: [],
            }
        }

        try {
            await params.request.uploadRemoteImage({
                sourceUrl: thumbnailUrl,
                storagePath: `images/${assetPath}`,
                contentType: 'linkedin',
                entityId: params.entityId,
                userId: params.request.userId ?? undefined,
                optimizeStage: 'optimize-linkedin-video-thumbnail',
                fetchFailureMessage: 'LinkedIn video thumbnail fetch failed',

                extras: { mediaIndex: params.mediaIndex },
            })
        } catch (error) {
            reportAsyncEnrichmentIssue({
                backendSentry: this.deps.services.backendSentry,
                error,
                contentType: 'linkedin',
                stage: 'download-linkedin-video-thumbnail',
                entityId: params.entityId,
                userId: params.request.userId,
                extras: {
                    mediaIndex: params.mediaIndex,
                    originalUrl: thumbnailUrl,
                    assetId,
                    assetPath,
                },
            })
            return {
                entry: params.entry,
                updated: false,
                issues: [
                    {
                        stage: 'download-linkedin-video-thumbnail',
                        message: `LinkedIn video thumbnail download failed for media ${params.mediaIndex}: ${await getErrorMessage(error)}`,
                    },
                ],
            }
        }

        return { entry: nextEntry, updated: true, issues: [] }
    }

    private async ensureLinkedInProfileSaved(params: {
        request: EnrichmentRequest
        metadata: Partial<LinkedInContentEntity>
    }): Promise<boolean> {
        const profile = buildLinkedInProfileSaveEntity(params.metadata)
        if (!profile) {
            return false
        }

        const saveResult = await params.request.saveContent({
            data: profile,
            skipUserLibrary: true,
            skipBilling: true,
        })

        return saveResult.isNew
    }

    private async enrichLinkedInAuthorAvatar(params: {
        userId: string | null
        metadata: Partial<LinkedInContentEntity>
        entityId: string
    }): Promise<boolean> {
        const authorHandle = params.metadata.author_handle?.trim()
        const authorAvatarUrl = params.metadata.author_avatar_url?.trim()
        if (!authorHandle || !authorAvatarUrl) {
            return false
        }

        const assetPath = getLinkedInAuthorAvatarAssetPath(authorHandle)
        if (await this.deps.hasStoredImageAssetPath(assetPath)) {
            return false
        }

        try {
            await this.deps.uploadRemoteProfileImageAssetFromSources({
                sourceUrls: [authorAvatarUrl],
                assetPath,
            })
            return true
        } catch (error) {
            reportAsyncEnrichmentIssue({
                backendSentry: this.deps.services.backendSentry,
                error,
                contentType: 'linkedin',
                stage: 'download-linkedin-author-avatar',
                entityId: params.entityId,
                userId: params.userId,
                extras: {
                    authorHandle,
                    authorAvatarUrl,
                    assetPath,
                },
            })
            return false
        }
    }

    private async enrichLinkedInPostMedia(params: {
        request: EnrichmentRequest
        entityId: string
        media: SocialPostMediaEntry[]
    }): Promise<{
        media: SocialPostMediaEntry[]
        updated: boolean
        issues: LinkedInPostMediaEnrichmentIssue[]
    }> {
        const results = await Promise.all(
            params.media.map(async (entry, mediaIndex) => {
                if (entry.type === 'video') {
                    return this.storeLinkedInVideoThumbnail({
                        request: params.request,
                        entityId: params.entityId,
                        entry,
                        mediaIndex,
                    })
                }
                if (entry.type !== 'image' || !entry.original_url?.trim()) {
                    return {
                        entry: stripStoragePath(entry),
                        updated: false,
                        issues: [],
                    }
                }

                const existingAssetId = entry.asset_id?.trim()
                const assetId =
                    existingAssetId ||
                    (await mapLinkedInMediaAssetIdDeterministic({
                        contentEntityId: params.entityId,
                        index: mediaIndex,
                        type: entry.type,
                    }))
                const assetPath = getLinkedInMediaAssetPath(assetId)
                const storagePath = `images/${assetPath}`
                const {
                    storage_path: _storagePath,
                    ...entryWithoutStoragePath
                } = entry
                const nextEntry: LinkedInPostImageMediaEntry = {
                    ...entryWithoutStoragePath,
                    asset_id: assetId,
                }
                const describeStoredEntry = async (
                    updatedBeforeAnalysis: boolean,
                ): Promise<{
                    entry: LinkedInPostImageMediaEntry
                    updated: boolean
                    issues: LinkedInPostMediaEnrichmentIssue[]
                }> => {
                    try {
                        const describedEntry =
                            await this.enrichLinkedInPostImageDescription({
                                userId: params.request.userId,
                                entry: nextEntry,
                                storagePath,
                                mediaIndex,
                                entityId: params.entityId,
                                assetId,
                                originalUrl: entry.original_url,
                            })
                        return {
                            entry: describedEntry,
                            updated:
                                updatedBeforeAnalysis ||
                                describedEntry.description !==
                                    nextEntry.description,
                            issues: [],
                        }
                    } catch (error) {
                        return {
                            entry: nextEntry,
                            updated: updatedBeforeAnalysis,
                            issues: [
                                {
                                    stage: 'analyze-linkedin-post-image',
                                    message: `LinkedIn post image analysis failed for media ${mediaIndex}: ${await getErrorMessage(error)}`,
                                },
                            ],
                        }
                    }
                }

                if (await this.deps.hasStoredImageAssetPath(assetPath)) {
                    return describeStoredEntry(
                        entry.asset_id !== nextEntry.asset_id ||
                            entry.storage_path != null,
                    )
                }

                try {
                    await params.request.uploadRemoteImage({
                        sourceUrl: entry.original_url,
                        storagePath,
                        contentType: 'linkedin',
                        entityId: params.entityId,
                        userId: params.request.userId ?? undefined,
                        optimizeStage: 'optimize-linkedin-post-image',
                        fetchFailureMessage: 'LinkedIn post image fetch failed',

                        extras: { mediaIndex },
                    })
                } catch (error) {
                    reportAsyncEnrichmentIssue({
                        backendSentry: this.deps.services.backendSentry,
                        error,
                        contentType: 'linkedin',
                        stage: 'download-linkedin-post-image',
                        entityId: params.entityId,
                        userId: params.request.userId,
                        extras: {
                            mediaIndex,
                            originalUrl: entry.original_url,
                            assetId,
                            assetPath,
                        },
                    })
                    return {
                        entry: stripStoragePath(entry),
                        updated: false,
                        issues: [
                            {
                                stage: 'download-linkedin-post-image' as const,
                                message: `LinkedIn post image download failed for media ${mediaIndex}: ${await getErrorMessage(error)}`,
                            },
                        ],
                    }
                }

                return describeStoredEntry(true)
            }),
        )

        return {
            media: results.map((result) => result.entry),
            updated: results.some((result) => result.updated),
            issues: results.flatMap((result) => result.issues),
        }
    }

    private async enrichLinkedInPostImageDescription(params: {
        userId: string | null
        entry: LinkedInPostImageMediaEntry
        storagePath: string
        mediaIndex: number
        entityId: string
        assetId: string
        originalUrl?: string
    }): Promise<LinkedInPostImageMediaEntry> {
        if (params.entry.description?.trim()) {
            return params.entry
        }

        try {
            const description = await this.deps.analyzeStoredImage(
                params.storagePath,
            )

            if (!description) {
                throw new Error(
                    'LinkedIn post image analysis returned no content',
                )
            }

            return {
                ...params.entry,
                description,
            }
        } catch (error) {
            reportAsyncEnrichmentIssue({
                backendSentry: this.deps.services.backendSentry,
                error,
                contentType: 'linkedin',
                stage: 'analyze-linkedin-post-image',
                entityId: params.entityId,
                userId: params.userId,
                extras: {
                    mediaIndex: params.mediaIndex,
                    originalUrl: params.originalUrl,
                    assetId: params.assetId,
                    storagePath: params.storagePath,
                },
            })
            throw error
        }
    }

    private async enrichLinkedInVideoTranscripts(params: {
        request: Pick<EnrichmentRequest, 'userId' | 'transcribeMedia'>
        entityId: string
        media: SocialPostMediaEntry[]
        processingRequestId?: string
    }): Promise<{
        media: SocialPostMediaEntry[]
        updated: boolean
        issues: LinkedInPostMediaEnrichmentIssue[]
    }> {
        let updated = false
        const issues: LinkedInPostMediaEnrichmentIssue[] = []

        const media = await Promise.all(
            params.media.map(async (entry, mediaIndex) => {
                if (
                    entry.type !== 'video' ||
                    hasResolvedVideoTranscript(entry) ||
                    entry.transcript_status === 'empty' ||
                    entry.transcript_status === 'unavailable'
                ) {
                    return entry
                }

                const candidateUrls =
                    getLinkedInTranscriptSourceCandidates(entry)
                if (candidateUrls.length === 0) {
                    return entry
                }

                // Progress media keys follow the order of video entries in stored `media`.
                const mediaKey = String(
                    params.media
                        .slice(0, mediaIndex)
                        .filter((item) => item.type === 'video').length,
                )

                try {
                    const transcriptionResult =
                        await params.request.transcribeMedia({
                            urls: candidateUrls,
                            mediaDurationMs:
                                typeof entry.duration === 'number'
                                    ? entry.duration * 1000
                                    : undefined,
                            billing: params.request.userId
                                ? {
                                      userId: params.request.userId,
                                      action: 'linkedin_initial_transcription',
                                      details: {
                                          contentEntityId: params.entityId,
                                          mediaIndex,
                                          videoUrl: entry.original_url,
                                          videoThumbnailUrl:
                                              entry.thumbnail?.original_url,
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
                            mapResult: mapTranscriptSegments,
                        })

                    if (transcriptionResult?.status === 'success') {
                        const transcript = transcriptionResult.mappedResult
                        if (!transcript) {
                            return entry
                        }

                        updated = true
                        return {
                            ...entry,
                            audio_url: transcriptionResult.usedUrl,
                            transcript,
                        }
                    }

                    const emptyTranscription =
                        transcriptionResult?.transcription
                    if (!emptyTranscription) {
                        return entry
                    }

                    const transcriptStatus: VideoMediaEntry['transcript_status'] =
                        isMissingAudioProviderError(emptyTranscription)
                            ? 'unavailable'
                            : 'empty'

                    updated = true
                    return {
                        ...entry,
                        ...(transcriptionResult?.usedUrl
                            ? { audio_url: transcriptionResult.usedUrl }
                            : {}),
                        transcript:
                            mapEmptyTranscriptSegments(emptyTranscription),
                        transcript_status: transcriptStatus,
                    }
                } catch (error) {
                    reportAsyncEnrichmentIssue({
                        backendSentry: this.deps.services.backendSentry,
                        error,
                        contentType: 'linkedin',
                        stage: 'transcribe-linkedin-video',
                        entityId: params.entityId,
                        userId: params.request.userId,
                        extras: {
                            mediaIndex,
                            candidateUrlCount: candidateUrls.length,
                            candidateUrls: candidateUrls.join('\n'),
                        },
                    })
                    issues.push({
                        stage: 'transcribe-linkedin-video',
                        message: `LinkedIn video transcription failed for media ${mediaIndex}`,
                    })
                    return entry
                }
            }),
        )

        return { media, updated, issues }
    }

    async enrichLinkedInContent(
        payload: EnrichLinkedInContentInput,
        request: EnrichmentRequest,
    ): Promise<EnrichContentResult> {
        const entityId = payload.entity_id?.trim()
        if (!entityId) {
            return {
                success: true,
                updated: false,
                message: 'No-op: missing entity_id',
            }
        }

        const row = await this.deps.storage.linkedIn.getContentEntity(entityId)

        if (!row || row.type !== 'linkedin') {
            return {
                success: true,
                updated: false,
                message: 'No-op: LinkedIn post entity not found',
            }
        }

        const metadata = toLinkedInMetadata(row.metadata)
        const postMedia = (
            Array.isArray(metadata.media) ? metadata.media : []
        ).filter(
            (entry): entry is SocialPostMediaEntry =>
                entry.type === 'image' || entry.type === 'video',
        )

        const mediaWithStoredImages = await this.enrichLinkedInPostMedia({
            request,
            entityId: row.id,
            media: postMedia,
        })
        const enriched = payload.skipMediaTranscription
            ? { media: mediaWithStoredImages.media, updated: false, issues: [] }
            : await this.enrichLinkedInVideoTranscripts({
                  request,
                  entityId: row.id,
                  media: mediaWithStoredImages.media,
                  processingRequestId: payload.processingRequestId,
              })
        const nextMetadata: Partial<LinkedInContentEntity> = {
            ...metadata,
            ...(postMedia.length > 0 ? { media: enriched.media } : {}),
        }

        if (mediaWithStoredImages.updated || enriched.updated) {
            await this.deps.storage.pageInteractions.patchContentEntityMetadata(
                {
                    contentEntityId: row.id,
                    patch: { media: enriched.media },
                },
            )
        }

        const updated = mediaWithStoredImages.updated || enriched.updated
        const issues = [...mediaWithStoredImages.issues, ...enriched.issues]
        const recoverableError =
            issues.length > 0
                ? {
                      stage: issues[0].stage,
                      message: issues.map((issue) => issue.message).join('; '),
                  }
                : undefined

        const requiredResult = buildLinkedInContentOutput({
            rowId: row.id,
            metadata: nextMetadata,
            updated,
            message: updated
                ? undefined
                : 'No-op: linkedin post already enriched',
            recoverableError,
            includeEntity: payload.waitForEnrichment,
        })

        return createDeferredEnrichContentResult({
            requiredResult,
            backgroundResult: Promise.all([
                this.ensureLinkedInProfileSaved({ request, metadata }),
                this.enrichLinkedInAuthorAvatar({
                    userId: request.userId,
                    metadata,
                    entityId: row.id,
                }),
            ]).then(([profileUpdated, avatarUpdated]) => ({
                ...requiredResult,
                updated: updated || profileUpdated || avatarUpdated,
            })),
        })
    }
}
