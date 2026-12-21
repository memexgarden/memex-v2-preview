import { Logic } from '@app/common/features/core/logic/logic'
import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import type {
    AvatarMediaEntry,
    InstagramContentEntity,
    InstagramProfileContentEntity,
} from '@app/common/features/page-interactions/types'
import type {
    SaveContentInput,
    SaveContentOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import type {
    FunctionHandlerDeps,
    SocialSaveWorkflow,
} from '../../../functions/types'
import {
    createDeferredEnrichContentResult,
    type EnrichContentResult,
} from '../../../functions/utils/deferred-enrichment'
import { reportAsyncEnrichmentIssue } from '../../../utils/async-enrichment-error-reporting'
import { CLIENT_ACTION_MIN_START_USAGE_MICROS } from '@app/common/features/entitlements/constants'
import type {
    InstagramAnalyzableMedia,
    InstagramMediaPersistenceInput,
} from '../types'
import type { InstagramContentRow } from '../storage'
import {
    buildInstagramOutput,
    buildInstagramProfileSaveInput,
    resolveLegacyInstagramPost,
    toInstagramMetadata,
    toInstagramProfileMetadata,
} from '../utils/instagram-enrichment-metadata'

export type EnrichInstagramContentInput = {
    entity_id?: string
    reason?: string
    waitForEnrichment?: boolean
    skipBilling?: boolean
    processingRequestId?: string
}

type SaveContent = (input: SaveContentInput) => Promise<SaveContentOutput>

type InstagramEnrichmentLogicDeps = {
    storage: Pick<
        FunctionHandlerDeps['storage'],
        'instagram' | 'pageInteractions'
    >
    services: Pick<
        FunctionHandlerDeps['services'],
        'openRouter' | 'backendSentry'
    >
    getAvatarAssetPath: (handle: string) => string
    getInstagramPostData: SocialSaveWorkflow['getInstagramPostData']
    getInstagramProfileData: SocialSaveWorkflow['getInstagramProfileData']
    persistInstagramImages: (
        params: InstagramMediaPersistenceInput,
    ) => Promise<string[]>
    analyzeRemoteImage: (sourceUrl: string) => Promise<string | undefined>
    hasUsageBalanceToStartStep: (
        userId: string,
        requiredUsageMicros: number,
    ) => Promise<boolean>
    insufficientCreditsMessage: string
    resolveBillingUserId: (params: {
        userId: string | null
        rowUserId?: string | null
    }) => Promise<string | null>
    hasMissingVideoMediaSummaries: (
        media: InstagramContentEntity['media'],
    ) => boolean
    enrichVideoMediaSummaries: (params: {
        userId: string | null
        media: InstagramContentEntity['media']
        onError: (
            error: unknown,
            context: { mediaIndex: number; language: string },
        ) => Promise<void>
    }) => Promise<{
        updated: boolean
        media: InstagramContentEntity['media']
    }>
    recordSummaryAiConnectionUnavailable: (params: {
        requestId?: string
        contentEntityId: string
        error: unknown
    }) => Promise<void>
}

export class InstagramEnrichmentLogic extends Logic<
    InstagramEnrichmentLogicDeps,
    Record<string, never>
> {
    constructor(deps: InstagramEnrichmentLogicDeps) {
        super({ deps, initialState: {} })
    }

    private async analyzeImages(params: {
        callerId: string | null
        entityId: string
        contentType: 'instagram' | 'instagramProfile'
        media: InstagramAnalyzableMedia[]
        userId?: string | null
    }): Promise<{
        media: InstagramAnalyzableMedia[]
        updated: boolean
        errors: string[]
    }> {
        if (!this.deps.services.openRouter) {
            return { media: params.media, updated: false, errors: [] }
        }

        let updated = false
        const errors: string[] = []

        const media = await Promise.all(
            params.media.map(async (entry) => {
                if (entry.type === 'video') {
                    const image = entry.thumbnail

                    if (
                        !image?.original_url?.trim() ||
                        image.description?.trim()
                    ) {
                        return entry
                    }

                    try {
                        const description = await this.deps.analyzeRemoteImage(
                            image.original_url,
                        )
                        if (!description) {
                            return entry
                        }

                        updated = true
                        return {
                            ...entry,
                            thumbnail: {
                                ...image,
                                description,
                            },
                        }
                    } catch (error) {
                        errors.push(
                            `Failed to analyze Instagram image ${image.asset_id ?? image.original_url}: ${
                                error instanceof Error
                                    ? error.message
                                    : String(error)
                            }`,
                        )
                        reportAsyncEnrichmentIssue({
                            backendSentry: this.deps.services.backendSentry,
                            error,
                            contentType: params.contentType,
                            stage: 'analyze-image',
                            entityId: params.entityId,
                            userId: params.userId ?? params.callerId,
                            extras: {
                                assetId: image.asset_id,
                            },
                        })
                        return entry
                    }
                }

                if (entry.type !== 'image' && entry.type !== 'avatar') {
                    return entry
                }

                if (!entry.original_url?.trim() || entry.description?.trim()) {
                    return entry
                }

                try {
                    const description = await this.deps.analyzeRemoteImage(
                        entry.original_url,
                    )
                    if (!description) {
                        return entry
                    }

                    updated = true
                    return {
                        ...entry,
                        description,
                    }
                } catch (error) {
                    errors.push(
                        `Failed to analyze Instagram image ${entry.asset_id ?? entry.original_url}: ${
                            error instanceof Error
                                ? error.message
                                : String(error)
                        }`,
                    )
                    reportAsyncEnrichmentIssue({
                        backendSentry: this.deps.services.backendSentry,
                        error,
                        contentType: params.contentType,
                        stage: 'analyze-image',
                        entityId: params.entityId,
                        userId: params.userId ?? params.callerId,
                        extras: {
                            assetId: entry.asset_id,
                        },
                    })
                    return entry
                }
            }),
        )

        return { media, updated, errors }
    }

    private async ensureInstagramProfileSaved(params: {
        saveContent: SaveContent
        metadata: Partial<InstagramContentEntity>
    }): Promise<string | undefined> {
        const authorHandle = params.metadata.author_handle?.trim()
        if (!authorHandle) {
            return undefined
        }
        const avatarAssetPath = this.deps.getAvatarAssetPath(authorHandle)

        const saveResult = await params.saveContent(
            buildInstagramProfileSaveInput({
                metadata: params.metadata,
                authorHandle,
                avatarAssetPath,
            }),
        )

        const entity = saveResult.entity as { id?: string }
        return entity.id
    }

    private async enrichInstagramPost(
        row: InstagramContentRow,
        payload: EnrichInstagramContentInput,
        request: { userId: string | null; saveContent: SaveContent },
    ): Promise<EnrichContentResult> {
        const metadata = toInstagramMetadata(row.metadata)
        const skipBilling = payload.skipBilling === true
        const legacyPost = resolveLegacyInstagramPost({
            externalId: row.external_id,
        })
        const canonicalExternalShortcode = /^[A-Za-z0-9_-]+$/.test(
            row.external_id?.trim() ?? '',
        )
            ? row.external_id?.trim()
            : undefined
        const needsCoreData =
            payload.reason === 'instagram-backfill-force-refresh' ||
            !metadata.caption?.trim() ||
            !metadata.author_handle?.trim() ||
            !Array.isArray(metadata.media) ||
            metadata.media.length === 0
        const refreshShortcode =
            legacyPost?.shortcode ??
            canonicalExternalShortcode ??
            metadata.shortcode?.trim()
        if (needsCoreData && !refreshShortcode) {
            throw new Error(
                `Unable to resolve Instagram post URL for entity ${row.id}`,
            )
        }
        const enrichedCoreData =
            needsCoreData && refreshShortcode
                ? await this.deps.getInstagramPostData({
                      shortcode: refreshShortcode,
                      kind:
                          legacyPost?.kind ??
                          metadata.instagram_kind ??
                          undefined,
                      sourceUrl: metadata.url ?? legacyPost?.sourceUrl,
                      existingEntity: metadata,
                  })
                : ({
                      ...metadata,
                      id: row.id,
                      type: 'instagram',
                      external_id:
                          row.external_id ?? metadata.external_id ?? '',
                      media: metadata.media ?? [],
                  } as InstagramContentEntity)

        let media = enrichedCoreData.media ?? []
        const billingUserId =
            !skipBilling && media.length > 0
                ? await this.deps.resolveBillingUserId({
                      userId: request.userId,
                      rowUserId: row.user_id,
                  })
                : null

        if (
            billingUserId &&
            !(await this.deps.hasUsageBalanceToStartStep(
                billingUserId,
                CLIENT_ACTION_MIN_START_USAGE_MICROS,
            ))
        ) {
            return buildInstagramOutput({
                rowId: row.id,
                type: 'instagram',
                metadata: {
                    ...metadata,
                    ...enrichedCoreData,
                    media,
                },
                updated: false,
                success: true,
                message: this.deps.insufficientCreditsMessage,
                includeEntity: payload.waitForEnrichment,
            })
        }

        const analysis = await this.analyzeImages({
            callerId: request.userId,
            entityId: row.id,
            contentType: 'instagram',
            media,
            userId: billingUserId ?? row.user_id,
        })

        media = media.map((entry, index) => {
            const analyzed = analysis.media[index]
            if (!analyzed) {
                return entry
            }
            if (entry.type === 'video' && analyzed.type === 'video') {
                return {
                    ...entry,
                    thumbnail: analyzed.thumbnail ?? entry.thumbnail,
                }
            }
            return analyzed as InstagramContentEntity['media'][number]
        })

        let profileContentId: string | undefined
        try {
            profileContentId = await this.ensureInstagramProfileSaved({
                saveContent: request.saveContent,
                metadata: enrichedCoreData,
            })
        } catch (error) {
            reportAsyncEnrichmentIssue({
                backendSentry: this.deps.services.backendSentry,
                error,
                contentType: 'instagram',
                stage: 'save-instagram-profile',
                entityId: row.id,
                userId: billingUserId ?? request.userId,
                extras: {
                    authorHandle: enrichedCoreData.author_handle,
                },
            })
        }
        const nextMetadata: Partial<InstagramContentEntity> = {
            ...metadata,
            ...enrichedCoreData,
            id: row.id,
            ...(profileContentId
                ? { profile_content_id: profileContentId }
                : {}),
            media,
        }
        const errors = [
            ...analysis.errors,
            ...(await this.deps.persistInstagramImages({
                callerId: request.userId,
                media,
                contentType: 'instagram',
                entityId: row.id,
            })),
        ]
        const hasDeferredVideoSummaryWork =
            this.deps.hasMissingVideoMediaSummaries(media)
        const updated =
            JSON.stringify(metadata) !== JSON.stringify(nextMetadata) ||
            analysis.updated ||
            hasDeferredVideoSummaryWork

        const requiredOutput = buildInstagramOutput({
            rowId: row.id,
            type: 'instagram',
            metadata: nextMetadata,
            updated,
            message: errors.length > 0 ? errors.join('; ') : undefined,
            recoverableError:
                errors.length > 0
                    ? {
                          stage: 'instagram-media-enrichment',
                          message: errors.join('; '),
                      }
                    : undefined,
            includeEntity: payload.waitForEnrichment,
        })

        const requiredPromise = (async (): Promise<EnrichContentOutput> => {
            await this.deps.storage.pageInteractions.patchContentEntityMetadata(
                {
                    contentEntityId: row.id,
                    patch: nextMetadata,
                },
            )
            return requiredOutput
        })()

        const backgroundPromise = (async (): Promise<EnrichContentOutput> => {
            await requiredPromise
            const summaryEnrichment = await this.deps.enrichVideoMediaSummaries(
                {
                    userId: billingUserId ?? request.userId,
                    media,
                    onError: async (error, context) => {
                        reportAsyncEnrichmentIssue({
                            backendSentry: this.deps.services.backendSentry,
                            error,
                            contentType: 'instagram',
                            stage: 'generate-video-summary',
                            entityId: row.id,
                            userId: billingUserId ?? request.userId,
                            extras: {
                                mediaIndex: context.mediaIndex,
                                language: context.language,
                            },
                        })
                        await this.deps.recordSummaryAiConnectionUnavailable({
                            requestId: payload.processingRequestId,
                            contentEntityId: row.id,
                            error,
                        })
                    },
                },
            )
            if (summaryEnrichment.updated) {
                await this.deps.storage.pageInteractions.patchContentEntityMetadata(
                    {
                        contentEntityId: row.id,
                        patch: {
                            media: summaryEnrichment.media,
                        },
                    },
                )
                return buildInstagramOutput({
                    rowId: row.id,
                    type: 'instagram',
                    metadata: {
                        ...nextMetadata,
                        media: summaryEnrichment.media,
                    },
                    updated: true,
                    includeEntity: payload.waitForEnrichment,
                })
            }

            return requiredOutput
        })()

        return createDeferredEnrichContentResult({
            requiredResult: requiredPromise,
            backgroundResult: backgroundPromise,
        })
    }

    private async enrichInstagramProfile(
        row: InstagramContentRow,
        payload: EnrichInstagramContentInput,
        userId: string | null,
    ): Promise<EnrichContentOutput> {
        const metadata = toInstagramProfileMetadata(row.metadata)
        const needsCoreData =
            !metadata.author_name?.trim() ||
            !metadata.description?.trim() ||
            !Array.isArray(metadata.media) ||
            metadata.media.length === 0
        const enriched =
            row.external_id && needsCoreData
                ? await this.deps.getInstagramProfileData({
                      handle: row.external_id,
                      existingEntity: metadata,
                  })
                : ({
                      ...metadata,
                      id: row.id,
                      type: 'instagramProfile',
                      external_id:
                          row.external_id ?? metadata.external_id ?? '',
                  } as InstagramProfileContentEntity)
        const media = enriched.media ?? []
        const analysis = await this.analyzeImages({
            callerId: userId,
            entityId: row.id,
            contentType: 'instagramProfile',
            media,
            userId: row.user_id,
        })
        const nextMetadata: Partial<InstagramProfileContentEntity> = {
            ...metadata,
            ...enriched,
            media: analysis.media as AvatarMediaEntry[],
        }
        const errors = [
            ...analysis.errors,
            ...(await this.deps.persistInstagramImages({
                callerId: userId,
                media: nextMetadata.media ?? [],
                contentType: 'instagramProfile',
                entityId: row.id,
            })),
        ]

        await this.deps.storage.pageInteractions.patchContentEntityMetadata({
            contentEntityId: row.id,
            patch: nextMetadata,
        })

        return buildInstagramOutput({
            rowId: row.id,
            type: 'instagramProfile',
            metadata: nextMetadata,
            updated: JSON.stringify(metadata) !== JSON.stringify(nextMetadata),
            message: errors.length > 0 ? errors.join('; ') : undefined,
            recoverableError:
                errors.length > 0
                    ? {
                          stage: 'instagram-profile-enrichment',
                          message: errors.join('; '),
                      }
                    : undefined,
            includeEntity: payload.waitForEnrichment,
        })
    }

    async enrichInstagramContent(
        payload: EnrichInstagramContentInput,
        request: { userId: string | null; saveContent: SaveContent },
    ): Promise<EnrichContentResult> {
        const entityId = payload.entity_id?.trim()
        if (!entityId) {
            return {
                success: true,
                updated: false,
                message: 'No-op: missing entity_id',
            }
        }

        const row = await this.deps.storage.instagram.getContentEntity(entityId)

        if (
            !row ||
            (row.type !== 'instagram' && row.type !== 'instagramProfile')
        ) {
            return {
                success: true,
                updated: false,
                message: 'No-op: Instagram entity not found',
            }
        }

        if (row.type === 'instagramProfile') {
            return this.enrichInstagramProfile(row, payload, request.userId)
        }

        return this.enrichInstagramPost(row, payload, request)
    }
}
